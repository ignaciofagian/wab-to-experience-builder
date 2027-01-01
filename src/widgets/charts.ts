import type { DataSourceRef, Json } from '../types.ts';
import type { AppBuilder, LayerInfo } from '../convert/app-builder.ts';

export type ChartMode = 'feature' | 'category' | 'count' | 'field';

export interface ChartInput {
  label: string;
  title?: string;
  ref: DataSourceRef;
  info: LayerInfo;
  mode: ChartMode;
  /** `bar` is horizontal and `column` vertical, in both products. */
  type: string;
  category?: string;
  values: readonly string[];
  operation?: string;
  sort?: { isAsc?: boolean; isLabelAxis?: unknown; field?: string };
  /** Condition of the data, only used to read the categories. */
  where?: string;
  maxLabels?: number;
  stack?: string | boolean;
  area?: boolean;
  /** Percentage of the radius left empty in the middle of a pie. */
  innerRadius?: number;
  /** Colors by value field, or in order. */
  colors?: Record<string, string>;
  palette?: readonly string[];
  /** Colors by category, for pies. */
  slices?: ReadonlyArray<{ id: string; label: string; color: string }>;
  labels?: Record<string, string>;
  background?: string;
  textColor?: string;
  fontSize?: number;
  legend?: boolean;
  dataLabels?: boolean;
  showCategoryAxis?: boolean;
  showValueAxis?: boolean;
  valueAxisTitle?: string;
  /** Shows the selection buttons over the chart. */
  tools?: boolean;
}

const CHART_VERSION = '25.0.0';
const PALETTE = ['#5E8FD0', '#77B484', '#DF6B35', '#DBCF4E', '#41546D', '#8257C2', '#D6558B'];
const TEXT = 'var(--sys-color-surface-paper-text)';
const LINE = 'var(--sys-color-divider-primary)';
const PAPER = 'var(--sys-color-surface-paper)';

const OPERATIONS: Record<string, string> = {
  sum: 'sum',
  average: 'avg',
  avg: 'avg',
  max: 'max',
  min: 'min',
  count: 'count',
};

function chartText(color: string, size: number, content?: string, visible = Boolean(content)): Json {
  return {
    type: 'chartText',
    visible,
    content: {
      type: 'esriTS',
      color,
      font: { family: 'inherit', size, style: 'normal', weight: 'normal', decoration: 'none' },
      horizontalAlignment: 'center',
      verticalAlignment: 'middle',
      text: content ?? '',
    },
  };
}

const line = (color: string, width: number, style = 'esriSLSSolid'): Json => ({
  type: 'esriSLS',
  style,
  color,
  width,
});

const area = (color: string, width = 0): Json => ({
  type: 'esriSFS',
  style: 'esriSFSSolid',
  color,
  outline: line('var(--sys-color-divider-secondary)', width),
});

const decimal = (digits: number): Json => ({
  type: 'number',
  intlOptions: {
    style: 'decimal',
    useGrouping: true,
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  },
});

/** The chart computes its own data source, which other widgets and the builder read. */
function addOutput(
  app: AppBuilder,
  id: string,
  input: { ref: DataSourceRef; label: string },
  columns: Record<string, Json>,
): string {
  const output = `${id}_output`;
  const { ref } = input;
  const label = `${input.label} statistics`;
  const field = (name: string, type: string, esriType: string, alias = name): Json => ({
    jimuName: name,
    name,
    type,
    esriType,
    alias,
  });
  app.dataSources[output] = {
    id: output,
    type: 'FEATURE_LAYER',
    label,
    originDataSources: [{ ...ref, fields: undefined }],
    isOutputFromWidget: true,
    isDataInDataSourceInstance: true,
    schema: {
      idField: '__outputid__',
      label,
      fields: { __outputid__: field('__outputid__', 'NUMBER', 'esriFieldTypeOID', 'OBJECTID'), ...columns },
    },
  };
  return output;
}

