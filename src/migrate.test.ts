import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from './arcgis/client.ts';
import { convertExpression, convertOperator } from './convert/expression.ts';
import type { ResolvedInput } from './input.ts';
import { describeInput } from './input.ts';
import { MigrationLog } from './log.ts';
import { migrate, plainText, readableOn } from './migrate.ts';
import type { ExbConfig, ExbWidget, Json, WabConfig, WabPosition, WabWidget } from './types.ts';

const PARCELS = 'https://example.com/arcgis/rest/services/Parcels/MapServer';
const ROADS = 'https://example.com/arcgis/rest/services/Roads/FeatureServer/0';
const responses: Record<string, unknown> = {
  [ROADS]: {
    name: 'Roads',
    objectIdField: 'OBJECTID',
    geometryType: 'esriGeometryPolyline',
    capabilities: 'Query,Create,Update,Editing',
    fields: [
      { name: 'OBJECTID', type: 'esriFieldTypeOID' },
      { name: 'KIND', alias: 'Kind', type: 'esriFieldTypeString' },
      { name: 'LENGTH', alias: 'Length', type: 'esriFieldTypeDouble' },
    ],
  },
  [`${ROADS}/query`]: { features: [{ attributes: { KIND: 'Main' } }, { attributes: { KIND: 'Path' } }] },
  [PARCELS]: { layers: [{ id: 0 }, { id: 1, parentLayerId: 0 }, { id: 2, parentLayerId: 1 }] },
  'https://example.com/print': {
    parameters: [
      { name: 'Format', choiceList: ['PDF', 'JPG'] },
      { name: 'Layout_Template', choiceList: ['MAP_ONLY', 'A4 Landscape'] },
    ],
  },
};
const client: ArcGisClient = {
  getJson: async <T>(url: string): Promise<T> => {
    if (!(url in responses)) throw new Error(`No response for ${url}`);
    return responses[url] as T;
  },
  getText: async () => '',
};

function input(app: Partial<WabConfig>, extra: Partial<ResolvedInput> = {}): ResolvedInput {
  return {
    source: 'https://www.arcgis.com/home/item.html?id=a',
    portalUrl: 'https://www.arcgis.com',
    app: { title: 'Parcels', map: { itemId: 'map1' }, ...app },
    webMap: {
      operationalLayers: [
        { id: 'roads', title: 'Roads', url: ROADS },
        { id: 'parcels', url: PARCELS },
        { id: 'group', layers: [{ id: 'trees' }] },
      ],
    },
    ...extra,
  };
}

const pool = (name: string, config: Json, extra: Partial<WabWidget> = {}): Partial<WabConfig> => ({
  widgetPool: { widgets: [{ name, uri: `widgets/${name}/Widget`, config, ...extra }] },
});

const byUri = (config: ExbConfig, uri: string): ExbWidget => {
  const widget = Object.values(config.widgets).find((entry) => entry.uri.includes(`/${uri}/`));
  if (!widget) throw new Error(`No ${uri} widget`);
  return widget;
};

/** Every id a configuration mentions must exist, or the app fails when it opens. */
function brokenReferences(config: ExbConfig): string[] {
  const missing: string[] = [];
  for (const layout of Object.values(config.layouts))
    for (const item of Object.values(layout.content))
      if (item.type === 'SECTION') {
        if (!config.sections[item.sectionId ?? '']) missing.push(item.sectionId ?? 'section');
      } else if (!config.widgets[item.widgetId ?? '']) missing.push(item.widgetId ?? 'widget');
  for (const { views = [] } of Object.values(config.sections) as Array<{ views?: string[] }>)
    for (const view of views) if (!config.views[view]) missing.push(view);
  for (const { layout } of Object.values(config.views) as Array<{ layout: { LARGE: string } }>)
    if (!config.layouts[layout.LARGE]) missing.push(layout.LARGE);
  for (const widget of Object.values(config.widgets)) {
    for (const sizes of Object.values(widget.layouts ?? {}))
      if (!config.layouts[sizes.LARGE]) missing.push(sizes.LARGE);
    for (const id of widget.useMapWidgetIds ?? []) if (!config.widgets[id]) missing.push(id);
    for (const id of widget.outputDataSources ?? []) if (!config.dataSources[id]) missing.push(id);
    for (const { utilityId } of widget.useUtilities ?? [])
      if (!config.utilities[utilityId]) missing.push(utilityId);
    for (const ref of widget.useDataSources ?? []) {
      const root = ref.rootDataSourceId ?? ref.dataSourceId;
      if (!config.dataSources[root]) missing.push(root);
    }
  }
  return missing;
}

