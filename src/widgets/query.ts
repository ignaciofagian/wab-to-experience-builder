import type { DataSourceRef, Json } from '../types.ts';
import { MAP_WIDGET_ID, type AppBuilder } from '../convert/app-builder.ts';
import { convertExpression, type WabExpression } from '../convert/expression.ts';
import { list, obj, text, texts, type WidgetConverter } from '../convert/helpers.ts';

/** Drawing tools; the freehand ones and the rare shapes become the closest one. */
const TOOLS: Record<string, string> = {
  POINT: 'Point',
  LINE: 'Polyline',
  POLYLINE: 'Polyline',
  FREEHAND_POLYLINE: 'Polyline',
  POLYGON: 'Polygon',
  FREEHAND_POLYGON: 'Polygon',
  TRIANGLE: 'Polygon',
  EXTENT: 'Rectangle',
  CIRCLE: 'Circle',
  ELLIPSE: 'Circle',
};

const RELATIONS: Record<string, string> = {
  SPATIAL_REL_INTERSECTS: 'intersects',
  SPATIAL_REL_CONTAINS: 'contains',
  SPATIAL_REL_CROSSES: 'crosses',
  SPATIAL_REL_ENVELOPEINTERSECTS: 'envelope-intersects',
  SPATIAL_REL_INDEXINTERSECTS: 'index-intersects',
  SPATIAL_REL_OVERLAPS: 'overlaps',
  SPATIAL_REL_TOUCHES: 'touches',
  SPATIAL_REL_WITHIN: 'within',
};

const UNITS: Record<string, string> = {
  MILES: 'Miles',
  KILOMETERS: 'Kilometers',
  FEET: 'Feet',
  METERS: 'Meters',
  NAUTICAL_MILES: 'NauticalMiles',
};

const unique = (values: ReadonlyArray<string | undefined>): string[] => [
  ...new Set(values.filter((value) => value !== undefined)),
];

/** Settings of the distance around a geometry, whose names start with `prefix`. */
function bufferSettings(prefix: string, value: unknown): Json {
  if (!value || typeof value !== 'object') return { [`${prefix}EnableBuffer`]: false };
  const { defaultDistance, defaultUnit } = obj(value);
  const distance = Math.max(0, Number(defaultDistance) || 0);
  const isYards = defaultUnit === 'YARDS';
  return {
    [`${prefix}EnableBuffer`]: true,
    [`${prefix}BufferDistance`]: isYards ? distance * 3 : distance,
    [`${prefix}BufferUnit`]: isYards ? 'Feet' : (UNITS[String(defaultUnit)] ?? 'Meters'),
  };
}

interface SpatialFilter {
  settings: Json;
  selections: DataSourceRef[];
}

/** Ways to limit a query to a part of the map. */
function convertSpatialFilter(
  source: Json,
  ref: DataSourceRef,
  subject: string,
  app: AppBuilder,
): SpatialFilter {
  const none = { settings: { useSpatialFilter: false, spatialRelationUseDataSources: [] }, selections: [] };
  const filter = obj(source.spatialFilter);
  if (app.isTable(text(source.webMapLayerId))) return none;
  const modes = ['currentMapExtent', 'drawing', 'useFeatures', 'fullLayerExtent'].filter(
    (mode) => filter[mode],
  );
  const drawing = obj(filter.drawing);
  const features = obj(filter.useFeatures);

  const tools = unique(texts(drawing.geometryTypes).map((type) => TOOLS[type]));
  const selections = filter.useFeatures ? app.selections(ref.dataSourceId) : [];
  if (filter.useFeatures && selections.length === 0)
    app.report.warn(
      'widget',
      subject,
      'It could be limited by the features of another layer, but the web map has no other feature layer.',
    );
  if (selections.length > 0)
    app.report.info(
      'widget',
      subject,
      'To limit it by the features of another layer, readers first select them on the map.',
    );
  const types = [
    ...(filter.currentMapExtent ? ['CurrentMapExtent'] : []),
    ...(filter.drawing ? ['InteractiveDrawMode'] : []),
  ];
  if (types.length === 0 && selections.length === 0) return none;

  const [first = ''] = modes.filter((mode) => obj(filter[mode]).default === true);
  const start = first || modes[0];
  if (start !== 'fullLayerExtent') {
    const names: Record<string, string> = {
      currentMapExtent: 'the current extent of the map',
      drawing: 'a drawn graphic',
      useFeatures: 'the features of a layer',
    };
    app.report.warn(
      'widget',
      subject,
      `It started limited by ${names[String(start)]}; now the reader has to choose that spatial filter.`,
    );
  }
  const relations = unique(list(features.relationships).map((one) => RELATIONS[String(one.relationship)]));
  return {
    settings: {
      useSpatialFilter: true,
      spatialFilterTypes: types,
      ...(types.length > 0 ? { spatialMapWidgetIds: [MAP_WIDGET_ID] } : {}),
      ...(filter.drawing
        ? {
            ...(tools.length > 0 ? { spatialInteractiveCreateToolTypes: tools } : {}),
            ...bufferSettings('spatialInteractive', drawing.buffer),
          }
        : {}),
      spatialRelationUseDataSources: selections,
      ...(selections.length > 0
        ? {
            spatialRelations: relations.length > 0 ? relations : ['intersects'],
            ...bufferSettings('spatialRelation', features.buffer),
          }
        : {}),
    },
    selections,
  };
}

