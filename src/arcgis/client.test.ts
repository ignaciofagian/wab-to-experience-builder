import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpArcGisClient, type RequestRecord } from './client.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HttpArcGisClient', () => {
  it('calls the global fetch without binding it to the client, as browsers require', async () => {
    vi.stubGlobal('fetch', function (this: unknown) {
      // Browsers throw "Illegal invocation" when fetch runs with another object as `this`.
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(
        new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }),
      );
    });
    await expect(new HttpArcGisClient().getJson('https://example.com/data')).resolves.toEqual({ ok: true });
  });

  it('sends an ArcGIS Online token over HTTPS only', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (input: URL | string) => {
      urls.push(String(input));
      return Promise.resolve(new Response('{}', { headers: { 'Content-Type': 'application/json' } }));
    });
    const client = new HttpArcGisClient({ token: 'secret', tokenHosts: ['*.arcgis.com'] });
    await client.getJson('http://services.arcgis.com/x/FeatureServer/0');
    await client.getJson('http://example.com/data');
    expect(urls[0]).toMatch(/^https:\/\/services\.arcgis\.com\/.*token=secret/);
    expect(urls[1]).not.toContain('token');
  });

  it('asks once for each address and stops waiting for servers that do not answer', async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = (input) => {
      urls.push(String(input));
      return Promise.reject(new DOMException('Too slow', 'TimeoutError'));
    };
    const records: RequestRecord[] = [];
    const client = new HttpArcGisClient({ fetch: fetchImpl, onRequest: (record) => records.push(record) });
    for (const layer of [0, 0, 1])
      await expect(client.getJson(`https://example.com/${layer}`)).rejects.toThrow();
    expect(urls).toHaveLength(1);
    expect(records.map(({ error }) => error)).toEqual([
      'Request failed: Too slow',
      'The server did not answer before',
    ]);
  });

  it('accepts answers with an empty error and tells a slow answer from a wrong one', async () => {
    const empty = new HttpArcGisClient({ fetch: async () => Response.json({ error: null, id: 1 }) });
    await expect(empty.getJson('https://example.com/a')).resolves.toMatchObject({ id: 1 });

    const body = new ReadableStream({
      start: (controller) => controller.error(new DOMException('Too slow', 'TimeoutError')),
    });
    const slow = new HttpArcGisClient({ fetch: async () => new Response(body) });
    await expect(slow.getJson('https://example.com/b')).rejects.toThrow('Too slow');
  });
});
