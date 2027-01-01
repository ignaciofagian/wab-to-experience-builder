import { convertExpression, type WabExpression } from '../convert/expression.ts';
import { list, obj, text, texts, type WidgetConverter } from '../convert/helpers.ts';
import { addChart, type ChartMode } from './charts.ts';
import { findLayer, tabbed } from './shared.ts';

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
