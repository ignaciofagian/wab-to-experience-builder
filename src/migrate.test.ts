import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from './arcgis/client.ts';
import { convertExpression, convertOperator } from './convert/expression.ts';
import { plainText } from './convert/helpers.ts';
import type { ResolvedInput } from './input.ts';
import { describeInput } from './input.ts';
import { MigrationLog } from './log.ts';
import { readableOn } from './layout/colors.ts';
import { migrate } from './migrate.ts';
import type { ExbConfig, ExbWidget, Json, SizeLayouts, WabConfig, WabPosition, WabWidget } from './types.ts';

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
  for (const { layout } of Object.values(config.views) as Array<{ layout: SizeLayouts }>)
    for (const id of Object.values(layout)) if (!config.layouts[id]) missing.push(id);
  for (const widget of Object.values(config.widgets)) {
    for (const sizes of Object.values(widget.layouts ?? {}))
      for (const id of Object.values(sizes)) if (!config.layouts[id]) missing.push(id);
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
    const { report } = await migrate(input(pool('ReviewerDashboard', {}, { label: 'Buffer' })), client);
    expect(report.issues).toContainEqual({
      level: 'unsupported',
      scope: 'widget',
      subject: 'Buffer',
      message: 'The ReviewerDashboard widget is not converted. Add it by hand: Chart widget.',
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
    const widgets = ['Legend', 'IncidentAnalysis'].map((name) => ({ name, uri: `widgets/${name}/Widget` }));
    const { report } = await migrate(input({ widgetPool: { widgets } }), client, log);
    expect(report.converted).toEqual([{ name: 'Legend', label: 'Legend', result: 'Legend' }]);
    expect(seen[0]).toContain('App "Parcels"');
    expect(seen).toContain('done Legend (Legend) → Legend');
    expect(seen.at(-1)).toMatch(/^unsupported Incident Analysis:/);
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

  describe('incomplete and unusual apps', () => {
    it('reaches the servers of Esri over HTTPS, which old apps do not name', async () => {
      const service =
        '//utility.arcgisonline.com/arcgis/rest/services/Utilities/PrintingTools/GPServer/Export';
      const asked: string[] = [];
      const spy: ArcGisClient = {
        ...client,
        getJson: async <T>(url: string): Promise<T> => {
          asked.push(url);
          return { parameters: [{ name: 'Layout_Template', choiceList: ['A4 Landscape'] }] } as T;
        },
      };
      const print = pool('Print', { serviceURL: `http:${service}` });
      const { config } = await migrate(input(print), spy);
      expect(asked).toContain(`https:${service}`);
      expect(JSON.stringify(config)).not.toContain(`http:${service}`);
    });

    it('ignores search sources that the author left empty', async () => {
      const sources = [
        { type: 'locator', name: 'Streets', url: 'https://example.com/GeocodeServer' },
        { type: 'locator', name: '', url: '' },
      ];
      const { report } = await migrate(input(pool('Search', { sources })), client);
      expect(report.issues.filter(({ level }) => level === 'unsupported')).toEqual([]);
    });

    const screen = (...widgets: WabWidget[]): Partial<WabConfig> => ({ widgetOnScreen: { widgets } });
    const widget = (name: string, extra: Partial<WabWidget> = {}): WabWidget => ({
      name,
      uri: `widgets/${name}/Widget`,
      ...extra,
    });
    const messages = (report: { issues: Array<{ subject: string; message: string }> }): string =>
      report.issues.map(({ subject, message }) => `${subject}: ${message}`).join('\n');
    /** Widgets no layout shows: the reader would never see them. */
    const lost = (config: ExbConfig): string[] => {
      const shown = Object.values(config.layouts).flatMap(({ content }) =>
        Object.values(content).map(({ widgetId }) => widgetId),
      );
      return Object.keys(config.widgets).filter((id) => !shown.includes(id));
    };

    it('converts the rest of an app with values of the wrong type', async () => {
      const broken = {
        title: 5,
        subtitle: {},
        links: 'none',
        theme: { name: 7, styles: 'x', customStyles: { mainBackgroundColor: 3 } },
        widgetOnScreen: {
          widgets: [
            null,
            { uri: 3 },
            { uri: 'widgets/Splash/Widget', config: { splash: { splashContent: 5 } } },
            widget('Legend', { label: {} as string, position: { left: '10', top: {} as string } }),
          ],
          groups: [null, { widgets: {} }],
        },
        widgetPool: { widgets: {}, groups: null },
      } as unknown as WabConfig;
      const webMap = { operationalLayers: [null, { id: 'a', url: 5 }], tables: {} };
      const app = input(broken, { webMap } as unknown as Partial<ResolvedInput>);
      const { config } = await migrate(app, client);
      expect(byUri(config, 'legend').label).toBe('Legend');
      expect(JSON.stringify(config.layouts)).toContain('"left":"10px"');
      expect(brokenReferences(config)).toEqual([]);
    });

    it('ignores a splash without settings', async () => {
      const splash = { ...widget('Splash'), config: null } as unknown as WabWidget;
      const { config } = await migrate(input(screen(splash)), client);
      expect(config.dialogs).toEqual({});
    });

    it('shows every search and attribute table placed on the screen', async () => {
      const position = { right: 2, top: 2, relativeTo: 'browser' };
      const widgets = [
        widget('Search', { position }),
        widget('Search', { position }),
        widget('AttributeTable'),
        widget('AttributeTable'),
      ];
      const { config } = await migrate(input(screen(...widgets)), client);
      expect(lost(config)).toEqual([]);
    });

    it('closes the panel of a map button when another one opens', async () => {
      const at = (left: number): Partial<WabWidget> => ({ position: { left, top: 45, relativeTo: 'map' } });
      const widgets = [widget('LayerList', at(55)), widget('Legend', at(100))];
      const { config } = await migrate(input(screen(...widgets)), client);
      const open = Object.values(config.widgets)
        .filter(({ uri }) => uri.includes('controller'))
        .map(({ config }) => (config.behavior as { onlyOpenOne: boolean }).onlyOpenOne);
      expect(open).toEqual([true, true]);
    });

    it('leaves out hidden groups of the pool', async () => {
      const groups = [{ label: 'Hidden', visible: false, widgets: [widget('Legend')] }];
      const { config } = await migrate(input({ widgetPool: { groups } }), client);
      expect(Object.values(config.widgets).map(({ label }) => label)).not.toContain('Legend');
    });

    it('opens the first widget of a group that started open, in the order of the bar', async () => {
      const groups = [
        { index: 2, openAtStart: true, widgets: [widget('About', {}), widget('Legend')] },
      ] as never;
      const widgets = [{ ...widget('LayerList'), index: 3 }];
      const { config } = await migrate(input({ widgetPool: { widgets, groups } }), client);
      const { behavior } = byUri(config, 'controller').config as {
        behavior: { openStarts: string[]; size: Json };
      };
      const kinds = Object.keys(behavior.size).map((id) => config.widgets[id]?.uri);
      expect(kinds[0]).toContain('/text/');
      expect(kinds[2]).toContain('map-layers');
      expect(behavior.openStarts).toEqual([Object.keys(behavior.size)[0]]);
    });

    it('gives a wide logo the room it needs, and a square when it cannot be read', async () => {
      const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 44, 1, 100, 0]);
      const app = { logo: 'https://example.com/logo.gif', theme: { name: 'FoldableTheme' } };
      const logoBox = async (reader: ArcGisClient): Promise<unknown> => {
        const { config } = await migrate(input(app), reader);
        const { id } = byUri(config, 'image');
        const items = Object.values(config.layouts).flatMap(({ content }) => Object.values(content));
        return items.find(({ widgetId }) => widgetId === id)?.bbox;
      };
      expect(await logoBox({ ...client, getBytes: async () => gif })).toMatchObject({ width: '90px' });
      const unreadable = { ...client, getBytes: () => Promise.reject(new Error('offline')) };
      expect(await logoBox(unreadable)).toEqual(await logoBox(client));
    });

    it('names the groups that Dashboard never showed', async () => {
      const groups = [{ label: 'Tools', widgets: [widget('Legend')] }];
      const app = { theme: { name: 'DashboardTheme' }, widgetPool: { groups } };
      const { report } = await migrate(input(app), client);
      expect(messages(report)).toContain('Widget pool');
    });

    it('keeps the widgets of cells that repeat an id and names those without a place', async () => {
      const content = [
        { type: 'stack', id: 'one' },
        { type: 'stack', id: 'map' },
      ];
      const groups = [
        { id: 'one', widgets: [widget('Legend')] },
        { id: 'one', widgets: [widget('Bookmark')] },
        { id: 'gone', widgets: [widget('Draw', { label: 'Sketch' })] },
      ];
      const app = {
        theme: { name: 'DashboardTheme' },
        widgetOnScreen: { groups },
        layoutDefinition: { layout: { config: { content } } },
      };
      const { config, report } = await migrate(input(app), client);
      expect(lost(config)).toEqual([]);
      expect(messages(report)).toContain('Sketch');
    });

    it('shows the fixed panel of Jewelry Box, which its theme marks as not visible', async () => {
      const panel = { position: { left: 0, top: 40, bottom: 0, width: 360 } };
      const groups = [{ id: 'side', visible: false, panel, widgets: [widget('Legend')] }];
      const app = { theme: { name: 'JewelryBoxTheme' }, widgetOnScreen: { groups } };
      const { config, report } = await migrate(input(app), client);
      const { LARGE } = config.pages.page_0?.layout as { LARGE: string };
      const [map, legend] = Object.values(config.layouts[LARGE]?.content ?? {});
      expect(map?.bbox).toMatchObject({ left: '360px' });
      expect(legend?.widgetId).toBe(byUri(config, 'legend').id);
      expect(legend?.bbox).toMatchObject({ left: '0px', width: '360px', height: '100%' });
      expect(messages(report)).toContain('Side panel');
    });

    it('centers the title in its bar', async () => {
      const { config } = await migrate(input({ theme: { name: 'FoldableTheme' } }), client);
      const title = Object.values(config.widgets).find(({ label }) => label === 'Title');
      expect(title?.config.style).toEqual({ verticalAlignment: 'middle', wrap: false });
    });

    it('keeps the title of Box and Dart without buttons', async () => {
      for (const name of ['BoxTheme', 'DartTheme']) {
        const { config } = await migrate(input({ theme: { name } }), client);
        expect(String(byUri(config, 'text').config.text)).toContain('Parcels');
        expect(lost(config)).toEqual([]);
      }
    });

    it('takes the color of the style when the author chose none', async () => {
      const theme = {
        name: 'TabTheme',
        styles: ['cyan'],
        customStyles: { mainBackgroundColor: 'no-color' },
      };
      const { config } = await migrate(input({ theme }), client);
      expect(config.header).toMatchObject({ backgroundColor: '#2aaa8a' });
    });

    it('keeps mail links of the header and names the ones that lead nowhere', async () => {
      const links = [
        { label: 'Write', url: 'mailto:gis@example.com' },
        { label: 'Broken', url: '' },
      ];
      const { config, report } = await migrate(input({ links }), client);
      expect(JSON.stringify(config.widgets)).toContain('mailto:gis@example.com');
      expect(messages(report)).toContain('Broken');
    });

    it('places buttons whose position is a percentage', async () => {
      const buttons = [widget('Legend', { position: { left: '50%', top: 10 } })];
      const { config } = await migrate(input(screen(...buttons)), client);
      expect(JSON.stringify(config.layouts)).not.toContain('NaN');
      expect(JSON.stringify(config.layouts)).toContain('"left":"50%"');
    });

    it('leaves nothing behind when a widget fails', async () => {
      const chart = { mode: 'count', categoryField: 'KIND', types: [{ type: 'bar' }] };
      const charts = [
        { ...chart, url: ROADS },
        { ...chart, url: `${ROADS}1` },
      ];
      const failing: ArcGisClient = {
        ...client,
        // An empty answer instead of the layer.
        getJson: async <T>(url: string): Promise<T> => (url === `${ROADS}1` ? null : responses[url]) as T,
      };
      const { config, report } = await migrate(input(pool('Chart', { charts })), failing);
      expect(messages(report)).toContain('Conversion failed');
      expect(Object.keys(config.widgets)).not.toContain('widget_2');
      expect(Object.keys(config.dataSources)).toEqual(['dataSource_1']);
    });

    it('names the images and settings of a local app that need attention', async () => {
      const app = { ...pool('About', { about: { aboutContent: '<img src="images/plan.png">' } }) };
      const { report } = await migrate(
        input(app, { source: 'app/config.json', missingFiles: ['configs/a.json'] }),
        client,
      );
      expect(messages(report)).toContain('images/plan.png');
      expect(messages(report)).toContain('configs/a.json');
    });

    it('hides sub-layers in the layer list', async () => {
      const options = { layerOptions: { parcels_2: { display: false } } };
      const { config } = await migrate(input(pool('LayerList', options)), client);
      expect(JSON.stringify(byUri(config, 'map-layers').config)).toContain('dataSource_1-parcels-0-1-2');
    });

    it('does not invent layers when the web map cannot be read', async () => {
      const widgets = [
        widget('Swipe', { config: { layerMode: 'single' } }),
        widget('Legend', { config: { layerState: { roads: { selected: false } } } }),
      ];
      const unread = { webMap: undefined, webMapError: 'HTTP 403' };
      const { config, report } = await migrate(input({ widgetPool: { widgets } }, unread), client);
      expect(JSON.stringify(config)).not.toContain('undefined');
      expect(byUri(config, 'legend').config.customizeLayerOptions).toEqual({});
      expect(messages(report)).toContain('Legend');
    });

    it('keeps the hidden fields of the attribute table hidden', async () => {
      const fields = [
        { name: 'KIND', show: true },
        { name: 'LENGTH', show: false },
        { name: 'relationships/0/OWNER', show: true },
      ];
      const layerInfos = [{ id: 'roads', name: 'Roads', show: true, layer: { url: ROADS, fields } }];
      const { config } = await migrate(input(pool('AttributeTable', { layerInfos })), client);
      const [view] = Object.values(byUri(config, 'table').config.mapViewsConfig as Record<string, Json>);
      const [layer] = view?.layersConfig as Array<{ tableFields: Json[]; layerHonorMode: string }>;
      expect(layer?.layerHonorMode).toBe('CUSTOM');
      expect(layer?.tableFields.map(({ name }) => name)).toEqual(['KIND']);
    });

    it('drops a table whose layers were all hidden', async () => {
      const layerInfos = [{ id: 'roads', show: false }];
      const { config, report } = await migrate(input(pool('AttributeTable', { layerInfos })), client);
      expect(JSON.stringify(config.widgets)).not.toContain('common/table');
      expect(messages(report)).toContain('Attribute Table');
    });

    it('names search sources without an address and keeps a search that works', async () => {
      const sources = [
        { type: 'locator', url: '', name: 'Old geocoder' },
        { type: 'query', layerId: 'roads', url: ROADS, name: 'Roads', searchFields: ['LENGTH'] },
      ];
      const { config, report } = await migrate(input(pool('Search', { sources })), client);
      expect(messages(report)).toContain('Old geocoder');
      const [item] = byUri(config, 'search').config.datasourceConfig as Array<{ searchFields: Json[] }>;
      expect(item?.searchFields[0]).toMatchObject({ type: 'NUMBER' });
      const broken = await migrate(input(pool('Search', { sources: sources.slice(0, 1) })), client);
      expect(byUri(broken.config, 'search').config.sourceType).toBe('MapCentric');
    });

    it('says when the fields of an edited layer could not be read', async () => {
      const fieldInfos = [{ fieldName: 'KIND', visible: true }];
      const layerInfos = [{ featureLayer: { id: 'trees' }, name: 'Trees', fieldInfos }];
      const { report } = await migrate(input(pool('Edit', { editor: { layerInfos } })), client);
      expect(messages(report)).toContain('choose its fields again');
    });

    it('names charts, analyses and statistics it cannot convert', async () => {
      const widgets = [
        widget('Chart', {
          config: {
            charts: [
              { name: 'No kind', url: ROADS, mode: 'count', categoryField: 'KIND' },
              { name: 'No field', url: ROADS, mode: 'category', types: [{ type: 'bar' }] },
            ],
          },
        }),
        widget('SituationAwareness', {
          config: {
            tabs: [
              { type: 'proximity', layers: 'roads' },
              { type: 'weather', label: 'Forecast' },
            ],
          },
        }),
        widget('Summary', {
          config: {
            showFeatureCount: true,
            summaryLayer: { id: 'roads', fields: [{ field: 'LENGTH', type: 'STDDEV', label: 'Spread' }] },
          },
        }),
      ];
      const { config, report } = await migrate(input({ widgetPool: { widgets } }), client);
      for (const name of ['No kind', 'No field', 'Forecast', 'Spread'])
        expect(messages(report)).toContain(name);
      expect(JSON.stringify(config.widgets)).not.toContain('common/chart');
    });

    it('gives each number of the app an id of its own', async () => {
      const config = { showFeatureCount: true, summaryLayer: { id: 'roads' } };
      const widgets = [widget('Summary', { config }), widget('Summary', { config })];
      const result = await migrate(input({ widgetPool: { widgets } }), client);
      const ids = [...JSON.stringify(result.config).matchAll(/data-uniqueid=\\"([^\\]+)/g)].map(
        ([, id]) => id,
      );
      expect(ids).toHaveLength(2);
      expect(new Set(ids).size).toBe(2);
    });

    it('shows UTM coordinates when the app asked for them by hemisphere', async () => {
      const initialCoords = [{ notation: 'UTM (H)' }];
      const { config } = await migrate(input(pool('CoordinateConversion', { initialCoords })), client);
      const settings = byUri(config, 'coordinate-conversion').config.outputSettings as Json[];
      expect(settings.find(({ name }) => name === 'utm')).toMatchObject({ enabled: true });
    });

    describe('infographics', () => {
      const number = {
        type: 'number',
        id: 'n',
        visible: true,
        config: { statistics: [{ type: 'value', config: { type: 'stat', value: { type: 'count' } } }] },
      };
      const layout = (...ids: string[]): Json => ({
        definition: ids.map((id) => ({ type: 'stack', content: [{ type: 'component', id }] })),
      });
      const filter = {
        logicalOperator: 'AND',
        expr: "KIND = 'Main'",
        parts: [
          {
            fieldObj: { name: 'KIND' },
            operator: 'stringOperatorIs',
            valueObj: { type: 'value', value: 'Main' },
          },
        ],
      };

      it('keeps the filter of a data source of the app', async () => {
        const config = {
          dataSource: { dataSourceType: 'DATA_SOURCE_FROM_FRAMEWORK', frameWorkDsId: 'ds1' },
          dijits: [number],
          layout: layout('n'),
        };
        const app = {
          ...pool('Infographic', config),
          dataSource: { dataSources: { ds1: { type: 'Features', url: ROADS, filter } } },
        };
        const { config: result } = await migrate(input(app), client);
        expect(byUri(result, 'text').useDataSources?.[0]).toMatchObject({ dataViewId: 'dataView_1' });
      });

      it('keeps the links of its texts and images', async () => {
        const background = { link: 'https://example.com/data' };
        const dijits = [
          { type: 'text', id: 't', config: { text: 'Open', background } },
          { type: 'image', id: 'i', config: { image: 'https://example.com/a.png', background } },
        ];
        const { config } = await migrate(
          input(pool('Infographic', { dijits, layout: layout('t', 'i') })),
          client,
        );
        expect(String(byUri(config, 'text').config.text)).toContain('href="https://example.com/data"');
        expect(byUri(config, 'image').config.functionConfig).toMatchObject({
          linkParam: { linkType: 'WEB_ADDRESS', value: 'https://example.com/data' },
        });
      });

      it('gives a gauge the output it needs to be drawn', async () => {
        const value = { type: 'sum', field: 'LENGTH' };
        const statistics = [
          { type: 'value', config: { type: 'stat', value } },
          { type: 'range', config: { type: 'fixed', value: 0 } },
          { type: 'range', config: { type: 'fixed', value: 50 } },
        ];
        const config = {
          dataSource: { dataSourceType: 'DATA_SOURCE_FROM_FRAMEWORK', frameWorkDsId: 'ds1' },
          dijits: [{ type: 'gauge', id: 'g', config: { statistics } }],
          layout: layout('g'),
        };
        const app = {
          ...pool('Infographic', config),
          dataSource: { dataSources: { ds1: { type: 'Features', url: ROADS } } },
        };
        const { config: result } = await migrate(input(app), client);
        const [output] = byUri(result, 'chart').outputDataSources ?? [];
        expect(result.dataSources[output ?? '']).toMatchObject({
          isOutputFromWidget: true,
          schema: { fields: { displayValue: { originFields: ['LENGTH'] } } },
        });
        expect(brokenReferences(result)).toEqual([]);
      });

      it('names the pieces that have no place in the layout', async () => {
        const dijits = ['t', 'u'].map((id) => ({ type: 'text', id, config: { text: 'Hi' } }));
        const { config, report } = await migrate(
          input(pool('Infographic', { dijits, layout: layout('t') })),
          client,
        );
        expect(messages(report)).toContain('no place in the layout');
        expect(lost(config)).toEqual([]);
      });
    });
  });
});

