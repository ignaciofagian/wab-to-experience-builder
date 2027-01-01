import { describe, expect, it } from 'vitest';
import { MigrationLog } from '../src/log.ts';
import { ArcGisRequestError } from '../src/arcgis/client.ts';
import { convertLink, explainError, filesOf, listApps } from './convert.ts';
import { zip } from './zip.ts';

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
    const log = new MigrationLog();
    const app = link('https://host.org/portal');
    const { title, config } = await convertLink(app, { token: 'secret' }, log, portal(urls));
    expect(title).toBe('Parks');
    expect(config.dataSources.dataSource_1).toMatchObject({ itemId: MAP });
    expect(urls[0]?.searchParams.get('token')).toBe('secret');
    expect(log.toText()).not.toContain('secret');
  });

  it('reads public apps of organizations that block other pages from the main address', async () => {
    const urls: URL[] = [];
    const app = link('https://parks.maps.arcgis.com');
    const { title } = await convertLink(app, {}, new MigrationLog(), portal(urls, 'parks.maps.arcgis.com'));
    expect(title).toBe('Parks');
    expect(urls.map(({ hostname }) => hostname)).toContain('www.arcgis.com');
  });

  it('explains what to do when it fails', async () => {
    const fail = (app: string, blocked = ''): Promise<string> =>
      convertLink(app, {}, new MigrationLog(), portal([], blocked)).then(() => '', explainError);
    expect(await fail('hello')).toContain('Paste the full link');
    expect(await fail('c'.repeat(32))).toContain('There is no app with that link');
    expect(await fail(link('https://host.org/portal'), 'host.org')).toContain('command-line tool');
  });
});

describe('errors', () => {
  it('does not ask for a token when the organization is closed', () => {
    const closed = new ArcGisRequestError('Subscription is canceled, the item is not accessible', APP, 403);
    expect(explainError(closed)).toContain('organization of this app is closed');
    expect(explainError(new ArcGisRequestError('No permission', APP, 403))).toContain('Add a token');
  });
});

describe('several apps', () => {
  it('lists the apps of a user of the portal', async () => {
    const urls: URL[] = [];
    const answer: typeof fetch = async (input) => {
      urls.push(new URL(String(input)));
      return Response.json({
        total: 1,
        results: [{ id: APP, title: 'Parks', owner: 'town', access: 'public' }],
      });
    };
    const { apps } = await listApps('town', { portal: 'https://host.org/portal', token: 'secret' }, answer);
    expect(apps).toEqual([{ id: APP, title: 'Parks', isPublic: true }]);
    expect(urls[0]?.pathname).toBe('/portal/sharing/rest/search');
    expect(urls[0]?.searchParams.get('token')).toBe('secret');
  });

  it('gives each app a folder, also when two have the same title', async () => {
    const one = await convertLink(link('https://host.org/portal'), {}, new MigrationLog(), portal([]));
    const files = filesOf([one, one]);
    expect(files.map(({ name }) => name)).toEqual(
      ['parks', 'parks-2'].flatMap((folder) =>
        ['config.json', 'migration-report.md', 'migration-log.txt'].map((file) => `${folder}/${file}`),
      ),
    );
    expect(JSON.parse(files[0]?.content ?? '')).toEqual(JSON.parse(JSON.stringify(one.config)));
  });

  it('writes a ZIP file', async () => {
    const files = [
      { name: 'árbol/a.txt', content: '123456789' },
      { name: 'b.txt', content: '' },
    ];
    const view = new DataView(await zip(files, new Date(2026, 0, 2)).arrayBuffer());
    const end = view.byteLength - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    // The index is where the end says, and the checksum is the known one for these digits.
    const index = view.getUint32(end + 16, true);
    expect(view.getUint32(index, true)).toBe(0x02014b50);
    expect(view.getUint32(index + 16, true)).toBe(0xcbf43926);
    expect(index + view.getUint32(end + 12, true)).toBe(end);
  });
});
