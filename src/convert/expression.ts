import type { Json } from '../types.ts';

/** A Web AppBuilder filter: conditions joined by AND or OR, with one level of sets. */
export interface WabExpression {
  logicalOperator?: string;
  parts?: Array<WabCondition | WabExpression>;
}

interface WabCondition {
  fieldObj?: { name?: string; label?: string; shortType?: string };
  operator?: string;
  valueObj?: { type?: string; value?: unknown; value1?: unknown; value2?: unknown };
  interactiveObj?: { prompt?: string; hint?: string; cascade?: string | boolean } | null;
  caseSensitive?: boolean;
}

export interface ConvertedExpression {
  expression: Json;
  fields: string[];
  /** Conditions that have no counterpart; the expression must not be used without them. */
  unsupported: string[];
  /** Fields whose saved dates were dropped because the reader is asked for them anyway. */
  droppedDates: string[];
}

const OPERATORS = new Set(
  [
    'STRING:IS,IS_NOT,STARTS_WITH,ENDS_WITH,CONTAINS,DOES_NOT_CONTAIN,IS_ANY_OF,IS_NONE_OF,IS_BLANK,IS_NOT_BLANK',
    'NUMBER:IS,IS_NOT,IS_AT_LEAST,IS_LESS_THAN,IS_AT_MOST,IS_GREATER_THAN,IS_ANY_OF,IS_NONE_OF,IS_BETWEEN,IS_NOT_BETWEEN,IS_BLANK,IS_NOT_BLANK',
    'DATE:IS_ON,IS_NOT_ON,IS_BEFORE,IS_AFTER,IS_ON_OR_BEFORE,IS_ON_OR_AFTER,IS_BETWEEN,IS_NOT_BETWEEN,IS_BLANK,IS_NOT_BLANK',
  ].flatMap((line) => {
    const [type = '', names = ''] = line.split(':');
    return names.split(',').map((name) => `${type}_OPERATOR_${name}`);
  }),
);

/** `stringOperatorIsAnyOf` → `STRING_OPERATOR_IS_ANY_OF`. */
export function convertOperator(operator: string | undefined): string | undefined {
  const name = String(operator ?? '')
    .replace(/([A-Z])/g, '_$1')
    .toUpperCase();
  return OPERATORS.has(name) ? name : undefined;
}

interface Choice {
  value: unknown;
  label: string;
  [key: string]: unknown;
}

function toChoices(value: unknown): Choice[] {
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((entry): Choice[] => {
    if (entry === null || entry === undefined || entry === '') return [];
    if (typeof entry !== 'object') return [{ value: entry, label: String(entry) }];
    const { value: inner, label, alias, isChecked } = entry as Json;
    if (inner === null || inner === undefined) return [];
    const text = String(alias || label || inner);
    return [{ value: inner, label: text, alias: text, selected: isChecked === true }];
  });
}

function convertValue(condition: WabCondition, operator: string): Json {
  const { type, value, value1, value2 } = condition.valueObj ?? {};
  const isDate = operator.startsWith('DATE');
  if (operator.endsWith('_BLANK')) {
    return { isValid: true, sourceType: 'USER_INPUT', inputEditor: 'BLANK_SELECTOR', value: null };
  }
  if (operator.endsWith('_BETWEEN')) {
    const range = [value1, value2].map((entry) => ({ value: entry, label: String(entry) }));
    const complete = !isDate && range.every((entry) => entry.value !== null && entry.value !== undefined);
    return {
      isValid: true,
      sourceType: 'USER_INPUT',
      inputEditor: isDate ? 'DOUBLE_DATE_PICKER' : 'DOUBLE_NUMBER_SELECTOR',
      value: complete ? range : null,
    };
  }
  const choices = isDate ? [] : toChoices(value);
  const [sourceType, inputEditor] =
    type === 'uniquePredefined'
      ? ['UNIQUE_PREDEFINED', 'UNIQUE_PREDEFINED_SELECTOR']
      : type === 'multiplePredefined'
        ? ['MULTIPLE_PREDEFINED', 'MULTIPLE_PREDEFINED_SELECTOR']
        : type === 'multiple' || operator.endsWith('_OF')
          ? ['MULTIPLE', 'MULTIPLE_SELECT']
          : type === 'unique'
            ? ['UNIQUE', 'SIMPLE_SELECT']
            : ['USER_INPUT', isDate ? 'DATE_PICKER' : 'TEXT_BOX'];
  const plain = choices.map(({ value: entry, label }) => ({ value: entry, label }));
  return {
    isValid: true,
    sourceType,
    inputEditor,
    value: choices.length === 0 ? null : sourceType.endsWith('PREDEFINED') ? choices : plain,
  };
}

