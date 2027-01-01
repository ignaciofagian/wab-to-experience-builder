import { list, obj, text } from '../src/json.ts';
import type { Json } from '../src/types.ts';
import { create } from './dom.ts';
import type { LayerReader } from './web-map.ts';

const SVG = 'http://www.w3.org/2000/svg';
const COLORS = ['#5e8fd0', '#77b484', '#df6b35', '#dbcf4e', '#9b6ac2', '#58b5c7', '#c4588b', '#8a8f94'];
const MAX_CATEGORIES = 60;

interface Point {
  id: string;
  label: string;
  /** One for each series. */
  values: number[];
}

function shape(name: string, attributes: Record<string, string | number>, content = ''): SVGElement {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  element.textContent = content;
  return element;
}

/** A color that the page can show: those of the theme of the app are not known here. */
const colorOf = (symbol: unknown, index: number): string => {
  const color = text(obj(symbol).color);
  return color && !color.startsWith('var') ? color : (COLORS[index % COLORS.length] ?? '');
};

async function readPoints(webChart: Json, reader: LayerReader): Promise<Point[]> {
  const query = obj(obj(webChart.dataSource).query);
  const statistics = list(query.outStatistics);
  if (statistics.length === 0) throw new Error('This chart shows one value for each feature.');
  const [group] = Array.isArray(query.groupByFieldsForStatistics) ? query.groupByFieldsForStatistics : [];
  const order = obj(webChart.orderOptions).orderByFields;
  const rows = await reader.query({
    outStatistics: JSON.stringify(statistics),
    groupByFieldsForStatistics: text(group),
    orderByFields: Array.isArray(order) ? order.join(',') : undefined,
  });
  const columns = statistics.map(({ outStatisticFieldName }) => String(outStatisticFieldName));
  const [first = {}] = rows;
  if (!text(group))
    return Promise.all(
      columns.map(async (column, index) => ({
        id: column,
        label: (await reader.labelsOf(String(statistics[index]?.onStatisticField))).name,
        values: [Number(first[column] ?? 0)],
      })),
    );
  const { values: names } = await reader.labelsOf(String(group));
  const isDate = obj(obj(list(webChart.axes)[0]).valueFormat).type === 'date';
  const limit = Math.min(Number(query.pageSize) || MAX_CATEGORIES, MAX_CATEGORIES);
  return rows.slice(0, limit).map((row) => {
    const value = row[String(group)];
    const id = String(value ?? '');
    const label = isDate && value !== null ? new Date(Number(value)).toLocaleDateString() : id;
    return { id, label: names.get(id) ?? label, values: columns.map((column) => Number(row[column] ?? 0)) };
  });
}

function drawBars(svg: SVGElement, webChart: Json, points: Point[], width: number, height: number): void {
  const series = list(webChart.series);
  const isLine = series[0]?.type === 'lineSeries';
  const isStacked = String(webChart.stackedType).startsWith('stacked');
  const isRotated = webChart.rotated === true;
  const color = text(obj(obj(obj(list(webChart.axes)[0]).labels).content).color) ?? '#323232';
  const sizeOf = ({ values }: Point): number =>
    isStacked ? values.reduce((sum, value) => sum + value, 0) : Math.max(...values);
  const top = Math.max(...points.map(sizeOf), 0) || 1;
  const [left, bottom] = isRotated ? [90, 4] : [4, 22];
  const along = (isRotated ? height - bottom : width - left) / points.length;
  const across = isRotated ? width - left : height - bottom;
  const every = Math.ceil((isRotated ? 16 : 64) / along);
  const line: string[][] = series.map(() => []);

  for (const [index, point] of points.entries()) {
    const start = index * along;
    let base = 0;
    for (const [part, value] of point.values.entries()) {
      const length = (Math.max(0, value) / top) * across * 0.94;
      const thick = (along * 0.8) / (isStacked ? 1 : point.values.length);
      const at = start + along * 0.1 + (isStacked ? 0 : part * thick);
      const fill = colorOf(obj(series[part]).fillSymbol, part);
      if (isLine) line[part]?.push(`${left + start + along / 2},${across - length}`);
      else if (isRotated)
        svg.append(shape('rect', { x: left + base, y: at, width: length, height: thick, fill }));
      else
        svg.append(
          shape('rect', { x: left + at, y: across - base - length, width: thick, height: length, fill }),
        );
      if (isStacked) base += length;
    }
    if (index % every !== 0) continue;
    const room = isRotated ? 14 : Math.floor((along * every) / 7);
    const label = point.label.length > room ? `${point.label.slice(0, room - 1)}…` : point.label;
    const middle = start + along / 2;
    svg.append(
      isRotated
        ? shape('text', { x: left - 6, y: middle + 4, fill: color, 'text-anchor': 'end' }, label)
        : shape('text', { x: left + middle, y: height - 6, fill: color, 'text-anchor': 'middle' }, label),
    );
  }
  for (const [part, points] of line.entries()) {
    const stroke = colorOf(obj(series[part]).lineSymbol, part);
    if (points.length > 0)
      svg.append(shape('polyline', { points: points.join(' '), fill: 'none', stroke, 'stroke-width': 2 }));
  }
}

