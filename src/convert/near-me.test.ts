import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from '../arcgis/client.ts';
import { migrate, type MigrationResult } from '../migrate.ts';
import type { ExbConfig, ExbWidget, Json } from '../types.ts';

const HOST = 'https://example.com/arcgis/rest/services';
const SCHOOLS = `${HOST}/Schools/FeatureServer/0`;
const LOTS = `${HOST}/Lots/FeatureServer/0`;
const fields = [
  { name: 'OBJECTID', type: 'esriFieldTypeOID' },
  { name: 'NAME', alias: 'Name', type: 'esriFieldTypeString' },
  { name: 'KIND', alias: 'Kind', type: 'esriFieldTypeString' },
  { name: 'PUPILS', alias: 'Pupils', type: 'esriFieldTypeInteger' },
];
const capabilities = 'Query,Create,Update,Delete,Editing';
const responses: Record<string, unknown> = {
  [SCHOOLS]: { objectIdField: 'OBJECTID', displayField: 'KIND', capabilities, fields },
  [LOTS]: { objectIdField: 'OBJECTID', displayField: 'KIND', capabilities, fields },
};
const client: ArcGisClient = {
  getJson: async <T>(url: string): Promise<T> => {
    if (!(url in responses)) throw new Error(`No response for ${url}`);
    return responses[url] as T;
  },
  getText: async () => '',
};

const convert = (name: string, config: Json, applicationProperties: Json = {}): Promise<MigrationResult> =>
  migrate(
    {
      source: 'https://www.arcgis.com/home/item.html?id=a',
      portalUrl: 'https://www.arcgis.com',
      appItemId: 'app1',
      app: {
        title: 'Town',
        map: { itemId: 'map1' },
        widgetPool: { widgets: [{ name, label: 'Around', uri: `widgets/${name}/Widget`, config }] },
      },
      webMap: {
        operationalLayers: [
          { id: 'schools', title: 'Schools', url: SCHOOLS },
          { id: 'lots', title: 'Lots', url: LOTS },
        ],
        applicationProperties,
      },
    },
    client,
  );

const byUri = (config: ExbConfig, uri: string): ExbWidget | undefined =>
  Object.values(config.widgets).find((widget) => widget.uri.endsWith(`/${uri}/`));

const messages = ({ report }: MigrationResult): string =>
  report.issues.map(({ message }) => message).join('\n');

/** Settings of the only Near Me of an app. */
function nearMe({ config }: MigrationResult) {
  const widget = byUri(config, 'near-me');
  if (!widget) throw new Error('No Near Me');
  type Info = { dataSource_1: { analysisSettings: Json; searchSettings: Json } };
  const { analysisSettings, searchSettings } = (widget.config.configInfo as Info).dataSource_1;
  return {
    widget,
    general: widget.config.generalSettings as Json,
    report: widget.config.pdfReportSettings as Json,
    settings: analysisSettings,
    search: searchSettings,
    analyses: (analysisSettings.layersInfo as Json[]).map((layer) => layer.analysisInfo as Json),
  };
}

const schools: Json = { id: 'schools', title: 'Schools', geometryType: 'esriGeometryPoint' };
const lots: Json = { id: 'lots', title: 'Lots', geometryType: 'esriGeometryPolygon' };

