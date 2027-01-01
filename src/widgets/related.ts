import type { DataSourceRef, Json } from '../types.ts';
import { MAP_WIDGET_ID, type AppBuilder } from '../convert/app-builder.ts';
import { place } from '../layout/arrangement.ts';
import { addChart } from './charts.ts';
import { findLayer, hexColor, tabbed, type Layer } from './shared.ts';
import { list, obj, plainText, text, type WidgetConverter } from '../convert/helpers.ts';
import { titleField, type Setup } from './near-me-setups.ts';
import { convertSetup } from './near-me.ts';

/** Widgets that show what is related to a feature: selecting the feature selects its related records. */

/** Fields that relate two layers; `unknown` when a service could not be read, nothing without a relationship. */
function relationship(
  from: Layer,
  to: Layer,
  id: unknown,
): { from: string; to: string } | 'unknown' | undefined {
  if (!from.info.known || !to.info.known) return 'unknown';
  const other = /\/(\d+)$/.exec(to.info.url ?? '')?.[1];
  const candidates = from.info.relationships.filter((one) => String(one.relatedTableId) === other);
  const own = candidates.find((one) => one.id === id) ?? candidates[0];
  if (!own) return undefined;
  const target = to.info.relationships.find((one) => one.id === own.id && one.role !== own.role);
  // These keep their keys in a table of their own.
  const isMany = own.cardinality === 'esriRelCardinalityManyToMany';
  const [fromKey, toKey] = [text(own.keyField), text(target?.keyField)];
  if (isMany || !fromKey || !toKey) return 'unknown';
  const real = ({ info }: Layer, key: string): string =>
    info.fields.find(({ name }) => name.toLowerCase() === key.toLowerCase())?.name ?? key;
  return { from: real(from, fromKey), to: real(to, toKey) };
}

/** Only the records selected; it is empty until something is. */
const selectionOf = ({ fields: _, ...ref }: DataSourceRef): DataSourceRef => ({
  ...ref,
  dataSourceId: `${ref.dataSourceId}-selection`,
  dataViewId: 'selection',
});

const withKey = ({ fields: _, ...ref }: DataSourceRef, key: string | undefined): DataSourceRef => ({
  ...ref,
  fields: key ? [key] : [],
});

function selectRelated(
  app: AppBuilder,
  widgetId: string,
  from: Layer,
  to: Layer,
  keys: { from: string; to: string } | 'unknown',
): void {
  const [own, other] = keys === 'unknown' ? [] : [keys.from, keys.to];
  const source = withKey(from.ref, own);
  const target = withKey(to.ref, other);
  app.addDataMessage(widgetId, 'DATA_RECORDS_SELECTION_CHANGE', 'select data record action', {
    messageUseDataSource: source,
    actionUseDataSource: target,
    sqlExprObj: null,
    enabledDataRelationShip: true,
    ...(keys === 'unknown'
      ? { connectionType: 'USE_LAYERS_RELATIONSHIP' }
      : {
          connectionType: 'SET_CUSTOM_FIELDS',
          fieldConditions: [{ messageField: keys.from, actionField: keys.to }],
        }),
  });
}

const NO_RELATIONSHIP = 'Its layers are no longer related in their service; the widget was dropped.';

/** Finds the area of an address and the place related to it, such as a polling place. */
export const districtLookup: WidgetConverter = async (config, label, context) => {
  const { app } = context;
  const read = (settings: Json): Promise<Layer | undefined> =>
    findLayer(app, text(settings.id), text(settings.url), text(settings.title));
  const settings = obj(config.precinctLayerInfo);
  const areas = await read(settings);
  const places = await read(obj(config.pollingPlaceLayerInfo));
  if (!areas?.ref.rootDataSourceId || !places) {
    app.report.unsupported('widget', label, 'Its layers are not in the web map; the widget was dropped.');
    return undefined;
  }
  const keys = relationship(areas, places, obj(config.pollingPlaceLayerInfo).relationShipId);
  if (!keys) {
    app.report.unsupported('widget', label, NO_RELATIONSHIP);
    return undefined;
  }
  const popup = obj(settings.popupInfo);
  const setup: Setup = {
    analyses: [
      {
        type: 'proximity',
        id: text(settings.id),
        url: text(settings.url),
        label: areas.name,
        displayField: titleField(popup.title),
        fields: list(popup.fieldInfos)
          .filter(({ visible }) => visible === true)
          .flatMap(({ fieldName }) => text(fieldName) ?? []),
        intersects: true,
      },
    ],
    search: obj(config.searchSourceSettings),
    noResults: text(config.errorMessage),
    highlight: hexColor(config.highlightColor),
    distance: 0,
    unit: 'miles',
    showDistance: false,
    tools: { point: true, line: false, polygon: false },
    clicks: config.showLocationTool === false,
    hiddenLayers: 'analyze',
    directions: config.enableDirection === true ? { routeUrl: text(config.routeService) } : undefined,
    lost: [],
  };
  const known = new Set(Object.keys(app.widgets));
  const panel = await convertSetup(setup, label, context, () => undefined);
  const nearMe = Object.values(app.widgets).find(
    ({ id, uri }) => !known.has(id) && uri === 'widgets/arcgis/near-me/',
  );
  if (!panel || !nearMe) return undefined;
  if (keys !== 'unknown')
    nearMe.useDataSources = (nearMe.useDataSources ?? []).map((ref) => ({
      ...ref,
      fields: [...new Set([...(ref.fields ?? []), keys.from])],
    }));
  selectRelated(app, nearMe.id, areas, places, keys);

  const selected = selectionOf(places.ref);
  const details = app.addWidget({
    uri: 'widgets/arcgis/feature-info/',
    label: places.name,
    config: {
      useMapWidget: false,
      dsConfigs: [
        {
          id: 'related',
          label: places.name,
          useDataSourceId: selected.dataSourceId,
          contentConfig: { title: true, fields: true, media: true, attachments: true, lastEditInfo: false },
        },
      ],
      featureNavigator: true,
      clearSelection: false,
      noDataMessage: places.name,
    },
    useDataSources: [{ ...selected, useFieldsInPopupInfo: true } as DataSourceRef],
  });
  app.report.info(
    'widget',
    label,
    `The ${places.name} of the area found is shown below it. With several areas, the reader selects one.`,
  );
  const across = { left: false, right: false, top: false, bottom: false };
  const layout = app.addLayout(
    [
      place(panel, { left: '0px', right: '0px', top: '0px', bottom: '45%' }, across),
      place(details, { left: '0px', right: '0px', top: '55%', bottom: '0px' }, across),
    ],
    label,
  );
  return app.addWidget({
    uri: 'widgets/layout/fixed/',
    label,
    config: {},
    layouts: { DEFAULT: { LARGE: layout } },
  });
};

