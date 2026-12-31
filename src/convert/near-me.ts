import type { DataSourceRef, Json } from '../types.ts';
import type { AppBuilder } from './app-builder.ts';
import { addController, fill, place } from './arrangement.ts';
import { findLayer, hexColor, tabbed, type Layer } from './data-widgets.ts';
import { directions } from './directions.ts';
import { list, obj, text, texts, useMap, type WidgetContext, type WidgetConverter } from './helpers.ts';
import { plainText } from './html.ts';
import { convertSearch } from './search.ts';

/** Widgets that look for what there is around a place, all of them turned into Near Me. */

/** Near Me fails to open without the style of each of its texts. */
const TEXT_STYLE = {
  fontFamily: 'Avenir Next',
  fontBold: false,
  fontItalic: false,
  fontUnderline: false,
  fontStrike: false,
  fontColor: 'var(--sys-color-surface-paper-text)',
  fontSize: '13px',
};

const AREA_SYMBOL = {
  type: 'esriSFS',
  style: 'esriSFSSolid',
  color: [21, 99, 184, 38],
  outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [21, 99, 184, 255], width: 2 },
};

interface Analysis {
  type: 'proximity' | 'closest' | 'summary';
  id?: string;
  url?: string;
  label?: string;
  displayField?: string;
  /** Fields of the results; without them, all are exported. */
  fields?: string[];
  sortBy?: { field: string; descending: boolean };
  groupBy?: string;
  statistics?: Array<{ function: string; field: string; label?: string }>;
  /** Finds the polygons at the place itself, whatever the distance is. */
  intersects?: boolean;
  /** Measures the part of each feature inside the search area. */
  clips?: boolean;
}

/** What each widget asks of Near Me; what is missing keeps the usual value. */
interface Setup {
  analyses: Analysis[];
  /** Address search of the place, with the settings of the Search widget. */
  search?: Json;
  heading?: string;
  prompt?: string;
  noResults?: string;
  highlight?: string;
  areaSymbol?: Json;
  distance: unknown;
  unit: unknown;
  showDistance?: boolean;
  tools?: { point: boolean; line: boolean; polygon: boolean };
  /** The map answers to clicks since the widget opens. */
  clicks?: boolean;
  /** What to do with layers that are turned off; without it, they give no results. */
  hiddenLayers?: 'analyze' | 'show';
  onlyResults?: boolean;
  proximity?: boolean;
  maximum?: number;
  report?: { title?: string; logo?: string; notes?: string; printUrl?: string };
  directions?: { routeUrl?: string };
  filters?: Json;
  /** Label of the tab where the reader adds a file to use as the place. */
  upload?: string;
  /** What has no counterpart. */
  lost: string[];
}

const OPERATIONS: Record<string, string> = {
  sum: 'SUM',
  avg: 'AVERAGE',
  average: 'AVERAGE',
  min: 'MIN',
  max: 'MAX',
};

/** Unit and distance in the terms of Near Me, which has no yards. */
function distanceOf(value: unknown, unit: unknown): { bufferDistance: number; distanceUnits: string } {
  const number = value === null || value === '' ? NaN : Number(value ?? 1);
  const distance = Number.isFinite(number) && number >= 0 ? number : 1;
  const name = String(unit ?? '').toLowerCase();
  if (name.includes('yard')) return { bufferDistance: distance * 3, distanceUnits: 'feet' };
  const [, distanceUnits = 'miles'] =
    [
      ['nautical', 'nauticalMiles'],
      ['kilomet', 'kilometers'],
      ['meter', 'meters'],
      ['feet', 'feet'],
      ['foot', 'feet'],
    ].find(([part = '']) => name.includes(part)) ?? [];
  return { bufferDistance: distance, distanceUnits };
}

const fieldNames = (fields: unknown, key = 'expression'): string[] =>
  list(fields).flatMap((field) => text(field[key]) ?? []);

/** First field of a title: the rows of Near Me show only one. */
const titleField = (title: unknown): string | undefined =>
  /\{([^{}/]+)\}/.exec(plainText(text(title)))?.[1]?.trim();