/** Part of a ring around a center; angles start at the top, in turns. */
function arc(x: number, y: number, outer: number, inner: number, from: number, to: number): string {
  const at = (radius: number, turn: number): string =>
    `${x + radius * Math.sin(turn * 2 * Math.PI)} ${y - radius * Math.cos(turn * 2 * Math.PI)}`;
  const end = Math.min(to, from + 0.9999);
  const isLarge = end - from > 0.5 ? 1 : 0;
  return `M${at(outer, from)}A${outer} ${outer} 0 ${isLarge} 1 ${at(outer, end)}L${at(inner, end)}A${inner} ${inner} 0 ${isLarge} 0 ${at(inner, from)}z`;
}

function drawPie(svg: SVGElement, webChart: Json, points: Point[], width: number, height: number): void {
  const pie = obj(list(webChart.series)[0]);
  const slices = list(pie.slices);
  const total = points.reduce((sum, { values }) => sum + Math.max(0, values[0] ?? 0), 0) || 1;
  const radius = Math.min(width, height) / 2 - 4;
  let turn = 0;
  for (const [index, { id, values }] of points.entries()) {
    const slice = slices.find(({ sliceId }) => String(sliceId) === id);
    const next = turn + Math.max(0, values[0] ?? 0) / total;
    const inner = (radius * (Number(pie.innerRadius) || 0)) / 100;
    const d = arc(width / 2, height / 2, radius, inner, turn, next);
    svg.append(shape('path', { d, fill: colorOf(slice?.fillSymbol, index) }));
    turn = next;
  }
}

function drawGauge(svg: SVGElement, webChart: Json, value: number, width: number, height: number): void {
  const axis = obj(list(webChart.axes)[0]);
  const [minimum, maximum] = [Number(axis.minimum) || 0, Number(axis.maximum) || 100];
  const share = Math.max(0, Math.min(1, (value - minimum) / (maximum - minimum || 1)));
  const radius = Math.min(width / 2, height / 1.4) - 6;
  const [x, y] = [width / 2, height / 2 + radius * 0.3];
  const color = colorOf(obj(axis.needle).symbol, 0);
  const label = text(obj(obj(axis.innerLabel).content).color) ?? '#323232';
  const format = obj(obj(axis.valueFormat).intlOptions);
  const track = { d: arc(x, y, radius, radius * 0.82, -0.3, 0.3), fill: color };
  svg.append(
    shape('path', { ...track, opacity: 0.3 }),
    shape('path', { ...track, d: arc(x, y, radius, radius * 0.82, -0.3, -0.3 + 0.6 * share) }),
    shape(
      'text',
      { x, y, fill: label, 'text-anchor': 'middle', 'font-size': 20 },
      value.toLocaleString(undefined, format),
    ),
  );
}

/** Draws a chart with its data and colors. It is simpler than the one of Experience Builder. */
export async function drawChart(element: HTMLElement, webChart: Json, reader: LayerReader): Promise<void> {
  const points = await readPoints(webChart, reader);
  const background = text(webChart.background);
  if (background && !background.startsWith('var')) element.style.backgroundColor = background;
  const title = obj(webChart.title);
  const heading = title.visible === true ? text(obj(title.content).text) : undefined;
  const name = create('strong', heading);
  if (heading) {
    name.style.color = text(obj(title.content).color) ?? '';
    element.append(name);
  }
  const svg = document.createElementNS(SVG, 'svg');
  element.append(svg);
  const width = Math.max(40, element.clientWidth - 24);
  const height = Math.max(40, element.clientHeight - 16 - name.offsetHeight);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const [kind] = list(webChart.series);
  if (kind?.type === 'gaugeSeries') drawGauge(svg, webChart, points[0]?.values[0] ?? 0, width, height);
  else if (kind?.type === 'pieSeries') drawPie(svg, webChart, points, width, height);
  else drawBars(svg, webChart, points, width, height);
}
