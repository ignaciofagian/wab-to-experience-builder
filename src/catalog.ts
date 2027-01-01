import type { ArcGisClient } from './arcgis/client.ts';
import { portalAddress } from './input.ts';
import { list, text } from './json.ts';

/** An app of Web AppBuilder in the contents of a user. */
export interface AppListing {
  id: string;
  title: string;
  modified?: Date;
  isPublic: boolean;
}

/** More than this is a list nobody reads; the portal also limits each answer to 100. */
const MOST = 500;

/** Whether a text can be the name of a user, and not the link or the id of an app. */
export const isUserName = (value: string): boolean =>
  /^[\w.@'+-]{3,128}$/.test(value.trim()) && !/^[0-9a-f]{32}$/i.test(value.trim());

/** Web AppBuilder apps of a user, the latest first: the public ones, or all that the token can see. */
export async function findApps(
  client: ArcGisClient,
  portal: string,
  userName: string,
): Promise<{ apps: AppListing[]; total: number }> {
  const owner = userName.trim();
  if (!isUserName(owner)) throw new Error(`"${owner}" is not a user name.`);
  const apps: AppListing[] = [];
  let total = 0;
  type Page = { total?: number; nextStart?: number; results?: unknown };
  for (let start = 1; start > 0 && apps.length < MOST;) {
    const page: Page = await client.getJson<Page>(`${portalAddress(portal)}/sharing/rest/search`, {
      q: `owner:"${owner}" AND type:"Web Mapping Application" AND typekeywords:"Web AppBuilder"`,
      sortField: 'modified',
      sortOrder: 'desc',
      num: 100,
      start,
    });
    total = Number(page.total) || 0;
    for (const item of list(page.results)) {
      const id = text(item.id);
      // The search also finds names that only start the same way.
      if (!id || String(item.owner).toLowerCase() !== owner.toLowerCase()) continue;
      apps.push({
        id,
        title: text(item.title) ?? id,
        ...(typeof item.modified === 'number' ? { modified: new Date(item.modified) } : {}),
        isPublic: item.access === 'public',
      });
    }
    const next = Number(page.nextStart);
    start = next > start ? next : 0;
  }
  return { apps, total: Math.max(total, apps.length) };
}
