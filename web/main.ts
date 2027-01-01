import { isUserName, type AppListing } from '../src/catalog.ts';
import { MigrationLog, type LogEntry } from '../src/log.ts';
import { slugify } from '../src/report.ts';
import { convertLink, explainError, filesOf, listApps, type Access, type Conversion } from './convert.ts';
import { byId, create, save } from './dom.ts';
import { showDetail, verdict } from './review.ts';
import { zip } from './zip.ts';

const appInput = byId<HTMLInputElement>('app');
const startButton = byId<HTMLButtonElement>('start');
const convertSelected = byId<HTMLButtonElement>('convert-selected');
const appList = byId('app-list');
const logList = byId('log');
const results = byId('results');
const detail = byId('detail');

/** Public app of the Esri Disaster Response Program. */
const EXAMPLE = 'https://www.arcgis.com/apps/webappviewer/index.html?id=e588a7f3ba0d41388b5052b6444457a8';

let conversions: Conversion[] = [];

function say(message: string, isError = false): void {
  const status = byId('status');
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function showEntry({ time, level, message }: LogEntry): void {
  const item = create('li', '', level);
  byId('progress').textContent = message;
  item.append(create('time', time.toLocaleTimeString()), ` ${message}`);
  const atEnd = logList.scrollTop + logList.clientHeight >= logList.scrollHeight - 8;
  logList.append(item);
  if (atEnd) logList.scrollTop = logList.scrollHeight;
}

const access = (): Access => ({
  portal: byId<HTMLInputElement>('portal').value.trim(),
  token: byId<HTMLInputElement>('token').value.trim(),
});

const plural = (count: number): string => `${count} app${count === 1 ? '' : 's'}`;

/** Runs one job at a time: the forms wait until it ends. */
async function busy(job: () => Promise<void>): Promise<void> {
  const controls = [
    ...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('form button, form input'),
  ];
  for (const control of controls) control.disabled = true;
  try {
    await job();
  } catch (error) {
    say(explainError(error), true);
  } finally {
    for (const control of controls) control.disabled = false;
    byId('progress').textContent = '';
    updateSelection();
  }
}

/** Steps 2 and 3 show their content once there is something in them. */
function unlock(isReady: boolean): void {
  for (const [step, content] of [
    ['step-review', 'review'],
    ['step-open', 'open'],
  ] as const) {
    byId(step).classList.toggle('waiting', !isReady);
    byId(content).hidden = !isReady;
  }
}

function reset(): void {
  conversions = [];
  unlock(false);
  results.replaceChildren();
  detail.hidden = true;
  logList.replaceChildren();
  byId('log-section').hidden = false;
}

function select(button: HTMLElement, conversion: Conversion): void {
  for (const other of results.querySelectorAll('button')) other.removeAttribute('aria-current');
  button.setAttribute('aria-current', 'true');
  showDetail(detail, conversion);
}

/** Converts the apps in turn, so as not to overload their portal; one that fails does not stop the others. */
async function convertAll(apps: ReadonlyArray<{ link: string; title?: string }>): Promise<void> {
  reset();
  const isSeveral = apps.length > 1;
  results.hidden = !isSeveral;
  let failed = 0;
  for (const [index, { link, title = '' }] of apps.entries()) {
    say(isSeveral ? `Converting ${index + 1} of ${apps.length}: ${title}` : 'Converting…');
    const log = new MigrationLog(showEntry);
    const row = create('li');
    try {
      const converted = await convertLink(link, access(), log);
      // Apps keep the name they had in the list, as some have no title of their own.
      const conversion = title ? { ...converted, title } : converted;
      conversions.push(conversion);
      const button = create('button', '', 'result');
      button.append(create('strong', conversion.title), create('span', verdict(conversion.report)));
      button.addEventListener('click', () => select(button, conversion));
      row.append(button);
      if (conversions.length === 1) select(button, conversion);
      unlock(true);
    } catch (error) {
      log.add('error', error instanceof Error ? error.message : String(error));
      if (!isSeveral) throw error;
      failed++;
      const message = create('p', '', 'result');
      message.append(create('strong', title), create('span', explainError(error), 'unsupported'));
      row.append(message);
      byId('step-review').classList.remove('waiting');
      byId('review').hidden = false;
    }
    results.append(row);
  }
  byId('download').textContent = `Download ${plural(conversions.length)}`;
  const done = `${plural(conversions.length)} converted.`;
  if (failed > 0)
    say(`${done} ${plural(failed)} could not be converted: see why below.`, conversions.length === 0);
  else say(`${done} Your original ${isSeveral ? 'apps were' : 'app was'} not changed.`);
  byId('step-review').scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
}

const checkboxes = (): HTMLInputElement[] => [...appList.querySelectorAll('input')];

function updateSelection(): void {
  const boxes = checkboxes();
  const count = boxes.filter(({ checked }) => checked).length;
  convertSelected.textContent = count > 0 ? `Convert ${plural(count)}` : 'Select the apps to convert';
  convertSelected.disabled = count === 0;
  byId('select-all').textContent = count === boxes.length ? 'Clear selection' : 'Select all';
}

function showApps(userName: string, apps: readonly AppListing[], total: number): void {
  byId('apps').hidden = apps.length === 0;
  if (apps.length === 0) {
    const hint = access().token ? '' : ' Apps that are not shared with everyone need a token.';
    say(`${userName} has no Web AppBuilder apps here. Check the name and the portal.${hint}`, true);
    if (hint) byId<HTMLDetailsElement>('access').open = true;
    return;
  }
  byId('apps-title').textContent =
    total > apps.length
      ? `Latest ${apps.length} of the ${total} apps of ${userName}`
      : `${plural(apps.length)} of ${userName}`;
  appList.replaceChildren(
    ...apps.map(({ id, title, modified, isPublic }) => {
      const item = create('li');
      const label = create('label');
      const box = create('input');
      box.type = 'checkbox';
      box.value = id;
      box.dataset.title = title;
      const facts = [
        modified ? `Changed on ${modified.toLocaleDateString()}` : '',
        isPublic ? '' : 'not public',
      ].filter(Boolean);
      label.append(box, create('span', title), create('small', facts.join(', ')));
      item.append(label);
      return item;
    }),
  );
  updateSelection();
  say('');
}

/** An item id has no spaces or dots either, but it is always 32 letters and numbers. */
const asksForList = (): boolean => isUserName(appInput.value);

function updateStart(): void {
  startButton.textContent = asksForList() ? 'Find apps' : 'Convert app';
}

byId('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = appInput.value.trim();
  void busy(async () => {
    byId('apps').hidden = true;
    if (!asksForList()) return convertAll([{ link: value }]);
    say(`Looking for the apps of ${value}…`);
    const { apps, total } = await listApps(value, access());
    showApps(value, apps, total);
  });
});

byId('example').addEventListener('click', () => {
  appInput.value = EXAMPLE;
  updateStart();
  byId<HTMLFormElement>('form').requestSubmit();
});

byId('apps').addEventListener('submit', (event) => {
  event.preventDefault();
  const chosen = checkboxes().filter(({ checked }) => checked);
  const apps = chosen.map(({ value, dataset }) => ({ link: value, title: dataset.title ?? value }));
  void busy(() => convertAll(apps));
});

appList.addEventListener('change', updateSelection);
appInput.addEventListener('input', updateStart);

byId('select-all').addEventListener('click', () => {
  const boxes = checkboxes();
  const isAll = boxes.every(({ checked }) => checked);
  for (const box of boxes) box.checked = !isAll;
  updateSelection();
});

byId('download').addEventListener('click', () => {
  const [first, second] = conversions;
  if (!first) return;
  const name = second ? 'experience-builder-apps' : slugify(first.title);
  save(`${name}.zip`, zip(filesOf(conversions)), 'application/zip');
});

// A link to this page can carry the app: ?app=<link, id or user name>. The user still starts the conversion.
appInput.value = new URLSearchParams(location.search).get('app') ?? '';
updateStart();
