import type { DataSourceRef, Json } from '../types.ts';
import { escapeHtml } from './helpers.ts';

const FUNCTIONS: Record<string, string> = {
  sum: 'SUM',
  avg: 'AVERAGE',
  average: 'AVERAGE',
  max: 'MAX',
  min: 'MIN',
  count: 'COUNT',
};

export interface NumberFormat {
  decimalPlaces?: number;
  digitSeparator?: boolean;
}

/** A number the text widget computes from a layer, or nothing when the statistic has no counterpart. */
export function statisticHtml(
  ref: DataSourceRef,
  statistic: string,
  field: string,
  uniqueId: string,
  format: NumberFormat = {},
): string | undefined {
  const name = FUNCTIONS[statistic.toLowerCase()];
  if (!name) return undefined;
  const digits = format.decimalPlaces ?? (name === 'COUNT' ? 0 : 2);
  const label = `${name}({${field}})`;
  const expression: Json = {
    name: label,
    parts: [
      { type: 'FUNCTION', exp: name },
      { type: 'OPERATOR', exp: '(' },
      { type: 'FIELD', exp: `{${field}}`, dataSourceId: ref.dataSourceId, jimuFieldName: field },
      { type: 'OPERATOR', exp: ')' },
    ],
    numberFormat: {
      style: 'decimal',
      useGrouping: format.digitSeparator !== false,
      minimumFractionDigits: 0,
      maximumFractionDigits: digits,
    },
  };
  return (
    `<exp data-uniqueid="${uniqueId}" data-dsid="${ref.dataSourceId}" ` +
    `data-expression="${encodeURIComponent(JSON.stringify(expression))}">` +
    `<span contenteditable="false">${escapeHtml(label)}</span></exp>`
  );
}
