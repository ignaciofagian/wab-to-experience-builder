import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from '../arcgis/client.ts';
import { migrate, type MigrationResult } from '../migrate.ts';
import type { ExbWidget, Json, WebMap, WebMapLayer } from '../types.ts';

const ROADS = 'https://example.com/arcgis/rest/services/Roads/FeatureServer/0';
const OTHER = 'https://example.com/arcgis/rest/services/Other/FeatureServer/0';
const service = {
  objectIdField: 'OBJECTID',
  fields: [
    { name: 'OBJECTID', type: 'esriFieldTypeOID' },
    { name: 'KIND', type: 'esriFieldTypeString' },
  ],
};
const client: ArcGisClient = {
  getJson: async <T>(url: string): Promise<T> => {
    if (url !== ROADS && url !== OTHER) throw new Error(`No response for ${url}`);
    return service as T;
  },
  getText: async () => '',
};
const LAYERS: WebMapLayer[] = [
  { id: 'group', title: 'Group', layers: [{ id: 'roads', title: 'Roads', url: ROADS }] },
  { id: 'trees', title: 'Trees', url: 'https://example.com/arcgis/rest/services/Trees/FeatureServer/0' },
];

type Widget = [name: string, config: Json | null, label?: string];
const convert = (...widgets: Widget[]) => convertApp({}, ...widgets);
const convertApp = (app: Json, ...widgets: Widget[]) =>
  migrate(
    {
      source: 'https://www.arcgis.com/home/item.html?id=a',
      portalUrl: 'https://www.arcgis.com',
      appItemId: 'app1',
      app: {
        title: 'Town',
        map: { itemId: 'map1' },
        ...app,
        widgetPool: {
          widgets: widgets.map(([name, config, label = name]) => ({
            name,
            label,
            uri: `widgets/${name}/Widget`,
            config: config ?? undefined,
          })),
        },
      },
      webMap: { operationalLayers: structuredClone(LAYERS) },
    },
    client,
  );
const find = ({ config }: MigrationResult, uri: string): ExbWidget => {
  const widget = Object.values(config.widgets).find((one) => one.uri.endsWith(`/${uri}/`));
  if (!widget) throw new Error(`No ${uri} widget`);
  return widget;
};
const messages = ({ report }: MigrationResult): string =>
  report.issues.map(({ subject, message }) => `${subject}: ${message}`).join('\n');

