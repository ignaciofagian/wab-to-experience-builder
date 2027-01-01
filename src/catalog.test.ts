import { describe, expect, it } from 'vitest';
import type { ArcGisClient, QueryParams } from './arcgis/client.ts';
import { findApps, isUserName } from './catalog.ts';

const id = (letter: string): string => letter.repeat(32);

const portal = (pages: unknown[], asked: Array<[string, QueryParams | undefined]> = []): ArcGisClient => ({
  getJson: async <T>(url: string, params?: QueryParams): Promise<T> => {
    asked.push([url, params]);
    return pages[asked.length - 1] as T;
  },
  getText: async () => '',
});

describe('findApps', () => {
  it('lists the apps of a user, page by page', async () => {
    const asked: Array<[string, QueryParams | undefined]> = [];
    const app = {
      id: id('a'),
      title: 'Parks',
      owner: 'Town_GIS',
      access: 'public',
      modified: 1_700_000_000_000,
    };
    const pages = [
      { total: 3, nextStart: 101, results: [app, { ...app, id: id('b'), owner: 'Town_GIS_2' }] },
      { total: 3, nextStart: -1, results: [{ id: id('c'), owner: 'town_gis', access: 'private' }, null] },
    ];
    const { apps } = await findApps(portal(pages, asked), 'host.org/portal/', 'town_gis');
    expect(apps).toEqual([
      { id: id('a'), title: 'Parks', isPublic: true, modified: new Date(1_700_000_000_000) },
      { id: id('c'), title: id('c'), isPublic: false },
    ]);
    expect(asked.map(([url]) => url)).toEqual(Array(2).fill('https://host.org/portal/sharing/rest/search'));
    expect(asked.map(([, params]) => params?.start)).toEqual([1, 101]);
  });

  it('ends when the portal repeats a page or answers nothing useful', async () => {
    expect((await findApps(portal([{ nextStart: 1, results: [] }]), 'host.org', 'town')).apps).toEqual([]);
    expect(await findApps(portal([{}]), 'host.org', 'town')).toEqual({ apps: [], total: 0 });
  });

  it('tells user names from links and ids', () => {
    expect(['town_gis', 'ana@town.org', 'Ana.Town'].map(isUserName)).toEqual([true, true, true]);
    expect(['https://a.org/x?id=1', id('a'), 'town" OR owner:"b', ''].map(isUserName)).toEqual(
      Array(4).fill(false),
    );
  });
});
