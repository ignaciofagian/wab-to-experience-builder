import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from './arcgis/client.ts';
import { resolveRemote } from './input.ts';
import { resolveInput } from './local-input.ts';
import { reportToMarkdown, MigrationReport, slugify } from './report.ts';

const APP = 'a'.repeat(32);

function clientOf(app: unknown, seen: string[] = []): ArcGisClient {
  return {
    getJson: async <T>(url: string): Promise<T> => {
      seen.push(url);
      if (url.includes(APP)) return app as T;
      if (url.includes('/items/map/')) return { operationalLayers: [] } as T;
      throw new Error('Not found');
    },
    getText: async () => '',
  };
}

const link = `https://www.arcgis.com/apps/webappviewer/index.html?id=${APP}`;

describe('resolveRemote', () => {
  it('uses the secure address of ArcGIS Online and completes one without protocol', async () => {
    const app = (portalUrl: string) => ({ map: { itemId: 'map', portalUrl }, widgetPool: {} });
    const portal = async (url: string): Promise<string> =>
      (await resolveRemote(link, { client: clientOf(app(url)) })).portalUrl;
    expect(await portal('http://parks.maps.arcgis.com/')).toBe('https://parks.maps.arcgis.com');
    expect(await portal('maps.example.com/portal')).toBe('https://maps.example.com/portal');
    expect(await portal('http://intranet/portal')).toBe('http://intranet/portal');
  });

  it('says which settings files could not be read', async () => {
    const widgets = [{ uri: 'widgets/Search/Widget', config: 'configs/search.json' }];
    const app = { map: { itemId: 'map' }, widgetPool: { widgets } };
    const { missingFiles } = await resolveRemote(link, { client: clientOf(app) });
    expect(missingFiles).toEqual(['configs/search.json']);
  });
});

describe('resolveInput', () => {
  it('reads files saved with a byte order mark', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'wab2exb-'));
    try {
      const app = { title: 'Local', map: { itemId: 'map' }, widgetPool: {} };
      await writeFile(join(folder, 'config.json'), `\uFEFF${JSON.stringify(app)}`);
      const { app: read } = await resolveInput(folder, { client: clientOf(app) });
      expect(read.title).toBe('Local');
    } finally {
      await rm(folder, { recursive: true });
    }
  });
});

describe('report', () => {
  it('gives apps in other alphabets a folder of their own', () => {
    expect(slugify('Карта города')).not.toBe(slugify('地図'));
    expect(slugify('Año 2020: Málaga')).toBe('ano-2020-malaga');
  });

  it('shows HTML of the original names as text', () => {
    const report = new MigrationReport();
    report.info('widget', '<img src=x onerror=alert(1)>', 'a | b');
    const summary = { title: '<b>App</b>', source: '', generatedAt: '', widgets: 0 };
    expect(reportToMarkdown(report, summary)).not.toMatch(/<(img|b)\b/);
  });
});
