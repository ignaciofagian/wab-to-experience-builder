import { HttpArcGisClient, hostMatches } from '../src/arcgis/client.ts';
import { list, obj, secureAddresses, text } from '../src/json.ts';
import type { ExbConfig, Json } from '../src/types.ts';

const PUBLIC_PRINT_SERVICE =
  'https://utility.arcgisonline.com/arcgis/rest/services/Utilities/PrintingTools/GPServer/Export%20Web%20Map%20Task';
const EARTH_RADIUS = 6_378_137;
/** Layers that do not answer are left out one by one, up to this many. */
const MAX_RETRIES = 2;

export type Row = Record<string, string | number | null>;

/** A layer as the widgets of the app read it, with the filters of the map and of the widget. */
export interface LayerReader {
  query: (params: Record<string, string | undefined>) => Promise<Row[]>;
  /** Name of a field, and of its coded values, for the reader. */
  labelsOf: (field: string) => Promise<{ name: string; values: Map<string, string> }>;
}

export interface WebMap {
  /** Titles of its layers, the top one first. */
  layers: string[];
  /** Address of an image of the map with its layers. */
  draw: (width: number, height: number) => Promise<string>;
  /** Layer of a data source of a widget, if it can be queried. */
  reader: (ref: Json) => LayerReader | undefined;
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
): Promise<WebMap | undefined> {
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

  /** Address and filter of a data source: `map-layer`, or `map-layer-1` inside a map service. */
  const layerOf = (id: string): { url: string; where?: string | undefined } | undefined => {
    const own = text(obj(config.dataSources[id]).url);
    if (own) return { url: own };
    for (const layer of layers) {
      const path = `${sourceId}-${String(layer.id)}`;
      const url = text(layer.url)?.replace(/\/$/, '');
      if (!url || (id !== path && !id.startsWith(`${path}-`))) continue;
      const rest = id.slice(path.length + 1);
      if (rest && !/^\d+$/.test(rest)) continue;
      const definition = rest
        ? list(layer.layers).find((part) => String(part.id) === rest)?.layerDefinition
        : layer.layerDefinition;
      const where = text(obj(definition).definitionExpression);
      return { url: rest ? `${url}/${rest}` : url, where };
    }
    return undefined;
  };
  const nodeOf = (id: string, nodes: Json = config.dataSources): Json | undefined => {
    for (const [key, value] of Object.entries(nodes)) {
      if (key === id) return obj(value);
      if (id.startsWith(`${key}-`)) {
        const found = nodeOf(id.slice(key.length + 1), obj(obj(value).childDataSourceJsons));
        if (found) return found;
      }
    }
    return undefined;
  };

  const reader = (ref: Json): LayerReader | undefined => {
    const id = text(ref.mainDataSourceId) ?? text(ref.dataSourceId) ?? '';
    const layer = layerOf(id);
    if (!layer) return undefined;
    const view = text(ref.dataViewId);
    const filter = view ? text(obj(obj(obj(nodeOf(id)?.dataViews)[view]).where).sql) : undefined;
    if (view && !filter) return undefined;
    const where = [layer.where, filter].filter(Boolean).map((part) => `(${part})`);
    return {
      query: async (params) => {
        const answer = await client.getJson<Json>(`${layer.url}/query`, {
          where: where.join(' AND ') || '1=1',
          returnGeometry: false,
          ...params,
        });
        return list(answer.features).map(({ attributes }) => obj(attributes) as Row);
      },
      labelsOf: async (field) => {
        const { fields } = await client.getJson<Json>(layer.url);
        const info = obj(list(fields).find(({ name }) => name === field));
        const codes = list(obj(info.domain).codedValues);
        return {
          name: text(info.alias) ?? field,
          values: new Map(codes.map(({ code, name }) => [String(code), String(name)])),
        };
      },
    };
  };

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

  const drawn = new Map<string, Promise<string>>();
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
    reader,
    draw: (width, height) => {
      const size = `${width} ${height}`;
      const image = drawn.get(size) ?? print(width, height);
      drawn.set(size, image);
      return image;
    },
  };
}
