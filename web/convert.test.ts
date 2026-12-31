import { describe, expect, it } from 'vitest';
import { MigrationLog } from '../src/log.ts';
import { convertLink, explainError } from './convert.ts';

const APP = 'a'.repeat(32);
const MAP = 'b'.repeat(32);
const link = (portal: string): string => `${portal}/apps/webappviewer/index.html?id=${APP}`;

/** Answers like the portal of an organization; `blocked` hosts refuse the page, as a browser reports it. */
function portal(urls: URL[], blocked = ''): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    urls.push(url);
    if (url.hostname === blocked) throw new TypeError('Failed to fetch');
    if (url.pathname.includes(APP))
      return Response.json({ title: 'Parks', map: { itemId: MAP }, widgetPool: { widgets: [] } });
    if (url.pathname.includes(MAP)) return Response.json({ operationalLayers: [] });
    return Response.json({ error: { code: 400, message: 'Item does not exist' } });
  };
}

describe('convertLink', () => {
  it('converts the app of a link', async () => {
    const urls: URL[] = [];
    const request = { app: link('https://host.org/portal'), token: 'secret' };
    const log = new MigrationLog();
    const { title, config } = await convertLink(request, log, portal(urls));
    expect(title).toBe('Parks');
    expect(config.dataSources.dataSource_1).toMatchObject({ itemId: MAP });
    expect(urls[0]?.searchParams.get('token')).toBe('secret');
    expect(log.toText()).not.toContain('secret');
  });

  it('reads public apps of organizations that block other pages from the main address', async () => {
    const urls: URL[] = [];
    const app = link('https://parks.maps.arcgis.com');
    const { title } = await convertLink({ app }, new MigrationLog(), portal(urls, 'parks.maps.arcgis.com'));
    expect(title).toBe('Parks');
    expect(urls.map(({ hostname }) => hostname)).toContain('www.arcgis.com');
  });

  it('explains what to do when it fails', async () => {
    const fail = (app: string, blocked = ''): Promise<string> =>
      convertLink({ app }, new MigrationLog(), portal([], blocked)).then(() => '', explainError);
    expect(await fail('hello')).toContain('Paste the full link');
    expect(await fail('c'.repeat(32))).toContain('There is no app with that link');
    expect(await fail(link('https://host.org/portal'), 'host.org')).toContain('command-line tool');
  });
});