describe('Near Me', () => {
  it('takes the place from a search with the sources of the widget', async () => {
    const source = { type: 'locator', url: `${HOST}/Streets/GeocodeServer`, name: 'Streets' };
    const { config } = await convert('NearMe', {
      searchLayers: [schools],
      searchSourceSettings: { sources: [source] },
    });
    const search = byUri(config, 'search');
    const target = byUri(config, 'near-me');
    expect(JSON.stringify(search?.config)).toContain('Streets');
    const [output = ''] = search?.outputDataSources ?? [];
    expect(config.dataSources[output]).toMatchObject({ geometryType: 'esriGeometryPoint' });
    expect(Object.values(config.messageConfigs)).toMatchObject([
      {
        widgetId: search?.id,
        messageType: 'DATA_RECORDS_SELECTION_CHANGE',
        actions: [{ widgetId: target?.id, messageWidgetId: search?.id, actionName: 'locate' }],
      },
    ]);
  });

  it('does not leave the text searched as a filter of the layers', async () => {
    const { config } = await convert('NearMe', {
      searchLayers: [schools],
      searchSourceSettings: {
        sources: [
          { type: 'locator', url: `${HOST}/Streets/GeocodeServer`, name: 'Streets' },
          { type: 'query', layerId: 'schools', url: SCHOOLS, name: 'Schools', searchFields: ['NAME'] },
        ],
      },
    });
    const search = byUri(config, 'search')?.config;
    expect(search?.datasourceConfig).toHaveLength(2);
    expect(search?.enableFiltering).toBe(false);
  });

  it('keeps the fields, the title and the limits of the results', async () => {
    const popupInfo = {
      title: '<b>School: {name}</b> ({KIND})',
      fieldInfos: [
        { fieldName: 'NAME', visible: true },
        { fieldName: 'expression/expr0', visible: true },
        { fieldName: 'KIND', visible: false },
      ],
    };
    const result = nearMe(
      await convert('NearMe', {
        searchLayers: [{ ...schools, popupInfo }],
        maxResultCount: 5,
        selectedSearchLayerOnly: true,
        showAllLayers: true,
        editorDescription: '<p>Find a <b>school</b></p>',
        noFeatureFoundMessage: 'Nothing here',
      }),
    );
    expect(result.analyses[0]).toMatchObject({
      displayField: 'NAME',
      fieldsToExport: ['NAME', 'esriCTApproxDistance'],
    });
    expect(result.widget.useDataSources?.[0]?.fields).toEqual(['NAME']);
    expect(result.settings).toMatchObject({
      maxResultsForProximitySummary: true,
      proximitySummaryMaxResults: 5,
      onlyShowLayersResult: true,
      displayAllLayersResultOnMap: true,
    });
    expect(result.general).toMatchObject({
      promptTextMessage: 'Find a school',
      noResultsFoundText: 'Nothing here',
    });
  });

  it('names the results by a field of theirs before the number of the row', async () => {
    const known = responses[SCHOOLS];
    responses[SCHOOLS] = { objectIdField: 'OBJECTID', displayField: 'OBJECTID', capabilities, fields };
    const popupInfo = { title: 'School', fieldInfos: [{ fieldName: 'NAME', visible: true }] };
    const { analyses } = nearMe(await convert('NearMe', { searchLayers: [{ ...schools, popupInfo }] }));
    responses[SCHOOLS] = known;
    expect(analyses[0]).toMatchObject({ displayField: 'NAME' });
  });

  it('keeps the distance control of an app that did not draw the search area', async () => {
    const { search, general } = nearMe(
      await convert('NearMe', {
        searchLayers: [schools],
        bufferInfo: { isVisible: false },
        defaultBufferDistance: 2,
        bufferDistanceUnit: { value: 'yards' },
      }),
    );
    expect(search).toMatchObject({ showDistanceSettings: true, bufferDistance: 6, distanceUnits: 'feet' });
    expect(general.searchAreaSymbol).toMatchObject({ color: [0, 0, 0, 0], outline: { color: [0, 0, 0, 0] } });
  });

  it('finds the areas at the place itself without a distance', async () => {
    const { search, analyses } = nearMe(
      await convert('NearMe', {
        searchLayers: [lots],
        intersectSearchedLocation: true,
        defaultBufferDistance: 3,
      }),
    );
    expect(search).toMatchObject({ showDistanceSettings: false, bufferDistance: 0 });
    expect(analyses[0]).toMatchObject({ returnIntersectedPolygons: true, includeApproxDistance: false });
  });

  it('offers directions only in apps that had them', async () => {
    const config = { searchLayers: [schools], routeService: `${HOST}/Route/NAServer/Route` };
    const without = await convert('NearMe', { ...config, enableDirection: false });
    expect(byUri(without.config, 'directions')).toBeUndefined();
    expect(messages(without)).not.toContain('directions');

    const converted = await convert('NearMe', { ...config, enableDirection: true });
    expect(messages(converted)).toContain('Plan route');
    const { config: app } = converted;
    const directions = byUri(app, 'directions');
    // Only a button loads it: its service may ask to sign in.
    const layout = byUri(app, 'controller')?.layouts?.controller?.LARGE ?? '';
    const holders = Object.values(app.layouts).filter((one) =>
      Object.values(one.content ?? {}).some(({ widgetId }) => widgetId === directions?.id),
    );
    expect(holders).toEqual([app.layouts[layout]]);
    const { utilityId } = (directions?.config.routeConfig as { useUtility: { utilityId: string } })
      .useUtility;
    expect(app.utilities[utilityId]).toMatchObject({ type: 'ROUTING', url: config.routeService });
    expect((directions?.config.searchConfig as { dataConfig: Json[] }).dataConfig).toHaveLength(1);

    const routing = { viewing: { routing: { enabled: true } } };
    expect(byUri((await convert('NearMe', config, routing)).config, 'directions')).toBeDefined();
  });

  it('puts its filters in a tab', async () => {
    const parts = [
      {
        fieldObj: { name: 'KIND', type: 'esriFieldTypeString', shortType: 'string' },
        operator: 'stringOperatorIs',
        valueObj: { type: 'value', value: 'Public' },
        interactiveObj: { prompt: 'Kind' },
      },
    ];
    const filters = [
      { name: 'By kind', layerId: 'schools', url: SCHOOLS, filter: { logicalOperator: 'AND', parts } },
    ];
    const { config } = await convert('NearMe', { searchLayers: [schools], filterSettings: { filters } });
    expect(byUri(config, 'filter')?.config.filterItems).toHaveLength(1);
    expect(Object.values(config.views).map((view) => (view as Json).label)).toEqual(['Around', 'Filters']);
  });

  it('leaves out the layers that are not in the map', async () => {
    const other = { url: `${HOST}/Other/FeatureServer/3`, title: 'Other' };
    const result = await convert('NearMe', { searchLayers: [other, schools] });
    expect(nearMe(result).analyses).toHaveLength(1);
    expect(messages(result)).toContain('The layer Other is not in the web map');
    expect(JSON.stringify(result.config.dataSources)).not.toContain('Other');
  });

  it('survives settings of the wrong type', async () => {
    const wrong = {
      searchLayers: [schools, null, 'x'],
      searchSourceSettings: 3,
      filterSettings: [],
      symbols: 'x',
    };
    expect(nearMe(await convert('NearMe', wrong)).analyses).toHaveLength(1);
  });
});