describe('tools of the map keep the settings of the author', () => {
  it('leaves out of the layer list the actions the app hid', async () => {
    const contextMenu = { ZoomTo: true, Transparency: false, EnableOrDisablePopup: false };
    const list = find(await convert(['LayerList', { contextMenu }]), 'map-layers');
    expect(list.config).toMatchObject({ goto: true, opacity: false, popup: false, reorderLayers: true });
    expect(list.enableDataAction).toBe(true);
    const noTable = await convert(['LayerList', { contextMenu: { OpenAttributeTable: false } }]);
    expect(find(noTable, 'map-layers').enableDataAction).toBe(false);
  });

  it('measures in the units the author chose, not in those of the template', async () => {
    const result = await convert([
      'Measurement',
      {
        defaultLengthUnit: 'esriMiles',
        defaultAreaUnit: 'esriSquareMiles',
        measurement: { defaultLengthUnit: 'esriFeetUS', defaultAreaUnit: 'esriAcres' },
        showArea: false,
      },
    ]);
    expect(find(result, 'measurement').config).toMatchObject({
      defaultDistanceUnit: 'us-feet',
      defaultAreaUnit: 'acres',
      enableDistance: true,
      enableArea: false,
    });
  });

  it('shows coordinates in the systems of the app, the default one first', async () => {
    const projected = { isGeographicCS: false, spheroidCS: 4326, defaultUnit: 'Meter' };
    const result = await convert([
      'Coordinate',
      {
        spatialReferences: [
          { wkid: '3857', label: 'Web_Mercator', outputUnit: 'DEGREE_MINUTE_SECONDS', options: projected },
          {
            wkid: '3424',
            label: 'New_Jersey',
            alias: 'State plane',
            isDefault: true,
            outputUnit: 'FOOT',
            transformationWkid: '1515',
            transformForward: true,
            options: { ...projected, spheroidCS: 4269, defaultUnit: 'Foot_US' },
          },
        ],
        decimalPlaces: 0,
        addSeparator: true,
        displayOrderLonLat: false,
      },
    ]);
    const { config } = find(result, 'coordinates');
    expect(config).toMatchObject({ coordinateDecimal: 0, showSeparators: true, displayOrder: 'YX' });
    expect(config.coordinateSystem).toMatchObject([
      { name: 'State plane', wkid: '3424', displayUnit: 'FOOT', datumWkid: '1515', transformForward: true },
      // Degrees belong to the geographic system.
      { wkid: '4326', displayUnit: 'DEGREE_MINUTE_SECONDS' },
    ]);
    expect(JSON.stringify(config.coordinateSystem)).toContain('Foot_US');
  });

  it('shows longitude and latitude when the app names no system', async () => {
    const { config } = find(await convert(['Coordinate', { spatialReferences: [] }]), 'coordinates');
    expect(config.coordinateSystem).toMatchObject([{ wkid: '4326', displayUnit: 'DECIMAL_DEGREES' }]);
  });

  it('draws with the units of the app and adds the drawings to the layer list', async () => {
    const result = await convert([
      'Draw',
      { isOperationalLayer: true, distanceUnits: [{ unit: 'FEET', abbr: 'pies' }], areaUnits: [] },
    ]);
    const { config } = find(result, 'draw');
    const units = config.measurementsUnitsInfos as Json[];
    expect(config.layerListMode).toBe('show');
    expect(units.filter(({ type }) => type === 'Polyline')).toMatchObject([{ value: 'feet', label: 'pies' }]);
    expect(units.filter(({ type }) => type === 'Polygon')).toHaveLength(7);
  });

  it('looks for data only where the app allowed', async () => {
    const result = await convert([
      'AddData',
      {
        scopeOptions: {
          defaultScope: 'Curated',
          MyContent: { allow: true },
          MyOrganization: { allow: false },
          Curated: { allow: true, label: 'Town data', filter: 'group:abc' },
          ArcGISOnline: { allow: false },
        },
        addFromUrl: { allow: false },
        addFromFile: { allow: true },
      },
    ]);
    const { config } = find(result, 'add-data');
    expect(config.itemCategoriesInfo).toMatchObject([
      { type: 'CURATED', customLabel: 'Town data', curatedFilter: 'group:abc' },
      { type: 'MY_CONTENT' },
    ]);
    expect(config.disableAddByUrl).toBe(true);
    expect(config.disableAddByFile).toBeUndefined();
  });

  it('selects with the tools and the layers of the app', async () => {
    const result = await convert([
      'Select',
      {
        geometryTypes: ['CIRCLE', 'POLYGON', 'FREEHAND_POLYGON'],
        selectionMode: 'wholly',
        enableByDefault: true,
        layerState: { group: { selected: true }, roads: { selected: true }, trees: { selected: false } },
      },
    ]);
    const { config } = find(result, 'select');
    expect(config.interactiveTools).toEqual({
      tools: ['circle', 'polygon'],
      partiallyWithin: false,
      defaultTool: 'circle',
      activateByDefault: true,
    });
    const [view] = Object.values(config.mapInfo as Record<string, Json>);
    expect(view).toMatchObject({
      syncWithMap: false,
      dataSourceItems: [{ jimuLayerViewId: 'widget_1-dataSource_1-group-roads' }],
    });
  });
});