function transparent(symbol: Json): Json {
  const outline = obj(symbol.outline);
  return { ...symbol, color: [0, 0, 0, 0], outline: { ...outline, color: [0, 0, 0, 0] } };
}

function nearMeSetup(config: Json, app: AppBuilder): Setup {
  const layers = list(config.searchLayers);
  const isPolygon = (layer: Json): boolean => layer.geometryType === 'esriGeometryPolygon';
  const atPlace = config.intersectSearchedLocation === true;
  const onlyAtPlace = atPlace && layers.every(isPolygon);
  const maximum = Number(config.maxResultCount);
  const symbol = obj(obj(config.symbols).bufferSymbol);
  const area = symbol.type ? symbol : AREA_SYMBOL;
  const filters = list(obj(config.filterSettings).filters);
  const drawn = layers.filter((layer) => Object.keys(obj(layer.attributeSymbology)).length > 0);
  // Older apps followed what the web map says about directions.
  const routes = (config.enableDirection as unknown) ?? app.routing;
  const limit = Number(config.maxBufferDistance);
  return {
    analyses: layers.map((layer) => {
      const popup = obj(layer.popupInfo);
      const shown = list(popup.fieldInfos).filter(({ visible }) => visible === true);
      return {
        type: 'proximity',
        id: text(layer.id),
        url: text(layer.url),
        label: text(layer.label) ?? text(layer.title),
        displayField: titleField(popup.title),
        fields: fieldNames(shown, 'fieldName').filter((name) => !name.includes('/')),
        intersects: atPlace && isPolygon(layer),
      };
    }),
    search: obj(config.searchSourceSettings),
    prompt: text(config.editorDescription),
    noResults: text(config.noFeatureFoundMessage),
    highlight: text(config.highlightColor),
    areaSymbol: obj(config.bufferInfo).isVisible === false ? transparent(area) : area,
    distance: onlyAtPlace ? 0 : config.defaultBufferDistance,
    unit: obj(config.bufferDistanceUnit).value,
    showDistance: !onlyAtPlace,
    tools: { point: true, line: false, polygon: false },
    clicks: config.showLocationTool === false,
    hiddenLayers: config.showAllLayers === true ? 'show' : undefined,
    onlyResults: config.selectedSearchLayerOnly === true,
    proximity: config.enableProximitySearch !== false,
    maximum: maximum > 0 ? maximum : undefined,
    directions: routes === true ? { routeUrl: text(config.routeService) } : undefined,
    filters: filters.length > 0 ? { ...obj(config.filterSettings), filters } : undefined,
    lost: [
      ...(limit > 0 && !onlyAtPlace ? [`the largest distance allowed (${limit})`] : []),
      ...(drawn.length > 0 ? ['the symbols of the results by attribute'] : []),
    ],
  };
}

/** Logos that every new app gets are not one the author chose. */
const ownLogo = (value: unknown): string | undefined => {
  const logo = text(value);
  return logo && !/default-?logo\.png/i.test(logo) ? logo : undefined;
};

function reportOf(settings: Json): Setup['report'] {
  return {
    title: text(settings.reportTitle),
    logo: ownLogo(settings.logo),
    notes: text(settings.footnote),
    printUrl: text(settings.printTaskURL),
  };
}