describe('Screening', () => {
  const screening = (extra: Json = {}): Json => ({
    layers: [
      {
        ...lots,
        selectedFields: { NAME: { visible: true }, KIND: { visible: false }, PUPILS: { visible: true } },
        sortInfo: { sortingField: 'PUPILS', sortOrder: 'descending' },
      },
    ],
    defaultBufferDistance: 100,
    defaultBufferUnit: 'UNIT_FOOT',
    ...extra,
  });

  it('keeps the fields, the order and the measures inside the area', async () => {
    const { analyses, search } = nearMe(await convert('Screening', screening({ showPolygonTool: false })));
    expect(analyses[0]).toMatchObject({
      fieldsToExport: ['NAME', 'PUPILS', 'esriCTApproxDistance', 'esriCTClippedInfo'],
      sortFeaturesByDistance: false,
      sortFeatures: { sortFeaturesByField: 'PUPILS', sortFeaturesOrder: 'DESC' },
      clipFeatures: true,
    });
    expect(search).toMatchObject({
      bufferDistance: 100,
      distanceUnits: 'feet',
      sketchTools: { showPoint: true, showPolyline: true, showPolygon: false },
    });
  });

  it('keeps the title, logo, notes and print service of the report', async () => {
    const result = await convert(
      'Screening',
      screening({
        reportSettings: {
          reportTitle: 'Land report',
          logo: 'https://example.com/items/${itemId}/logo.png',
          footnote: '<i>Not a survey</i>',
          printTaskURL: 'https://example.com/print',
          columnTitleColor: '#ff0000',
        },
      }),
    );
    const { report, widget } = nearMe(result);
    expect(report).toMatchObject({
      title: 'Land report',
      logo: { url: 'https://example.com/items/app1/logo.png' },
      notes: 'Not a survey',
      useUtility: widget.useUtilities?.[0],
    });
    expect(messages(result)).toContain('the color of the report');
  });

  it('adds files in a tab when the app loaded shapefiles', async () => {
    expect(byUri((await convert('Screening', screening())).config, 'add-data')).toBeUndefined();
    const { config } = await convert('Screening', screening({ showShapefileWidget: true }));
    expect(byUri(config, 'add-data')).toBeDefined();
  });
});

