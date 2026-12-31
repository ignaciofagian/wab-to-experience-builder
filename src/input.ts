import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import type { ArcGisClient } from './arcgis/client.ts';
import type { Json, WabConfig, WabWidget, WebMap } from './types.ts';

export const DEFAULT_PORTAL_URL = 'https://www.arcgis.com';

const ITEM_ID = /^[0-9a-f]{32}$/i;

export type InputDescriptor =
  | { kind: 'item'; itemId: string; portalUrl: string }
  | { kind: 'url'; url: string }
  | { kind: 'local'; path: string };

export interface ResolvedInput {
  source: string;
  portalUrl: string;
  app: WabConfig;
  /** Absent when the web map could not be read; the app still points to it. */
  webMap?: WebMap;
  webMapError?: string;
  /** Item id of a hosted app, which its own images refer to. */
  appItemId?: string;
}

const trimSlash = (url: string): string => url.replace(/\/+$/, '');

/** Understands app links, item pages, item ids, Developer Edition URLs, and local paths. */
export function describeInput(input: string, portalUrl = DEFAULT_PORTAL_URL): InputDescriptor {
  const value = input.trim();
  if (ITEM_ID.test(value)) return { kind: 'item', itemId: value, portalUrl: trimSlash(portalUrl) };
  if (!/^https?:\/\//i.test(value)) return { kind: 'local', path: value };

  const url = new URL(value);
  const id = url.searchParams.get('id') ?? url.searchParams.get('appid');
  if (id && ITEM_ID.test(id)) {
    // Enterprise portals live under a path: https://host/portal/apps/webappviewer/index.html?id=...
    const marker = url.pathname.search(/\/(apps|home)\//);
    const root = marker >= 0 ? url.pathname.slice(0, marker) : '';
    return { kind: 'item', itemId: id, portalUrl: `${url.origin}${root}` };
  }
  if (/\.json$/i.test(url.pathname)) return { kind: 'url', url: url.href };
  const folder = url.pathname.replace(/\/(index\.html?)?$/i, '');
  return { kind: 'url', url: `${url.origin}${folder}/config.json` };
}

export function isWabConfig(value: unknown): value is WabConfig {
  return Boolean(
    value &&
    typeof value === 'object' &&
    ('widgetOnScreen' in value || 'widgetPool' in value) &&
    'map' in value,
  );
}

function portalOf(app: WabConfig, fallback: string): string {
  const portal = app.map?.portalUrl || app.portalUrl || fallback;
  return trimSlash(portal.startsWith('//') ? `https:${portal}` : portal);
}

/** Developer Edition apps keep widget settings in separate files. */
async function loadWidgetConfigs(app: WabConfig, read: (path: string) => Promise<unknown>): Promise<void> {
  const sets = [app.widgetOnScreen, app.widgetPool];
  const widgets: WabWidget[] = sets.flatMap((set) => [
    ...(set?.widgets ?? []),
    ...(set?.groups ?? []).flatMap((group) => group.widgets ?? []),
  ]);
  await Promise.all(
    widgets.map(async (widget) => {
      if (typeof widget.config !== 'string') return;
      try {
        widget.config = (await read(widget.config)) as Json;
      } catch {
        widget.config = {};
      }
    }),
  );
}

async function withWebMap(
  base: { source: string; app: WabConfig; portalUrl: string; appItemId?: string },
  client: ArcGisClient,
): Promise<ResolvedInput> {
  const itemId = base.app.map?.itemId;
  if (!itemId) throw new Error('The app does not reference a web map.');
  try {
    const url = `${base.portalUrl}/sharing/rest/content/items/${itemId}/data`;
    return { ...base, webMap: await client.getJson<WebMap>(url) };
  } catch (error) {
    return { ...base, webMapError: (error as Error).message };
  }
}

/** Reads the app and its web map. */
export async function resolveInput(
  input: string,
  options: { client: ArcGisClient; portalUrl?: string },
): Promise<ResolvedInput> {
  const { client } = options;
  const fallbackPortal = options.portalUrl ?? DEFAULT_PORTAL_URL;
  const target = describeInput(input, fallbackPortal);

  if (target.kind === 'item') {
    const itemUrl = `${target.portalUrl}/sharing/rest/content/items/${target.itemId}`;
    const app = await client.getJson<unknown>(`${itemUrl}/data`);
    if (!isWabConfig(app)) throw new Error(`Item ${target.itemId} is not a Web AppBuilder app.`);
    await loadWidgetConfigs(app, (path) =>
      client.getJson(new URL(path, `${target.portalUrl}/apps/webappviewer/`).href),
    );
    const portalUrl = portalOf(app, target.portalUrl);
    const source = `${target.portalUrl}/home/item.html?id=${target.itemId}`;
    return withWebMap({ source, app, portalUrl, appItemId: target.itemId }, client);
  }

  if (target.kind === 'url') {
    const app = await client.getJson<unknown>(target.url);
    if (!isWabConfig(app)) throw new Error(`${target.url} is not a Web AppBuilder configuration.`);
    await loadWidgetConfigs(app, (path) => client.getJson(new URL(path, target.url).href));
    return withWebMap({ source: target.url, app, portalUrl: portalOf(app, fallbackPortal) }, client);
  }

  const path = resolve(target.path);
  if (!existsSync(path)) throw new Error(`File or folder not found: ${path}`);
  const file = statSync(path).isDirectory() ? join(path, 'config.json') : path;
  const readJson = async (name: string): Promise<unknown> => JSON.parse(await readFile(name, 'utf8'));
  const app = await readJson(file);
  if (!isWabConfig(app)) throw new Error(`${file} is not a Web AppBuilder configuration.`);
  await loadWidgetConfigs(app, (name) => readJson(join(file, '..', name)));
  const source = relative(process.cwd(), file) || file;
  return withWebMap({ source, app, portalUrl: portalOf(app, fallbackPortal) }, client);
}
