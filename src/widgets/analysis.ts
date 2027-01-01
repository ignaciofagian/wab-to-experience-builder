import type { Json } from '../types.ts';
import { list, obj, plainText, text, useMap, type WidgetConverter } from '../convert/helpers.ts';

/** Tools of the Analysis widget with the same name in both products. */
const TOOLS = new Set([
  'AggregatePoints',
  'CalculateDensity',
  'ChooseBestFacilities',
  'ConnectOriginsToDestinations',
  'CreateBuffers',
  'CreateDriveTimeAreas',
  'CreateViewshed',
  'CreateWatersheds',
  'DissolveBoundaries',
  'EnrichLayer',
  'ExtractData',
  'FindCentroids',
  'FindExistingLocations',
  'FindHotSpots',
  'FindNearest',
  'FindOutliers',
  'FindPointClusters',
  'FindSimilarLocations',
  'InterpolatePoints',
  'JoinFeatures',
  'MergeLayers',
  'OverlayLayers',
  'PlanRoutes',
  'SummarizeCenterAndDispersion',
  'SummarizeNearby',
  'SummarizeWithin',
  'TraceDownstream',
]);
const RENAMED: Record<string, string> = { GeocodeLocationsFromTable: 'BatchGeocode' };

const letters = (value: string): string => value.replace(/[^a-z]/gi, '').toLowerCase();

export const analysis: WidgetConverter = (config, label, { app }) => {
  const id = app.nextId('widget');
  const tools: Json[] = [];
  const lost: string[] = [];
  const renamed: string[] = [];
  const shown = new Set<string>();
  for (const tool of list(config.analysisTools)) {
    const name = text(tool.name);
    if (!name) continue;
    const title = text(tool.toolLabel);
    const toolName = RENAMED[name] ?? (TOOLS.has(name) ? name : undefined);
    if (!toolName) {
      lost.push(title ?? name);
      continue;
    }
    if (title && letters(title) !== letters(name)) renamed.push(title);
    if (tool.showHelp === false) shown.add('help');
    if (tool.showCredits === false) shown.add('credits');
    if (tool.showChooseExtent === false) shown.add('extent');
    if (tool.showReadyToUseLayers === false) shown.add('layers of the Living Atlas');
    tools.push({
      id: `${id}_tool_${tools.length + 1}`,
      type: 'standard',
      toolName,
      analysisEngine: 'standard',
      config: {
        input: {},
        output: { addResultLayersToMapAuto: true, allowExportResults: tool.allowToExport === true },
        option: {},
      },
    });
  }
  if (lost.length > 0)
    app.report.unsupported('widget', label, `Tools without a counterpart: ${lost.join(', ')}.`);
  if (tools.length === 0) {
    app.report.unsupported('widget', label, 'It has no tool to convert; the widget was dropped.');
    return undefined;
  }
  if (renamed.length > 0)
    app.report.warn(
      'widget',
      label,
      `Its tools have their standard names, instead of: ${renamed.map((title) => `"${title}"`).join(', ')}.`,
    );
  if (shown.size > 0)
    app.report.warn(
      'widget',
      label,
      `Some of its tools hid these options, which cannot be hidden now: ${[...shown].join(', ')}.`,
    );
  app.report.info(
    'widget',
    label,
    'As before, its tools need a reader signed in with permission to run analyses.',
  );
  return app.addWidget(
    { uri: 'widgets/arcgis/analysis/', label, config: { toolList: tools }, ...useMap },
    id,
  );
};

const FEATURES = 'GPFeatureRecordSetLayer';
const TABLE = 'GPRecordSet';
const MAP_SERVICE = 'MapServiceLayer';

/** Types of input the widget has a control for; lists of them are `GPMultiValue:<type>`. */
const INPUT_TYPES = new Set([
  'GPString',
  'GPBoolean',
  'GPDouble',
  'GPLong',
  'GPDate',
  'GPLinearUnit',
  'GPArealUnit',
  'GPTimeUnit',
  FEATURES,
  TABLE,
  'GPRasterDataLayer',
  'GPDataFile',
  'GPValueTable',
  'GPComposite',
  'Field',
]);

const quoted = (parameters: readonly Json[]): string =>
  parameters.map((parameter) => `"${labelOf(parameter)}"`).join(', ');

const labelOf = (parameter: Json): string => plainText(text(parameter.label)) || String(parameter.name);

/** The help of a parameter: what the author wrote in its tooltip, if anything, and what the task says. */
function helpOf(parameter: Json): string {
  const description = plainText(text(parameter.description));
  const tooltip = plainText(text(parameter.tooltip));
  if ([labelOf(parameter), parameter.name].includes(tooltip) || description.includes(tooltip))
    return description;
  return [tooltip, description].filter(Boolean).join(' - ');
}

