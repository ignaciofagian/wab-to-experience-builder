import type { Json } from './types.ts';

/** Readers of values whose type is not known: what does not fit counts as missing. */

export const obj = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
export const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(obj) : []);
export const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;
export const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

const PLAIN_ESRI_ADDRESS = /\bhttp:(?=\/\/(?:[\w-]+\.)*arcgis(?:online)?\.com(?:[/?#"'\s]|$))/gi;

/**
 * Old apps and maps name the servers of Esri without HTTPS. Those no longer answer,
 * and browsers block them in a secure page.
 */
export function secureAddresses<T>(value: T): T {
  if (typeof value === 'string') return value.replace(PLAIN_ESRI_ADDRESS, 'https:') as T;
  if (Array.isArray(value)) return value.map(secureAddresses) as T;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, secureAddresses(entry)])) as T;
}
