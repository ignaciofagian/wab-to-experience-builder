import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from '../arcgis/client.ts';
import { migrate, type MigrationResult } from '../migrate.ts';
import type { ExbWidget, Json, WebMapLayer } from '../types.ts';

const HOST = 'https://example.com/arcgis/rest/services/Votes/FeatureServer';
const AREAS = `${HOST}/1`;
const PLACES = `${HOST}/0`;
const string = (name: string): Json => ({ name, alias: name, type: 'esriFieldTypeString' });
const oid = { name: 'OBJECTID', type: 'esriFieldTypeOID' };
const relation = (relatedTableId: number, role: string, keyField: string): Json => ({
  id: 0,
  relatedTableId,
  cardinality: 'esriRelCardinalityOneToMany',
  role: `esriRelRole${role}`,
  keyField,
});
const services: Record<string, unknown> = {
  [AREAS]: {
    objectIdField: 'OBJECTID',
    fields: [oid, string('NAME'), string('PlaceId')],
    relationships: [relation(0, 'Destination', 'placeid')],
  },
  [PLACES]: {
    objectIdField: 'OBJECTID',
    fields: [oid, string('GlobalID'), string('Year'), { name: 'Votes', type: 'esriFieldTypeInteger' }],
    relationships: [relation(1, 'Origin', 'GlobalID')],
  },
};
const AREA_LAYER: WebMapLayer = { id: 'areas', title: 'Areas', url: AREAS };

const convert = (
  name: string,
  config: Json | null,
  options: { responses?: Record<string, unknown>; areas?: WebMapLayer; map?: Json } = {},
): Promise<MigrationResult> => {
  const responses = options.responses ?? services;
  const client: ArcGisClient = {
    getJson: async <T>(url: string): Promise<T> => {
      if (!(url in responses)) throw new Error(`No response for ${url}`);
      return responses[url] as T;
    },
    getText: async () => '',
  };
  return migrate(
    {
      source: 'https://www.arcgis.com/home/item.html?id=a',
      portalUrl: 'https://www.arcgis.com',
      appItemId: 'app1',
      app: {
        title: 'Town',
        map: { itemId: 'map1', ...options.map },
        widgetPool: {
          widgets: [{ name, label: 'Tool', uri: `widgets/${name}/Widget`, config: config ?? undefined }],
        },
      },
      webMap: {
        operationalLayers: [options.areas ?? AREA_LAYER, { id: 'places', title: 'Places', url: PLACES }],
      },
    },
    client,
  );
};

const find = ({ config }: MigrationResult, uri: string): ExbWidget | undefined =>
  Object.values(config.widgets).find((widget) => widget.uri.endsWith(`/${uri}/`));
const messages = ({ report }: MigrationResult): string =>
  report.issues.map(({ message }) => message).join('\n');
const selections = ({ config }: MigrationResult): Json[] =>
  Object.values(config.messageConfigs)
    .flatMap(({ widgetId, actions }) => (actions as Json[]).map((action) => ({ widgetId, ...action })))
    .filter((action: Json) => action.actionName === 'select data record action');

const lookup: Json = {
  precinctLayerInfo: {
    id: 'areas',
    url: AREAS,
    title: 'Areas',
    popupInfo: { title: '{NAME}', fieldInfos: [{ fieldName: 'NAME', visible: true }] },
  },
  pollingPlaceLayerInfo: { id: 'places', url: PLACES, title: 'Places', relationShipId: 0 },
  searchSourceSettings: { sources: [] },
};

