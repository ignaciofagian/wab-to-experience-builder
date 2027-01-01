import type { AppBuilder } from '../convert/app-builder.ts';
import { list, obj, plainText, text, texts } from '../convert/helpers.ts';
import type { Json } from '../types.ts';
import { hexColor } from './shared.ts';

/** Reads the settings of the widgets that looked for what there is around a place. */

export const AREA_SYMBOL = {
  type: 'esriSFS',
  style: 'esriSFSSolid',
  color: [21, 99, 184, 38],
  outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [21, 99, 184, 255], width: 2 },
};

export interface Analysis {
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
export interface Setup {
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
  /** The results were meant to be taken out of the app. */
  exports?: boolean;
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

const fieldNames = (fields: unknown, key = 'expression'): string[] =>
  list(fields).flatMap((field) => text(field[key]) ?? []);

/** First field of a title: the rows of Near Me show only one. */
export const titleField = (title: unknown): string | undefined =>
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
    exports: true,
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
    exports: true,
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
    exports: true,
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

type Setups = Record<
  'NearMe' | 'Screening' | 'SituationAwareness' | 'IncidentAnalysis' | 'PublicNotification',
  (config: Json, app: AppBuilder, label: string) => Setup
>;

export const SETUPS: Setups = {
  NearMe: nearMeSetup,
  Screening: screeningSetup,
  SituationAwareness: situationSetup,
  IncidentAnalysis: situationSetup,
  PublicNotification: notificationSetup,
};
