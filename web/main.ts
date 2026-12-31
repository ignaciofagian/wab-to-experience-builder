import { MigrationLog, type LogEntry } from '../src/log.ts';
import { LEVEL_TITLES, reportToMarkdown, slugify, type MigrationReport } from '../src/report.ts';
import { convertLink, explainError, type Conversion } from './convert.ts';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element: ${id}`);
  return element as T;
}

/** Text comes from the apps of other people, so it is never written as HTML. */
function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  className = '',
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

const form = byId<HTMLFormElement>('form');
const appInput = byId<HTMLInputElement>('app');
const convertButton = byId<HTMLButtonElement>('convert');
const status = byId('status');
const logList = byId('log');

let log = new MigrationLog();
let conversion: Conversion | undefined;

function say(message: string, isError = false): void {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function showEntry({ time, level, message }: LogEntry): void {
  const item = create('li', '', level);
  item.append(create('time', time.toLocaleTimeString()), ` ${message}`);
  const atEnd = logList.scrollTop + logList.clientHeight >= logList.scrollHeight - 8;
  logList.append(item);
  if (atEnd) logList.scrollTop = logList.scrollHeight;
}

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

function showReport(report: MigrationReport): void {
  const counts: Array<[number, string, string]> = [
    [report.converted.length, 'migrated', 'done'],
    [report.count('warning'), 'with differences', 'warning'],
    [report.count('unsupported'), 'not migrated', 'unsupported'],
  ];
  byId('counts').replaceChildren(
    ...counts.map(([count, label, className]) => {
      const item = create('li');
      item.append(create('strong', String(count), count > 0 ? className : ''), ` ${label}`);
      return item;
    }),
  );

  const container = byId('report');
  container.replaceChildren();
  for (const level of ['unsupported', 'warning', 'info'] as const) {
    const issues = report.issues.filter((issue) => issue.level === level);
    if (issues.length === 0) continue;
    container.append(
      create('h3', LEVEL_TITLES[level]),
      table(
        ['Subject', 'Details'],
        issues.map(({ subject, message }) => [subject, message]),
      ),
    );
  }
  if (report.converted.length > 0)
    container.append(
      create('h3', 'Migrated'),
      table(
        ['Widget', 'Original', 'Now'],
        report.converted.map(({ label, name, result }) => [label, name, result]),
      ),
    );
}

function save(name: string, content: string, type: string): void {
  const link = create('a');
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

async function convert(): Promise<void> {
  conversion = undefined;
  byId('result').hidden = true;
  byId('log-section').hidden = false;
  logList.replaceChildren();
  log = new MigrationLog(showEntry);
  convertButton.disabled = true;
  say('Converting…');
  try {
    conversion = await convertLink(
      {
        app: appInput.value.trim(),
        portal: byId<HTMLInputElement>('portal').value.trim(),
        token: byId<HTMLInputElement>('token').value.trim(),
      },
      log,
    );
    const { report, title } = conversion;
    log.add('info', `Finished: ${report.converted.length} widgets migrated`);
    byId('title').textContent = title;
    showReport(report);
    byId('result').hidden = false;
    say('The app was converted. Review it before publishing it.');
  } catch (error) {
    log.add('error', error instanceof Error ? error.message : String(error));
    say(explainError(error), true);
  } finally {
    convertButton.disabled = false;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void convert();
});

byId('save-config').addEventListener('click', () => {
  if (conversion) save('config.json', `${JSON.stringify(conversion.config, null, 2)}\n`, 'application/json');
});

byId('save-report').addEventListener('click', () => {
  if (!conversion) return;
  const { title, source, report, config } = conversion;
  const widgets = Object.keys(config.widgets).length;
  const summary = { title, source, generatedAt: new Date().toISOString(), widgets };
  save(`${slugify(title)}-report.md`, reportToMarkdown(report, summary), 'text/markdown');
});

byId('save-log').addEventListener('click', () => {
  save(`${slugify(conversion?.title ?? 'app')}-log.txt`, log.toText(), 'text/plain');
});

// A link to this page can carry the app: ?app=<link or id>. The user still starts the conversion.
appInput.value = new URLSearchParams(location.search).get('app') ?? '';
