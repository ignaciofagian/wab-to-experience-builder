import type { Json } from '../types.ts';

/** A Web AppBuilder filter: conditions joined by AND or OR, with one level of sets. */
export interface WabExpression {
  logicalOperator?: string;
  parts?: Array<WabCondition | WabExpression>;
  /** SQL written when the author saved it, with its dates in UTC. */
  expr?: string;
}

interface WabCondition {
  fieldObj?: { name?: string; label?: string; shortType?: string };
  operator?: string;
  valueObj?: {
    type?: string;
    value?: unknown;
    value1?: unknown;
    value2?: unknown;
    /** Dates that move with the calendar, such as `today` or `thisMonth`. */
    virtualDate?: unknown;
    virtualDate1?: unknown;
    virtualDate2?: unknown;
    enableTime?: unknown;
    enableTime1?: unknown;
    enableTime2?: unknown;
    /** Unit of "in the last", such as `dateOperatorDays`. */
    range?: unknown;
  };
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
  /** Some condition has a value before the reader writes any. */
  filtersAtOnce: boolean;
  /** Some condition is filled in by the reader. */
  asks: boolean;
}

const OPERATORS = new Set(
  [
    'STRING:IS,IS_NOT,STARTS_WITH,ENDS_WITH,CONTAINS,DOES_NOT_CONTAIN,IS_ANY_OF,IS_NONE_OF,IS_BLANK,IS_NOT_BLANK',
    'NUMBER:IS,IS_NOT,IS_AT_LEAST,IS_LESS_THAN,IS_AT_MOST,IS_GREATER_THAN,IS_ANY_OF,IS_NONE_OF,IS_BETWEEN,IS_NOT_BETWEEN,IS_BLANK,IS_NOT_BLANK',
    'DATE:IS_ON,IS_NOT_ON,IS_BEFORE,IS_AFTER,IS_ON_OR_BEFORE,IS_ON_OR_AFTER,IS_BETWEEN,IS_NOT_BETWEEN,IS_BLANK,IS_NOT_BLANK,IS_IN,IS_NOT_IN,IS_IN_THE_LAST,IS_NOT_IN_THE_LAST',
  ].flatMap((line) => {
    const [type = '', names = ''] = line.split(':');
    return names.split(',').map((name) => `${type}_OPERATOR_${name}`);
  }),
);

/** `stringOperatorIsAnyOf` → `STRING_OPERATOR_IS_ANY_OF`. */
export function convertOperator(operator: string | undefined): string | undefined {
  const name = String(operator ?? '')
    .replace(/([A-Z])/g, '_$1')
    .toUpperCase()
    .replace(/^DATE_OPERATOR_(NOT_)?IN_THE_LAST$/, 'DATE_OPERATOR_IS_$1IN_THE_LAST');
  return OPERATORS.has(name) ? name : undefined;
}

const isEmpty = (value: unknown): boolean => value === null || value === undefined || value === '';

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