export async function addChart(app: AppBuilder, input: ChartInput): Promise<string> {
  const { ref, info, mode, category, sort, labels = {}, colors = {}, palette = [] } = input;
  const isPie = input.type === 'pie' || input.type === 'donut';
  const isLine = input.type === 'line' || input.type === 'area';
  const rotated = input.type === 'bar' || input.type === 'stacked_bar';
  const stacked = Boolean(input.stack) || input.type.startsWith('stacked');
  const operation = OPERATIONS[(input.operation ?? 'sum').toLowerCase()] ?? 'sum';
  const textColor = input.textColor ?? TEXT;
  const size = input.fontSize ?? 12;
  const nameOf = (field: string): string => labels[field] ?? info.alias(field);
  const colorOf = (field: string, index: number): string =>
    colors[field] ?? palette[index % Math.max(1, palette.length)] ?? PALETTE[index % PALETTE.length] ?? LINE;

  // One entry per series: the field, and the column that holds its result.
  const values =
    mode === 'count'
      ? [{ field: info.objectIdField, column: `count_of_${info.objectIdField}`, statistic: 'count' }]
      : input.values.map((field) => ({
          field,
          column: mode === 'category' ? `${operation}_of_${field}` : field,
          statistic: operation,
        }));
  const x = mode === 'field' ? 'name' : (category ?? '');
  const series =
    mode === 'field'
      ? [{ field: 'value', column: 'value', name: 'Statistics by field' }]
      : values.map(({ field, column }) => ({
          field,
          column,
          name: mode === 'count' ? 'Count' : nameOf(field),
        }));

  const outStatistics = values.map(({ field, column, statistic }) => ({
    statisticType: statistic,
    onStatisticField: field,
    outStatisticFieldName: column,
  }));
  const query: Json = {
    ...(mode === 'field' ? {} : { groupByFieldsForStatistics: [x] }),
    ...(mode === 'feature' ? { outFields: values.map(({ field }) => field) } : { outStatistics }),
    ...(input.maxLabels ? { pageSize: input.maxLabels } : {}),
  };

  const template = isPie
    ? input.type === 'donut' || (input.innerRadius ?? 0) > 0
      ? 'donut'
      : 'pie'
    : isLine
      ? input.area || input.type === 'area'
        ? 'area'
        : 'line'
      : `${stacked ? 'stacked-' : ''}${rotated ? 'bar' : 'column'}`;
  const dataLabels = chartText(textColor, Math.min(size, 12), '', input.dataLabels === true);

  // Each slice of a pie names its color, so the values of the field are needed.
  const categories =
    isPie && mode !== 'field' && category && !input.slices?.length && palette.length > 1
      ? await app.fieldValues(info, category, input.where)
      : [];
  if (sort?.isLabelAxis && sort.isAsc === false) categories.reverse();
  const own =
    input.slices ?? categories.map((entry, index) => ({ ...entry, color: colorOf(entry.id, index) }));
  const pieSlices =
    mode === 'field'
      ? values.map(({ field }, index) => ({
          sliceId: field,
          label: nameOf(field),
          fillSymbol: area(colorOf(field, index), 1),
        }))
      : own.map(({ id, label, color }) => ({
          sliceId: id,
          label,
          fillSymbol: area(color, 1),
        }));

  const chartSeries = series.map(({ field, column, name }, index): Json => {
    const color = colorOf(field, index);
    const common = { id: field, name, x, y: column, dataLabels, dataTooltipVisible: true };
    if (isPie)
      return {
        type: 'pieSeries',
        ...common,
        innerRadius: template === 'donut' ? input.innerRadius || 60 : 0,
        startAngle: 0,
        endAngle: 360,
        displayNumericValueOnDataLabel: false,
        displayPercentageOnDataLabel: true,
        displayNumericValueOnTooltip: true,
        displayPercentageOnTooltip: true,
        dataLabelsOffset: 0,
        sliceGrouping: { sliceId: '__other-slice__', percentageThreshold: 0, label: 'Other' },
        numericValueFormat: decimal(2),
        percentValueFormat: {
          type: 'number',
          intlOptions: { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: 1 },
        },
        fillSymbol: area(color, 1),
        binTemporalData: false,
        optimizeDataLabelsOverlapping: true,
        ...(pieSlices.length > 0 ? { slices: pieSlices } : {}),
      };
    if (isLine)
      return {
        type: 'lineSeries',
        ...common,
        binTemporalData: false,
        lineSymbol: line(color, 2),
        lineSmoothed: false,
        showArea: template === 'area',
        ...(template === 'area' ? { areaColor: color } : {}),
        markerVisible: true,
        markerSymbol: {
          type: 'esriSMS',
          style: 'esriSMSCircle',
          color,
          size: 5,
          outline: line(color, 0),
        },
      };
    return {
      type: 'barSeries',
      ...common,
      fillSymbol: area(color),
      binTemporalData: false,
      hideOversizedStackedLabels: false,
    };
  });

  const axis = (visible: boolean, valueFormat: Json, title?: string): Json => ({
    type: 'chartAxis',
    visible,
    isLogarithmic: false,
    title: chartText(textColor, size, title),
    labels: chartText(textColor, size, '', visible),
    valueFormat,
    lineSymbol: line(LINE, 1),
    grid: line(LINE, 0, 'esriSLSDash'),
  });
  const isDate = info.type(x) === 'DATE';
  const isNumber = info.type(x) === 'NUMBER';
  const categoryFormat: Json = isDate
    ? { type: 'date', intlOptions: { dateStyle: 'short' } }
    : isNumber
      ? { type: 'number', intlOptions: { style: 'decimal', useGrouping: false } }
      : { type: 'category', characterLimit: 16 };

  const byLabel = Boolean(sort?.isLabelAxis) || (!sort?.field && mode !== 'field');
  const direction = sort?.isAsc === false ? 'DESC' : 'ASC';
  const sorted = byLabel ? x : (values.find(({ field }) => field === sort?.field) ?? values[0])?.column;
  const orderOptions =
    mode === 'field'
      ? undefined
      : {
          orderByFields: [`${sorted} ${direction}`],
          data: {
            orderType: byLabel ? 'arcgis-charts-category' : 'arcgis-charts-y-value',
            orderBy: direction,
          },
        };

  const showLegend = input.legend ?? (isPie || series.length > 1);
  const webChart: Json = {
    version: CHART_VERSION,
    id: template,
    type: 'chart',
    dataSource: { query },
    colorMatch: isPie && pieSlices.length === 0,
    ...(isPie || isLine ? {} : { rotated, stackedType: stacked ? 'stacked' : 'sideBySide' }),
    series: chartSeries,
    ...(isPie
      ? {}
      : {
          axes: [
            axis(input.showCategoryAxis !== false, categoryFormat),
            axis(input.showValueAxis !== false, decimal(2), input.valueAxisTitle),
          ],
        }),
    background: input.background ?? PAPER,
    title: chartText(textColor, 16, input.title),
    footer: chartText(textColor, 12),
    legend: {
      type: 'chartLegend',
      visible: showLegend,
      title: chartText(textColor, 12),
      body: (chartText(textColor, size) as { content: Json }).content,
      position: isPie ? 'right' : 'bottom',
      labelMaxWidth: 200,
    },
    ...(orderOptions ? { orderOptions } : {}),
  };

  const id = app.nextId('widget');
  const column = (name: string, type: string, esriType: string, alias: string, origin: string[]): Json => ({
    jimuName: name,
    name,
    type,
    esriType,
    alias,
    originFields: origin,
  });
  const columns: Record<string, Json> =
    mode === 'field'
      ? {
          name: column('name', 'STRING', 'esriFieldTypeString', 'Name', [...input.values]),
          value: column('value', 'NUMBER', 'esriFieldTypeDouble', 'Value', [...input.values]),
        }
      : Object.fromEntries([
          [x, column(x, info.type(x), info.esriType(x), info.alias(x), [x])],
          ...values.map(({ field, column: name }) => [
            name,
            column(name, 'NUMBER', 'esriFieldTypeDouble', nameOf(field), [field]),
          ]),
        ]);
  const fields = [...new Set([...(category ? [category] : []), ...values.map(({ field }) => field)])];
  return app.addWidget(
    {
      uri: 'widgets/common/chart/',
      label: input.label,
      config: { template, webChart, tools: { cursorEnable: input.tools === true } },
      enableDataAction: input.tools === true,
      useDataSources: [{ ...ref, fields }],
      outputDataSources: [addOutput(app, id, input, columns)],
    },
    id,
  );
}