describe('migrate', () => {
  it('points the map to the web map and turns on-screen tools into map tools', async () => {
    const { config } = await migrate(
      input({
        widgetOnScreen: {
          widgets: [
            { uri: 'widgets/ZoomSlider/Widget' },
            { uri: 'widgets/HomeButton/Widget' },
            { uri: 'widgets/Scalebar/Widget', visible: false },
          ],
        },
      }),
      client,
    );
    expect(config.dataSources.dataSource_1).toMatchObject({ type: 'WEB_MAP', itemId: 'map1' });
    expect(config.widgets.widget_1?.config.toolConfig).toMatchObject({ canZoom: true, canHome: true });
    expect(config.widgets.widget_1?.config.toolConfig).not.toHaveProperty('canScaleBar');
    expect(brokenReferences(config)).toEqual([]);
  });

  it('keeps every reference valid in an app with many widgets', async () => {
    const names = ['About', 'AddData', 'AttributeTable', 'BasemapGallery', 'Bookmark', 'Draw', 'LayerList'];
    names.push('Legend', 'Measurement', 'Print', 'Select', 'Share');
    const widgets = names.map((name) => ({ name, uri: `widgets/${name}/Widget`, config: {} }));
    const { config, report } = await migrate(input({ widgetPool: { widgets } }), client);
    expect(report.count('unsupported')).toBe(0);
    expect(brokenReferences(config)).toEqual([]);
    const controller = byUri(config, 'controller');
    const layout = config.layouts[controller.layouts?.controller?.LARGE ?? ''];
    expect(layout?.order).toHaveLength(names.length);
  });

  it('puts the controller in the header or at the bottom of the map, as the theme did', async () => {
    const about = pool('About', {});
    const top = await migrate(input({ ...about, theme: { name: 'FoldableTheme' } }), client);
    const bottom = await migrate(input({ ...about, theme: { name: 'DartTheme' } }), client);
    expect(top.config.header).toBeDefined();
    expect(bottom.config.header).toBeUndefined();
    const mapLayout =
      bottom.config.layouts[bottom.config.widgets.widget_1?.layouts?.MapFixedLayout?.LARGE ?? ''];
    expect(Object.values(mapLayout?.content ?? {}).map((item) => item.widgetId)).toContain(
      byUri(bottom.config, 'controller').id,
    );
  });

  it('converts filters, with the path of sub-layers inside service groups', async () => {
    const filter = {
      logicalOperator: 'AND',
      parts: [
        {
          fieldObj: { name: 'ZONE', label: 'Zone' },
          operator: 'stringOperatorIsAnyOf',
          valueObj: { type: 'multiple', value: [] },
          interactiveObj: { prompt: 'Zone', hint: 'Choose' },
        },
      ],
    };
    const { config } = await migrate(
      input(pool('Filter', { filters: [{ name: 'Zones', layerId: 'parcels_2', filter }] })),
      client,
    );
    const widget = byUri(config, 'filter');
    expect(widget.useDataSources).toEqual([
      {
        dataSourceId: 'dataSource_1-parcels-0-1-2',
        mainDataSourceId: 'dataSource_1-parcels-0-1-2',
        rootDataSourceId: 'dataSource_1',
        fields: ['ZONE'],
      },
    ]);
  });

  it('finds the layer of a query by its address, or adds it as a data source', async () => {
    const queries = [
      { name: 'In map', url: 'http://example.com/arcgis/rest/services/Roads/FeatureServer/0/' },
      { name: 'Elsewhere', url: 'https://example.com/arcgis/rest/services/Other/FeatureServer/3' },
      { name: 'Nowhere', url: '' },
    ];
    const { config, report } = await migrate(input(pool('Query', { queries })), client);
    const refs = byUri(config, 'query').useDataSources?.map((ref) => ref.dataSourceId);
    expect(refs?.[0]).toBe('dataSource_1-roads');
    expect(config.dataSources[refs?.[1] ?? '']).toMatchObject({ type: 'FEATURE_LAYER', layerId: '3' });
    expect(report.count('unsupported')).toBe(1);
    expect(brokenReferences(config)).toEqual([]);
  });

  it('hides from the layer list what the app hid, also inside groups', async () => {
    const { config } = await migrate(
      input(pool('LayerList', { layerOptions: { trees: { display: false }, roads: { display: true } } })),
      client,
    );
    expect(byUri(config, 'map-layers').config.customizeLayerOptions).toEqual({
      'widget_1-dataSource_1': {
        isEnabled: true,
        hiddenJimuLayerViewIds: ['widget_1-dataSource_1-group-trees'],
      },
    });
  });

  it('reads the templates of the print service and starts with the chosen one', async () => {
    const { config } = await migrate(
      input(
        pool('Print', {
          serviceURL: 'https://example.com/print',
          defaultLayout: 'A4 Landscape',
          defaultFormat: 'JPG',
        }),
      ),
      client,
    );
    const { layoutChoiceList, defaultFormat } = byUri(config, 'print').config;
    expect((layoutChoiceList as Json[]).map((choice) => choice.layout)).toEqual(['A4 Landscape', 'MAP_ONLY']);
    expect(defaultFormat).toBe('jpg');
  });

  it('lists the sources of a search that has its own', async () => {
    const sources = [
      { type: 'locator', name: 'County', url: 'https://example.com/GeocodeServer' },
      { type: 'query', name: 'Roads', layerId: 'roads', searchFields: ['NAME'], displayField: 'NAME' },
    ];
    const { config } = await migrate(input(pool('Search', { sources })), client);
    const search = byUri(config, 'search');
    expect((search.config.datasourceConfig as Json[]).map((item) => item.searchServiceType)).toEqual([
      'GeocodeService',
      'FeatureService',
    ]);
    expect(brokenReferences(config)).toEqual([]);
  });

  it('reports what it does not convert, with what to use instead', async () => {
    const { report } = await migrate(input(pool('Geoprocessing', {}, { label: 'Buffer' })), client);
    expect(report.issues).toContainEqual({
      level: 'unsupported',
      scope: 'widget',
      subject: 'Buffer',
      message:
        'The Geoprocessing widget is not converted. Add it by hand: Analysis widget with a custom tool.',
    });
  });

  describe('widgets with data', () => {
    const chart = (extra: Json = {}): Json => ({
      name: 'By kind',
      webMapLayerId: 'roads',
      url: ROADS,
      mode: 'category',
      categoryField: 'KIND',
      operation: 'sum',
      valueFields: ['LENGTH'],
      types: [{ type: 'column', display: { colors: ['#32cd32'] } }],
      sortOrder: { isLabelAxis: true, isAsc: true },
      ...extra,
    });
    const webChart = (config: ExbConfig): Json => byUri(config, 'chart').config.webChart as Json;

    it('converts a chart with its field, statistic and order', async () => {
      const { config } = await migrate(input(pool('Chart', { charts: [chart()] })), client);
      expect(webChart(config).dataSource).toMatchObject({
        query: {
          groupByFieldsForStatistics: ['KIND'],
          outStatistics: [{ statisticType: 'sum', onStatisticField: 'LENGTH' }],
        },
      });
      expect(brokenReferences(config)).toEqual([]);
    });

    it('gives each slice of a pie its own color', async () => {
      const pie = { types: [{ type: 'pie', display: { colors: ['#ff0000', '#0000ff'] } }] };
      const { config } = await migrate(input(pool('Chart', { charts: [chart(pie)] })), client);
      const [series] = webChart(config).series as Array<{ slices: Json[] }>;
      expect(series?.slices.map(({ sliceId }) => sliceId)).toEqual(['Main', 'Path']);
      const colors = series?.slices.map(({ fillSymbol }) => JSON.stringify((fillSymbol as Json).color));
      expect(new Set(colors).size).toBe(2);
    });

    it('keeps the filter of a chart as a view of its layer, without filtering the map', async () => {
      const filter = {
        logicalOperator: 'AND',
        expr: "KIND = 'Main'",
        parts: [
          {
            fieldObj: { name: 'KIND', type: 'esriFieldTypeString' },
            operator: 'stringOperatorIs',
            valueObj: { type: 'value', value: 'Main' },
          },
        ],
      };
      const { config } = await migrate(input(pool('Chart', { charts: [chart({ filter })] })), client);
      expect(byUri(config, 'chart').useDataSources?.[0]).toMatchObject({
        dataSourceId: 'dataSource_1-roads-dataView_1',
        mainDataSourceId: 'dataSource_1-roads',
        dataViewId: 'dataView_1',
      });
      expect(config.dataSources.dataSource_1).toMatchObject({
        childDataSourceJsons: {
          roads: { dataViews: { dataView_1: { where: { sql: "KIND = 'Main'" } } } },
        },
      });
    });

    it('puts several charts in tabs', async () => {
      const charts = [chart(), chart({ name: 'Again' })];
      const { config } = await migrate(input(pool('Chart', { charts })), client);
      const [section] = Object.values(config.sections) as Array<{ views: string[] }>;
      expect(section?.views).toHaveLength(2);
      expect(brokenReferences(config)).toEqual([]);
    });

    it('writes the numbers of a summary as expressions of the layer', async () => {
      const summaryLayer = { id: 'roads', fields: [{ field: 'LENGTH', type: 'SUM', label: 'Total' }] };
      const { config } = await migrate(input(pool('Summary', { summaryLayer })), client);
      const text = String(byUri(config, 'text').config.text);
      expect(text).toContain('<exp ');
      expect(text).toContain('LENGTH');
    });

    it('lets readers edit only what the layer allows', async () => {
      const editor = { layerInfos: [{ featureLayer: { id: 'roads' }, disableGeometryUpdate: false }] };
      const { config } = await migrate(input(pool('Edit', { editor })), client);
      const [view] = Object.values(byUri(config, 'edit').config.mapViewsConfig as Record<string, Json>);
      expect((view?.layersConfig as Json[])[0]).toMatchObject({ addRecords: true, deleteRecords: false });
    });

    it('converts Near Me, Group Filter and Time Slider with valid references', async () => {
      const layer = { layer: 'roads', field: 'KIND', dataType: 'esriFieldTypeString' };
      const configs: Record<string, Json> = {
        NearMe: { searchLayers: [{ url: ROADS, title: 'Roads' }], defaultBufferDistance: 1 },
        GroupFilter: { groups: [{ name: 'Kind', operator: '', layers: [layer] }] },
        TimeSlider: { isHonorWebMap: true },
      };
      const widgets = Object.entries(configs).map(([name, config]) => ({
        name,
        uri: `widgets/${name}/Widget`,
        config,
      }));
      const { config, report } = await migrate(input({ widgetPool: { widgets } }), client);
      expect(report.converted.map(({ name }) => name)).toEqual(Object.keys(configs));
      expect(brokenReferences(config)).toEqual([]);
    });
  });

  it('records what happened, with what each widget became', async () => {
    const seen: string[] = [];
    const log = new MigrationLog(({ level, message }) => seen.push(`${level} ${message}`));
    const widgets = ['Legend', 'Geoprocessing'].map((name) => ({ name, uri: `widgets/${name}/Widget` }));
    const { report } = await migrate(input({ widgetPool: { widgets } }), client, log);
    expect(report.converted).toEqual([{ name: 'Legend', label: 'Legend', result: 'Legend' }]);
    expect(seen[0]).toContain('App "Parcels"');
    expect(seen).toContain('done Legend (Legend) → Legend');
    expect(seen.at(-1)).toMatch(/^unsupported Geoprocessing:/);
    expect(log.toText().trim().split('\n')).toHaveLength(seen.length);
  });

  describe('themes', () => {
    const onScreen = (name: string, position: WabPosition): WabWidget => ({
      name,
      uri: `widgets/${name}/Widget`,
      position,
    });
    const legend = pool('Legend', {});

    it('opens the panels of Foldable at the right, with the color of its style', async () => {
      const theme = { name: 'FoldableTheme', styles: ['yellow'] };
      const { config } = await migrate(input({ theme, ...legend }), client);
      expect(config.header).toMatchObject({ backgroundColor: '#d07d0e', height: { LARGE: '40px' } });
      const { id } = byUri(config, 'controller');
      expect(config.controllerPanels[id]).toMatchObject({
        position: 'TOP_RIGHT',
        width: '360px',
        top: '45px',
        heightMode: 'STRETCH',
      });
    });

    it('puts the buttons of Tab in a bar at the left, beside the map', async () => {
      const { config } = await migrate(input({ theme: { name: 'TabTheme' }, ...legend }), client);
      const body = config.layouts[(config.pages.page_0?.layout as { LARGE: string }).LARGE];
      const [map, bar] = Object.values(body?.content ?? {});
      expect(map?.bbox.left).toBe('55px');
      expect(bar?.bbox.width).toBe('55px');
      expect(byUri(config, 'controller').config.behavior).toMatchObject({ vertical: true });
    });

    it('keeps evenly spaced buttons of the map in one row, where they were', async () => {
      const widgets = [55, 105, 155, 400].map((left) => onScreen('Legend', { left, top: 45 }));
      const { config } = await migrate(input({ widgetOnScreen: { widgets } }), client);
      const layoutId = config.widgets.widget_1?.layouts?.MapFixedLayout?.LARGE ?? '';
      const places = Object.values(config.layouts[layoutId]?.content ?? {}).map(({ bbox }) => bbox);
      expect(places).toMatchObject([
        { left: '55px', top: '45px', width: '150px' },
        { left: '400px', top: '45px' },
      ]);
    });

    it('rebuilds the grid of Dashboard and gives the space of empty cells to the others', async () => {
      const content = [
        {
          type: 'row',
          content: [
            { type: 'stack', id: 'one', width: 25 },
            { type: 'stack', id: 'map', width: 50 },
            { type: 'stack', id: 'lost', width: 25 },
          ],
        },
      ];
      const groups = [
        { id: 'one', widgets: [onScreen('Legend', {})] },
        { id: 'lost', widgets: [onScreen('Infographic', {})] },
      ];
      const app = {
        theme: { name: 'DashboardTheme' },
        widgetOnScreen: { groups },
        layoutDefinition: { layout: { config: { content } } },
        ...legend,
      };
      const { config, report } = await migrate(input(app), client);
      expect(brokenReferences(config)).toEqual([]);
      const body = config.layouts[(config.pages.page_0?.layout as { LARGE: string }).LARGE];
      expect(body?.content['0']?.bbox).toMatchObject({ left: '33.33%', width: 'calc(66.67% - 4px)' });
      expect(config.widgets).not.toHaveProperty('controller');
      expect(report.issues.map(({ subject }) => subject)).toContain('Widget pool');
    });
  });

  it('keeps the splash text readable on a dark background', async () => {
    const splash = {
      splashContent: '<div>Hi</div>',
      background: { mode: 'color', color: '#000000', transparency: 0.2 },
    };
    const widgets = [{ name: 'Splash', uri: 'widgets/Splash/Widget', config: { splash } }];
    const { config } = await migrate(input({ widgetOnScreen: { widgets } }), client);
    expect(config.dialogs.dialog_1?.dialogBackground).toMatchObject({ color: '#000000cc' });
    const texts = Object.values(config.widgets).map((widget) => widget.config.text);
    expect(texts).toContain('<p><span style="color: #ffffff;">Hi</span></p>');
  });

  it('rejects apps with a web scene', async () => {
    await expect(migrate(input({ map: { itemId: 'a', '3D': true } }), client)).rejects.toThrow('web scene');
  });
});

