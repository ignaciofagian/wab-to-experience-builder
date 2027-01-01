import type { DataSourceRef, Json, LayoutItem } from '../types.ts';
import { cleanGrid } from '../clean.ts';
import type { LayerInfo } from '../convert/app-builder.ts';
import { background, gridCells, type GridNode } from '../layout/arrangement.ts';
import { addChart, addGauge, type ChartMode } from './charts.ts';
import { bindText } from './shared.ts';
import { convertExpression, type WabExpression } from '../convert/expression.ts';
import {
  addHtml,
  addImage,
  addText,
  escapeHtml,
  list,
  obj,
  text,
  texts,
  type WidgetContext,
  type WidgetConverter,
} from '../convert/helpers.ts';
import { statisticHtml, type NumberFormat } from '../convert/statistics.ts';

interface Source {
  ref: DataSourceRef;
  info: LayerInfo;
}

/** Layer an infographic reads: one of the web map, or one the app defines apart. */
async function sourceOf(config: Json, label: string, context: WidgetContext): Promise<Source | undefined> {
  const { app } = context;
  const own = obj(config.dataSource);
  const shared = obj(context.dataSources[String(own.frameWorkDsId)]);
  // Statistics computed beforehand have fields the layer does not have.
  if (own.dataSourceType === 'DATA_SOURCE_FROM_FRAMEWORK' && shared.type !== 'Features') return undefined;
  const id = text(own.layerId);
  const url = text(shared.url);
  const name = text(own.name) ?? 'Layer';
  let ref = await app.layerRef(id, url, name, []);
  if (!ref) return undefined;
  const filter = obj(shared.filter);
  if (list(filter.parts).length > 0) {
    const { expression, unsupported } = convertExpression(filter as WabExpression);
    const sql = text(filter.expr) ?? '';
    if (unsupported.length > 0)
      app.report.warn(
        'widget',
        label,
        `It uses the whole layer; its filter must be set again: ${sql || unsupported.join(', ')}.`,
      );
    else ref = app.addDataView(ref, name, { ...expression, sql, displaySQL: sql });
  }
  return { ref, info: await app.layerInfo(id, url) };
}

const CENTER = { start: 'left', left: 'left', end: 'right', right: 'right' } as Record<string, string>;

/** Font, size, color and alignment the author chose. */
function styled(html: string, config: Json): string {
  const settings = obj(config.font);
  const font = obj(settings.font);
  const align = CENTER[String(obj(obj(config.background).alignment).horizontal)] ?? 'center';
  const style = [
    text(font.fontFamily) && `font-family: ${String(font.fontFamily).replace(/["<>;]/g, '')}`,
    `font-size: ${Number(settings.fontSize) || 20}px`,
    text(settings.textColor) && `color: ${String(settings.textColor).replace(/["<>;]/g, '')}`,
  ].filter(Boolean);
  let content = `<span style="${style.join('; ')};">${html}</span>`;
  if (font.bold === true) content = `<strong>${content}</strong>`;
  if (font.italic === true) content = `<em>${content}</em>`;
  if (font.underline === true) content = `<u>${content}</u>`;
  return `<p style="text-align: ${align};">${content}</p>`;
}

function center(context: WidgetContext, id: string, config: Json): void {
  const widget = context.app.widgets[id];
  const vertical = String(obj(obj(config.background).alignment).vertical);
  const verticalAlignment = vertical === 'top' || vertical === 'bottom' ? vertical : 'middle';
  if (widget) widget.config.style = { verticalAlignment, wrap: true };
}

function addNumber(config: Json, label: string, source: Source, context: WidgetContext): string | undefined {
  const { app } = context;
  const statistics = list(config.statistics);
  const value = obj(statistics.find(({ type }) => type === 'value')?.config);
  const statistic = obj(value.value);
  const type = text(statistic.type);
  if (value.type !== 'stat' || !type) return undefined;
  const field = text(statistic.field) ?? source.info.objectIdField;
  const format = obj(config.dataFormat);
  const html = statisticHtml(source.ref, type, field, `${app.nextId('number')}_0`, format as NumberFormat);
  if (!html) return undefined;
  const affix = (key: string): string => escapeHtml(typeof format[key] === 'string' ? format[key] : '');
  const id = addText(app, label, styled(`${affix('prefix')}${html}${affix('suffix')}`, config));
  center(context, id, config);
  bindText(app, id, source.ref, [field]);
  if (list(config.indicators).length > 0)
    app.report.warn('widget', label, 'The colors that changed with the value of the number are not kept.');
  if (text(format.unit) && format.unit !== 'none')
    app.report.warn('widget', label, `The number is shown whole, not in ${String(format.unit)}s.`);
  return id;
}