const isEmpty = (value: unknown): boolean => value === null || value === undefined || value === '';

/** Whether a condition lacks the value it compares with. */
function lacksValue({ valueObj = {} }: WabCondition, operator: string): boolean {
  if (operator.endsWith('_BLANK')) return false;
  if (operator.endsWith('_BETWEEN')) return isEmpty(valueObj.value1) || isEmpty(valueObj.value2);
  return toChoices(valueObj.value).length === 0;
}

/** Which other conditions narrow the choices of one the reader fills in. */
const CASCADES: Record<string, string> = { all: 'ALL', previous: 'PREVIOUS' };

/** Rewrites a filter in the format of the Experience Builder SQL expression builder. */
export function convertExpression(source: WabExpression): ConvertedExpression {
  const result: ConvertedExpression = { expression: {}, fields: [], unsupported: [], droppedDates: [] };

  const convertPart = (part: WabCondition | WabExpression): Json[] => {
    if (!part || typeof part !== 'object') {
      result.unsupported.push('a condition that cannot be read');
      return [];
    }
    if ('parts' in part && Array.isArray(part.parts)) {
      const parts = part.parts.flatMap(convertPart);
      return parts.length > 0 ? [{ type: 'SET', logicalOperator: logical(part), parts }] : [];
    }
    const condition = part as WabCondition;
    const field = condition.fieldObj?.name;
    const operator = convertOperator(condition.operator);
    const ask = condition.interactiveObj;
    const hasSavedDate =
      operator?.startsWith('DATE') === true &&
      !operator.endsWith('_BLANK') &&
      [condition.valueObj?.value, condition.valueObj?.value1, condition.valueObj?.value2].some(Boolean);
    const source = condition.valueObj?.type;
    if (!field || !operator || source === 'field' || (hasSavedDate && !ask)) {
      result.unsupported.push(`${field ?? 'unknown field'} (${condition.operator ?? 'no operator'})`);
      return [];
    }
    if (!ask && lacksValue(condition, operator)) {
      result.unsupported.push(`${field} (${condition.operator}, without a value)`);
      return [];
    }
    if (hasSavedDate) result.droppedDates.push(field);
    if (!result.fields.includes(field)) result.fields.push(field);
    return [
      {
        type: 'SINGLE',
        jimuFieldName: field,
        operator,
        valueOptions: convertValue(condition, operator),
        displayType: ask ? 'USE_ASK_FOR_VALUE' : 'NONE',
        askForValueOptions: ask
          ? {
              label: ask.prompt || condition.fieldObj?.label || field,
              display: 'BLOCK',
              hint: ask.hint ?? '',
              cascade: CASCADES[String(ask.cascade)] ?? 'NONE',
            }
          : null,
        displayLabel: null,
        caseSensitive: condition.caseSensitive === true,
      },
    ];
  };

  const parts = (Array.isArray(source.parts) ? source.parts : []).flatMap(convertPart);
  result.expression = { logicalOperator: logical(source), parts, sql: '', displaySQL: '' };
  return result;
}

function logical(expression: WabExpression): 'AND' | 'OR' {
  return String(expression.logicalOperator).toUpperCase() === 'OR' ? 'OR' : 'AND';
}