const CHART_TYPES: Record<string, string> = {
  BarChart: 'bar',
  LineChart: 'line',
  PieChart: 'pie',
};

/** Charts of the records related to the feature chosen in the map. */
export const relatedTableCharts: WidgetConverter = async (config, label, { app }) => {
  const ids: string[] = [];
  const linked = new Set<string>();
  const lost = new Set<string>();
  for (const [index, entry] of list(config.charts).entries()) {
    const settings = obj(entry.chartConfig);
    const name = plainText(text(settings.sectionTitle)) || `${label} ${index + 1}`;
    const subject = `${label}: ${name}`;
    const drop = (reason: string): void => app.report.unsupported('widget', subject, reason);
    const { polygonLayerInfo, relatedLayerInfo } = obj(entry.layerDetails);
    const [main, related] = [obj(polygonLayerInfo), obj(relatedLayerInfo)];
    const from = await findLayer(app, text(main.id), text(main.url), text(main.title));
    // Its features are chosen by clicking them in the map.
    if (!from?.ref.rootDataSourceId) {
      drop('Its layer is not in the web map.');
      continue;
    }
    const to = await findLayer(app, text(related.id), text(related.url), text(related.title));
    const keys = to && relationship(from, to, related.relationShipId);
    if (!to || !keys) {
      drop('Its layers are no longer related in their service.');
      continue;
    }
    const type = CHART_TYPES[String(settings.chartType)];
    const isField = (name: string | undefined): string | undefined =>
      name === 'esriCTEmptyOption' ? undefined : name;
    const value = isField(text(settings.dataSeriesField));
    // Without a field for the labels, each record had its own bar.
    const category = isField(text(settings.labelField)) ?? to.info.objectIdField;
    if (!type || !value) {
      drop('Its kind of chart or its fields have no counterpart.');
      continue;
    }
    const pair = `${from.ref.dataSourceId} ${to.ref.dataSourceId}`;
    if (!linked.has(pair)) {
      selectRelated(app, MAP_WIDGET_ID, from, to, keys);
      if (app.popupOff(from.ref))
        app.report.warn(
          'widget',
          label,
          `Turn on the pop-ups of the layer ${from.name} in the web map: without them its features cannot be selected.`,
        );
    }
    linked.add(pair);

    const color = obj(settings.chartColor);
    const single = color.colorType === 'SingleColor' ? hexColor(color.colorInfo) : undefined;
    if (color.colorType && !single) lost.add('the colors by value');
    if (text(settings.description)) lost.add('the descriptions');
    if (text(settings.labelYAxis)) lost.add('the titles of the category axes');
    const full = plainText(text(settings.chartTitle));
    // Titles could have values of the feature, which a chart cannot show.
    const title = full.replace(/\{[^{}]*\}/g, '').trim();
    if (title !== full.trim()) lost.add('the values of the feature in the titles');
    const axis = plainText(text(settings.labelXAxis))
      .replace(/\{[^{}]*\}/g, '')
      .trim();
    ids.push(
      await addChart(app, {
        label: name,
        title: title || name,
        ref: selectionOf(to.ref),
        info: to.info,
        mode: 'feature',
        type,
        category,
        values: [value],
        sort: { isAsc: true, isLabelAxis: true },
        palette: single ? [single] : [],
        ...(axis ? { valueAxisTitle: axis } : {}),
      }),
    );
  }
  if (ids.length === 0) {
    app.report.unsupported('widget', label, 'None of its charts could be converted; the widget was dropped.');
    return undefined;
  }
  if (list(obj(config.searchSourceSettings).sources).length > 0) lost.add('its search box');
  app.report.warn(
    'widget',
    label,
    `Its charts are empty until a feature is selected in the map.${lost.size > 0 ? ` Not carried over: ${[...lost].join(', ')}.` : ''}`,
  );
  return tabbed(app, label, ids);
};