/** Files were saved as `url:<address>,format:<format>`, or as `itemID:` when the reader uploaded them. */
function defaultOf({ dataType, defaultValue }: Json): unknown {
  if (typeof defaultValue !== 'string' || !/^GP(DataFile|RasterDataLayer)$/.test(String(dataType)))
    return defaultValue ?? null;
  const url = /(?:^|,)url:([^,]+)/.exec(defaultValue)?.[1];
  const format = /(?:^|,)format:([^,]+)/.exec(defaultValue)?.[1];
  return url ? { url, ...(format ? { format } : {}) } : null;
}

/** What the service says about a parameter, with the name and the default value of the author. */
function parameterOf(parameter: Json, direction: 'Input' | 'Output'): Json {
  const { name, dataType, choiceList, filter, dependency, parameterInfos } = parameter;
  const type = direction === 'Output' ? 'Derived' : parameter.required === false ? 'Optional' : 'Required';
  return {
    name,
    dataType,
    displayName: labelOf(parameter),
    description: helpOf(parameter),
    direction: `esriGPParameterDirection${direction}`,
    defaultValue: defaultOf(parameter),
    parameterType: `esriGPParameterType${type}`,
    category: text(parameter.category) ?? '',
    ...Object.fromEntries(
      Object.entries({ choiceList, filter, dependency, parameterInfos }).filter(([, value]) => value),
    ),
  };
}

/** How the reader gives each kind of layer: drawn, or chosen among those of the map. */
function inputOf(parameter: Json): Json {
  const converted = parameterOf(parameter, 'Input');
  if (parameter.visible === false) converted.invisible = true;
  const type = String(parameter.dataType).replace('GPMultiValue:', '');
  if (type !== FEATURES && type !== TABLE) return converted;
  const fromMap = isFromMap(parameter);
  return {
    ...converted,
    selectFromMapLayer: true,
    hideBrowseButton: true,
    ...(type === FEATURES ? { enableSketch: !fromMap } : {}),
    ...(parameter.useFeatureCollection === true ? { useFeatureCollection: true } : {}),
  };
}

const modeOf = (parameter: Json): unknown => parameter.featureSetMode ?? parameter.recordSetMode;
const isFromMap = (parameter: Json): boolean => ['layers', 'table'].includes(String(modeOf(parameter)));

/** Results are added to the map in order, each one over the last: the first of the original order goes last. */
function sortResults(outputs: readonly Json[], order: unknown): Json[] {
  const names = Array.isArray(order) ? order : [];
  const isLayer = ({ dataType, name }: Json): boolean => dataType === FEATURES && names.includes(name);
  const layers = outputs
    .filter(isLayer)
    .sort((one, other) => names.indexOf(other.name) - names.indexOf(one.name));
  return outputs.map((output) => (isLayer(output) ? (layers.shift() ?? output) : output));
}

const hasOwnPopup = ({ popup }: Json): boolean => {
  const { enablePopup, title, fields } = obj(popup);
  return (
    enablePopup === false || Boolean(text(title)) || list(fields).some((field) => field.visible === false)
  );
};

const named = (value: unknown): Json[] =>
  list(value).filter((parameter) => text(parameter.name) && text(parameter.dataType));

