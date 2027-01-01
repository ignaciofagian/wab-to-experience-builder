import {
  addText,
  escapeHtml,
  layerViewId,
  list,
  MAP_VIEW_ID,
  obj,
  text,
  useMap,
  type WidgetConverter,
} from '../convert/helpers.ts';
import { statisticHtml } from '../convert/statistics.ts';
import { bindText, findLayer } from './shared.ts';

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