function screeningSetup(config: Json): Setup {
  const settings = obj(config.reportSettings);
  const draws = config.showDrawToolsWidget !== false;
  const tool = (name: string): boolean => draws && config[name] !== false;
  const isOther = (value: unknown, usual: string): boolean => (text(value) ?? usual) !== usual;
  return {
    analyses: list(config.layers).map((layer) => {
      const shown = Object.entries(obj(layer.selectedFields)).filter(([, field]) => obj(field).visible);
      const { sortingField, sortOrder } = obj(layer.sortInfo);
      // Totals the widget computed can sort its table, but not a list of features.
      const sorts = text(sortingField) && !/^esriCT|^count$/i.test(String(sortingField));
      return {
        type: 'proximity',
        id: text(layer.id),
        url: text(layer.url),
        label: text(layer.label) ?? text(layer.layerName),
        fields: shown.map(([name]) => name),
        displayField: shown[0]?.[0],
        ...(sorts
          ? { sortBy: { field: String(sortingField), descending: /^desc/i.test(String(sortOrder)) } }
          : {}),
        clips: /Polyline|Polygon/.test(String(layer.geometryType)),
      };
    }),
    search: config.showPlacenameWidget === false ? undefined : obj(config.searchSourceSettings),
    areaSymbol: obj(config.aoiSymbol).type ? obj(config.aoiSymbol) : undefined,
    distance: config.defaultBufferDistance ?? 0,
    unit: config.defaultBufferUnit,
    tools: {
      point: tool('showPointTool'),
      line: tool('showPolylineTool'),
      polygon: tool('showPolygonTool'),
    },
    hiddenLayers: config.allowVisibleLayerAnalysisOnly === true ? undefined : 'analyze',
    report: reportOf(settings),
    upload:
      config.showShapefileWidget === true ? (text(config.shapefileButtonText) ?? 'Shapefile') : undefined,
    lost: [
      'the grouping of equal rows in its tables',
      ...(config.showCoordinatesWidget === true ? ['the area drawn from coordinates'] : []),
      ...(isOther(settings.columnTitleColor, '#c6d9ec') ? ['the color of the report'] : []),
      ...(isOther(settings.defaultPrintOption, 'Letter ANSI A Portrait') ||
      list(settings.customOptions).length > 0
        ? ['the page sizes of the report']
        : []),
      ...(settings.hideZeroValueRow === true || settings.hideNullValueRow === true
        ? ['hiding rows without values in the report']
        : []),
    ],
  };
}

const isAnalysis = (tab: Json): boolean =>
  Boolean(text(tab.layers)) && /^(proximity|closest|summary|groupedSummary)$/.test(String(tab.type));

/** Statistics by kind; Incident Analysis kept the kind in each field. */
function statisticsOf(tab: Json): Record<string, Json[]> {
  const kinds = Object.fromEntries(
    Object.entries(obj(obj(tab.advStat).stats)).map(([kind, fields]) => [kind, list(fields)]),
  );
  for (const field of list(obj(tab.advConfig).fields)) {
    const kind = field.type === 'out' ? 'outFields' : String(field.type);
    (kinds[kind] ??= []).push(field);
  }
  return kinds;
}

/** Situation Awareness, and Incident Analysis, its older version. */
function situationSetup(config: Json, app: AppBuilder, label: string): Setup {
  const skipped = list(config.tabs)
    .filter((tab) => !isAnalysis(tab))
    .map((tab) => text(tab.label) ?? text(tab.layerTitle) ?? String(tab.type ?? 'without type'));
  if (skipped.length > 0)
    app.report.unsupported('widget', label, `Its tabs ${skipped.join(', ')} have no counterpart.`);
  const range = obj(config.bufferRange);
  const exportsAll =
    (text(config.exportFieldsOptionForCSV) ?? '') === 'allFields' || config.csvAllFields === true;
  const lost = new Set<string>();
  const analyses = list(config.tabs)
    .filter(isAnalysis)
    .map((tab): Analysis => {
      const kinds = statisticsOf(tab);
      const shown = fieldNames(kinds.outFields);
      const groups = tab.type === 'groupedSummary' ? fieldNames(kinds.pre) : [];
      if (groups.length > 1) lost.add('the groups by more than one field');
      if (kinds.area?.length || kinds.length?.length) lost.add('the totals of area and length');
      const statistics = Object.entries(kinds).flatMap(([kind, fields]) =>
        fields.flatMap((field) => {
          const [operation, name] = [OPERATIONS[kind], text(field.expression)];
          return operation && name ? [{ function: operation, field: name, label: text(field.label) }] : [];
        }),
      );
      return {
        // Groups with their number of features are part of the list of features.
        type:
          groups.length > 0
            ? 'proximity'
            : tab.type === 'groupedSummary'
              ? 'summary'
              : (tab.type as Analysis['type']),
        id: text(tab.layers),
        url: text(obj(tab.advStat).url) ?? text(obj(tab.advConfig).url),
        label: text(tab.label) ?? text(tab.layerTitle) ?? text(tab.title),
        fields: exportsAll ? [] : shown,
        displayField: shown[0],
        groupBy: groups[0],
        statistics,
      };
    });
  if (config.saveEnabled === true) lost.add('saving the incidents to a layer');
  if (config.snapshotEnabled === true) lost.add('the snapshots');
  if (Number(range.maximum) > 0) lost.add(`the largest distance allowed (${Number(range.maximum)})`);
  return {
    analyses,
    search: { sources: [obj(config.geocodeService)].filter(({ url }) => text(url)) },
    heading: text(config.locateIncidentLabel) ?? text(config.incidentLabel),
    highlight: hexColor(config.selectionColor),
    distance: range._default ?? (Number(range.minimum) > 0 ? range.minimum : 1),
    unit: config.distanceUnits,
    hiddenLayers:
      config.disableVisibilityManagement === true || config.disableLayerManagement === true
        ? 'analyze'
        : 'show',
    report: config.reportEnabled === false ? undefined : reportOf(obj(config.reportSettings)),
    directions: config.enableRouting === true ? { routeUrl: text(config.routeService) } : undefined,
    lost: [...lost],
  };
}

