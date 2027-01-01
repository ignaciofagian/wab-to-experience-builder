import { ArcGisRequestError, defaultTokenHosts, HttpArcGisClient } from '../src/arcgis/client.ts';
import { findApps, type AppListing } from '../src/catalog.ts';
import { DEFAULT_PORTAL_URL, describeInput, resolveRemote } from '../src/input.ts';
import { MigrationLog } from '../src/log.ts';
import { migrate, type MigrationResult } from '../src/migrate.ts';
import { reportToMarkdown, slugify } from '../src/report.ts';

/** How to reach the apps; both are optional for the public ones of ArcGIS Online. */
export interface Access {
  portal?: string;
  token?: string;
}

export interface Conversion extends MigrationResult {
  source: string;
  /** Converted without a token: anyone can open its map. */
  isPublic: boolean;
  log: MigrationLog;
}

function connect(portal: string, token: string | undefined, log: MigrationLog, fetchImpl?: typeof fetch) {
  return new HttpArcGisClient({
    onRequest: log.request,
    ...(token ? { token, tokenHosts: defaultTokenHosts(portal) } : {}),
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

/** Converts the app of a link inside the browser. */
export async function convertLink(
  app: string,
  { portal, token }: Access,
  log: MigrationLog,
  fetchImpl?: typeof fetch,
): Promise<Conversion> {
  const target = describeInput(app, portal || DEFAULT_PORTAL_URL);
  if (target.kind === 'local') throw new Error('Paste the full link of the app, or its item id.');
  const tokenPortal = target.kind === 'item' ? target.portalUrl : portal || DEFAULT_PORTAL_URL;
  const client = connect(tokenPortal, token, log, fetchImpl);
  const input = await resolveRemote(app, { client, portalUrl: portal || DEFAULT_PORTAL_URL });
  const result = await migrate(input, client, log);
  log.add('info', `Finished: ${result.report.converted.length} widgets migrated`);
  return { ...result, source: input.source, isPublic: !token, log };
}

export async function listApps(
  userName: string,
  { portal, token }: Access,
  fetchImpl?: typeof fetch,
): Promise<{ apps: AppListing[]; total: number }> {
  const address = portal || DEFAULT_PORTAL_URL;
  return findApps(connect(address, token, new MigrationLog(), fetchImpl), address, userName);
}

/** The files of each app, in a folder of its own. */
export function filesOf(
  conversions: readonly Conversion[],
  generatedAt = new Date().toISOString(),
): Array<{ name: string; content: string }> {
  const used = new Set<string>();
  return conversions.flatMap(({ title, source, config, report, log }) => {
    const base = slugify(title);
    let folder = base;
    for (let copy = 2; used.has(folder); copy++) folder = `${base}-${copy}`;
    used.add(folder);
    const summary = { title, source, generatedAt, widgets: Object.keys(config.widgets).length };
    return [
      { name: `${folder}/config.json`, content: `${JSON.stringify(config, null, 2)}\n` },
      { name: `${folder}/migration-report.md`, content: reportToMarkdown(report, summary) },
      { name: `${folder}/migration-log.txt`, content: log.toText() },
    ];
  });
}

/** Says what to do about an error, in addition to what failed. */
export function explainError(error: unknown): string {
  if (!(error instanceof ArcGisRequestError))
    return error instanceof Error ? error.message : 'The app could not be converted.';
  // A blocked cross-origin request fails without a reason, like a lost connection.
  if (error.code === undefined && error.cause instanceof TypeError)
    return 'The server did not answer. It may not allow other pages to read it: use the command-line tool instead.';
  // A token does not help here.
  if (/subscription is (canceled|disabled)/i.test(error.message))
    return 'The ArcGIS organization of this app is closed: its subscription is canceled or disabled.';
  if ([401, 403, 498, 499].includes(error.code ?? 0))
    return 'The app is not public, or the token is not valid. Add a token of an account that can open it.';
  if (error.code === 400 || error.code === 404)
    return 'There is no app with that link. Check that it is complete.';
  return `The app could not be read: ${error.message}`;
}