describe('convertExpression', () => {
  it('translates operators', () => {
    expect(convertOperator('numberOperatorIsAtLeast')).toBe('NUMBER_OPERATOR_IS_AT_LEAST');
    expect(convertOperator('dateOperatorInTheLast')).toBe('DATE_OPERATOR_IS_IN_THE_LAST');
    expect(convertOperator('dateOperatorIsSoon')).toBeUndefined();
  });

  it('keeps which filters narrow the choices of the next ones', () => {
    const part = (cascade: unknown) => ({
      fieldObj: { name: 'A' },
      operator: 'stringOperatorIs',
      valueObj: { type: 'unique', value: null },
      interactiveObj: { prompt: 'A', cascade },
    });
    const { expression } = convertExpression({
      parts: [part('all'), part('previous'), part(false)],
    } as unknown as Parameters<typeof convertExpression>[0]);
    const parts = expression.parts as Array<{ askForValueOptions: Json }>;
    expect(parts.map(({ askForValueOptions }) => askForValueOptions.cascade)).toEqual([
      'ALL',
      'PREVIOUS',
      'NONE',
    ]);
  });

  it('compares a field with another one', () => {
    const compare = (operator: string) =>
      convertExpression({
        parts: [{ fieldObj: { name: 'GIRLS' }, operator, valueObj: { type: 'field', value: 'BOYS' } }],
      });
    const { expression, fields, unsupported } = compare('numberOperatorIsGreaterThan');
    expect(unsupported).toEqual([]);
    expect(fields).toEqual(['GIRLS', 'BOYS']);
    expect(expression.parts).toMatchObject([
      { valueOptions: { sourceType: 'FIELD', value: [{ value: 'BOYS', label: 'BOYS' }] } },
    ]);
    expect(compare('stringOperatorContains').unsupported).toHaveLength(1);
  });

  it('refuses fixed conditions without a value, which would filter nothing', () => {
    const condition = (operator: string, valueObj: Json) => ({
      parts: [{ fieldObj: { name: 'A' }, operator, valueObj }],
    });
    expect(convertExpression(condition('stringOperatorIs', { value: '' })).unsupported).toHaveLength(1);
    expect(convertExpression(condition('numberOperatorIsBetween', { value1: 3 })).unsupported).toHaveLength(
      1,
    );
    expect(
      convertExpression(condition('dateOperatorIsBetween', { value2: '2020' })).unsupported,
    ).toHaveLength(1);
    const unreadable = { parts: [null] } as unknown as Parameters<typeof convertExpression>[0];
    expect(convertExpression(unreadable).unsupported).toHaveLength(1);
    expect(convertExpression(condition('numberOperatorIs', { value: 0 })).unsupported).toHaveLength(0);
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

  it('understands a link without its protocol', () => {
    const id = 'a'.repeat(32);
    expect(describeInput(`www.arcgis.com/apps/webappviewer/index.html?id=${id}`)).toEqual({
      kind: 'item',
      itemId: id,
      portalUrl: 'https://www.arcgis.com',
    });
    expect(describeInput('apps/2/config.json').kind).toBe('local');
  });

  it('cleans titles and picks a readable text color', () => {
    expect(plainText('<b>Parks</b> &amp; trails')).toBe('Parks & trails');
    expect(readableOn('#ffffff')).toBe('#000000');
    expect(readableOn('#1f3a5f')).toBe('#ffffff');
    expect(readableOn('#fff')).toBe('#000000');
  });
});