describe('District Lookup', () => {
  it('shows the place related to the area found', async () => {
    const result = await convert('DistrictLookup', lookup);
    const nearMe = find(result, 'near-me');
    const details = find(result, 'feature-info');
    expect(details?.useDataSources?.[0]).toMatchObject({
      dataSourceId: 'dataSource_1-places-selection',
      dataViewId: 'selection',
    });
    expect(nearMe?.useDataSources?.[0]?.fields).toContain('PlaceId');
    expect(selections(result)).toMatchObject([
      {
        widgetId: nearMe?.id,
        config: {
          messageUseDataSource: { dataSourceId: 'dataSource_1-areas', fields: ['PlaceId'] },
          actionUseDataSource: { dataSourceId: 'dataSource_1-places', fields: ['GlobalID'] },
          fieldConditions: [{ messageField: 'PlaceId', actionField: 'GlobalID' }],
        },
      },
    ]);
  });

  it('is left out when its layers are not related', async () => {
    const responses = { ...services, [AREAS]: { ...(services[AREAS] as Json), relationships: [] } };
    const result = await convert('DistrictLookup', lookup, { responses });
    expect(find(result, 'near-me')).toBeUndefined();
    expect(selections(result)).toEqual([]);
    expect(messages(result)).toContain('no longer related');
  });

  it('leaves the relationship to the service when it cannot be read', async () => {
    const result = await convert('DistrictLookup', lookup, { responses: {} });
    expect(selections(result)).toMatchObject([{ config: { connectionType: 'USE_LAYERS_RELATIONSHIP' } }]);
  });
});

const charts = (settings: Json = {}): Json => ({
  charts: [
    {
      layerDetails: {
        polygonLayerInfo: { url: AREAS, title: 'Areas' },
        relatedLayerInfo: { url: PLACES, title: 'Places', relationShipId: 0 },
      },
      chartConfig: {
        sectionTitle: 'By year',
        chartTitle: 'Votes of {NAME}',
        chartType: 'BarChart',
        dataSeriesField: 'Votes',
        labelField: 'Year',
        chartColor: { colorType: 'SingleColor', colorInfo: '#123456' },
        ...settings,
      },
    },
  ],
});

describe('Related Table Charts', () => {
  it('draws the records related to the feature selected in the map', async () => {
    const result = await convert('RelatedTableCharts', charts());
    const chart = find(result, 'chart');
    expect(chart?.useDataSources?.[0]?.dataSourceId).toBe('dataSource_1-places-selection');
    expect(chart?.config.template).toBe('bar');
    expect(JSON.stringify(chart?.config)).toContain('#123456');
    expect(JSON.stringify(chart?.config)).not.toContain('{NAME}');
    expect(selections(result)).toMatchObject([{ widgetId: 'widget_1' }]);
    expect(messages(result)).not.toContain('Turn on the pop-ups');
  });

  it('says that a layer without pop-ups cannot be selected', async () => {
    const areas = { ...AREA_LAYER, disablePopup: true };
    expect(messages(await convert('RelatedTableCharts', charts(), { areas }))).toContain(
      'Turn on the pop-ups of the layer Areas',
    );
  });

  it('selects the records of every pair of layers', async () => {
    const [chart] = charts().charts as Json[];
    const back = {
      layerDetails: {
        polygonLayerInfo: { url: PLACES, title: 'Places' },
        relatedLayerInfo: { url: AREAS, title: 'Areas' },
      },
      chartConfig: { chartType: 'BarChart', dataSeriesField: 'OBJECTID', labelField: 'NAME' },
    };
    const result = await convert('RelatedTableCharts', { charts: [chart, back] });
    // Only the first entry of a widget and a message is read.
    expect(Object.values(result.config.messageConfigs)).toHaveLength(1);
    const actions = selections(result);
    expect(actions).toHaveLength(2);
    expect(new Set(actions.map((action) => (action as Json).actionId)).size).toBe(2);
  });

  it('draws one bar for each record without a field for the labels', async () => {
    const result = await convert('RelatedTableCharts', charts({ labelField: 'esriCTEmptyOption' }));
    const chart = JSON.stringify(find(result, 'chart')?.config);
    expect(chart).not.toContain('esriCTEmptyOption');
    expect(chart).toContain('OBJECTID');
  });

  it('names the search box and the titles it does not keep', async () => {
    const searchSourceSettings = { sources: [{ url: PLACES }] };
    const result = await convert('RelatedTableCharts', {
      ...charts({ labelYAxis: 'Year' }),
      searchSourceSettings,
    });
    expect(messages(result)).toContain('the titles of the category axes');
    expect(messages(result)).toContain('its search box');
  });

  it('names the charts it cannot draw', async () => {
    const result = await convert('RelatedTableCharts', charts({ chartType: 'PolarChart' }));
    expect(find(result, 'chart')).toBeUndefined();
    expect(messages(result)).toContain('Its kind of chart');
  });
});