describe('export of data', () => {
  const query = (enableExport: boolean): Json => ({
    queries: [{ name: 'Find', url: OTHER, filter: { parts: [], expr: '1=1' }, enableExport }],
  });

  it('stays off in every layer when no widget offered it', async () => {
    const { config } = await convert(['AttributeTable', { hideExportButton: true }], ['Query', query(false)]);
    const { dataSource_1: map, dataSource_2: other } = config.dataSources;
    expect(map?.childDataSourceJsons).toMatchObject({
      group: { disableExport: true, childDataSourceJsons: { roads: { disableExport: true } } },
      trees: { disableExport: true },
    });
    expect(other).toMatchObject({ url: OTHER, disableExport: true });
  });

  const SERVICE = 'https://example.com/arcgis/rest/services/City/MapServer';
  const migrateWith = (webMap: WebMap | undefined): Promise<MigrationResult> =>
    migrate(
      {
        source: 'https://www.arcgis.com/home/item.html?id=a',
        portalUrl: 'https://www.arcgis.com',
        app: {
          title: 'Town',
          map: { itemId: 'map1' },
          widgetPool: {
            widgets: [
              {
                name: 'AttributeTable',
                label: 'Table',
                uri: 'widgets/AttributeTable/Widget',
                config: { hideExportButton: true },
              },
            ],
          },
        },
        ...(webMap ? { webMap } : {}),
      },
      {
        getJson: async <T>(url: string): Promise<T> => {
          if (url !== SERVICE) throw new Error(`No response for ${url}`);
          const layers = [
            { id: 0, parentLayerId: -1 },
            { id: 1, parentLayerId: 0 },
          ];
          return { layers } as T;
        },
        getText: async () => '',
      },
    );

  it('stays off in the layers of a map service, which do not take it from the service', async () => {
    const { config } = await migrateWith({
      operationalLayers: [{ id: 'city', title: 'City', url: SERVICE }],
    });
    expect(config.dataSources.dataSource_1?.childDataSourceJsons).toMatchObject({
      city: { childDataSourceJsons: { 0: { childDataSourceJsons: { 1: { disableExport: true } } } } },
    });
  });

  it('says that it may be on when the web map cannot be read', async () => {
    expect(messages(await migrateWith(undefined))).toContain('Table: It did not let readers export data.');
  });

  it('is named when only some widgets offered it', async () => {
    const result = await convert(
      ['AttributeTable', { hideExportButton: true }, 'Table'],
      ['Select', { allowExport: true }, 'Pick'],
    );
    expect(JSON.stringify(result.config.dataSources)).not.toContain('disableExport');
    expect(messages(result)).toContain('Table: It did not let readers export data, but Pick did');
  });

  it('stays on when the app offered it', async () => {
    const result = await convert(['AttributeTable', { hideExportButton: false }]);
    expect(JSON.stringify(result.config.dataSources)).not.toContain('disableExport');
  });
});