/** The first entry says with a 1 or a 0 which of the others are used. */
function chosen<T>(entries: readonly T[]): T[] {
  const [flags, ...rest] = entries;
  return rest.filter((_, index) => String(flags)[index] === '1');
}

function notificationSetup(config: Json, app: AppBuilder): Setup {
  const settings = obj(config.searchSourceSettings);
  const drawing = obj(settings.drawing);
  const tools = chosen(texts(drawing.tools)).join(' ');
  const buffer = obj(drawing.buffer);
  const all = obj(config.addresseeSourceSettings).sources;
  const sources = chosen(Array.isArray(all) ? all : []).map(obj);
  return {
    analyses: sources.map((source) => {
      const name = text(source.name);
      return { type: 'proximity', id: name && app.layerByTitle(name), url: text(source.url), label: name };
    }),
    search: obj(settings.search),
    distance: buffer.bufferDistance,
    unit: buffer.bufferUnits,
    tools: { point: /POINT/.test(tools), line: /LINE/.test(tools), polygon: /POLYGON/.test(tools) },
    hiddenLayers: 'analyze',
    lost: [
      'the pages of mailing labels, as the results are exported to CSV or to a report',
      ...(drawing.select === true ? ['choosing features of the map as the starting place'] : []),
      ...(sources.some(({ useRelatedRecords }) => useRelatedRecords === true)
        ? ['the addresses of related records']
        : []),
    ],
  };
}

function districtSetup(config: Json): Setup {
  const district = obj(config.precinctLayerInfo);
  const venue = obj(config.pollingPlaceLayerInfo);
  const also = config.enableDirection === true ? ', nor the way to it' : '';
  return {
    analyses: [
      {
        type: 'proximity',
        id: text(district.id),
        url: text(district.url),
        label: text(district.title),
        intersects: true,
      },
    ],
    search: obj(config.searchSourceSettings),
    noResults: text(config.errorMessage),
    highlight: text(config.highlightColor),
    distance: 0,
    unit: undefined,
    showDistance: false,
    tools: { point: true, line: false, polygon: false },
    clicks: config.showLocationTool === false,
    hiddenLayers: 'analyze',
    lost:
      venue.url || venue.id
        ? [`the place of ${text(venue.title) ?? 'another layer'} related to the area${also}`]
        : [],
  };
}

