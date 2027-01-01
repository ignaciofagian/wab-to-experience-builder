import { list, text, type WidgetConverter } from '../convert/helpers.ts';
import type { DataSourceRef, Json } from '../types.ts';

/** Values of old configurations come escaped for HTML. */
const unescape = (value: string): string =>
  value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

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