describe('widgets that become Near Me', () => {
  it('keeps the totals and groups of Situation Awareness', async () => {
    const tab = (type: string, stats: Json): Json => ({
      type,
      layers: 'schools',
      label: type,
      advStat: { stats },
    });
    const { analyses } = nearMe(
      await convert('SituationAwareness', {
        tabs: [
          tab('summary', { sum: [{ expression: 'PUPILS', label: 'All pupils' }] }),
          tab('groupedSummary', { pre: [{ expression: 'KIND' }] }),
          tab('proximity', { outFields: [{ expression: 'NAME' }] }),
        ],
      }),
    );
    expect(analyses[0]?.summaryFields).toMatchObject([
      {
        fieldLabel: 'All pupils',
        summaryFieldInfo: { parts: [{ exp: 'SUM' }, {}, { jimuFieldName: 'PUPILS' }, {}] },
      },
    ]);
    expect(analyses[1]).toMatchObject({
      analysisType: 'proximity',
      groupFeaturesEnabled: true,
      groupFeatures: { groupFeaturesByField: 'KIND' },
    });
    expect(analyses[2]).toMatchObject({ displayField: 'NAME' });
  });

  it('converts Incident Analysis and names its weather', async () => {
    const result = await convert('IncidentAnalysis', {
      tabs: [
        { type: 'weather', label: 'Weather' },
        {
          type: 'summary',
          layers: 'schools',
          advConfig: { fields: [{ type: 'max', expression: 'PUPILS', label: 'Largest' }] },
        },
      ],
      bufferRange: { minimum: 0, maximum: 50 },
      distanceUnits: 'nauticalMiles',
    });
    expect(nearMe(result).analyses[0]?.summaryFields).toMatchObject([{ fieldLabel: 'Largest' }]);
    expect(nearMe(result).search.distanceUnits).toBe('nauticalMiles');
    expect(messages(result)).toContain('Its tabs Weather have no counterpart');
  });

  it('finds the addressees of Public Notification by the name of their layer', async () => {
    const result = await convert('PublicNotification', {
      searchSourceSettings: {
        search: { sources: [] },
        drawing: {
          tools: ['10010', 'POINT', 'LINE', 'POLYLINE', 'POLYGON', 'FREEHAND_POLYGON'],
          buffer: { bufferDistance: 300, bufferUnits: 'FEET' },
        },
      },
      addresseeSourceSettings: { sources: ['01', { name: 'Schools' }, { name: 'Lots' }] },
    });
    const { widget, search } = nearMe(result);
    expect(widget.useDataSources?.map(({ dataSourceId }) => dataSourceId)).toEqual(['dataSource_1-lots']);
    expect(search).toMatchObject({
      bufferDistance: 300,
      distanceUnits: 'feet',
      sketchTools: { showPoint: true, showPolyline: false, showPolygon: true },
    });
    expect(messages(result)).toContain('mailing labels');
  });

  it('says which hosted layers do not let their results be exported', async () => {
    const hosted = 'https://services1.arcgis.com/example/arcgis/rest/services/Lots/FeatureServer/0';
    const known = responses[SCHOOLS];
    responses[hosted] = { objectIdField: 'OBJECTID', capabilities: 'Query', fields };
    responses[SCHOOLS] = { objectIdField: 'OBJECTID', capabilities: 'Query', fields };
    const layers = [
      { id: 'schools', layerName: 'Schools' },
      { id: 'lots', url: hosted, layerName: 'Lots' },
    ];
    const result = messages(await convert('Screening', { layers }));
    const open = messages(await convert('Screening', { layers: layers.slice(0, 1) }));
    responses[SCHOOLS] = known;
    expect(result).toContain('hosted layers: Lots.');
    expect(open).not.toContain('hosted layers');
  });

  it('does not turn District Lookup into a search that loses its places', async () => {
    const result = await convert('DistrictLookup', { precinctLayerInfo: { id: 'lots' } });
    expect(byUri(result.config, 'near-me')).toBeUndefined();
    expect(messages(result)).toContain('not the place related to it');
  });
});