function analysisInfo(
  analysis: Analysis,
  layer: Layer,
  setup: Setup,
  index: number,
): { info: Json; fields: string[] } {
  const { info } = layer;
  /** Fields of the layer; without its service, any plain name is taken as one. */
  const real = (name: string | undefined): string | undefined =>
    info.known
      ? info.fields.find((field) => field.name.toLowerCase() === name?.toLowerCase())?.name
      : /^\w+$/.test(name ?? '')
        ? name
        : undefined;
  const { type } = analysis;
  const exported = [...new Set((analysis.fields ?? []).flatMap((name) => real(name) ?? []))];
  const displayField =
    real(analysis.displayField) ??
    [info.displayField, ...exported].find((name) => name && name !== info.objectIdField) ??
    info.objectIdField;
  const measures = setup.showDistance !== false;
  const extra = [
    ...(measures && type !== 'summary' ? ['esriCTApproxDistance'] : []),
    ...(analysis.clips && type === 'proximity' ? ['esriCTClippedInfo'] : []),
  ];
  const shared = {
    analysisId: String(index + 1),
    analysisType: type,
    expandOnOpen: index === 0,
    highlightResultsOnMap: true,
    highlightColorOnMap: setup.highlight ?? '#00ffff',
    returnIntersectedPolygons: analysis.intersects === true,
    fieldsToExport: exported.length > 0 ? [...exported, ...extra] : [],
    displayFeatureCount: true,
  };
  if (type === 'summary') {
    const statistics = (analysis.statistics ?? []).flatMap((one) => {
      const field = real(one.field);
      return field ? [{ ...one, field }] : [];
    });
    return {
      fields: [...exported, ...statistics.map(({ field }) => field)],
      info: {
        ...shared,
        isSingleColorMode: true,
        singleFieldColor: '#FFFFFF00',
        selectedColorStrip: ['#5E8FD0', '#77B484', '#DF6B35', '#DBCF4E', '#41546D'],
        summaryFields: statistics.map(({ function: operation, field, label }) => ({
          fieldLabel: label?.trim() || info.alias(field),
          fieldColor: '#FFFFFF00',
          summaryFieldInfo: {
            name: label?.trim() || info.alias(field),
            parts: [
              { type: 'FUNCTION', exp: operation },
              { type: 'OPERATOR', exp: '(' },
              {
                type: 'FIELD',
                exp: `{${info.alias(field)}}`,
                dataSourceId: layer.ref.dataSourceId,
                jimuFieldName: field,
              },
              { type: 'OPERATOR', exp: ')' },
            ],
          },
        })),
      },
    };
  }
  if (type === 'closest')
    return { fields: [...exported], info: { ...shared, includeApproxDistance: measures } };
  const sortField = real(analysis.sortBy?.field);
  const groupField = real(analysis.groupBy);
  return {
    fields: [displayField, ...exported, ...[sortField, groupField].flatMap((name) => name ?? [])],
    info: {
      ...shared,
      displayField,
      sortFeaturesByDistance: !sortField,
      sortFeatures: {
        sortFeaturesByField: sortField ?? '',
        sortFeaturesOrder: analysis.sortBy?.descending ? 'DESC' : 'ASC',
      },
      groupFeaturesEnabled: Boolean(groupField),
      groupByField: true,
      groupFeatures: {
        groupFeaturesByField: groupField ?? '',
        groupFeaturesOrder: 'ASC',
        sortGroupsByCount: false,
        noValueGroupLabel: '',
      },
      subGroupFeatures: {
        subGroupFeaturesByField: '',
        subGroupFeaturesOrder: 'ASC',
        sortSubGroupsByCount: false,
        noValueSubGroupLabel: '',
      },
      groupUniqueAttributesFeatures: {
        groupUniqueAttributes: [],
        groupUniqueAttributesByField: '',
        groupUniqueAttributesOrder: 'ASC',
        sortGroupUniqueAttributesByCount: false,
        noValueGroupUniqueAttributesLabel: '',
      },
      expandFeatureDetails: false,
      clipFeatures: analysis.clips === true,
      includeApproxDistance: measures,
    },
  };
}

