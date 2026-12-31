import type { DataSourceRef, Json } from '../types.ts';
import type { AppBuilder, LayerInfo } from './app-builder.ts';
import { addTabs, fill, place } from './arrangement.ts';
import { addChart, type ChartMode } from './charts.ts';
import { convertExpression, type WabExpression } from './expression.ts';
import {
  addText,
  escapeHtml,
  layerViewId,
  list,
  MAP_VIEW_ID,
  obj,
  text,
  texts,
  useMap,
  type WidgetConverter,
} from './helpers.ts';
import { statisticHtml } from './statistics.ts';

/** Widgets that work with the data of a layer. */

interface Layer {
  ref: DataSourceRef;
  info: LayerInfo;
  name: string;
}

async function findLayer(
  app: AppBuilder,
  layerId: string | undefined,
  url: string | undefined,
  name: string | undefined,
): Promise<Layer | undefined> {
  const title = name ?? app.layerTitle(layerId ?? '') ?? 'Layer';
  const ref = await app.layerRef(layerId, url, title, []);
  return ref && { ref, info: await app.layerInfo(layerId, url), name: title };
}

/** Values of old configurations come escaped for HTML. */
const unescape = (value: string): string =>
  value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function hexColor(value: unknown): string | undefined {
  if (typeof value === 'string') return /^(#|rgb)/i.test(value.trim()) ? value.trim() : undefined;
  if (!Array.isArray(value) || value.length < 3) return undefined;
  return `#${value
    .slice(0, 3)
    .map((part) => Math.round(Number(part)).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** Puts several widgets in one panel, with tabs to choose the one to see. */
function tabbed(app: AppBuilder, label: string, ids: readonly string[]): string | undefined {
  if (ids.length < 2) return ids[0];
  const widgets = ids.map((id) => ({ id, label: app.widgets[id]?.label ?? id }));
  const { tabs, section } = addTabs(app, widgets, '#ffffff', '#242424');
  const auto = { left: false, right: false, top: false, bottom: true, width: 'STRETCH' };
  const layout = app.addLayout(
    [
      place(tabs, { left: '0px', right: '0px', top: '0px', height: '34px' }, auto),
      { ...fill('', { top: '36px' }), type: 'SECTION', widgetId: undefined, sectionId: section },
    ],
    label,
  );
  return app.addWidget({
    uri: 'widgets/layout/fixed/',
    label,
    config: {},
    layouts: { DEFAULT: { LARGE: layout } },
  });
}

export const chart: WidgetConverter = async (config, label, { app }) => {
  const ids: string[] = [];
  for (const [index, source] of list(config.charts).entries()) {
    const name = text(source.name) ?? `${label} ${index + 1}`;
    const layer = await findLayer(app, text(source.webMapLayerId), text(source.url), name);
    if (!layer) {
      app.report.unsupported(
        'widget',
        `${label}: ${name}`,
        'Its layer is not in the web map and has no address.',
      );
      continue;
    }
    // Old configurations keep each kind of chart in a property of its own.
    const kinds = list(source.types).map((kind) => ({ type: String(kind.type), display: obj(kind.display) }));
    for (const type of ['column', 'bar', 'line', 'pie'])
      if (source[type] && !kinds.some((kind) => kind.type === type))
        kinds.push({ type, display: obj(source[type]) });
    const [first, ...others] = kinds;
    const mode = String(source.mode) as ChartMode;
    const category = text(mode === 'feature' ? source.labelField : source.categoryField);
    const values = texts(source.valueFields);
    if (!first || (mode !== 'field' && !category) || (mode !== 'count' && values.length === 0)) {
      app.report.unsupported(
        'widget',
        `${label}: ${name}`,
        'It does not say its kind of chart or its fields.',
      );
      continue;
    }
    if (others.length > 0)
      app.report.warn(
        'widget',
        `${label}: ${name}`,
        `Shown as ${first.type}; the reader could also choose ${others.map(({ type }) => type).join(', ')}.`,
      );
    const { type, display } = first;
    const filter = obj(source.filter);
    const where = text(filter.expr);
    let { ref } = layer;
    if (list(filter.parts).length > 0) {
      const { expression, unsupported } = convertExpression(filter as WabExpression);
      if (unsupported.length > 0)
        app.report.warn(
          'widget',
          `${label}: ${name}`,
          `It uses the whole layer; its filter must be set again: ${where ?? unsupported.join(', ')}.`,
        );
      else ref = app.addDataView(ref, name, { ...expression, sql: where ?? '', displaySQL: where ?? '' });
    }
    ids.push(
      await addChart(app, {
        label: name,
        title: name,
        tools: true,
        ref,
        info: layer.info,
        mode,
        type,
        category,
        values,
        operation: text(source.operation),
        sort:
          typeof source.sortOrder === 'string'
            ? { isAsc: source.sortOrder !== 'desc', isLabelAxis: true }
            : obj(source.sortOrder),
        where,
        palette: texts(display.colors),
        innerRadius: Number(display.innerRadius) || 0,
        area: display.area === true,
        stack: display.stack === true,
        legend: display.showLegend === true,
        dataLabels: display.showDataLabel === true,
        showCategoryAxis: (type === 'bar' ? display.showVerticalAxis : display.showHorizontalAxis) !== false,
        showValueAxis: (type === 'bar' ? display.showHorizontalAxis : display.showVerticalAxis) !== false,
      }),
    );
  }
  if (ids.length === 0) {
    app.report.unsupported('widget', label, 'None of its charts could be converted; the widget was dropped.');
    return undefined;
  }
  app.report.warn('widget', label, 'Its charts are drawn at once; the reader no longer has to run them.');
  return tabbed(app, label, ids);
};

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

const DISTANCE_UNITS = ['miles', 'kilometers', 'feet', 'meters', 'yards'];

interface Analysis {
  type: 'proximity' | 'closest' | 'summary';
  id?: string;
  url?: string;
  label?: string;
}

const isAnalysis = (tab: Json): boolean =>
  Boolean(text(tab.layers)) && /^(proximity|closest|summary|groupedSummary)$/.test(String(tab.type));

const skippedTabs = (config: Json): string[] =>
  list(config.tabs)
    .filter((tab) => !isAnalysis(tab))
    .map((tab) => text(tab.label) ?? text(tab.layerTitle) ?? String(tab.type ?? 'without type'));

/** Layers of Near Me, Screening and Situation Awareness, in the terms of the first one. */
function analysesOf(config: Json): Analysis[] {
  if (Array.isArray(config.tabs))
    return list(config.tabs)
      .filter(isAnalysis)
      .map((tab) => ({
        type: tab.type === 'groupedSummary' ? 'summary' : (tab.type as Analysis['type']),
        id: text(tab.layers),
        url: text(obj(tab.advStat).url),
        label: text(tab.label) ?? text(tab.layerTitle),
      }));
  const layers = list(config.searchLayers ?? config.layers);
  return layers.map((layer) => ({
    type: 'proximity',
    id: text(layer.id),
    url: text(layer.url),
    label: text(layer.label) ?? text(layer.title) ?? text(layer.layerName),
  }));
}

export const nearMe: WidgetConverter = async (config, label, { app }) => {
  const id = app.nextId('widget');
  const outputs: string[] = [];
  const sources: DataSourceRef[] = [];
  const layersInfo: Json[] = [];
  const skipped = skippedTabs(config);
  if (skipped.length > 0)
    app.report.unsupported('widget', label, `Its tabs ${skipped.join(', ')} have no counterpart.`);
  for (const analysis of analysesOf(config)) {
    const layer = await findLayer(app, analysis.id, analysis.url, analysis.label);
    const name = analysis.label ?? layer?.name ?? 'Layer';
    if (!layer) {
      app.report.warn('widget', label, `The layer ${name} is not in the web map and was left out.`);
      continue;
    }
    const analysisId = String(layersInfo.length + 1);
    const output = `${id}_output_${analysis.type}_${analysisId}`;
    const displayField = layer.info.displayField || layer.info.objectIdField;
    const { fields: _, ...ref } = layer.ref;
    const shared = {
      analysisId,
      analysisType: analysis.type,
      expandOnOpen: layersInfo.length === 0,
      highlightResultsOnMap: true,
      highlightColorOnMap: text(config.highlightColor) ?? '#00ffff',
      fieldsToExport: [],
      displayFeatureCount: true,
    };
    const byField = { groupFeaturesByField: '', groupFeaturesOrder: 'ASC', sortGroupsByCount: false };
    const bySubField = {
      subGroupFeaturesByField: '',
      subGroupFeaturesOrder: 'ASC',
      sortSubGroupsByCount: false,
    };
    layersInfo.push({
      useDataSource: ref,
      label: name,
      analysisInfo:
        analysis.type === 'proximity'
          ? {
              ...shared,
              displayField,
              sortFeaturesByDistance: true,
              sortFeatures: { sortFeaturesByField: '', sortFeaturesOrder: 'ASC' },
              groupFeaturesEnabled: false,
              groupFeatures: { ...byField, noValueGroupLabel: '' },
              subGroupFeatures: { ...bySubField, noValueSubGroupLabel: '' },
              expandFeatureDetails: false,
              includeApproxDistance: true,
            }
          : analysis.type === 'closest'
            ? { ...shared, includeApproxDistance: true }
            : {
                ...shared,
                isSingleColorMode: true,
                singleFieldColor: '#FFFFFF00',
                selectedColorStrip: ['#5E8FD0', '#77B484', '#DF6B35', '#DBCF4E', '#41546D'],
                summaryFields: [],
              },
    });
    app.dataSources[output] = {
      id: output,
      type: 'FEATURE_LAYER',
      label: `${name} (${analysis.type})`,
      originDataSources: [ref],
      isOutputFromWidget: true,
    };
    outputs.push(output);
    if (!sources.some(({ dataSourceId }) => dataSourceId === ref.dataSourceId))
      sources.push({ ...ref, fields: analysis.type === 'proximity' ? [displayField] : [] });
  }
  if (layersInfo.length === 0) {
    app.report.unsupported('widget', label, 'None of its layers could be found; the widget was dropped.');
    return undefined;
  }

  const range = obj(config.bufferRange);
  const unit = String(
    obj(config.bufferDistanceUnit).value ?? config.distanceUnits ?? config.defaultBufferUnit ?? '',
  ).toLowerCase();
  const known = DISTANCE_UNITS.find((name) => unit.includes(name.replace(/s$/, '').replace('feet', 'fe')));
  const distance = Number(config.defaultBufferDistance ?? range._default ?? 1);
  const draws = config.showDrawToolsWidget !== false;
  const symbol = obj(obj(config.symbols).bufferSymbol);
  const notes = [
    ...(config.enableRouting === true || text(config.routeService) ? ['directions to each result'] : []),
    ...(config.showShapefileWidget === true ? ['the shapefile upload'] : []),
    ...(config.reportSettings ? ['the settings of the report'] : []),
  ];
  app.report.warn(
    'widget',
    label,
    `Converted to Near Me: check its analyses.${notes.length > 0 ? ` Not carried over: ${notes.join(', ')}.` : ''}`,
  );
  return app.addWidget(
    {
      uri: 'widgets/arcgis/near-me/',
      label,
      config: {
        useMapWidget: true,
        generalSettings: {
          highlightColor: text(config.highlightColor) ?? '#00ffff',
          searchAreaSymbol: symbol.type
            ? symbol
            : {
                type: 'esriSFS',
                style: 'esriSFSSolid',
                color: [21, 99, 184, 38],
                outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [21, 99, 184, 255], width: 2 },
              },
          keepResultsWhenClosed: true,
          urlParametersEnabled: false,
          noResultsFoundText: 'No results found.',
          noResultMsgStyleSettings: TEXT_STYLE,
          promptTextMessage: '',
          promptTextMsgStyleSettings: TEXT_STYLE,
        },
        configInfo: {
          dataSource_1: {
            analysisSettings: {
              layersInfo,
              displayAnalysisIcon: false,
              displayMapSymbols: true,
              showDistFromInputLocation: true,
              onlyShowLayersResult: false,
              displayAllLayersResult: true,
              displayAllLayersResultOnMap: false,
              enableProximitySearch: false,
              maxResultsForProximitySummary: false,
              proximitySummaryMaxResults: 100,
              saveFeatures: {
                saveInputLocation: false,
                pointFeature: { enabled: false, useDataSource: null },
                polylineFeature: { enabled: false, useDataSource: null },
                polygonFeature: { enabled: false, useDataSource: null },
                searchAreaFeature: { enabled: false, useDataSource: null },
              },
            },
            searchSettings: {
              headingLabel: text(obj(config.searchSourceSettings).allPlaceholder) ?? 'Location',
              headingLabelStyle: TEXT_STYLE,
              bufferDistance: Number.isFinite(distance) ? distance : 1,
              distanceUnits: known ?? 'miles',
              showDistanceSettings: obj(config.bufferInfo).isVisible !== false,
              sketchTools: { showPoint: true, showPolyline: draws, showPolygon: draws },
              activeToolWhenWidgetOpens: 'none',
              searchByActiveMapArea: false,
              includeFeaturesOutsideMapArea: false,
              showInputAddress: true,
              findResultsWithinSearchArea: true,
            },
          },
        },
      },
      useDataSources: sources,
      outputDataSources: outputs,
      ...useMap,
    },
    id,
  );
};

export const edit: WidgetConverter = async (config, label, { app }) => {
  const editor = obj(config.editor);
  const chosen = [...list(editor.layerInfos), ...list(editor.tableInfos), ...list(config.updateLayers)];
  const batch = Array.isArray(config.updateLayers);
  const wanted = chosen
    .filter((layer) => layer._editFlag !== false || chosen.every(({ _editFlag }) => _editFlag === false))
    .map((layer) => ({ layer, id: text(obj(layer.featureLayer).id) ?? text(layer.id) }));
  // Without a choice, the widget edited every editable layer of the map.
  const entries = wanted.length > 0 ? wanted : app.featureLayerIds().map((id) => ({ layer: {} as Json, id }));

  const views: string[] = [];
  const layersConfig: Json[] = [];
  for (const { layer, id } of entries) {
    const path = id && (await app.pathInMap(id));
    if (!path) continue;
    const found = await findLayer(app, id, undefined, text(layer.name));
    if (!found) continue;
    const { info, name } = found;
    if (info.known && !/Editing|Create|Update|Delete/i.test(info.capabilities)) {
      if (wanted.length > 0)
        app.report.warn('widget', label, `The layer ${name} does not allow editing and was left out.`);
      continue;
    }
    if (!info.known && list(layer.fieldInfos).length > 0)
      app.report.warn('widget', label, `The layer ${name} could not be read: choose its fields again.`);
    const { fields: _, ...ref } = found.ref;
    const visible = list(layer.fieldInfos).filter((field) => field.visible !== false);
    const names = visible.length > 0 ? visible.map((field) => String(field.fieldName)) : undefined;
    const system = /OID$|GlobalID$|Geometry$/;
    const shown = info.fields.filter(
      ({ name: field, type }) => !system.test(type ?? '') && (!names || names.includes(field)),
    );
    const showFields = shown.map(({ name: field, type, alias }) => ({
      jimuName: field,
      name: field,
      type: info.type(field),
      esriType: type,
      alias: alias || field,
    }));
    const editable = new Map(list(layer.fieldInfos).map((field) => [field.fieldName, field.isEditable]));
    // Services list what they allow; older ones only say that they can be edited.
    const allows = (action: string): boolean =>
      !/Create|Update|Delete/i.test(info.capabilities) || new RegExp(action, 'i').test(info.capabilities);
    views.push(layerViewId(path));
    layersConfig.push({
      id: path,
      name,
      layerId: id,
      useDataSource: ref,
      addRecords: !batch && allows('Create') && layer.allowCreate !== false && layer.allowUpdateOnly !== true,
      deleteRecords: !batch && allows('Delete') && layer.allowDelete === true,
      updateRecords: allows('Update'),
      updateAttributes: allows('Update'),
      updateGeometries: !batch && allows('Update') && layer.disableGeometryUpdate !== true,
      featureSnapping: false,
      showFields,
      groupedFields: showFields.map((field) => ({
        ...field,
        editAuthority: true,
        subDescription: '',
        editable: editable.get(field.name) !== false,
      })),
      layerHonorMode: names && showFields.length > 0 ? 'CUSTOM' : 'WEBMAP',
    });
  }
  if (layersConfig.length === 0) {
    app.report.unsupported('widget', label, 'It has no layers that can be edited; the widget was dropped.');
    return undefined;
  }
  if (batch) app.report.warn('widget', label, 'Several features can be edited at once after selecting them.');
  else if (config.attributeActionGroups || editor.presetInfos)
    app.report.warn('widget', label, 'Preset values and actions of the Smart Editor are not carried over.');
  return app.addWidget({
    uri: 'widgets/common/edit/',
    label,
    config: {
      layersConfig: [],
      editMode: 'GEOMETRY',
      selfSnapping: false,
      featureSnapping: false,
      defaultSelfEnabled: false,
      defaultFeatureEnabled: false,
      defaultSnapLayers: [],
      tooltip: true,
      templateFilter: true,
      relatedRecords: true,
      liveDataEditing: false,
      description: text(editor.editDescription) ?? '',
      noDataMessage: '',
      snapSettingMode: 'FLEXIBLE',
      mapViewsConfig: {
        [MAP_VIEW_ID]: { customizeLayers: true, customJimuLayerViewIds: views, layersConfig },
      },
    },
    ...useMap,
  });
};

const GROUP_OPERATORS: Record<string, string> = {
  '=': 'IS',
  '<>': 'IS_NOT',
  '<': 'IS_LESS_THAN',
  '<=': 'IS_AT_MOST',
  '>': 'IS_GREATER_THAN',
  '>=': 'IS_AT_LEAST',
};
const GROUP_DATE_OPERATORS: Record<string, string> = {
  '=': 'IS_ON',
  '<>': 'IS_NOT_ON',
  '<': 'IS_BEFORE',
  '<=': 'IS_ON_OR_BEFORE',
  '>': 'IS_AFTER',
  '>=': 'IS_ON_OR_AFTER',
};

function groupOperator(operator: string, type: 'STRING' | 'NUMBER' | 'DATE'): string | undefined {
  const plain = unescape(operator).replace(/^d(?=[<>=])/, '') || '=';
  if (type === 'DATE') {
    const name = GROUP_DATE_OPERATORS[plain];
    return name && `DATE_OPERATOR_${name}`;
  }
  if (type === 'STRING') {
    const own: Record<string, string> = {
      '=': 'IS',
      '<>': 'IS_NOT',
      LIKE: 'CONTAINS',
      'NOT LIKE': 'DOES_NOT_CONTAIN',
      START: 'STARTS_WITH',
      END: 'ENDS_WITH',
    };
    const name = own[plain];
    return name && `STRING_OPERATOR_${name}`;
  }
  const name = GROUP_OPERATORS[plain];
  return name && `NUMBER_OPERATOR_${name}`;
}

export const groupFilter: WidgetConverter = async (config, label, { app }) => {
  const items: Json[] = [];
  const bySource = new Map<string, DataSourceRef>();
  for (const group of list(config.groups)) {
    const name = text(group.name) ?? 'Filter';
    const subject = `${label}: ${name}`;
    const clauses: Json[] = [];
    const refs: DataSourceRef[] = [];
    let clause: Json | undefined;
    let kind: string | undefined;
    for (const layer of list(group.layers)) {
      const field = text(layer.field);
      // Layers of map services are written `<layer id>.<number>`.
      const id = text(layer.layer)?.replace(/\.(\d+)$/, '_$1');
      const ref = field && (await app.layerRef(id, undefined, name, [field]));
      if (!field || !ref) {
        app.report.warn(
          'widget',
          subject,
          `The layer ${id ?? 'without id'} was left out: it is not in the map.`,
        );
        continue;
      }
      const dataType = String(layer.dataType);
      const type = /Date/.test(dataType) ? 'DATE' : /String/.test(dataType) ? 'STRING' : 'NUMBER';
      kind ??= type;
      const operator = groupOperator(String(group.operator ?? ''), type);
      if (!operator || type !== kind) {
        app.report.warn(
          'widget',
          subject,
          `The field ${field} was left out: its condition has no counterpart.`,
        );
        continue;
      }
      if (!clause) {
        const value = text(group.defaultVal);
        const choose = type !== 'DATE' && /_IS$/.test(operator);
        const parsed = type === 'NUMBER' ? Number(value) : value;
        clause = {
          type: 'SINGLE',
          jimuFieldName: field,
          operator,
          displayType: 'USE_ASK_FOR_VALUE',
          askForValueOptions: { label: name, display: 'BLOCK', hint: text(group.desc) ?? '', cascade: null },
          displayLabel: null,
          valueOptions: {
            isValid: true,
            sourceType: choose ? 'UNIQUE' : 'USER_INPUT',
            inputEditor: choose ? 'SIMPLE_SELECT' : type === 'DATE' ? 'DATE_PICKER' : 'TEXT_BOX',
            value: value && type !== 'DATE' ? [{ value: parsed, label: value }] : null,
          },
          caseSensitive: group.caseSearch === true,
        };
      }
      const sameLayer = clauses.find(({ dataSourceId }) => dataSourceId === ref.dataSourceId);
      if (sameLayer) (sameLayer.fieldList as string[]).push(field);
      else {
        clauses.push({
          dataSourceId: ref.dataSourceId,
          fieldList: [field],
          logicalOperator: group.appendSameLayerConjunc === 'AND' ? 'AND' : 'OR',
          // Only the first layer holds the condition, which the others share.
          ...(clauses.length === 0 ? { clause } : {}),
        });
        refs.push(ref);
      }
      const known = bySource.get(ref.dataSourceId);
      const fields = [...new Set([...(known?.fields ?? []), field])];
      bySource.set(ref.dataSourceId, { ...ref, fields });
    }
    if (clauses.length === 0) {
      app.report.unsupported('widget', subject, 'None of its layers could be used; the group was dropped.');
      continue;
    }
    items.push({
      type: 'GROUP',
      name,
      icon: null,
      useDataSources: refs.map((ref, index) => ({ ...ref, fields: clauses[index]?.fieldList as string[] })),
      sqlExprObjForGroup: clauses,
      autoApplyWhenWidgetOpen: Boolean(text(group.defaultVal)),
      collapseFilterExprs: false,
    });
  }
  if (items.length === 0) {
    app.report.unsupported('widget', label, 'None of its groups could be converted; the widget was dropped.');
    return undefined;
  }
  return app.addWidget({
    uri: 'widgets/common/filter/',
    label,
    config: {
      logicalOperator: 'AND',
      groupByLayer: false,
      filterItems: items,
      arrangeType: 'BLOCK',
      triggerType: 'TOGGLE',
      omitInternalStyle: true,
      resetAll: true,
      turnOffAll: false,
    },
    useDataSources: [...bySource.values()],
  });
};

const LATITUDE = 'Y°N, X°E';
/** Notations of the Coordinate Conversion widget, with the pattern each one shows. */
const NOTATIONS: Record<string, [name: string, label: string, pattern: string]> = {
  DD: ['dd', 'DD', LATITUDE],
  DDM: ['ddm', 'DDM', "Y° A'N, X° B'E"],
  DMS: ['dms', 'DMS', 'Y° A\' B"N, X° C\' D"E'],
  MGRS: ['mgrs', 'MGRS', 'Z S X Y'],
  USNG: ['usng', 'USNG', 'Z S X Y'],
  UTM: ['utm', 'UTM', 'ZB X Y'],
};

export const coordinateConversion: WidgetConverter = (config, label, { app }) => {
  const asked = list(config.initialCoords).map((entry) =>
    // UTM is also written with the letter of the hemisphere.
    String(entry.notation).replace(/^UTM.*/, 'UTM'),
  );
  const lost = asked.filter((name) => !NOTATIONS[name]);
  if (lost.length > 0)
    app.report.warn('widget', label, `Notations without a counterpart: ${lost.join(', ')}.`);
  const outputSettings = Object.entries(NOTATIONS).map(([notation, [name, title, pattern]]) => ({
    name,
    label: title,
    defaultPattern: pattern,
    currentPattern: pattern,
    enabled: asked.length === 0 || asked.includes(notation),
    isCustom: false,
  }));
  const symbol = obj(obj(config.symbols).graphicLocationSymbol);
  return app.addWidget({
    uri: 'widgets/arcgis/coordinate-conversion/',
    label,
    config: {
      inputSettings: { defaultCoordinate: 'dd', format: LATITUDE },
      outputSettings,
      addressSettings: {
        minCandidateScore: 100,
        maxSuggestions: 6,
        useUtilitiesGeocodeService: [],
        displayFullAddress: false,
        geocodeServiceUrl: 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer',
      },
      generalSettings: {
        zoomScale: Number(obj(config.coordinateconversion).zoomScale) || 50_000,
        defaultPointSymbol: symbol.type
          ? symbol
          : {
              type: 'esriSMS',
              style: 'esriSMSCircle',
              color: [21, 99, 184, 255],
              size: 12,
              angle: 0,
              xoffset: 0,
              yoffset: 0,
              outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 255, 255, 255], width: 1 },
            },
      },
    },
    ...useMap,
  });
};

export const timeline: WidgetConverter = (config, label, { app }) => {
  if (config.isHonorWebMap === false)
    app.report.warn(
      'widget',
      label,
      'Its own dates and interval must be set again; it uses the time settings of the web map.',
    );
  return app.addWidget({
    uri: 'widgets/common/timeline/',
    label,
    config: {
      dataSourceType: 'WEB_MAP',
      honorTimeSettings: true,
      timeStyle: 'CLASSIC',
      enablePlayControl: true,
      autoPlay: config.autoPlay === true,
      LoopContinuously: config.loopPlay === true,
      timeSettings: null,
      addSourceByData: false,
      applyFilteringByDefault: true,
      enableDisplayAccuracy: false,
      displayAccuracy: 'second',
    },
    useDataSources: [],
    ...useMap,
  });
};

const STATISTIC_LABELS: Record<string, string> = {
  AVG: 'Average',
  SUM: 'Sum',
  MAX: 'Maximum',
  MIN: 'Minimum',
};

export const summary: WidgetConverter = async (config, label, { app }) => {
  const source = obj(config.summaryLayer);
  const url = text(source.url);
  const layer = await findLayer(
    app,
    text(source.id),
    url && /^https?:/i.test(url) ? url : undefined,
    text(source.name),
  );
  if (!layer) {
    app.report.unsupported('widget', label, 'Its layer is not in the web map; the widget was dropped.');
    return undefined;
  }
  const { ref, info } = layer;
  const lines: string[] = [];
  const fields: string[] = [];
  const add = (title: string, statistic: string, field: string): void => {
    const value = statisticHtml(ref, statistic, field, `${app.nextId('number')}_0`);
    if (!value) {
      app.report.warn('widget', label, `Its number ${title} was left out: ${statistic} has no counterpart.`);
      return;
    }
    lines.push(
      `<p style="text-align: center;"><span style="font-size: 26px;"><strong>${value}</strong></span></p>` +
        `<p style="text-align: center;">${escapeHtml(title)}</p><p>&nbsp;</p>`,
    );
    fields.push(field);
  };
  if (config.showFeatureCount === true)
    add(text(config.featureCountLabel) ?? 'Features', 'count', info.objectIdField);
  for (const entry of list(source.fields)) {
    const field = text(entry.field);
    const type = String(entry.type).toUpperCase();
    if (field)
      add(text(entry.label) ?? `${STATISTIC_LABELS[type] ?? type} ${info.alias(field)}`, type, field);
  }
  if (lines.length === 0) {
    app.report.unsupported('widget', label, 'It has no statistics to show; the widget was dropped.');
    return undefined;
  }
  if (text(source.filterField))
    app.report.warn(
      'widget',
      label,
      `Its list of values of ${info.alias(String(source.filterField))} needs a Filter widget.`,
    );
  if (config.displayCluster === true)
    app.report.warn('widget', label, 'Its clusters on the map must be set in the web map.');
  // The original summarized what the map showed.
  app.noteExtent(ref, label, true);
  const id = addText(app, label, lines.join(''), { padding: { number: [10], unit: 'px' } });
  bindText(app, id, ref, fields);
  return id;
};

/** Text with numbers reads them from the layers it lists. */
export function bindText(app: AppBuilder, id: string, ref: DataSourceRef, fields: readonly string[]): void {
  const widget = app.widgets[id];
  if (!widget) return;
  widget.useDataSourcesEnabled = true;
  widget.useDataSources = [{ ...ref, fields: [...new Set(fields)] }];
}

export const infoSummary: WidgetConverter = async (config, label, { app }) => {
  const views: string[] = [];
  for (const layer of list(config.layerInfos)) {
    const id = text(layer.id) ?? text(layer.layer);
    const path = id && (await app.pathInMap(id));
    if (path) views.push(layerViewId(path));
    else
      app.report.warn(
        'widget',
        label,
        `The layer ${text(layer.label) ?? id ?? 'without id'} is not in the map and was left out.`,
      );
  }
  if (views.length === 0) {
    app.report.unsupported('widget', label, 'None of its layers are in the web map; the widget was dropped.');
    return undefined;
  }
  app.report.warn(
    'widget',
    label,
    'Replaced by a table with the features the map shows, one tab for each layer.',
  );
  return app.addWidget({
    uri: 'widgets/common/table/',
    label,
    config: {
      layersConfig: [],
      mapViewsConfig: {
        [MAP_VIEW_ID]: { customizeLayers: true, customJimuLayerViewIds: views, layersConfig: [] },
      },
      tableMode: 'MAP',
      arrangeType: 'TABS',
      pagingStyle: 'SCROLL',
      pageSize: 50,
      enableAttachments: false,
      enableRelatedRecords: false,
      columnSetting: { responsiveType: 'FIXED', columnWidth: 160, wrapText: false, textAlign: 'start' },
      headerFontSetting: { backgroundColor: '', fontSize: 14, bold: false, color: '' },
      enableSelect: true,
      selectMode: 'SINGLE',
      enableRefresh: false,
      enableDelete: false,
      enableShowHideColumn: true,
      showCount: true,
      editMode: 'SINGLE',
      enableMapExtentFilter: true,
      defaultExtentFilterEnabled: true,
    },
    ...useMap,
  });
};