/** Numbers of a gauge that were fixed; the rest came from other statistics. */
function gaugeRange(config: Json): [number, number] | undefined {
  const range = list(config.statistics)
    .filter(({ type }) => type === 'range')
    .map(({ config: entry }) => obj(entry))
    .filter(({ type }) => type === 'fixed')
    .map(({ value }) => Number(value))
    .filter(Number.isFinite);
  const [minimum, maximum] = range;
  return minimum !== undefined && maximum !== undefined && maximum > minimum ? [minimum, maximum] : undefined;
}

function addGaugeFrom(
  config: Json,
  label: string,
  source: Source,
  context: WidgetContext,
): string | undefined {
  const { app } = context;
  const value = obj(list(config.statistics).find(({ type }) => type === 'value')?.config);
  const statistic = obj(value.value);
  const type = text(statistic.type);
  if (value.type !== 'stat' || !type) return undefined;
  const display = obj(config.display);
  const range = gaugeRange(config);
  if (!range) app.report.warn('widget', label, 'The ends of its gauge must be set: it goes from 0 to 100.');
  if (list(config.indicators).length > 0)
    app.report.warn('widget', label, 'The colors that changed with the value of the gauge are not kept.');
  const [minimum, maximum] = range ?? [0, 100];
  return addGauge(app, {
    label,
    ref: source.ref,
    field: text(statistic.field) ?? source.info.objectIdField,
    statistic: type,
    minimum,
    maximum,
    background: text(display.backgroundColor),
    textColor: text(obj(display.dataLabels).textColor),
    gaugeColor: text(display.gaugeColor),
    decimalPlaces: Number(obj(obj(display.currentValue).dataFormat).decimalPlaces ?? 2),
  });
}

async function addChartFrom(
  config: Json,
  label: string,
  source: Source,
  context: WidgetContext,
): Promise<string | undefined> {
  const { app } = context;
  const data = obj(config.data);
  const display = obj(config.display);
  const mode = text(data.mode) as ChartMode | undefined;
  const category = text(data.clusterField);
  const values = texts(data.valueFields);
  if (!mode || (mode !== 'field' && !category) || (mode !== 'count' && values.length === 0)) return undefined;
  const type = String(data.type);
  const styles = list(obj(display.seriesStyle).styles);
  const custom = list(obj(obj(display.seriesStyle).customColor).categories);
  const horizontal = type === 'bar' || type === 'stacked_bar';
  const [categoryAxis, valueAxis] = horizontal
    ? [obj(display.yAxis), obj(display.xAxis)]
    : [obj(display.xAxis), obj(display.yAxis)];
  const styleOf = (part: Json): Json => obj(part.textStyle);
  const first = [obj(display.legend), categoryAxis, valueAxis, obj(display.dataLabel)].map(styleOf);
  if (Object.keys(obj(display.marks)).length > 0)
    app.report.warn('widget', label, 'The guide lines of its chart must be drawn again.');
  return addChart(app, {
    label,
    ref: source.ref,
    info: source.info,
    mode,
    type,
    ...(category ? { category } : {}),
    values,
    operation: text(data.operation),
    sort: obj(data.sortOrder),
    maxLabels: Number(data.maxLabels) || undefined,
    stack: Boolean(display.stack) && display.stack !== 'off',
    area: display.area === true,
    innerRadius: Number(display.innerRadius) || 0,
    colors: Object.fromEntries(
      styles.flatMap((entry) => {
        const [color] = texts(obj(entry.style).color);
        return color ? [[String(entry.name), color]] : [];
      }),
    ),
    palette: styles.flatMap((entry) => texts(obj(entry.style).color)),
    labels: Object.fromEntries(
      styles.flatMap((entry) => (text(entry.label) ? [[String(entry.name), String(entry.label)]] : [])),
    ),
    slices:
      custom.length === 0
        ? undefined
        : custom.flatMap((entry) =>
            text(entry.color)
              ? [{ id: String(entry.id), label: String(entry.label ?? entry.id), color: String(entry.color) }]
              : [],
          ),
    background: text(display.backgroundColor),
    textColor: first.map(({ color }) => text(color)).find(Boolean),
    fontSize: first.map(({ fontSize }) => Number(fontSize)).find((size) => size > 0),
    legend: obj(display.legend).show === true,
    dataLabels: obj(display.dataLabel).show === true,
    showCategoryAxis: categoryAxis.show !== false,
    showValueAxis: valueAxis.show !== false,
    valueAxisTitle: text(valueAxis.name),
  });
}

