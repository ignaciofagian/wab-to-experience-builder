import type { Json } from '../types.ts';
import { list, obj, text, useMap, type WidgetContext, type WidgetConverter } from '../convert/helpers.ts';

/** Images, tiles and vector tiles of a server: the only addresses a basemap can be made of. */
const SERVICE = /\/(MapServer|ImageServer|VectorTileServer)$/i;

const ONLINE = /(^|\.)arcgis\.com$/i;

const layerType = (layer: Json): string =>
  text(layer.layerType) ?? text(layer.type) ?? (text(layer.styleUrl) ? 'VectorTileLayer' : '');

/** Address of a layer; undefined when the new gallery cannot open it. */
function layerUrl(layer: Json): string | undefined {
  const type = layerType(layer);
  const isVector = type === 'VectorTileLayer';
  if (!isVector && !/^(ArcGIS.*)?$/.test(type)) return undefined;
  const url = ((isVector && text(layer.styleUrl)) || text(layer.url))
    ?.trim()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/^\/\//, 'https://');
  return url && (SERVICE.test(url) || (isVector && /\.json$/i.test(url))) ? url : undefined;
}

/** What tells two basemap layers apart. */
const identity = (layer: Json): string => {
  const url = layerUrl(layer) ?? text(layer.templateUrl) ?? layerType(layer);
  return url.replace(/^https?:/i, '').toLowerCase();
};

const sameLayers = (one: readonly Json[], other: readonly Json[]): boolean =>
  one.length === other.length &&
  one.every((layer, index) => identity(layer) === identity(other[index] ?? {}));

/** Basemaps the organization offers, by lower case title. They are read only when one is needed. */
async function organizationBasemaps({ app }: WidgetContext): Promise<Json[]> {
  const portal = obj(await app.readPortal('/portals/self'));
  const query =
    (portal.useVectorBasemaps === true && text(portal.vectorBasemapGalleryGroupQuery)) ||
    text(portal.basemapGalleryGroupQuery);
  if (!query) return [];
  const groups = obj(await app.readPortal(`/community/groups?q=${encodeURIComponent(query)}`));
  const group = text(list(groups.results)[0]?.id);
  if (!group) return [];
  const filter = encodeURIComponent('type:"Web Map"');
  return list(obj(await app.readPortal(`/content/groups/${group}/search?q=${filter}&num=100`)).results);
}

/** Raster map of OpenStreetMap that Esri publishes for everybody. */
const OPEN_STREET_MAP = 'b834a68d7a484c5fb473d4ba90d35e71';

export const basemapGallery: WidgetConverter = async (config, label, context) => {
  const { app, assetUrl } = context;
  const add = (basemapsType: 'ORGANIZATION' | 'CUSTOM', customBasemaps: Json[] = []): string =>
    app.addWidget({
      uri: 'widgets/arcgis/basemap-gallery/',
      label,
      config: { basemapsType, customBasemaps },
      ...useMap,
    });
  const gallery = obj(config.basemapGallery);
  // Mode 1 follows the organization: a list saved with it is a leftover nobody sees.
  const own = gallery.mode === 1 ? [] : list(gallery.basemaps).filter(({ title }) => text(title));
  if (own.length === 0) return add('ORGANIZATION');

  const portalHost = hostOf(text(app.dataSources.dataSource_1?.portalUrl) ?? '');
  let offered: Promise<Json[]> | undefined;

  /** The web map of the portal with the same layers, if there is one. */
  const findItem = async (basemap: Json, needsItem: boolean): Promise<Json | undefined> => {
    const layers = list(basemap.layers);
    const title = text(basemap.title) ?? '';
    const thumbnail = text(basemap.thumbnailUrl) ?? '';
    const isSame = async (id: string): Promise<boolean> => {
      const data = obj(await app.readPortal(`/content/items/${id}/data`));
      return sameLayers(layers, list(obj(data.baseMap).baseMapLayers));
    };
    const entry = (id: string): Json => ({ id, title, thumbnailUrl: assetUrl(thumbnail), type: 'Web Map' });

    const [, host = '', id] =
      /^(?:https?:)?\/\/([^/]+)\/.*\/items\/([0-9a-f]{32})\/info\//i.exec(thumbnail) ?? [];
    const isOwn = host === portalHost || (ONLINE.test(host) && ONLINE.test(portalHost));
    if (id && isOwn) {
      // The gallery shows the title of the item: one written by the author is kept by using the addresses.
      const item = obj(await app.readPortal(`/content/items/${id}`));
      if ((needsItem || item.title === title) && item.type === 'Web Map' && (await isSame(id)))
        return entry(id);
    }
    if (!needsItem) return undefined;
    if (layers.every((layer) => layerType(layer) === 'OpenStreetMap') && ONLINE.test(portalHost))
      if (await isSame(OPEN_STREET_MAP)) return entry(OPEN_STREET_MAP);
    offered ??= organizationBasemaps(context);
    for (const item of await offered) {
      const itemId = text(item.id);
      if (itemId && text(item.title)?.toLowerCase() === title.toLowerCase() && (await isSame(itemId)))
        return entry(itemId);
    }
    return undefined;
  };

  const lost: string[] = [];
  const changed: string[] = [];
  const converted = await Promise.all(
    own.map(async (basemap, index): Promise<Json[]> => {
      const title = text(basemap.title) ?? '';
      const layers = list(basemap.layers);
      const urls = layers.map(layerUrl).filter((url) => url !== undefined);
      const hasUrls = layers.length > 0 && urls.length === layers.length;
      const item = layers.length > 0 ? await findItem(basemap, !hasUrls) : undefined;
      if (item) return [item];
      if (!hasUrls) {
        const kinds = layers
          .filter((layer) => !layerUrl(layer))
          .map((layer) => layerType(layer) || 'unknown');
        lost.push(`${title} (${[...new Set(kinds)].join(', ') || 'without layers'})`);
        return [];
      }
      const isPlain = layers.every(
        ({ opacity, isReference }) => (typeof opacity !== 'number' || opacity === 1) && isReference !== true,
      );
      if (!isPlain) changed.push(title);
      const thumbnail = text(basemap.thumbnailUrl);
      const url = thumbnail && assetUrl(thumbnail);
      return [
        {
          id: `basemap-${index + 1}-basemap-url`,
          title,
          layerUrls: urls,
          ...(url
            ? { thumbnail: { url, originalUrl: url, fileName: 'thumbnail', imgSourceType: 'BY_URL' } }
            : {}),
          // Images open a popup unless told otherwise, which basemaps did not do.
          ...(urls.some((one) => /\/ImageServer$/i.test(one)) ? { disablePopup: true } : {}),
        },
      ];
    }),
  );
  const basemaps = converted.flat();
  if (lost.length > 0)
    app.report.warn(
      'widget',
      label,
      `Basemaps left out, as the gallery only takes ArcGIS services and web maps of the portal: ${lost.join(', ')}.`,
    );
  if (changed.length > 0)
    app.report.warn(
      'widget',
      label,
      `Basemaps drawn without the transparency of their layers and with their labels below the other layers: ${changed.join(', ')}.`,
    );
  if (basemaps.length > 0) return add('CUSTOM', basemaps);
  app.report.warn('widget', label, 'It shows the basemaps of the organization, as none of its own is left.');
  return add('ORGANIZATION');
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
