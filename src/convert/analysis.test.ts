import { describe, expect, it } from 'vitest';
import { ArcGisRequestError, type ArcGisClient } from '../arcgis/client.ts';
import { migrate } from '../migrate.ts';
import type { ExbWidget, Json } from '../types.ts';

const TASK = 'https://example.com/arcgis/rest/services/Tools/GPServer/Find%20Parcels';

const answer =
  (task: Json | Error): ArcGisClient['getJson'] =>
  async <T>(url: string): Promise<T> => {
    if (url !== TASK || task instanceof Error)
      throw url === TASK ? task : new Error(`No response for ${url}`);
    return task as T;
  };

async function convert(name: string, config: Json, task: Json | Error = {}) {
  const client: ArcGisClient = { getJson: answer(task), getText: async () => '' };
  const widgets = [{ name, uri: `widgets/${name}/Widget`, label: 'My tool', config }];
  const input = {
    source: 'https://www.arcgis.com/home/item.html?id=a',
    portalUrl: 'https://www.arcgis.com',
    app: { title: 'Parcels', map: { itemId: 'map1' }, widgetPool: { widgets } },
    webMap: { operationalLayers: [] },
  };
  const { config: app, report } = await migrate(input, client);
  const widget: ExbWidget | undefined = Object.values(app.widgets).find(
    ({ uri }) => uri === 'widgets/arcgis/analysis/',
  );
  const tools = (widget?.config.toolList ?? []) as Array<Json & { config: Record<string, Json> }>;
  const messages = (level: string): string[] =>
    report.issues.filter((issue) => issue.level === level).map(({ message }) => message);
  return { app, widget, tools, messages };
}

const features = (geometryType: string): Json => ({ geometryType, fields: [], features: [] });
const input = (name: string, dataType: string, extra: Json = {}): Json => ({
  name,
  dataType,
  label: name,
  visible: true,
  required: true,
  ...extra,
});
const symbol = { type: 'esriSFS', color: [1, 2, 3, 255] };
const layer = (name: string, extra: Json = {}): Json => ({
  name,
  dataType: 'GPFeatureRecordSetLayer',
  label: name,
  visible: true,
  defaultValue: features('esriGeometryPolygon'),
  renderer: { type: 'simple', symbol },
  ...extra,
});
const geoprocessing = (extra: Json = {}): Json => ({
  name: 'FindParcels',
  displayName: 'Find Parcels',
  helpUrl: 'https://example.com/help.htm',
  taskUrl: TASK.replace('%20', ' '),
  isSynchronous: false,
  serverInfo: { hasResultMapServer: false, resultMapServerName: '' },
  useResultMapServer: false,
  showExportButton: true,
  inputParams: [],
  outputParams: [],
  layerOrder: [],
  ...extra,
});

