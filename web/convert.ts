import { ArcGisRequestError, defaultTokenHosts, HttpArcGisClient } from '../src/arcgis/client.ts';
import { DEFAULT_PORTAL_URL, describeInput, resolveRemote } from '../src/input.ts';
import type { MigrationLog } from '../src/log.ts';
import { migrate, type MigrationResult } from '../src/migrate.ts';

export interface ConversionRequest {
  app: string;
  portal?: string;
  token?: string;
}

export interface Conversion extends MigrationResult {
  source: string;
}

/** Converts the app of a link inside the browser. */
export async function convertLink(
  { app, portal, token }: ConversionRequest,
  log: MigrationLog,
  fetchImpl?: typeof fetch,
): Promise<Conversion> {
  const target = describeInput(app, portal || DEFAULT_PORTAL_URL);
  if (target.kind === 'local') throw new Error('Paste the full link of the app, or its item id.');
  const tokenPortal = target.kind === 'item' ? target.portalUrl : portal || DEFAULT_PORTAL_URL;
  const client = new HttpArcGisClient({
    onRequest: log.request,
    ...(token ? { token, tokenHosts: defaultTokenHosts(tokenPortal) } : {}),
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
  const input = await resolveRemote(app, { client, portalUrl: portal || DEFAULT_PORTAL_URL });
  return { ...(await migrate(input, client, log)), source: input.source };
}

/** Says what to do about an error, in addition to what failed. */
export function explainError(error: unknown): string {
  if (!(error instanceof ArcGisRequestError))
    return error instanceof Error ? error.message : 'The app could not be converted.';
  // A blocked cross-origin request fails without a reason, like a lost connection.
  if (error.code === undefined && error.cause instanceof TypeError)
    return 'The server did not answer. It may not allow other pages to read it: use the command-line tool instead.';
  if ([401, 403, 498, 499].includes(error.code ?? 0))
    return 'The app is not public, or the token is not valid. Add a token of an account that can open it.';
  if (error.code === 400 || error.code === 404)
    return 'There is no app with that link. Check that it is complete.';
  return `The app could not be read: ${error.message}`;
}
