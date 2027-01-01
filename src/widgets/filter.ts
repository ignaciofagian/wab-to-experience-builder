import { MAP_WIDGET_ID } from '../convert/app-builder.ts';
import { list, text, type WidgetConverter } from '../convert/helpers.ts';
import type { Json } from '../types.ts';
import { convertCondition } from './query.ts';

export const filter: WidgetConverter = async (config, label, { app }) => {
  const items: Json[] = [];
  const fieldsBySource = new Map<string, Json>();
  for (const source of list(config.filters)) {
    const name = text(source.name) ?? 'Filter';
    const converted = await convertCondition(source.filter, source.layerId, source.url, name, label, app);
    if (!converted) continue;
    items.push({
      type: 'SINGLE',
      name,
      icon: null,
      useDataSources: [converted.ref],
      sqlExprObj: converted.expression,
      autoApplyWhenWidgetOpen: source.autoApplyWhenWidgetOpen === true,
      collapseFilterExprs: source.collapse === true,
    });
    const known = fieldsBySource.get(converted.ref.dataSourceId);
    const fields = [...new Set([...((known?.fields as string[]) ?? []), ...(converted.ref.fields ?? [])])];
    fieldsBySource.set(converted.ref.dataSourceId, { ...converted.ref, fields });
  }
  // Without filters of its own, all it did was to let readers write theirs.
  if (config.allowCustom === true || list(config.filters).length === 0) {
    const layers = app.featureLayers();
    // It starts with the top layer that the map shows.
    const start = Math.max(
      0,
      layers.findIndex(({ visible }) => visible),
    );
    if (layers.length > 0)
      items.push({
        type: 'CUSTOM',
        name: 'Custom filter',
        icon: null,
        useDataSources: layers.map(({ ref }, index) => ({ ...ref, checked: index === start })),
        sqlExprObj: null,
        autoApplyWhenWidgetOpen: false,
        collapseFilterExprs: items.length > 0,
      });
    else if (items.length > 0)
      app.report.warn(
        'widget',
        label,
        'Readers can no longer write their own filters, as the layers of the web map are not known: add a custom filter in its settings.',
      );
    for (const { ref } of layers)
      if (!fieldsBySource.has(ref.dataSourceId)) fieldsBySource.set(ref.dataSourceId, { ...ref });
  }
  if (items.length === 0) {
    app.report.unsupported(
      'widget',
      label,
      'None of its filters could be converted; the widget was dropped.',
    );
    return undefined;
  }
  const id = app.addWidget({
    uri: 'widgets/common/filter/',
    label,
    config: {
      logicalOperator: config.taskOper === 'OR' ? 'OR' : 'AND',
      groupByLayer: config.groupByLayer === true,
      filterItems: items,
      arrangeType: 'BLOCK',
      triggerType: 'TOGGLE',
      omitInternalStyle: true,
      resetAll: config.allowResetAll === true,
      turnOffAll: config.allowTurnOffAll === true,
    },
    useDataSources: [...fieldsBySource.values()] as never,
  });
  if (config.zoombackto === true)
    app.report.info(
      'widget',
      label,
      'The map no longer goes back to its first extent when a filter is turned off.',
    );
  if (config.zoomto === true)
    app.addMessage(id, 'DATA_SOURCE_FILTER_CHANGE', MAP_WIDGET_ID, 'zoomToFeature', {
      useDataSource: null,
      useDataSources: [],
      useAnyTriggerData: true,
      goToInitialMapExtentWhenSelectionCleared: false,
    });
  return id;
};