describe('convertExpression', () => {
  it('translates operators', () => {
    expect(convertOperator('numberOperatorIsAtLeast')).toBe('NUMBER_OPERATOR_IS_AT_LEAST');
    expect(convertOperator('dateOperatorInTheLast')).toBeUndefined();
  });

  it('keeps fixed values and refuses conditions it cannot express', () => {
    const { expression, unsupported } = convertExpression({
      logicalOperator: 'OR',
      parts: [
        { fieldObj: { name: 'A' }, operator: 'stringOperatorIs', valueObj: { type: 'value', value: 'x' } },
        { fieldObj: { name: 'B' }, operator: 'dateOperatorIsOn', valueObj: { type: 'value', value: '2020' } },
      ],
    });
    expect(expression).toMatchObject({
      logicalOperator: 'OR',
      parts: [{ operator: 'STRING_OPERATOR_IS', valueOptions: { value: [{ value: 'x', label: 'x' }] } }],
    });
    expect(unsupported).toEqual(['B (dateOperatorIsOn)']);
  });
});

describe('helpers', () => {
  it('understands the usual links to an app', () => {
    const id = 'a'.repeat(32);
    expect(describeInput(`https://host.org/portal/apps/webappviewer/index.html?id=${id}`)).toEqual({
      kind: 'item',
      itemId: id,
      portalUrl: 'https://host.org/portal',
    });
    expect(describeInput('https://host.org/myapp/')).toEqual({
      kind: 'url',
      url: 'https://host.org/myapp/config.json',
    });
  });

  it('cleans titles and picks a readable text color', () => {
    expect(plainText('<b>Parks</b> &amp; trails')).toBe('Parks & trails');
    expect(readableOn('#ffffff')).toBe('#000000');
    expect(readableOn('#1f3a5f')).toBe('#ffffff');
  });
});
