import type { MigrationReport } from '../src/report.ts';
import { LEVEL_TITLES } from '../src/report.ts';
import type { Conversion } from './convert.ts';
import { create } from './dom.ts';
import { drawPreview, type ScreenSize } from './preview.ts';
import { readWebMap, type WebMap } from './web-map.ts';

const webMaps = new WeakMap<object, Promise<WebMap | undefined>>();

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
    'Preview with the data of the app. Some map symbols and charts can look different in Experience Builder.',
  missing: 'Preview without the map, which could not be drawn here.',
};

/** Where the original app opens, when it is an item of a portal. */
function originalOf({ source, config }: Conversion): string | undefined {
  const [, portal, id] = /^(https?:\/\/.+)\/home\/item\.html\?id=(\w+)$/.exec(source) ?? [];
  if (!portal) return /^https?:/.test(source) ? source : undefined;
  const is3d = Object.values(config.dataSources).some(({ type }) => type === 'WEB_SCENE');
  return `${portal}/apps/${is3d ? 'webappviewer3d' : 'webappviewer'}/index.html?id=${id}`;
}

export function showDetail(container: HTMLElement, conversion: Conversion): void {
  const { title, config, report, isPublic } = conversion;
  const webMap = webMaps.get(config) ?? (isPublic ? readWebMap(config) : Promise.resolve(undefined));
  webMaps.set(config, webMap);
  const caption = create('p', '', 'hint');
  const stage = create('div');

  const show = (size: ScreenSize): void => {
    const preview = drawPreview(config, title, webMap, size);
    const describe = (): void => {
      const { map = 'missing', incomplete } = preview.dataset;
      caption.textContent = `${CAPTIONS[map] ?? ''}${incomplete ? ' Some numbers or charts could not be read.' : ''}`;
    };
    new MutationObserver(describe).observe(preview, { attributeFilter: ['data-map', 'data-incomplete'] });
    describe();
    stage.replaceChildren(preview);
  };

  const tools = create('div', '', 'preview-bar');
  const sizes = create('div');
  sizes.role = 'group';
  sizes.ariaLabel = 'Screen of the preview';
  for (const [size, label] of [
    ['LARGE', 'Large screen'],
    ['SMALL', 'Phone'],
  ] as const) {
    const button = create('button', label, 'plain');
    button.type = 'button';
    button.ariaPressed = String(size === 'LARGE');
    button.addEventListener('click', () => {
      for (const other of sizes.children) other.ariaPressed = String(other === button);
      show(size);
    });
    sizes.append(button);
  }
  tools.append(sizes);
  const address = originalOf(conversion);
  if (address) {
    const link = create('a', 'Open the original app');
    link.href = address;
    link.target = '_blank';
    link.rel = 'noopener';
    tools.append(link);
  }

  container.replaceChildren(
    create('h3', title),
    create('p', `${verdict(report)}.`),
    tools,
    stage,
    caption,
    ...reportParts(report),
  );
  container.hidden = false;
  show('LARGE');
}
