import { HttpArcGisClient, hostMatches } from '../src/arcgis/client.ts';
import { list, obj, secureAddresses, text } from '../src/json.ts';
import type { ExbConfig, Json } from '../src/types.ts';

const PUBLIC_PRINT_SERVICE =
  'https://utility.arcgisonline.com/arcgis/rest/services/Utilities/PrintingTools/GPServer/Export%20Web%20Map%20Task';
const EARTH_RADIUS = 6_378_137;
/** Layers that do not answer are left out one by one, up to this many. */
const MAX_RETRIES = 2;

export interface WebMapPicture {
  /** Titles of its layers, the top one first. */
  layers: string[];
  /** Address of an image of the map with its layers. */
  draw: (width: number, height: number) => Promise<string>;
}

/** Extent of an item, in degrees, as the meters of the basemaps. */
function toMercator(corners: unknown): Json | undefined {
  const [[west, south] = [], [east, north] = []] = (Array.isArray(corners) ? corners : []) as number[][];
  if (west === undefined || south === undefined || east === undefined || north === undefined)
    return undefined;
  const x = (degrees: number): number => (degrees * Math.PI * EARTH_RADIUS) / 180;
  const y = (degrees: number): number => {
    const limited = Math.max(-85, Math.min(85, degrees));
    return Math.log(Math.tan(Math.PI / 4 + (limited * Math.PI) / 360)) * EARTH_RADIUS;
  };
  return { xmin: x(west), ymin: y(south), xmax: x(east), ymax: y(north), spatialReference: { wkid: 102100 } };
}

/** Reads the public web map of an app. The print service of its own portal draws it. */
export async function readWebMap(
  config: ExbConfig,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<WebMapPicture | undefined> {
  const widget = Object.values(config.widgets).find(({ uri }) => uri.endsWith('/arcgis-map/'));
  const sourceId = text(list(widget?.useDataSources)[0]?.dataSourceId) ?? '';
  const source = obj(config.dataSources[sourceId]);
  const [itemId, portal] = [text(source.itemId), text(source.portalUrl)?.replace(/\/$/, '')];
  if (source.type !== 'WEB_MAP' || !itemId || !portal) return undefined;

  const client = new HttpArcGisClient({ fetch: fetchImpl });
  const item = `${portal}/sharing/rest/content/items/${itemId}`;
  const map = secureAddresses(await client.getJson<Json>(`${item}/data`));
  const layers = list(map.operationalLayers);
  const basemap = list(obj(map.baseMap).baseMapLayers);

  const printService = async (): Promise<string | undefined> => {
    if (hostMatches(new URL(portal).hostname, '*.arcgis.com')) return PUBLIC_PRINT_SERVICE;
    const self = await client.getJson<Json>(`${portal}/sharing/rest/portals/self`);
    return text(obj(obj(self.helperServices).printTask).url);
  };
  const extent = async (): Promise<Json | undefined> => {
    const saved = obj(obj(obj(widget?.config).initialMapState).extent);
    if (saved.spatialReference) return saved;
    const initial = obj(obj(obj(map.initialState).viewpoint).targetGeometry);
    return initial.spatialReference ? initial : toMercator((await client.getJson<Json>(item)).extent);
  };

  let drawn: Promise<string> | undefined;
  const print = async (width: number, height: number): Promise<string> => {
    const [service, area] = await Promise.all([printService(), extent()]);
    if (!service || !area) throw new Error('The map cannot be drawn.');
    const ask = async (shown: readonly Json[]): Promise<Json> => {
      const base = (isReference: boolean): Json[] =>
        basemap.filter((layer) => Boolean(layer.isReference) === isReference);
      const document = {
        mapOptions: { extent: area, spatialReference: area.spatialReference },
        operationalLayers: [...base(false), ...shown, ...base(true)],
        exportOptions: { outputSize: [width, height], dpi: 96 },
      };
      const body = new URLSearchParams({
        f: 'json',
        Web_Map_as_JSON: JSON.stringify(document),
        Format: 'JPG',
        Layout_Template: 'MAP_ONLY',
      });
      const response = await fetchImpl(`${service}/execute`, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(45_000),
      });
      return obj(await response.json());
    };

    let shown = layers.filter(({ visibility }) => visibility !== false);
    for (let attempt = 0; ; attempt++) {
      const answer = await ask(shown);
      const address = text(obj(list(answer.results)[0]?.value).url);
      if (address) return secureAddresses(address);
      if (shown.length === 0) throw new Error('The map cannot be drawn.');
      const reason = JSON.stringify(answer.error ?? '');
      const working = shown.filter(({ url }) => !reason.includes(text(url) ?? '\0'));
      shown = attempt < MAX_RETRIES && working.length < shown.length ? working : [];
    }
  };
  return {
    layers: layers.map(({ title, id }) => text(title) ?? text(id) ?? '').reverse(),
    draw: (width, height) => (drawn ??= print(width, height)),
  };
}