export interface GaugeInput {
  label: string;
  ref: DataSourceRef;
  field: string;
  statistic: string;
  minimum: number;
  maximum: number;
  background?: string;
  textColor?: string;
  gaugeColor?: string;
  decimalPlaces?: number;
}

export function addGauge(app: AppBuilder, input: GaugeInput): string {
  const { ref, field, minimum, maximum } = input;
  const textColor = input.textColor ?? TEXT;
  const innerLabel = chartText(textColor, 20, '', true) as { content: Json };
  // Below the needle, where new gauges have it.
  Object.assign(innerLabel.content, { verticalAlignment: 'bottom', yoffset: '22%' });
  const id = app.nextId('widget');
  // Without an output the widget stays empty.
  const output = addOutput(app, id, input, {
    displayValue: {
      jimuName: 'displayValue',
      name: 'displayValue',
      type: 'NUMBER',
      esriType: 'esriFieldTypeDouble',
      alias: 'displayValue',
      originFields: [field],
    },
  });
  return app.addWidget(
    {
      uri: 'widgets/common/chart/',
      label: input.label,
      config: {
        template: 'gauge',
        webChart: {
          version: CHART_VERSION,
          id: 'gauge',
          type: 'chart',
          innerRadius: 70,
          startAngle: -200,
          endAngle: 20,
          dataSource: {
            query: {
              outStatistics: [
                {
                  statisticType: OPERATIONS[input.statistic] ?? 'sum',
                  onStatisticField: field,
                  outStatisticFieldName: 'displayValue',
                },
              ],
            },
          },
          colorMatch: false,
          series: [{ type: 'gaugeSeries', id: field, name: field, x: 'displayValue', featureIndex: 0 }],
          axes: [
            {
              type: 'chartAxis',
              visible: true,
              title: chartText(textColor, 14),
              labels: chartText(textColor, 12, '', true),
              innerLabel,
              needle: {
                type: 'gaugeNeedle',
                visible: true,
                startWidth: 12,
                endWidth: 2,
                innerRadius: 0,
                displayPin: false,
                symbol: area(input.gaugeColor ?? 'var(--sys-color-primary-main)'),
              },
              ticks: { type: 'gaugeAxisTick', visible: true },
              guides: [],
              valueFormat: decimal(input.decimalPlaces ?? 2),
              minimum,
              maximum,
              lineSymbol: line(input.gaugeColor ?? LINE, 3),
            },
          ],
          background: input.background ?? PAPER,
          title: chartText(textColor, 16),
          footer: chartText(textColor, 12),
        },
        tools: { cursorEnable: false },
      },
      enableDataAction: false,
      useDataSources: [{ ...ref, fields: [field] }],
      outputDataSources: [output],
    },
    id,
  );
}
