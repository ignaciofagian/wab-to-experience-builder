import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from '../arcgis/client.ts';
import { migrate } from '../migrate.ts';
import type { ExbWidget, Json } from '../types.ts';

const SERVICES = 'https://example.com/arcgis/rest/services';
const ROADS = `${SERVICES}/Roads/FeatureServer/0`;
const PORTAL = 'https://www.arcgis.com/sharing/rest';
const TILES = `${SERVICES}/Streets/MapServer`;
const ITEM = 'a'.repeat(32);
const OSM = 'b834a68d7a484c5fb473d4ba90d35e71';

const webMapOf = (...layers: Json[]): Json => ({ baseMap: { baseMapLayers: layers } });
const responses: Record<string, unknown> = {
  [ROADS]: {
    fields: [
      { name: 'OBJECTID', type: 'esriFieldTypeOID' },
      { name: 'KIND', alias: 'Kind', type: 'esriFieldTypeString' },
    ],
  },
  [`${PORTAL}/content/items/${ITEM}`]: { type: 'Web Map', title: 'Streets' },
  [`${PORTAL}/content/items/${ITEM}/data`]: webMapOf({ url: TILES }),
  [`${PORTAL}/content/items/${OSM}/data`]: webMapOf({ type: 'OpenStreetMap' }),
};

async function convert(name: string, config: Json, others: Record<string, unknown> = {}, webMap: Json = {}) {
  const known = { ...responses, ...others };
  const client: ArcGisClient = {
    getJson: async <T>(url: string): Promise<T> => {
      if (!(url in known)) throw new Error(`No response for ${url}`);
      return known[url] as T;
    },
    getText: async () => '',
  };
  const { config: app, report } = await migrate(
    {
      source: 'https://www.arcgis.com/home/item.html?id=a',
      portalUrl: 'https://www.arcgis.com',
      app: {
        title: 'Parcels',
        map: { itemId: 'map1' },
        widgetPool: { widgets: [{ name, uri: `widgets/${name}/Widget`, config }] },
      },
      webMap: {
        operationalLayers: [
          { id: 'roads', title: 'Roads', url: ROADS },
          { id: 'trees', title: 'Trees', url: `${SERVICES}/Trees/FeatureServer/0` },
          { id: 'image', title: 'Image', url: `${SERVICES}/Image/ImageServer` },
        ],
        tables: [{ id: 'owners', title: 'Owners', url: `${SERVICES}/Owners/FeatureServer/1` }],
        ...webMap,
      },
    },
    client,
  );
  const find = (uri: string): ExbWidget => {
    const widget = Object.values(app.widgets).find((one) => one.uri === uri);
    if (!widget) throw new Error(`No ${uri}`);
    return widget;
  };
  return { app, find, messages: report.issues.map(({ message }) => message).join('\n') };
}

describe('basemap gallery', () => {
  const gallery = async (basemapGallery: Json, others?: Record<string, unknown>) => {
    const { find, messages } = await convert('BasemapGallery', { basemapGallery }, others);
    return { config: find('widgets/arcgis/basemap-gallery/').config, messages };
  };
  const basemap = (title: string, ...layers: Json[]): Json => ({ title, layers });

  it('makes basemaps from the addresses of their layers', async () => {
    const style = `${SERVICES}/Labels/VectorTileServer/resources/styles/root.json`;
    const { config, messages } = await gallery({
      mode: 2,
      basemaps: [
        {
          ...basemap(
            'Photo',
            { url: `${SERVICES}/Photo/ImageServer/` },
            { layerType: 'VectorTileLayer', styleUrl: style },
          ),
          thumbnailUrl: '//example.com/photo.png',
        },
      ],
    });
    expect(config).toMatchObject({
      basemapsType: 'CUSTOM',
      customBasemaps: [
        {
          title: 'Photo',
          layerUrls: [`${SERVICES}/Photo/ImageServer`, style],
          thumbnail: { url: 'https://example.com/photo.png' },
          disablePopup: true,
        },
      ],
    });
    expect(messages).not.toContain('asemap');
  });

  it('follows the organization in its mode, whatever list was left behind', async () => {
    const { config, messages } = await gallery({ mode: 1, basemaps: [basemap('Old', { url: TILES })] });
    expect(config).toEqual({ basemapsType: 'ORGANIZATION', customBasemaps: [] });
    expect(messages).not.toContain('asemap');
  });

  it('uses the web map of the portal only while it has the same layers and title', async () => {
    const thumbnailUrl = `//www.arcgis.com/sharing/rest/content/items/${ITEM}/info/thumbnail/a.png`;
    const one = (title: string, url: string): Json => ({ ...basemap(title, { url }), thumbnailUrl });
    const { config } = await gallery({
      basemaps: [
        one('Streets', TILES),
        one('My streets', TILES),
        one('Streets', `${SERVICES}/New/MapServer`),
      ],
    });
    expect(config.customBasemaps).toMatchObject([
      { id: ITEM, type: 'Web Map' },
      { title: 'My streets', layerUrls: [TILES] },
      { layerUrls: [`${SERVICES}/New/MapServer`] },
    ]);
  });

  it('finds other kinds of basemaps in the portal and names the ones left out', async () => {
    const template = { type: 'WebTiledLayer', templateUrl: 'https://example.com/{level}/{col}/{row}.png' };
    const group = `${PORTAL}/content/groups/g1/search?q=${encodeURIComponent('type:"Web Map"')}&num=100`;
    const { config, messages } = await gallery(
      {
        mode: 2,
        basemaps: [
          basemap('OpenStreetMap', { type: 'OpenStreetMap' }),
          basemap('Relief', template),
          basemap('Weather', { ...template, templateUrl: 'https://example.com/weather.png' }),
        ],
      },
      {
        [`${PORTAL}/portals/self`]: { basemapGalleryGroupQuery: 'title:"Ours"' },
        [`${PORTAL}/community/groups?q=${encodeURIComponent('title:"Ours"')}`]: { results: [{ id: 'g1' }] },
        [group]: { results: [{ id: 'relief', title: 'Relief' }] },
        [`${PORTAL}/content/items/relief/data`]: webMapOf(template),
      },
    );
    expect(config.customBasemaps).toMatchObject([{ id: OSM }, { id: 'relief' }]);
    expect(messages).toContain('Weather (WebTiledLayer)');
    expect(messages).not.toContain('Relief');
  });

  it('shows those of the organization when none can be kept', async () => {
    const { config, messages } = await gallery({
      mode: 2,
      basemaps: [basemap('Bing', { type: 'BingMapsRoad' }), null],
    });
    expect(config.basemapsType).toBe('ORGANIZATION');
    expect(messages).toContain('none of its own is left');
  });
});