describe('widgets of a few apps', () => {
  it('draws the lines and circles of Distance and Direction with their measurements', async () => {
    const hidden = { showTab: false };
    const result = await convert('DistanceAndDirection', {
      feedback: { lineSymbol: hidden, circleSymbol: { showTab: true }, ellipseSymbol: hidden },
    });
    expect(find(result, 'draw')?.config).toMatchObject({
      drawingTools: ['circle'],
      measurementsInfo: { enableMeasurements: true },
    });
    expect(messages(result)).toContain('range rings');
    expect(messages(result)).not.toContain('ellipses');
  });

  it('drops Distance and Direction when nothing of it can be drawn', async () => {
    const hidden = { showTab: false };
    const result = await convert('DistanceAndDirection', {
      feedback: { lineSymbol: hidden, circleSymbol: hidden },
    });
    expect(find(result, 'draw')).toBeUndefined();
  });

  it('keeps the locators of the old search', async () => {
    const url = 'https://example.com/arcgis/rest/services/Streets/GeocodeServer';
    const result = await convert('Geocoder', { geocoder: { geocoders: [{ url, name: 'Streets' }] } });
    expect(Object.values(result.config.utilities)).toMatchObject([{ type: 'GEOCODING', url }]);
  });

  it('loads and joins the points of Geo Lookup in two steps', async () => {
    const result = await convert('GeoLookup', { enrichLayers: [{ id: 'areas', label: 'Areas' }] });
    expect(find(result, 'add-data')).toBeDefined();
    expect(find(result, 'analysis')?.config.toolList).toMatchObject([{ toolName: 'JoinFeatures' }]);
    expect(messages(result)).toContain('Its areas were: Areas.');
  });

  it('keeps the areas and the country of Business Analyst', async () => {
    const result = await convert('BusinessAnalyst', {
      defaultCountryID: 'CA',
      ringDisabled: true,
      driveTimeDefaults: ['3', '6', '9'],
      driveTimeUnitDefault: 'Minutes',
      dropPinOption: false,
    });
    expect(find(result, 'ba-infographic')?.config).toMatchObject({
      sourceCountry: 'CA',
      workflowBuffer: 'drivetime',
      workflowAvailableBufferRings: false,
      workflowDrivetimeBuffer2: 6,
      workflowDrivetimeBufferUnit: 'minutes',
      drawPointEnabled: false,
      drawPolygonEnabled: true,
    });
  });

  it('drops Business Analyst when it only had classic reports', async () => {
    const result = await convert('BusinessAnalyst', { infographicsDisabled: true });
    expect(find(result, 'ba-infographic')).toBeUndefined();
  });
});

describe('web scenes', () => {
  const viewpoint = { rotation: 4, camera: { position: { x: 1, y: 2, z: 3 }, heading: 5, tilt: 6 } };
  const scene = { '3D': true, mapOptions: { initialState: { viewpoint } } };

  it('opens the scene where the app did', async () => {
    const { config } = await convert('Slides', null, { map: scene });
    expect(config.dataSources.dataSource_1?.type).toBe('WEB_SCENE');
    expect(config.widgets.widget_1?.config).toMatchObject({
      isUseCustomMapState: true,
      initialMapState: { viewPoint: viewpoint, viewType: '3d' },
    });
  });

  it('converts the widgets that only scenes had', async () => {
    expect(find(await convert('Slides', null, { map: scene }), 'bookmark')?.config.displayFromWeb).toBe(true);
    expect(find(await convert('Daylight', null, { map: scene }), '3d-toolbox')?.config.tools).toMatchObject([
      { id: 'daylight', enable: true },
      ...['weather', 'shadowcast', 'lineofsight', 'slice'].map((id) => ({ id, enable: false })),
    ]);
    expect(find(await convert('Measurement3D', null, { map: scene }), 'measurement')).toBeDefined();
    const { config } = await convert('Navigate', null, { map: scene });
    expect(config.widgets.widget_1?.config.toolConfig).toMatchObject({ canNavigation: true });
  });
});
