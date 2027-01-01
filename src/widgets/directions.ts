import type { DataSourceRef, Json } from '../types.ts';
import type { AppBuilder } from '../convert/app-builder.ts';
import {
  layerViewId,
  list,
  MAP_VIEW_ID,
  obj,
  text,
  texts,
  useMap,
  type WidgetConverter,
} from '../convert/helpers.ts';
import { layerSource, searchSources, type WabSearchSource } from './search.ts';

const WORLD_ROUTE = 'https://route.arcgis.com/arcgis/rest/services/World/Route/NAServer/Route_World';
const WORLD_GEOCODER = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';

const secure = (url: string): string => url.trim().replace(/^http:(?=\/\/[\w.-]+\.arcgis\.com\/)/i, 'https:');

/** Address of a service of the organization, by its name in the settings of the portal. */
async function helperService(app: AppBuilder, name: 'route' | 'geocode'): Promise<string | undefined> {
  const service = obj(obj(await app.readPortal('/portals/self')).helperServices)[name];
  return text(obj(Array.isArray(service) ? service[0] : service).url);
}

/** Places to search; apps of the first versions list their geocoders apart. */
async function placeSources(config: Json, app: AppBuilder): Promise<WabSearchSource[]> {
  const sources = searchSources(obj(config.searchOptions));
  if (sources.length > 0) return sources;
  const geocoders = list(obj(config.geocoderOptions).geocoders).flatMap((one): WabSearchSource[] => {
    const url = text(one.url);
    const placeholder = text(one.placeholder);
    return url ? [{ url, ...(placeholder ? { placeholder } : {}) }] : [];
  });
  return geocoders.length > 0
    ? geocoders
    : [{ url: (await helperService(app, 'geocode')) ?? WORLD_GEOCODER }];
}

export const directions: WidgetConverter = async (config, label, { app }) => {
  const useDataSources: DataSourceRef[] = [];
  const utilities = new Set<string>();
  const items: Json[] = [];
  const addGeocoder = (source: WabSearchSource, url: string): void => {
    const name = text(source.name)?.trim() ?? 'Geocoder';
    const utilityId = app.addUtility('GEOCODING', secure(url), name);
    const { countryCode } = source as Json;
    utilities.add(utilityId);
    items.push({
      configId: `config_${items.length}`,
      icon: null,
      label: name,
      hint: source.placeholder ?? '',
      useUtility: { utilityId },
      searchServiceType: 'GeocodeService',
      singleLineFieldName: source.singleLineFieldName || 'SingleLine',
      isSupportSuggest: true,
      searchInCurrentMapExtent: source.searchInCurrentMapExtent === true,
      ...(text(countryCode) ? { enableCountryCode: true, countryCode } : {}),
    });
  };
  for (const source of await placeSources(config, app)) {
    const name = text(source.name)?.trim() ?? `Source ${items.length + 1}`;
    if (source.type === 'query') {
      const layer = await layerSource(source, `config_${items.length}`, name, label, app);
      if (!layer) continue;
      items.push(layer.item);
      useDataSources.push(layer.ref);
    } else if (source.url) addGeocoder(source, source.url);
    else app.report.unsupported('widget', `${label}: ${name}`, 'It has no geocoder address.');
  }
  // Without a place to search the widget does not open.
  if (items.length === 0) addGeocoder({}, (await helperService(app, 'geocode')) ?? WORLD_GEOCODER);

  const routeUrl = text(config.routeTaskUrl) ?? (await helperService(app, 'route')) ?? WORLD_ROUTE;
  const utilityId = app.addUtility('ROUTING', secure(routeUrl), 'Route');
  utilities.add(utilityId);

  const barriers = obj(config.barrierLayers);
  const barrierIds = ['pointLayers', 'polylineLayers', 'polygonLayers']
    .flatMap((kind) => texts(barriers[kind]))
    .filter((id) => id.trim());
  const barrierPaths = (await Promise.all(barrierIds.map((id) => app.pathInMap(id)))).filter(
    (path) => path !== undefined,
  );

  const options = obj(config.routeOptions);
  const units = text(options.directionsLengthUnits);
  const lost = [
    ...(text(options.impedanceAttribute) ? [`the travel cost (${text(options.impedanceAttribute)})`] : []),
    ...(text(config.travelModesUrl) ? ['the service of travel modes'] : []),
    ...(text(config.trafficLayerUrl) ? ['the traffic layer'] : []),
    ...(texts(config.defaultLocations).some((place) => place.trim()) ? ['the initial stops'] : []),
    ...(barrierPaths.length < barrierIds.length
      ? ['the barriers of layers that are not in the web map']
      : []),
  ];
  if (lost.length > 0) app.report.warn('widget', label, `Not carried over: ${lost.join(', ')}.`);
  if (/^https?:\/\/[^/]*\broute[\w-]*\.arcgis\.com\//i.test(routeUrl))
    app.report.warn(
      'widget',
      label,
      'Its route service asks readers to sign in and uses credits. If the original app covered that, set it up again.',
    );

  const maxSuggestions = Number(
    obj(config.searchOptions).maxSuggestions ?? obj(config.geocoderOptions).maxLocations,
  );
  return app.addWidget({
    uri: 'widgets/arcgis/directions/',
    label,
    config: {
      ...(units ? { unit: /Kilometers|Meters/i.test(units) ? 'metric' : 'imperial' } : {}),
      routeConfig: {
        useUtility: { utilityId },
        ...(barrierPaths.length > 0
          ? { barrierLayers: { [MAP_VIEW_ID]: barrierPaths.map(layerViewId) } }
          : {}),
      },
      searchConfig: {
        dataConfig: items,
        ...(maxSuggestions > 0 ? { suggestionConfig: { maxSuggestions } } : {}),
      },
    },
    useUtilities: [...utilities].map((id) => ({ utilityId: id })),
    ...(useDataSources.length > 0 ? { useDataSources } : {}),
    ...useMap,
  });
};