describe('other settings', () => {
  it('keeps the attachments and the order of the tables', async () => {
    const layerInfos = [
      { id: 'roads', name: 'Roads', sortField: 'kind', isDescending: true, showAttachments: true },
      { id: 'trees', name: 'Trees', sortField: 'HEIGHT' },
    ];
    const result = await convert(['AttributeTable', { layerInfos }]);
    expect(find(result, 'table').config.enableAttachments).toBe(true);
    expect(result.config.dataSources.dataSource_1?.childDataSourceJsons).toEqual({
      group: {
        childDataSourceJsons: { roads: { query: { orderBy: [{ jimuFieldName: 'KIND', order: 'DESC' }] } } },
      },
    });
    // The layer of trees cannot be read, and sorting by an unknown field would empty its table.
    expect(messages(result)).toContain('no longer start sorted: Trees by HEIGHT.');
  });

  it('sorts a layer only once, and names the table that loses its order', async () => {
    const table = (sortField: string): Json => ({ layerInfos: [{ id: 'roads', name: 'Roads', sortField }] });
    const same = await convert(['AttributeTable', table('KIND')], ['AttributeTable', table('KIND')]);
    expect(messages(same)).not.toContain('sorted');
    const sorted = { ...table('OBJECTID') };
    (sorted.layerInfos as Json[])[0]!.isDescending = true;
    const other = await convert(['AttributeTable', table('KIND')], ['AttributeTable', sorted, 'Second']);
    expect(messages(other)).toContain('Second: These tables no longer start sorted: Roads by OBJECTID.');
  });

  it('keeps a swipe without a chosen layer', async () => {
    const result = await convert(['Swipe', null]);
    expect(JSON.stringify(find(result, 'swipe').config)).toContain('widget_1-dataSource_1-trees');
    expect(messages(result)).toContain('now it starts with Trees');
    const several = await convert(['Swipe', { layerMode: 'mult', layer: 'roads', defaultLayers: [] }]);
    expect(JSON.stringify(find(several, 'swipe').config)).toContain('widget_1-dataSource_1-group-roads');
  });

  it('starts a swipe with the top layer when its own were removed from the map', async () => {
    const result = await convert(['Swipe', { layerMode: 'mult', defaultLayers: ['gone'] }]);
    expect(JSON.stringify(find(result, 'swipe').config)).toContain('widget_1-dataSource_1-trees');
    expect(messages(result)).toContain('Its layers are no longer in the web map: now it starts with Trees.');
  });

  it('lets readers write their own filters over any layer', async () => {
    for (const config of [null, { filters: [] }, { filters: [], allowCustom: true }]) {
      const result = await convert(['Filter', config]);
      const filter = find(result, 'filter');
      expect(filter.config.filterItems).toMatchObject([
        {
          type: 'CUSTOM',
          useDataSources: [
            { dataSourceId: 'dataSource_1-trees', checked: true },
            { dataSourceId: 'dataSource_1-group-roads', checked: false },
          ],
          collapseFilterExprs: false,
        },
      ]);
      expect(JSON.stringify(filter.useDataSources)).toContain('dataSource_1-group-roads');
      expect(JSON.stringify(filter.useDataSources)).not.toContain('checked');
      expect(messages(result)).not.toContain('Filter:');
    }
  });

  it('names the small settings that have no counterpart', async () => {
    const result = await convert(
      ['Filter', { zoomto: true, zoombackto: true, filters: [] }],
      ['Measurement', { measurement: { showLocation: true } }],
    );
    expect(messages(result)).toContain('no longer goes back to its first extent');
    expect(messages(result)).toContain('the Coordinates widget shows locations');
  });

  it('converts Elevation Profile and Suitability Modeler', async () => {
    const result = await convert(['ElevationProfile', {}], ['SuitabilityModeler', {}]);
    expect(find(result, 'elevation-profile')).toMatchObject({
      config: { useMapWidget: true, activeDataSource: 'dataSource_1' },
      useMapWidgetIds: ['widget_1'],
    });
    expect(find(result, 'suitability-modeler').useMapWidgetIds).toEqual(['widget_1']);
    expect(result.report.issues.filter(({ level }) => level === 'unsupported')).toEqual([]);
  });

  it('keeps the dates, interval and layers of a time slider', async () => {
    const end = (timeConfig: Json): Json => ({ timeConfig });
    const customTimeConfig = {
      startTime: end({ timeMode: 'time', time: 315529200000 }),
      endTime: end({
        timeMode: 'today',
        calender: { operator: '-', number: 2, unit: 'esriTimeUnitsWeeks' },
      }),
      interval: { number: 1, units: 'esriTimeUnitsYears' },
      displayAllData: true,
    };
    const customLayersConfig = [
      { id: 'roads', isTimeEnable: true },
      { id: 'trees', isTimeEnable: false },
    ];
    const own = { isHonorWebMap: false, customTimeConfig, customLayersConfig };
    const result = await convert(['TimeSlider', own]);
    expect(find(result, 'timeline').config).toMatchObject({
      honorTimeSettings: false,
      timeSettings: {
        layerList: [{ dataSourceId: 'dataSource_1-group-roads' }],
        startTime: { value: 315529200000 },
        endTime: { value: 'TODAY', offset: { val: -14, unit: 'day' } },
        timeDisplayStrategy: 'CUMULATIVE',
        stepLength: { val: 1, unit: 'year' },
      },
    });
    expect(messages(result)).not.toContain('Time');
    // Without its layers it would move all the others.
    const gone = await convert(['TimeSlider', { ...own, customLayersConfig: [{ id: 'gone' }] }]);
    expect(find(gone, 'timeline').config).toMatchObject({ honorTimeSettings: true, timeSettings: null });
    expect(messages(gone)).toContain('Its own dates and interval must be set again');
  });

  it('writes the name of a widget without HTML entities', async () => {
    const { config } = await convert(['Draw', {}, 'Parks &amp; <b>Trees</b>']);
    expect(Object.values(config.widgets).map(({ label }) => label)).toContain('Parks & Trees');
  });
});

