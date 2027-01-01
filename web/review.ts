import type { MigrationReport } from '../src/report.ts';
import { LEVEL_TITLES } from '../src/report.ts';
import type { Conversion } from './convert.ts';
import { create } from './dom.ts';
import { drawPreview } from './preview.ts';
import { readWebMap, type WebMapPicture } from './web-map.ts';

const webMaps = new WeakMap<object, Promise<WebMapPicture | undefined>>();

function table(headers: string[], rows: string[][]): HTMLElement {
  const wrapper = create('div', '', 'table');
  const element = create('table');
  const head = element.createTHead().insertRow();
  for (const header of headers) {
    const cell = create('th', header);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = element.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const text of row) line.insertCell().textContent = text;
  }
  wrapper.append(element);
  return wrapper;
}

/** A part of the report that opens and closes. */
function part(
  title: string,
  count: number,
  className: string,
  isOpen: boolean,
  content: HTMLElement,
): HTMLElement {
  const element = create('details', '', 'part');
  const summary = create('summary');
  summary.append(create('strong', String(count), className), ` ${title}`);
  element.open = isOpen;
  element.append(summary, content);
  return element;
}

const CLASSES = { unsupported: 'unsupported', warning: 'warning', info: '' };

function reportParts(report: MigrationReport): HTMLElement[] {
  const issues = (['unsupported', 'warning', 'info'] as const).flatMap((level) => {
    const found = report.issues.filter((issue) => issue.level === level);
    if (found.length === 0) return [];
    const rows = found.map(({ subject, message }) => [subject, message]);
    return [
      part(
        LEVEL_TITLES[level],
        found.length,
        CLASSES[level],
        level !== 'info',
        table(['What', 'Details'], rows),
      ),
    ];
  });
  const { converted } = report;
  if (converted.length === 0) return issues;
  const rows = converted.map(({ label, name, result }) => [label, name, result]);
  const done = part('Migrated', converted.length, 'done', false, table(['Widget', 'Was', 'Now'], rows));
  return [...issues, done];
}

/** What to read first about an app. */
export function verdict(report: MigrationReport): string {
  const lost = report.count('unsupported');
  const changed = report.count('warning');
  if (lost > 0) return `${lost} not migrated, ${changed} with differences`;
  return changed > 0 ? `All migrated, ${changed} with differences` : 'All migrated';
}

const CAPTIONS: Record<string, string> = {
  loading: 'Drawing the map…',
  ready:
    'Preview on a large screen. Numbers, charts and the contents of some panels are placeholders, and some map symbols can look different.',
  missing:
    'Preview on a large screen, without its map, which could not be drawn here. Numbers, charts and the contents of some panels are placeholders.',
};

export function showDetail(container: HTMLElement, conversion: Conversion): void {
  const { title, config, report, isPublic } = conversion;
  const webMap = webMaps.get(config) ?? (isPublic ? readWebMap(config) : Promise.resolve(undefined));
  webMaps.set(config, webMap);
  const preview = drawPreview(config, title, webMap);
  const caption = create('p', CAPTIONS.loading, 'hint');
  new MutationObserver(() => {
    caption.textContent = CAPTIONS[preview.dataset.map ?? 'missing'] ?? '';
  }).observe(preview, { attributeFilter: ['data-map'] });
  container.replaceChildren(
    create('h3', title),
    create('p', `${verdict(report)}.`),
    preview,
    caption,
    ...reportParts(report),
  );
  container.hidden = false;
}