describe('Geoprocessing', () => {
  const parametersOf = (tools: Awaited<ReturnType<typeof convert>>['tools']): Json[] =>
    tools[0]?.config.toolInfo?.parameters as Json[];

  it('registers the task as a service and describes it to the widget', async () => {
    const { app, widget, tools, messages } = await convert('Geoprocessing', geoprocessing());
    expect(app.utilities).toEqual({
      utility_1: { id: 'utility_1', type: 'GPTask', label: 'Find Parcels', url: TASK, source: 'custom' },
    });
    expect(widget?.useUtilities).toEqual([{ utilityId: 'utility_1' }]);
    expect(widget?.useMapWidgetIds).toEqual(['widget_1']);
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({
      type: 'custom',
      toolName: 'FindParcels',
      analysisEngine: 'standard',
      config: {
        toolInfo: { displayName: 'Find Parcels', executionType: 'esriExecutionTypeAsynchronous' },
        utility: { utilityId: 'utility_1' },
        toolUrl: TASK,
        option: { showHelpLink: true, link: 'https://example.com/help.htm', toolDisplayName: 'My tool' },
      },
    });
    expect([...messages('warning'), ...messages('unsupported')]).toEqual([]);
  });

  it('keeps the labels, default values, choices and hidden parameters of the author', async () => {
    const inputParams = [
      input('County', 'GPString', {
        label: 'Your<br>county',
        description: 'Name of the county.',
        tooltip: 'Pick one',
        defaultValue: 'North',
        choiceList: ['North', 'South'],
      }),
      input('Folder', 'GPString', { visible: false, defaultValue: 'C:/data' }),
      input('Distance', 'GPLinearUnit', {
        required: false,
        defaultValue: { distance: 2, units: 'esriMiles' },
      }),
      input('Elevation', 'GPRasterDataLayer', {
        defaultValue: 'url:https://example.com/Dem/ImageServer,format:FGDBR',
      }),
      input('Table', 'GPDataFile', { defaultValue: 'itemID:' }),
    ];
    const { tools } = await convert('Geoprocessing', geoprocessing({ inputParams }));
    const [county, folder, distance, elevation, table] = parametersOf(tools);
    expect(county).toEqual({
      name: 'County',
      dataType: 'GPString',
      displayName: 'Your county',
      description: 'Pick one - Name of the county.',
      direction: 'esriGPParameterDirectionInput',
      defaultValue: 'North',
      parameterType: 'esriGPParameterTypeRequired',
      category: '',
      choiceList: ['North', 'South'],
    });
    expect(folder).toMatchObject({ invisible: true, defaultValue: 'C:/data' });
    expect(distance).toMatchObject({
      parameterType: 'esriGPParameterTypeOptional',
      defaultValue: { distance: 2, units: 'esriMiles' },
    });
    expect(elevation?.defaultValue).toEqual({ url: 'https://example.com/Dem/ImageServer', format: 'FGDBR' });
    expect(table?.defaultValue).toBeNull();
  });

  it('lets the reader draw or choose a layer, as each input did', async () => {
    const inputParams = [
      input('Drawn', 'GPFeatureRecordSetLayer', { featureSetMode: 'draw' }),
      input('Chosen', 'GPFeatureRecordSetLayer', { featureSetMode: 'layers', useFeatureCollection: true }),
      input('Uploaded', 'GPFeatureRecordSetLayer', { featureSetMode: 'file' }),
    ];
    const { tools, messages } = await convert('Geoprocessing', geoprocessing({ inputParams }));
    const [drawn, chosen, uploaded] = parametersOf(tools);
    expect(drawn).toMatchObject({ enableSketch: true, hideBrowseButton: true });
    expect(chosen).toMatchObject({ enableSketch: false, useFeatureCollection: true });
    expect(uploaded).toMatchObject({ enableSketch: true });
    expect(messages('warning')).toEqual([expect.stringMatching(/instead of giving a file.*: "Uploaded"\.$/)]);
  });

  it('adds the results to the map in their order, with their symbol', async () => {
    const outputParams = [
      layer('Points'),
      { name: 'Report', dataType: 'GPDataFile', label: 'Report', visible: true },
      layer('Area', { layerInvisible: true, renderer: null }),
      layer('Unused', { ignore: true }),
    ];
    const { tools } = await convert(
      'Geoprocessing',
      geoprocessing({ outputParams, layerOrder: ['Points', 'Area'], showExportButton: false }),
    );
    // Each result goes over the last one, so the first of the original order is added at the end.
    expect(parametersOf(tools).map(({ name }) => name)).toEqual(['Area', 'Report', 'Points', 'Unused']);
    expect(tools[0]?.config.output).toMatchObject({
      ignored: { Unused: true },
      allowExport: { Points: false, Area: false },
      addResultLayersToMapAuto: { Points: true, Area: false },
      symbol: { Points: symbol },
    });
  });

  it('names what the results lose', async () => {
    const outputParams = [
      layer('Zones', { renderer: { type: 'uniqueValue' } }),
      layer('Roads', { popup: { enablePopup: true, title: '', fields: [{ name: 'ID', visible: false }] } }),
    ];
    const { messages } = await convert('Geoprocessing', geoprocessing({ outputParams }));
    expect(messages('warning')).toEqual([
      expect.stringMatching(/lose their colors by value.*: "Zones"\.$/),
      expect.stringMatching(/pop-ups of these results are lost: "Roads"\.$/),
    ]);
  });

  it('shows the results as a map service only when the app did', async () => {
    const serverInfo = { hasResultMapServer: true, resultMapServerName: 'Tools' };
    const outputParams = [layer('Zones')];
    const shown = await convert(
      'Geoprocessing',
      geoprocessing({ serverInfo, outputParams, useResultMapServer: true }),
    );
    expect(parametersOf(shown.tools).at(-1)).toMatchObject({ name: 'Tools', dataType: 'MapServiceLayer' });
    expect(shown.tools[0]?.config.output).toMatchObject({ addResultLayersToMapAuto: { Tools: true } });
    expect(shown.tools[0]?.config.output).not.toHaveProperty('ignoreResultMapServer');
    const ignored = await convert('Geoprocessing', geoprocessing({ serverInfo, outputParams }));
    expect(ignored.tools[0]?.config.output).toMatchObject({
      ignoreResultMapServer: true,
      addResultLayersToMapAuto: { Zones: true },
    });
  });

  it('drops a tool whose task is gone, and warns when its service cannot be read or has changed', async () => {
    const config = geoprocessing({ inputParams: [input('County', 'GPString')] });
    const gone = await convert('Geoprocessing', config, new ArcGisRequestError('Invalid URL', TASK, 400));
    expect(gone.widget).toBeUndefined();
    expect(gone.app.utilities).toEqual({});
    expect(gone.messages('unsupported')).toEqual([expect.stringContaining('no longer exists')]);
    const closed = await convert(
      'Geoprocessing',
      config,
      new ArcGisRequestError('Token Required', TASK, 499),
    );
    expect(closed.widget).toBeDefined();
    expect(closed.messages('warning')).toEqual([expect.stringContaining('is not public')]);
    const changed = await convert('Geoprocessing', config, { parameters: [input('State', 'GPString')] });
    expect(changed.messages('warning')).toEqual([expect.stringContaining('no longer has these parameters')]);
  });

  it('drops a tool that asks for something without a control, and hides it when it is optional', async () => {
    const needed = geoprocessing({ inputParams: [input('Query', 'GPSQLExpression')] });
    expect((await convert('Geoprocessing', needed)).widget).toBeUndefined();
    const optional = geoprocessing({ inputParams: [input('Query', 'GPSQLExpression', { required: false })] });
    const { tools, messages } = await convert('Geoprocessing', optional);
    expect(parametersOf(tools)[0]).toMatchObject({ invisible: true });
    expect(messages('warning')).toEqual([expect.stringMatching(/default value now.*"Query"\.$/)]);
  });

  it('survives settings that are missing or malformed', async () => {
    for (const config of [{}, { taskUrl: 3 }, { taskUrl: TASK }]) {
      const { widget, messages } = await convert('Geoprocessing', config);
      expect(widget).toBeUndefined();
      expect(messages('unsupported')).toEqual([expect.stringMatching(/the widget was dropped\.$/)]);
    }
    const broken = { taskUrl: TASK, inputParams: [null, { name: 'A' }], outputParams: 'x', serverInfo: 1 };
    expect((await convert('Geoprocessing', broken)).widget).toBeDefined();
  });
});