describe('settings of the app', () => {
  const logoOf = async (app: Json) => {
    const { config } = await convertApp({ logo: 'https://example.com/logo.png', ...app });
    const logo = Object.values(config.widgets).find(({ label }) => label === 'Logo');
    return logo?.config.functionConfig as Json;
  };

  it('keeps the link and the text of the logo', async () => {
    const logo = await logoOf({ logoLink: 'https://example.com/town', logoAlt: 'Town seal' });
    expect(logo).toMatchObject({
      altText: 'Town seal',
      linkParam: { linkType: 'WEB_ADDRESS', openType: '_blank', value: 'https://example.com/town' },
    });
  });

  it('leaves out a logo link that leads nowhere', async () => {
    const logo = await logoOf({ logoLink: 'http://', logoAlt: 'http://' });
    expect(logo).toMatchObject({ altText: 'Town', linkParam: {} });
  });

  it('keeps the settings of the tools of the map', async () => {
    const result = await convert(
      ['Scalebar', { scalebar: { scalebarStyle: 'ruler', scalebarUnit: 'english', addSeparator: true } }],
      ['MyLocation', { locateButton: { scale: 5000, useTracking: true }, useCompass: true }],
      ['OverviewMap', { overviewMap: { visible: true, attachTo: 'top-right' } }],
    );
    expect(result.config.widgets.widget_1?.config.toolOptions).toEqual({
      ScaleBar: { style: 'ruler', unit: 'imperial', decimalPlace: 0, thousandSeparator: true },
      Locate: {
        scale: 5000,
        track: { locationOnlyStateEnabled: true, mapNorthUpStateEnabled: true, mapRotateStateEnabled: true },
      },
      OverviewMap: { position: 'top-right', initiallyExpand: true },
    });
    const usual = await convert(['Scalebar', {}], ['MyLocation', null], ['OverviewMap', {}]);
    expect(usual.config.widgets.widget_1?.config).not.toHaveProperty('toolOptions');
  });

  it('zooms to the features filtered only when the app did', async () => {
    const part = {
      fieldObj: { name: 'KIND' },
      operator: 'stringOperatorIs',
      valueObj: { type: 'value', value: 'A' },
    };
    const filters = [{ name: 'Kind', layerId: 'roads', filter: { logicalOperator: 'AND', parts: [part] } }];
    const { config } = await convert(['Filter', { filters, zoomto: true }]);
    expect(Object.values(config.messageConfigs)).toMatchObject([
      {
        messageType: 'DATA_SOURCE_FILTER_CHANGE',
        actions: [{ widgetId: 'widget_1', actionName: 'zoomToFeature', config: { useAnyTriggerData: true } }],
      },
    ]);
    const still = await convert(['Filter', { filters, zoomto: false }]);
    expect(Object.values(still.config.messageConfigs)).toEqual([]);
  });
});

describe('search', () => {
  const world = {
    type: 'locator',
    name: 'World',
    url: 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer',
  };

  it('keeps the country, the scale and the limits', async () => {
    const source = {
      ...world,
      placeholder: 'Address',
      countryCode: 'CAN',
      zoomScale: 2500,
      enableLocalSearch: true,
      localSearchMinScale: 300000,
      maxSuggestions: 10,
      maxResults: 3,
    };
    const { config } = find(await convert(['Search', { sources: [source] }]), 'search');
    expect(config).toMatchObject({ hint: 'Address', maxSuggestions: 10, resultMaxNumber: 3 });
    expect(config.datasourceConfig).toMatchObject([
      { countryCode: 'CAN', zoomScale: 2500, enableLocalSearch: true, minScale: 300000 },
    ]);
  });

  it('uses the default geocoder when it has no settings', async () => {
    const config = {
      sources: [{ ...world, zoomScale: null, countryCode: '' }],
      allPlaceholder: 'Find &amp; go',
    };
    expect(find(await convert(['Search', config]), 'search').config).toMatchObject({
      sourceType: 'MapCentric',
      hint: 'Find & go',
      maxSuggestions: 6,
      resultMaxNumber: 6,
    });
  });
});