export const geoprocessing: WidgetConverter = async (config, label, { app }) => {
  const url = text(config.taskUrl)?.trim().replace(/\/+$/, '').replaceAll(' ', '%20');
  const drop = (reason: string): undefined => {
    app.report.unsupported('widget', label, `${reason}; the widget was dropped.`);
    return undefined;
  };
  if (!url) return drop('It has no geoprocessing task');
  const inputs = named(config.inputParams);
  const outputs = named(config.outputParams);
  // A task may ask for nothing, but its settings say so.
  if (!Array.isArray(config.inputParams)) return drop('Its settings do not describe its task');
  const unknown = inputs.filter(
    ({ dataType }) => !INPUT_TYPES.has(String(dataType).replace(/^GPMultiValue:/, '')),
  );
  const blocking = unknown.filter(({ visible, required }) => visible !== false && required !== false);
  if (blocking.length > 0)
    return drop(`It asks for data of a kind without a counterpart: ${quoted(blocking)}`);

  const task = await app.geoprocessingTask(url);
  if (task === 'gone') return drop(`Its geoprocessing task no longer exists (${url})`);
  if (!task)
    app.report.warn(
      'widget',
      label,
      `Its geoprocessing service did not answer, or is not public: check that it still works (${url}).`,
    );
  const current = named(task?.parameters).map(({ name }) => name);
  const missing = inputs.filter(({ name }) => current.length > 0 && !current.includes(name));
  if (missing.length > 0)
    app.report.warn(
      'widget',
      label,
      `Its geoprocessing task has changed and no longer has these parameters: ${quoted(missing)}.`,
    );

  const server = obj(config.serverInfo);
  const usesMapService = config.useResultMapServer === true;
  const results = sortResults(outputs, config.layerOrder).filter(
    ({ dataType }) => dataType !== MAP_SERVICE || usesMapService,
  );
  const mapService = text(server.resultMapServerName);
  if (usesMapService && mapService && !results.some(({ dataType }) => dataType === MAP_SERVICE))
    results.push({ name: mapService, label: mapService, dataType: MAP_SERVICE });

  const isIgnored = (output: Json): boolean => output.ignore === true || output.visible === false;
  const kept = results.filter((output) => !isIgnored(output));
  const isDrawn = ({ dataType }: Json): boolean => dataType === (usesMapService ? MAP_SERVICE : FEATURES);
  const drawn = kept.filter(isDrawn);
  const symbols = drawn.flatMap(({ name, renderer }) => {
    const { type, symbol } = obj(renderer);
    return type === 'simple' && symbol ? [[String(name), symbol]] : [];
  });
  const exportable = kept.filter(({ dataType }) => dataType === FEATURES || dataType === TABLE);

  const drawnByHand = inputs.filter(
    (input) =>
      input.visible !== false && modeOf(input) !== undefined && modeOf(input) !== 'draw' && !isFromMap(input),
  );
  if (drawnByHand.length > 0)
    app.report.warn(
      'widget',
      label,
      `Now the reader draws these or chooses a layer of the map, instead of giving a file or an address: ${quoted(drawnByHand)}.`,
    );
  const asked = unknown.filter(({ visible }) => visible !== false);
  if (asked.length > 0)
    app.report.warn(
      'widget',
      label,
      `These parameters always use their default value now, for lack of a control for them: ${quoted(asked)}.`,
    );
  const layers = drawn.filter(({ dataType }) => dataType === FEATURES);
  const classified = layers.filter(
    ({ renderer }) => !['undefined', 'simple'].includes(String(obj(renderer).type)),
  );
  if (classified.length > 0)
    app.report.warn(
      'widget',
      label,
      `These results lose their colors by value, as they can only have one symbol: ${quoted(classified)}.`,
    );
  const popups = layers.filter(hasOwnPopup);
  if (popups.length > 0)
    app.report.warn(
      'widget',
      label,
      `The settings of the pop-ups of these results are lost: ${quoted(popups)}.`,
    );

  const utilityId = app.addUtility('GPTask', url, text(config.displayName) ?? label);
  const id = app.nextId('widget');
  const name = text(config.name) ?? 'Task';
  const link = text(config.helpUrl) ?? '';
  return app.addWidget(
    {
      uri: 'widgets/arcgis/analysis/',
      label,
      config: {
        toolList: [
          {
            id: `${id}_tool_1`,
            type: 'custom',
            toolName: name,
            analysisEngine: 'standard',
            config: {
              // The widget draws its form from this copy of the description of the task.
              toolInfo: {
                name,
                displayName: text(config.displayName) ?? label,
                description: text(config.description) ?? '',
                category: text(config.category) ?? '',
                helpUrl: link,
                executionType: `esriExecutionType${config.isSynchronous === true ? 'Synchronous' : 'Asynchronous'}`,
                parameters: [
                  ...inputs.map((input) =>
                    inputOf(unknown.includes(input) ? { ...input, visible: false } : input),
                  ),
                  ...results.map((output) =>
                    output.dataType === MAP_SERVICE
                      ? { ...parameterOf(output, 'Output'), parameterType: 'esriGPParameterTypeOptional' }
                      : parameterOf(output, 'Output'),
                  ),
                ],
              },
              utility: { utilityId },
              toolUrl: url,
              output: {
                ignored: Object.fromEntries(results.filter(isIgnored).map((output) => [output.name, true])),
                allowExport:
                  config.showExportButton === true
                    ? {}
                    : Object.fromEntries(exportable.map((output) => [output.name, false])),
                decimalPlace: {},
                dateFormat: {},
                timeFormat: {},
                // Layers that were added turned off are left for the reader to add.
                addResultLayersToMapAuto: Object.fromEntries(
                  drawn.map((output) => [output.name, output.layerInvisible !== true]),
                ),
                ...(symbols.length > 0 ? { symbol: Object.fromEntries(symbols) } : {}),
                ...(server.hasResultMapServer === true && !usesMapService
                  ? { ignoreResultMapServer: true }
                  : {}),
              },
              option: { showHelpLink: link !== '', link, toolDisplayName: label },
            },
          },
        ],
      },
      useUtilities: [{ utilityId }],
      ...useMap,
    },
    id,
  );
};