describe('directions', () => {
  it('keeps its services, places, units and barriers', async () => {
    const { app, find, messages } = await convert('Directions', {
      routeTaskUrl: `${SERVICES}/Route/NAServer/Route`,
      routeOptions: { directionsLengthUnits: 'esriMiles', impedanceAttribute: 'Minutes' },
      searchOptions: {
        maxSuggestions: 4,
        sources: [
          { type: 'locator', url: `${SERVICES}/Places/GeocodeServer`, name: 'Places', countryCode: 'UY' },
          { type: 'query', layerId: 'roads', url: ROADS, name: 'Roads', searchFields: ['KIND'] },
        ],
      },
      barrierLayers: { pointLayers: [''], polylineLayers: ['trees'], polygonLayers: ['gone'] },
    });
    const widget = find('widgets/arcgis/directions/');
    const utility = (type: string) => Object.values(app.utilities).find((one) => one.type === type);
    const route = { utilityId: utility('ROUTING')?.id };
    const places = { utilityId: utility('GEOCODING')?.id };
    expect(utility('ROUTING')?.url).toBe(`${SERVICES}/Route/NAServer/Route`);
    expect(widget.useUtilities).toEqual(expect.arrayContaining([route, places]));
    expect(widget.config).toMatchObject({
      unit: 'imperial',
      routeConfig: {
        useUtility: route,
        barrierLayers: { 'widget_1-dataSource_1': ['widget_1-dataSource_1-trees'] },
      },
      searchConfig: {
        suggestionConfig: { maxSuggestions: 4 },
        dataConfig: [
          { label: 'Places', useUtility: places, enableCountryCode: true, countryCode: 'UY' },
          { label: 'Roads', searchFields: [{ jimuName: 'KIND', alias: 'Kind' }] },
        ],
      },
    });
    expect(messages).toContain('the travel cost (Minutes)');
    expect(messages).toContain('the barriers of layers');
    expect(messages).not.toContain('sign in');
  });

  it('takes the services of the portal when it names none', async () => {
    const { app, messages } = await convert(
      'Directions',
      {},
      {
        [`${PORTAL}/portals/self`]: {
          helperServices: {
            route: { url: `${SERVICES}/Ours/NAServer/Route` },
            geocode: [{ url: `${SERVICES}/Ours/GeocodeServer` }],
          },
        },
      },
    );
    const urls = Object.values(app.utilities).map(({ url }) => url);
    expect(urls).toEqual([`${SERVICES}/Ours/GeocodeServer`, `${SERVICES}/Ours/NAServer/Route`]);
    expect(messages).not.toContain('sign in');
    const { app: plain, messages: warning } = await convert('Directions', {});
    expect(Object.values(plain.utilities).map(({ type }) => type)).toEqual(['GEOCODING', 'ROUTING']);
    expect(warning).toContain('sign in');
  });
});
