import { describe, expect, it } from 'vitest';
import type { ExbConfig } from '../src/types.ts';
import { readWebMap } from './web-map.ts';

const ROADS = 'https://gis.example.com/roads/FeatureServer/0';
const PARKS = 'https://gis.example.com/parks/FeatureServer/0';
const webMap = {
  operationalLayers: [
    { title: 'Roads', url: ROADS },
    { title: 'Parks', url: PARKS },
    { title: 'Draft', url: 'https://gis.example.com/draft/FeatureServer/0', visibility: false },
  ],
  baseMap: { baseMapLayers: [{ id: 'names', isReference: true }, { id: 'land' }] },
};

const app = (portalUrl: string, type = 'WEB_MAP') =>
  ({
    widgets: {
      m: { uri: 'widgets/arcgis/arcgis-map/', config: {}, useDataSources: [{ dataSourceId: 'd' }] },
    },
    dataSources: { d: { type, itemId: 'abc', portalUrl } },
  }) as unknown as ExbConfig;

/** A portal whose print service cannot reach the given layers. */
function portal(...broken: string[]) {
  const prints: Array<{ address: string; layers: string[]; extent: { xmin: number } }> = [];
  const answer = (address: string, init?: RequestInit): unknown => {
    if (address.includes('/data')) return webMap;
    if (address.includes('/items/'))
      return {
        extent: [
          [-10, -10],
          [10, 10],
        ],
      };
    if (address.includes('/portals/self'))
      return { helperServices: { printTask: { url: 'https://host.org/print' } } };
    const sent = JSON.parse(String((init?.body as URLSearchParams).get('Web_Map_as_JSON')));
    const layers = sent.operationalLayers as Array<{ title?: string; id?: string; url?: string }>;
    prints.push({
      address,
      layers: layers.map(({ title, id }) => title ?? id ?? ''),
      extent: sent.mapOptions.extent,
    });
    const failed = layers.find(({ url }) => url && broken.includes(url));
    return failed
      ? { error: { details: [`Failed to create layer from service at ${failed.url}.`] } }
      : { results: [{ value: { url: 'http://utility.arcgisonline.com/map.jpg' } }] };
  };
  const fetchImpl = ((input: URL | string, init?: RequestInit) =>
    Promise.resolve(Response.json(answer(String(input), init)))) as typeof fetch;
  return { prints, fetchImpl };
}

describe('the map of the preview', () => {
  it('draws the visible layers between the basemap and its names', async () => {
    const { prints, fetchImpl } = portal();
    const map = await readWebMap(app('https://town.maps.arcgis.com'), fetchImpl);
    expect(map?.layers).toEqual(['Draft', 'Parks', 'Roads']);
    expect(await map?.draw(800, 600)).toBe('https://utility.arcgisonline.com/map.jpg');
    await map?.draw(800, 600);
    expect(prints).toHaveLength(1);
    expect(prints[0]?.layers).toEqual(['land', 'Roads', 'Parks', 'names']);
    expect(prints[0]?.extent.xmin).toBeCloseTo(-1_113_194.9, 0);
  });

  it('leaves out the layers that do not answer', async () => {
    const { prints, fetchImpl } = portal(PARKS);
    await (await readWebMap(app('https://www.arcgis.com'), fetchImpl))?.draw(800, 600);
    expect(prints.at(-1)?.layers).toEqual(['land', 'Roads', 'names']);
  });

  it('sends the maps of a portal only to its own print service', async () => {
    const { prints, fetchImpl } = portal();
    await (await readWebMap(app('https://host.org/portal'), fetchImpl))?.draw(800, 600);
    expect(prints.map(({ address }) => address)).toEqual(['https://host.org/print/execute']);
  });

  it('reads the numbers with the filters of the map and of the widget', async () => {
    const config = app('https://www.arcgis.com');
    Object.assign(config.dataSources.d ?? {}, {
      childDataSourceJsons: { roads: { dataViews: { v: { where: { sql: "KIND = 'Main'" } } } } },
    });
    const layerDefinition = { definitionExpression: 'OPEN = 1' };
    const asked: URL[] = [];
    const fetchImpl = ((input: URL | string) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/query')) asked.push(url);
      const map = { operationalLayers: [{ id: 'roads', url: ROADS, layerDefinition }] };
      return Promise.resolve(
        Response.json(url.pathname.endsWith('/query') ? { features: [{ attributes: { n: 7 } }] } : map),
      );
    }) as typeof fetch;
    const map = await readWebMap(config, fetchImpl);
    const ref = { dataSourceId: 'd-roads-v', mainDataSourceId: 'd-roads', dataViewId: 'v' };
    expect(await map?.reader(ref)?.query({})).toEqual([{ n: 7 }]);
    expect(asked[0]?.searchParams.get('where')).toBe("(OPEN = 1) AND (KIND = 'Main')");
    expect(map?.reader({ ...ref, dataViewId: 'unknown' })).toBeUndefined();
    expect(map?.reader({ dataSourceId: 'd-other' })).toBeUndefined();
  });

  it('has no map for 3D scenes', async () => {
    expect(await readWebMap(app('https://www.arcgis.com', 'WEB_SCENE'), portal().fetchImpl)).toBeUndefined();
  });
});