/** Dates that move with the calendar, by their Web AppBuilder name. */
const RELATIVE_DATES: Record<string, Json> = {
  today: { value: 'TODAY', label: 'Today', isUTC: true },
  yesterday: { value: 'YESTERDAY', label: 'Yesterday', isUTC: true },
  tomorrow: { value: 'TOMORROW', label: 'Tomorrow', isUTC: true },
};
const DATE_RANGES: Record<string, Json> = {
  thisWeek: { value: 'THIS_WEEK', label: 'this week' },
  thisMonth: { value: 'THIS_MONTH', label: 'this month' },
  thisQuarter: { value: 'THIS_QUARTER', label: 'this quarter' },
  thisYear: { value: 'THIS_YEAR', label: 'this year' },
};
const DATE_UNITS: Record<string, string> = {
  dateOperatorMinutes: 'MINUTE',
  dateOperatorHours: 'HOUR',
  dateOperatorDays: 'DAY',
  dateOperatorWeeks: 'WEEK',
  dateOperatorMonths: 'MONTH',
  dateOperatorYears: 'YEAR',
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const readDate = (value: unknown): number | undefined => {
  const match = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?/.exec(String(value));
  if (!match) return undefined;
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = match
    .slice(1)
    .map((part) => Number(part ?? 0));
  return Date.UTC(year, month - 1, day, hour, minute, second);
};

/** Times from a date to those in the SQL that a time zone can explain, from the shortest. */
function shiftsOf(written: number, moments: readonly number[]): number[] {
  return moments
    .map((moment) => Math.round((moment - written) / (15 * MINUTE)) * 15 * MINUTE)
    .filter((shift) => Math.abs(shift) <= 14 * 60 * MINUTE)
    .sort((a, b) => Math.abs(a) - Math.abs(b));
}

/** Where a date is in its condition: the day starts there, ends there, or both. */
type DateRole = 'start' | 'end' | 'day';

const dateRoles = (operator: string): DateRole[] => {
  if (operator.endsWith('_BETWEEN')) return ['start', 'end'];
  if (operator.endsWith('_AFTER')) return [operator.endsWith('_ON_OR_AFTER') ? 'start' : 'end'];
  if (operator.endsWith('_BEFORE')) return [operator.endsWith('_ON_OR_BEFORE') ? 'end' : 'start'];
  return ['day'];
};

/**
 * Dates of the calendar as moments. They were written in the time zone of the author, which
 * is only known by comparing them with the same dates in the SQL, where they are in UTC.
 */
function fixedDates(dates: unknown[], operator: string, sql: string): Array<Json | undefined> {
  const moments = [...sql.matchAll(/'(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)'/g)].flatMap(
    ([, moment]) => readDate(moment) ?? [],
  );
  const roles = dateRoles(operator);
  const shifts = dates.map((date, index): number[] => {
    const written = readDate(date);
    if (written === undefined) return [];
    const starts = shiftsOf(written, moments);
    // A day ends where the next one starts.
    const ends = shiftsOf(written + DAY, moments);
    const both = starts.filter((shift) => ends.includes(shift));
    const wanted = { start: starts, end: ends, day: both }[roles[index] ?? 'day'];
    return [wanted, starts, ends].find((one) => one.length > 0) ?? [];
  });
  const known = shifts.filter((one) => one.length > 0);
  // The two ends differ when the clocks changed between them.
  const common = known[0]?.find((shift) => known.every((one) => one.includes(shift)));
  return dates.map((date, index) => {
    const shift = shifts[index]?.length ? (common ?? shifts[index][0]) : undefined;
    const written = readDate(date);
    if (shift === undefined || written === undefined) return undefined;
    const [year, month, day] = String(date).slice(0, 10).split('-').map(Number);
    return { value: written + shift, label: `${month}/${day}/${year}`, isUTC: true };
  });
}

interface DateValue {
  inputEditor: string;
  value: Array<Json | null> | null;
  /** It has everything it compares with. */
  isComplete: boolean;
  /** It has a date of the calendar, which is written in the time zone of the author. */
  hasFixedDate: boolean;
}

/** The dates of a condition; undefined for conditions on other types and for "is blank". */
function convertDates({ valueObj }: WabCondition, operator: string, sql: string): DateValue | undefined {
  if (!operator.startsWith('DATE') || operator.endsWith('_BLANK')) return undefined;
  const saved = valueObj ?? {};
  if (operator.endsWith('_IN_THE_LAST')) {
    const amount = isEmpty(saved.value) ? NaN : Number(saved.value);
    const isComplete = Number.isFinite(amount) && amount > 0;
    const value = [{ value: isComplete ? amount : null, label: DATE_UNITS[String(saved.range)] ?? 'DAY' }];
    return { inputEditor: 'NUMBER_LIST_SELECTOR', value, isComplete, hasFixedDate: false };
  }
  const isRange = operator.endsWith('_IN');
  const isDouble = operator.endsWith('_BETWEEN');
  const known = isRange ? DATE_RANGES : RELATIVE_DATES;
  const ends = isDouble
    ? [
        [saved.virtualDate1, saved.value1],
        [saved.virtualDate2, saved.value2],
      ]
    : [[saved.virtualDate, saved.value]];
  // Dates picked from a list keep the list, which starts empty.
  const isPicked = !isRange && !String(saved.type).startsWith('unique');
  const fixed = isPicked
    ? fixedDates(
        ends.map(([, date]) => date),
        operator,
        sql,
      )
    : [];
  const value = ends.map(([name], index) => known[String(name)] ?? fixed[index] ?? null);
  const hasTime = [saved.enableTime, saved.enableTime1, saved.enableTime2].includes(true);
  const picker = hasTime ? 'DATE_TIME_PICKER' : 'DATE_PICKER';
  return {
    inputEditor: isRange ? 'DATE_RANGE_SELECTOR' : isDouble ? `DOUBLE_${picker}` : picker,
    value: value.some(Boolean) ? value : null,
    isComplete: value.every(Boolean),
    hasFixedDate: ends.some(([, date], index) => !value[index] && !isEmpty(date)),
  };
}

function convertValue(condition: WabCondition, operator: string, sql: string): Json {
  const { type, value, value1, value2 } = condition.valueObj ?? {};
  const dates = convertDates(condition, operator, sql);
  if (operator.endsWith('_BLANK')) {
    return { isValid: true, sourceType: 'USER_INPUT', inputEditor: 'BLANK_SELECTOR', value: null };
  }
  if (dates && (dates.value || operator.endsWith('_BETWEEN') || operator.endsWith('_IN'))) {
    const { inputEditor, value: relative } = dates;
    return { isValid: true, sourceType: 'USER_INPUT', inputEditor, value: relative };
  }
  if (operator.endsWith('_BETWEEN')) {
    const range = [value1, value2].map((entry) => ({ value: entry, label: String(entry) }));
    const complete = range.every((entry) => entry.value !== null && entry.value !== undefined);
    return {
      isValid: true,
      sourceType: 'USER_INPUT',
      inputEditor: 'DOUBLE_NUMBER_SELECTOR',
      value: complete ? range : null,
    };
  }
  const choices = dates ? [] : toChoices(value);
  const [sourceType, inputEditor] =
    type === 'uniquePredefined'
      ? ['UNIQUE_PREDEFINED', 'UNIQUE_PREDEFINED_SELECTOR']
      : type === 'multiplePredefined'
        ? ['MULTIPLE_PREDEFINED', 'MULTIPLE_PREDEFINED_SELECTOR']
        : type === 'multiple' || operator.endsWith('_OF')
          ? ['MULTIPLE', 'MULTIPLE_SELECT']
          : type === 'unique'
            ? ['UNIQUE', 'SIMPLE_SELECT']
            : ['USER_INPUT', dates ? dates.inputEditor : 'TEXT_BOX'];
  const plain = choices.map(({ value: entry, label }) => ({ value: entry, label }));
  return {
    isValid: true,
    sourceType,
    inputEditor,
    value: choices.length === 0 ? null : sourceType.endsWith('PREDEFINED') ? choices : plain,
  };
}

/** Whether a condition lacks the value it compares with. */
function lacksValue({ valueObj = {} }: WabCondition, operator: string): boolean {
  if (operator.endsWith('_BLANK')) return false;
  if (operator.endsWith('_BETWEEN')) return isEmpty(valueObj.value1) || isEmpty(valueObj.value2);
  return toChoices(valueObj.value).length === 0;
}

/** Conditions that can compare a field with another one. */
const COMPARES_FIELDS =
  /^(STRING_OPERATOR_IS(_NOT)?|NUMBER_OPERATOR_IS(_NOT|_AT_LEAST|_AT_MOST|_LESS_THAN|_GREATER_THAN)?|DATE_OPERATOR_IS_(NOT_ON|(ON_OR_)?(BEFORE|AFTER)|ON))$/;

/** Which other conditions narrow the choices of one the reader fills in. */
const CASCADES: Record<string, string> = { all: 'ALL', previous: 'PREVIOUS' };

/** Rewrites a filter in the format of the Experience Builder SQL expression builder. */
export function convertExpression(source: WabExpression): ConvertedExpression {
  const result: ConvertedExpression = {
    expression: {},
    fields: [],
    unsupported: [],
    droppedDates: [],
    filtersAtOnce: false,
    asks: false,
  };

  const sql = typeof source.expr === 'string' ? source.expr : '';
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
    const other = condition.valueObj?.type === 'field' ? condition.valueObj.value : undefined;
    if (field && operator && !ask && typeof other === 'string' && other && COMPARES_FIELDS.test(operator)) {
      result.filtersAtOnce = true;
      for (const name of [field, other]) if (!result.fields.includes(name)) result.fields.push(name);
      return [
        {
          type: 'SINGLE',
          jimuFieldName: field,
          operator,
          valueOptions: {
            isValid: true,
            sourceType: 'FIELD',
            inputEditor: 'FIELD_SELECTOR',
            value: [{ value: other, label: other }],
          },
          displayType: 'NONE',
          askForValueOptions: null,
          displayLabel: null,
          caseSensitive: condition.caseSensitive === true,
        },
      ];
    }
    const dates = operator ? convertDates(condition, operator, sql) : undefined;
    const hasSavedDate = dates?.hasFixedDate === true;
    const source = condition.valueObj?.type;
    if (!field || !operator || source === 'field' || (hasSavedDate && !ask)) {
      result.unsupported.push(`${field ?? 'unknown field'} (${condition.operator ?? 'no operator'})`);
      return [];
    }
    const hasValue = dates ? dates.isComplete : !lacksValue(condition, operator);
    if (!ask && !hasValue) {
      result.unsupported.push(`${field} (${condition.operator}, without a value)`);
      return [];
    }
    if (hasSavedDate) result.droppedDates.push(field);
    if (hasValue) result.filtersAtOnce = true;
    if (ask) result.asks = true;
    if (!result.fields.includes(field)) result.fields.push(field);
    return [
      {
        type: 'SINGLE',
        jimuFieldName: field,
        operator,
        valueOptions: convertValue(condition, operator, sql),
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