/** The usual print service needs no mention: Near Me takes the one of the organization. */
function pdfReport(
  setup: Setup,
  label: string,
  context: WidgetContext,
): { settings: Json; utilities: string[] } {
  const { title, logo, notes, printUrl } = setup.report ?? {};
  const own = printUrl && !/\/\/utility\.arcgisonline\.com\//i.test(printUrl);
  const utilityId = own ? context.app.addUtility('PRINTING', printUrl, 'Printing') : undefined;
  const url = logo && context.assetUrl(logo.replace('${appPath}/', ''));
  return {
    utilities: utilityId ? [utilityId] : [],
    settings: {
      useUtility: utilityId ? { utilityId } : null,
      title: plainText(title) || label,
      logo: url ? { url, originalUrl: url, imgSourceType: 'BY_URL' } : null,
      notes: plainText(notes),
    },
  };
}

async function convertSetup(
  setup: Setup,
  label: string,
  context: WidgetContext,
  filter: WidgetConverter,
): Promise<string | undefined> {
  const { app } = context;
  const id = app.nextId('widget');
  const outputs: string[] = [];
  const sources = new Map<string, DataSourceRef>();
  const layersInfo: Json[] = [];
  for (const analysis of setup.analyses) {
    const undo = app.checkpoint();
    const layer = await findLayer(app, analysis.id, analysis.url, analysis.label);
    const name = analysis.label ?? layer?.name ?? 'Layer';
    // Near Me finds nothing in layers that are not in the map.
    if (!layer?.ref.rootDataSourceId) {
      undo();
      app.report.warn('widget', label, `The layer ${name} is not in the web map and was left out.`);
      continue;
    }
    const { info, fields } = analysisInfo(analysis, layer, setup, layersInfo.length);
    const { fields: _, ...ref } = layer.ref;
    layersInfo.push({ useDataSource: ref, label: name, analysisInfo: info });
    const output = `${id}_output_${analysis.type}_${info.analysisId}`;
    app.dataSources[output] = {
      id: output,
      type: 'FEATURE_LAYER',
      label: `${name} (${analysis.type})`,
      originDataSources: [ref],
      isOutputFromWidget: true,
    };
    outputs.push(output);
    const known = sources.get(ref.dataSourceId)?.fields ?? [];
    sources.set(ref.dataSourceId, { ...ref, fields: [...new Set([...known, ...fields])] });
  }
  if (layersInfo.length === 0) {
    app.report.unsupported('widget', label, 'None of its layers could be found; the widget was dropped.');
    return undefined;
  }

  const { settings, utilities } = pdfReport(setup, label, context);
  const highlight = setup.highlight ?? '#00ffff';
  const tools = setup.tools ?? { point: true, line: true, polygon: true };
  const isProximity = setup.proximity === true;
  const noFeature = { enabled: false, useDataSource: null };
  app.addWidget(
    {
      uri: 'widgets/arcgis/near-me/',
      label,
      config: {
        useMapWidget: true,
        generalSettings: {
          highlightColor: highlight,
          searchAreaSymbol: setup.areaSymbol ?? AREA_SYMBOL,
          keepResultsWhenClosed: true,
          urlParametersEnabled: false,
          noResultsFoundText: plainText(setup.noResults) || 'No results found.',
          noResultMsgStyleSettings: TEXT_STYLE,
          promptTextMessage: plainText(setup.prompt),
          promptTextMsgStyleSettings: TEXT_STYLE,
        },
        configInfo: {
          dataSource_1: {
            analysisSettings: {
              layersInfo,
              displayAnalysisIcon: false,
              displayMapSymbols: true,
              showDistFromInputLocation: true,
              onlyShowLayersResult: setup.onlyResults === true,
              displayAllLayersResult: setup.hiddenLayers !== undefined,
              displayAllLayersResultOnMap: setup.hiddenLayers === 'show',
              enableProximitySearch: isProximity,
              maxResultsForProximitySummary: setup.maximum !== undefined,
              proximitySummaryMaxResults: setup.maximum ?? 100,
              saveFeatures: {
                saveInputLocation: false,
                pointFeature: noFeature,
                polylineFeature: noFeature,
                polygonFeature: noFeature,
                searchAreaFeature: noFeature,
              },
            },
            searchSettings: {
              headingLabel: plainText(setup.heading) || 'Location',
              headingLabelStyle: TEXT_STYLE,
              ...distanceOf(setup.distance, setup.unit),
              showDistanceSettings: setup.showDistance !== false,
              sketchTools: { showPoint: tools.point, showPolyline: tools.line, showPolygon: tools.polygon },
              activeToolWhenWidgetOpens: setup.clicks && tools.point ? 'point' : 'none',
              searchByActiveMapArea: false,
              includeFeaturesOutsideMapArea: false,
              showInputAddress: true,
              findResultsWithinSearchArea: true,
            },
          },
        },
        pdfReportSettings: settings,
      },
      useDataSources: [...sources.values()],
      outputDataSources: outputs,
      ...(utilities.length > 0 ? { useUtilities: utilities.map((utilityId) => ({ utilityId })) } : {}),
      ...useMap,
    },
    id,
  );
  const lost = setup.lost.length > 0 ? ` Not carried over: ${setup.lost.join(', ')}.` : '';
  app.report.warn('widget', label, `Converted to Near Me: check its analyses.${lost}`);
  if (setup.directions)
    app.report.warn(
      'widget',
      label,
      'Its directions open from a button, or with "Plan route" on a result that is a point.',
    );

  const tabs = [setup.search || setup.directions ? await withTools(label, id, setup, context) : id];
  if (setup.filters) {
    const filters = await filter(setup.filters, 'Filters', context);
    if (filters) tabs.push(filters);
  }
  if (setup.upload)
    tabs.push(
      app.addWidget({
        uri: 'widgets/common/add-data/',
        label: plainText(setup.upload),
        config: {},
        ...useMap,
      }),
    );
  return tabbed(app, label, tabs);
}