describe('Analysis', () => {
  it('keeps the list of tools and names those without a counterpart', async () => {
    const analysisTools = [
      { name: 'FindHotSpots', toolLabel: 'Find Hot Spots', allowToExport: true },
      { name: 'DeriveNewLocations', toolLabel: 'Derive New Locations' },
      { name: 'CreateBuffers', toolLabel: 'Step 2: Buffers', showCredits: false, allowToExport: false },
      { name: 'GeocodeLocationsFromTable' },
    ];
    const { tools, widget, messages } = await convert('Analysis', { analysisTools });
    expect(tools.map(({ type, toolName, analysisEngine }) => [type, toolName, analysisEngine])).toEqual([
      ['standard', 'FindHotSpots', 'standard'],
      ['standard', 'CreateBuffers', 'standard'],
      ['standard', 'BatchGeocode', 'standard'],
    ]);
    expect(new Set(tools.map(({ id }) => id)).size).toBe(3);
    expect(tools.map(({ config }) => config.output)).toEqual([
      { addResultLayersToMapAuto: true, allowExportResults: true },
      { addResultLayersToMapAuto: true, allowExportResults: false },
      { addResultLayersToMapAuto: true, allowExportResults: false },
    ]);
    expect(widget?.useMapWidgetIds).toEqual(['widget_1']);
    expect(messages('unsupported')).toEqual(['Tools without a counterpart: Derive New Locations.']);
    expect(messages('warning')).toEqual([
      'Its tools have their standard names, instead of: "Step 2: Buffers".',
      'Some of its tools hid these options, which cannot be hidden now: credits.',
    ]);
    expect(messages('info')).toEqual([expect.stringContaining('signed in')]);
  });

  it('is dropped when none of its tools can be converted', async () => {
    const { widget, messages } = await convert('Analysis', { analysisTools: [null, { name: 'Unknown' }] });
    expect(widget).toBeUndefined();
    expect(messages('unsupported')).toHaveLength(2);
  });
});