const sortOptions = (source: Json): Json[] =>
  texts(source.orderByFields).flatMap((entry) => {
    const [, name, order] = /^\s*(\S+)(?:\s+(ASC|DESC))?\s*$/i.exec(entry) ?? [];
    return name ? [{ jimuFieldName: name, order: order?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC' }] : [];
  });

/** Fields named between braces, without those of related tables and expressions. */
const fieldsIn = (template: string): string[] =>
  [...template.matchAll(/\{([^{}/]+)\}/g)].flatMap(([, name]) => (name ? [name] : []));

/** Colors every query starts with; any other was chosen by the author. */
const DEFAULT_COLORS = ['155,187,89,128', '0,0,128,128', '155,187,89,255'];

const hasOwnSymbol = ({ resultsSymbol, useLayerSymbol }: Json): boolean => {
  const symbol = obj(resultsSymbol);
  return (
    useLayerSymbol !== true &&
    text(symbol.type) !== undefined &&
    !DEFAULT_COLORS.includes(String(symbol.color))
  );
};

interface Results {
  settings: Json;
  fields: string[];
}

/** What each result shows: the popup of the web map, or the fields chosen for this query. */
function convertResults(source: Json, subject: string, app: AppBuilder): Results {
  const fromMap: Results = { settings: { resultFieldsType: 'PopupSetting' }, fields: [] };
  const popup = obj(source.popupInfo);
  // Apps of the first versions kept it in other terms.
  const old = obj(source.popup);
  if (popup.readFromWebMap === true) return fromMap;
  const title = (text(popup.title) ?? text(old.title)?.replace(/\$\{/g, '{') ?? '').replace(
    /\{[^{}]*\/[^{}]*\}/g,
    '',
  );
  const description = text(popup.description) ?? '';
  const visible = list(popup.fieldInfos)
    .filter((field) => field.visible === true)
    .map((field) => text(field.fieldName));
  const chosen = unique(
    description
      ? fieldsIn(description)
      : visible.length > 0
        ? visible
        : list(old.fields).map((field) => text(field.name)),
  ).filter((name) => !name.includes('/'));
  const lost = [
    ...(description ? ['the text of its popup'] : []),
    ...(list(popup.mediaInfos).length > 0 ? ['the charts and images of its popup'] : []),
  ];
  if (lost.length > 0)
    app.report.warn('widget', subject, `Each result lists its fields, without ${lost.join(' and ')}.`);
  if (chosen.length === 0) return fromMap;
  return {
    settings: {
      resultFieldsType: 'SelectAttributes',
      resultDisplayFields: chosen,
      ...(title.trim() ? { resultTitleExpression: title } : {}),
    },
    fields: unique([...chosen, ...fieldsIn(title)]),
  };
}

export const query: WidgetConverter = async (config, label, { app }) => {
  const id = app.nextId('widget');
  const items: Json[] = [];
  const withSymbol: string[] = [];
  const sources = new Map<string, DataSourceRef>();
  const outputs: string[] = [];
  const hidesLabels = config.showFilterLabel === false;
  const labels: Json = {
    ...(hidesLabels
      ? { attributeFilterLabel: '', spatialFilterLabel: '' }
      : {
          ...(text(config.criteiraLabel) ? { attributeFilterLabel: config.criteiraLabel } : {}),
          ...(text(config.spatialFilterLabel) ? { spatialFilterLabel: config.spatialFilterLabel } : {}),
        }),
    ...(text(config.labelResults) ? { resultsLabel: config.labelResults } : {}),
  };
  const use = (ref: DataSourceRef): void => {
    const known = sources.get(ref.dataSourceId);
    const fields = unique([...(known?.fields ?? []), ...(ref.fields ?? [])]);
    sources.set(ref.dataSourceId, ref.fields ? { ...ref, fields } : ref);
  };
  for (const [index, source] of list(config.queries).entries()) {
    const name = text(source.name) ?? `Query ${index + 1}`;
    const subject = `${label}: ${name}`;
    const sorting = sortOptions(source);
    const results = convertResults(source, subject, app);
    const converted = await convertCondition(
      source.filter,
      source.webMapLayerId,
      source.url,
      name,
      label,
      app,
      [...sorting.map((option) => String(option.jimuFieldName)), ...results.fields],
    );
    if (!converted) continue;
    const configId = String(index + 1);
    const output = `${id}_output_${configId}`;
    const hasConditions = (converted.expression.parts as unknown[]).length > 0;
    const spatial = convertSpatialFilter(source, converted.ref, subject, app);
    items.push({
      configId,
      name,
      useDataSource: converted.ref,
      outputDataSourceId: output,
      useAttributeFilter: hasConditions,
      // The widget writes the SQL from the conditions, but it skips them all while this text is empty.
      sqlExprObj: hasConditions
        ? { ...converted.expression, sql: converted.filtersAtOnce ? '1=1' : '' }
        : null,
      ...labels,
      ...(converted.asks ? {} : { attributeFilterLabel: '' }),
      ...spatial.settings,
      ...results.settings,
      resultExpandByDefault: source.defaultExpand === true,
      ...(sorting.length > 0 ? { sortOptions: sorting } : {}),
    });
    app.dataSources[output] = {
      id: output,
      type: 'FEATURE_LAYER',
      label: `${name} result`,
      originDataSources: [converted.ref],
      isOutputFromWidget: true,
    };
    outputs.push(output);
    if (typeof source.enableExport === 'boolean') app.noteExport(subject, source.enableExport);
    if (hasOwnSymbol(source)) withSymbol.push(name);
    [converted.ref, ...spatial.selections].forEach(use);
  }
  if (items.length === 0) {
    app.report.unsupported(
      'widget',
      label,
      'None of its queries could be converted; the widget was dropped.',
    );
    return undefined;
  }
  if (withSymbol.length > 0)
    app.report.warn(
      'widget',
      label,
      `The map highlights the results in its own way, without the symbols chosen for ${withSymbol.join(', ')}.`,
    );
  return app.addWidget(
    {
      uri: 'widgets/arcgis/query/',
      label,
      config: {
        queryItems: items,
        arrangeType: 'BLOCK',
        arrangeWrap: false,
        resultListDirection: 'Vertical',
        // Both load more results as the reader scrolls.
        resultPagingStyle: 'LazyLoad',
      },
      useDataSources: [...sources.values()],
      outputDataSources: outputs,
    },
    id,
  );
};

/** The filter of a layer and the layer itself; reports why when it cannot be converted. */
export async function convertCondition(
  source: unknown,
  layerId: unknown,
  url: unknown,
  name: string,
  widget: string,
  app: AppBuilder,
  otherFields: readonly string[] = [],
) {
  const subject = `${widget}: ${name}`;
  const converted = convertExpression(obj(source) as WabExpression);
  const { expression, fields, unsupported, droppedDates, filtersAtOnce, asks } = converted;
  if (unsupported.length > 0) {
    app.report.unsupported('widget', subject, `Conditions without a counterpart: ${unsupported.join(', ')}.`);
    return undefined;
  }
  const ref = await app.layerRef(text(layerId), text(url), name, [...fields, ...otherFields]);
  if (!ref) {
    app.report.unsupported('widget', subject, 'Its layer is not in the web map and has no service address.');
    return undefined;
  }
  if (droppedDates.length > 0)
    app.report.warn('widget', subject, `The initial dates of ${droppedDates.join(', ')} start empty.`);
  return { expression, ref, filtersAtOnce, asks };
}