/** Near Me has no search box: it takes the place from a Search widget above it. */
async function withTools(label: string, id: string, setup: Setup, context: WidgetContext): Promise<string> {
  const { app } = context;
  const items = [fill(id, { top: '44px' })];
  if (setup.search) {
    const search = await convertSearch(setup.search, `${label} search`, app);
    app.addMessage(search, 'DATA_RECORDS_SELECTION_CHANGE', id, 'locate');
    const across = { left: false, right: false, top: false, bottom: true, width: 'STRETCH' };
    const right = setup.directions ? '50px' : '10px';
    items.push(place(search, { left: '10px', right, top: '8px', height: '32px' }, across));
  }
  if (setup.directions) {
    const { routeUrl } = setup.directions;
    const config = { routeTaskUrl: routeUrl, searchOptions: setup.search };
    const route = await directions(config, 'Directions', context);
    // Behind a button, as its route service may ask to sign in as soon as it loads.
    const button = addController(app, {}, route ? [route] : [], {
      button: 24,
      icon: 16,
      step: 34,
      color: '#ffffff',
      iconColor: '#242424',
      activeColor: '#e0e0e0',
    });
    const corner = { left: true, right: false, top: false, bottom: true };
    items.push(place(button, { right: '8px', top: '6px', width: '36px', height: '36px' }, corner));
  }
  const layout = app.addLayout(items, label);
  return app.addWidget({
    uri: 'widgets/layout/fixed/',
    label,
    config: {},
    layouts: { DEFAULT: { LARGE: layout } },
  });
}

type Setups = Record<
  | 'NearMe'
  | 'Screening'
  | 'SituationAwareness'
  | 'IncidentAnalysis'
  | 'PublicNotification'
  | 'DistrictLookup',
  (config: Json, app: AppBuilder, label: string) => Setup
>;

const SETUPS: Setups = {
  NearMe: nearMeSetup,
  Screening: screeningSetup,
  SituationAwareness: situationSetup,
  IncidentAnalysis: situationSetup,
  PublicNotification: notificationSetup,
  DistrictLookup: districtSetup,
};

/** Converters of the widgets that become Near Me; its filters go through the one of the Filter widget. */
export const nearMeConverters = (filter: WidgetConverter): Record<string, WidgetConverter> =>
  Object.fromEntries(
    Object.entries(SETUPS).map(([name, setup]): [string, WidgetConverter] => [
      name,
      (config, label, context) => convertSetup(setup(config, context.app, label), label, context, filter),
    ]),
  );
