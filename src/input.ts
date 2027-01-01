import { ArcGisRequestError, type ArcGisClient } from './arcgis/client.ts';
import { cleanApp } from './clean.ts';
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
  /** Settings of widgets that could not be read. */
  missingFiles?: string[];
  /** Item id of a hosted app, which its own images refer to. */
  appItemId?: string;
}

/** Address of a portal: complete, and secure for ArcGIS Online, which browsers cannot read otherwise. */
export function portalAddress(value: string): string {
  const url = value.trim().replace(/\/+$/, '');
  if (!/^https?:/i.test(url)) return `https://${url.replace(/^\/+/, '')}`;
  return url.replace(/^http:(?=\/\/([\w-]+\.)*arcgis\.com(\/|$))/i, 'https:');
}

/** Understands app links, item pages, item ids, Developer Edition URLs, and local paths. */
export function describeInput(input: string, portalUrl = DEFAULT_PORTAL_URL): InputDescriptor {
  const typed = input.trim();
  // Links are often copied without their protocol.
  const isBare = /^[\w-]+(\.[\w-]+)+(:\d+)?\/.*[?&](app)?id=[0-9a-f]{32}/i.test(typed);
  const value = isBare ? `https://${typed}` : typed;
  if (ITEM_ID.test(value)) return { kind: 'item', itemId: value, portalUrl: portalAddress(portalUrl) };
  if (!/^https?:\/\//i.test(value)) return { kind: 'local', path: value };

  const url = new URL(value);
  const id = url.searchParams.get('id') ?? url.searchParams.get('appid');
  if (id && ITEM_ID.test(id)) {
    // Enterprise portals live under a path: https://host/portal/apps/webappviewer/index.html?id=...
    const marker = url.pathname.search(/\/(apps|home)\//);
    const root = marker >= 0 ? url.pathname.slice(0, marker) : '';
    return { kind: 'item', itemId: id, portalUrl: portalAddress(`${url.origin}${root}`) };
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
  return portalAddress(app.map?.portalUrl || app.portalUrl || fallback);
}

/** Developer Edition apps keep widget settings in separate files. Returns the ones that could not be read. */
async function loadWidgetConfigs(
  app: WabConfig,
  read: (path: string) => Promise<unknown>,
): Promise<string[]> {
  const missing: string[] = [];
  const sets = [app.widgetOnScreen, app.widgetPool];
  const widgets: WabWidget[] = sets.flatMap((set) => [
    ...(set?.widgets ?? []),
    ...(set?.groups ?? []).flatMap((group) => group.widgets ?? []),
  ]);
  await Promise.all(
    widgets.map(async (widget) => {
      if (typeof widget.config !== 'string') return;
      const file = widget.config;
      try {
        widget.config = (await read(file)) as Json;
      } catch {
        widget.config = {};
        missing.push(file);
      }
    }),
  );
  return missing;
}

/** Reads a document of a portal, given its address below `/sharing/rest`. */
export async function portalJson<T>(client: ArcGisClient, portalUrl: string, resource: string): Promise<T> {
  const path = `/sharing/rest${resource}`;
  try {
    return await client.getJson<T>(`${portalUrl}${path}`);
  } catch (error) {
    // Some organizations of ArcGIS Online do not let other pages read their address, but the main one does.
    const isBlocked = error instanceof ArcGisRequestError && error.cause instanceof TypeError;
    if (!isBlocked || !new URL(portalUrl).hostname.endsWith('.maps.arcgis.com')) throw error;
    return client.getJson<T>(`${DEFAULT_PORTAL_URL}${path}`);
  }
}

/** Reads the data of an item. */
const itemData = <T>(client: ArcGisClient, portalUrl: string, itemId: string): Promise<T> =>
  portalJson<T>(client, portalUrl, `/content/items/${itemId}/data`);

async function withWebMap(
  base: Omit<ResolvedInput, 'webMap' | 'webMapError'>,
  client: ArcGisClient,
): Promise<ResolvedInput> {
  const itemId = base.app.map?.itemId;
  if (!itemId) throw new Error('The app does not reference a web map.');
  try {
    const webMap = await itemData<WebMap>(client, base.portalUrl, itemId);
    if (!webMap || typeof webMap !== 'object') throw new Error('it is empty');
    return { ...base, webMap };
  } catch (error) {
    return { ...base, webMapError: (error as Error).message };
  }
}

export interface InputOptions {
  client: ArcGisClient;
  /** Portal of a bare item id. */
  portalUrl?: string;
}

/** Checks an app that was already read and gets the rest of its files with `read`. */
export async function resolveLoaded(
  value: unknown,
  options: InputOptions & { source: string; read: (path: string) => Promise<unknown> },
): Promise<ResolvedInput> {
  const { source, read, client, portalUrl = DEFAULT_PORTAL_URL } = options;
  if (!isWabConfig(value)) throw new Error(`${source} is not a Web AppBuilder configuration.`);
  const app = cleanApp(value);
  const missingFiles = await loadWidgetConfigs(app, read);
  return withWebMap({ source, app, portalUrl: portalOf(app, portalUrl), missingFiles }, client);
}

/** Reads the app and its web map from a portal or a server. It also works in a browser. */
export async function resolveRemote(input: string, options: InputOptions): Promise<ResolvedInput> {
  const { client } = options;
  const target = describeInput(input, options.portalUrl);

  if (target.kind === 'item') {
    const value = await itemData<unknown>(client, target.portalUrl, target.itemId);
    if (!isWabConfig(value)) throw new Error(`Item ${target.itemId} is not a Web AppBuilder app.`);
    const app = cleanApp(value);
    const missingFiles = await loadWidgetConfigs(app, (path) =>
      client.getJson(new URL(path, `${target.portalUrl}/apps/webappviewer/`).href),
    );
    const portalUrl = portalOf(app, target.portalUrl);
    const source = `${target.portalUrl}/home/item.html?id=${target.itemId}`;
    return withWebMap({ source, app, portalUrl, appItemId: target.itemId, missingFiles }, client);
  }

  if (target.kind === 'url')
    return resolveLoaded(await client.getJson<unknown>(target.url), {
      ...options,
      source: target.url,
      read: (path) => client.getJson(new URL(path, target.url).href),
    });

  throw new Error(`"${target.path}" is not the link or the id of an app.`);
}