/** Panel with the texts, images, numbers, gauges and charts of an infographic, where the author put them. */
export const infographic: WidgetConverter = async (config, label, context) => {
  const { app } = context;
  const pieces = list(config.dijits).filter(({ visible }) => visible !== false);
  const needsData = pieces.some(({ type }) => ['number', 'gauge', 'chart'].includes(String(type)));
  const source = needsData ? await sourceOf(config, label, context) : undefined;
  if (needsData && !source) {
    app.report.unsupported(
      'widget',
      label,
      'Its data does not come from a layer of the map; the widget was dropped.',
    );
    return undefined;
  }

  const ids = new Map<string, string>();
  const colors: string[] = [];
  for (const piece of pieces) {
    const own = obj(piece.config);
    const type = String(piece.type);
    const link = text(obj(own.background).link);
    const color = text(obj(own.background).backgroundColor) ?? text(obj(own.display).backgroundColor);
    let id: string | undefined;
    if (type === 'text') {
      if (!text(own.text)) continue;
      const plain = escapeHtml(String(own.text)).replace(/\r?\n/g, '<br>');
      const lines = link ? `<a href="${escapeHtml(link)}">${plain}</a>` : plain;
      id = addHtml(context, `${label} text`, styled(lines, own));
      center(context, id, own);
    } else if (type === 'image') {
      if (!text(own.image)) continue;
      id = addImage(context, `${label} image`, String(own.image), text(own.alt) ?? '', link);
    } else if (source && type === 'number') id = addNumber(own, label, source, context);
    else if (source && type === 'gauge') id = addGaugeFrom(own, label, source, context);
    else if (source && type === 'chart') id = await addChartFrom(own, label, source, context);
    if (!id) {
      app.report.warn('widget', label, `Its ${type} has no settings that can be converted.`);
      continue;
    }
    if (color) {
      colors.push(color);
      if (type !== 'chart' && type !== 'gauge') app.addStyle(id, background(color));
    }
    ids.set(String(piece.id), id);
  }
  if (ids.size === 0) {
    app.report.unsupported('widget', label, 'It has no content that can be converted.');
    return undefined;
  }

  if (source) {
    const extent = obj(config.dataSource).filterByExtent;
    app.noteExtent(source.ref, label, extent === 'on' || extent === true);
  }

  const nodes = cleanGrid(obj(config.layout).definition) ?? [];
  const cells = gridCells(nodes.map(toCells), new Set(ids.keys()), undefined, 'column');
  const placed = new Set<string>();
  const items: LayoutItem[] = [];
  const percent = (value: number): string => `${Math.round(value * 100) / 100}%`;
  const add = (id: string, left: number, top: number, width: number, height: number): void => {
    placed.add(id);
    items.push({
      type: 'WIDGET',
      widgetId: ids.get(id) ?? '',
      bbox: { left: percent(left), top: percent(top), width: percent(width), height: percent(height) },
      setting: {
        autoProps: { left: false, right: true, top: false, bottom: true },
        vCenter: false,
        hCenter: false,
      },
    });
  };
  for (const cell of cells)
    if (!placed.has(cell.id)) add(cell.id, cell.left, cell.top, cell.width, cell.height);
  // A piece the layout does not mention would be lost otherwise.
  for (const [piece, id] of ids)
    if (!placed.has(piece)) {
      if (cells.length === 0 && ids.size === 1) add(piece, 0, 0, 100, 100);
      else {
        app.report.warn(
          'widget',
          label,
          `${app.widgets[id]?.label}: left out, it has no place in the layout.`,
        );
        app.removeWidget(id);
      }
    }

  const layout = app.addLayout(items, label);
  return app.addWidget({
    uri: 'widgets/layout/fixed/',
    label,
    config: {},
    layouts: { DEFAULT: { LARGE: layout } },
    ...(colors[0] ? { style: background(colors[0]) } : {}),
  });
};

/** Each piece sits in a stack of one; the cell takes the size of the stack and the id of the piece. */
function toCells(node: GridNode): GridNode {
  if (node.type === 'row' || node.type === 'column')
    return { ...node, content: (node.content ?? []).map(toCells) };
  const inner = node.content?.[0];
  return inner ? { ...toCells(inner), width: node.width, height: node.height } : node;
}
