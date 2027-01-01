import type { DataSourceRef, Json } from '../types.ts';
import { MAP_WIDGET_ID, type AppBuilder } from '../convert/app-builder.ts';
import { list, plainText, text, texts } from '../convert/helpers.ts';

const WORLD_GEOCODER = /geocode(-api)?\.arcgis\.com\/arcgis\/rest\/services\/World\/GeocodeServer/i;

export interface WabSearchSource {
  type?: string;
  url?: string;
  name?: string;
  layerId?: string;
  placeholder?: string;
  singleLineFieldName?: string;
  searchFields?: string[];
  displayField?: string;
  exactMatch?: boolean;
  searchInCurrentMapExtent?: boolean;
  countryCode?: string;
  zoomScale?: number;
  enableLocalSearch?: boolean;
  localSearchMinScale?: number;
  maxSuggestions?: number;
  maxResults?: number;
}

const field = (name: string, type = 'STRING', alias = name): Json => ({ jimuName: name, name, type, alias });

export const searchSources = (config: Json): WabSearchSource[] =>
  list(config.sources)
    // The author can add a source and never fill it in.
    .filter(({ url, layerId, name }) => text(url) ?? text(layerId) ?? text(name))
    .map((source) => ({
      ...source,
      url: text(source.url),
      layerId: text(source.layerId),
      searchFields: texts(source.searchFields),
    })) as WabSearchSource[];

/** A layer where features are searched by their fields. */
export async function layerSource(
  source: WabSearchSource,
  configId: string,
  name: string,
  label: string,
  app: AppBuilder,
): Promise<{ item: Json; ref: DataSourceRef } | undefined> {
  const displayed = source.displayField ? [source.displayField] : [];
  const searched = source.searchFields?.length ? source.searchFields : displayed;
  const ref =
    searched.length > 0
      ? await app.layerRef(source.layerId, source.url, name, [...searched, ...displayed])
      : undefined;
  if (!ref) {
    app.report.unsupported('widget', `${label}: ${name}`, 'Its layer or search fields are unknown.');
    return undefined;
  }
  const info = await app.layerInfo(source.layerId, source.url);
  const known = (one: string): Json => field(one, info.type(one), info.alias(one));
  const item = {
    configId,
    icon: null,
    label: name,
    hint: plainText(source.placeholder),
    searchServiceType: 'FeatureService',
    useDataSource: ref,
    searchFields: searched.map(known),
    displayFields: (displayed.length > 0 ? displayed : searched).map(known),
    searchExact: source.exactMatch === true,
    searchInCurrentMapExtent: source.searchInCurrentMapExtent === true,
  };
  return { item, ref };
}

const positive = (value: unknown): number | undefined => {
  const number = Number(value);
  return number > 0 ? number : undefined;
};

/** Where a geocoder looks first, and how close the map gets to its results. */
function geocoderSettings(source: WabSearchSource): Json {
  const country = text(source.countryCode);
  const zoomScale = positive(source.zoomScale);
  const minScale = positive(source.localSearchMinScale);
  return {
    searchInCurrentMapExtent: source.searchInCurrentMapExtent === true,
    enableLocalSearch: source.enableLocalSearch === true,
    ...(minScale ? { minScale } : {}),
    ...(country ? { countryCode: country } : {}),
    ...(zoomScale ? { zoomScale } : {}),
  };
}

/** Search with the default geocoder needs no sources; anything else lists its own. */
export async function convertSearch(config: Json, label: string, app: AppBuilder): Promise<string> {
  const sources = searchSources(config);
  const most = (limit: 'maxSuggestions' | 'maxResults'): number =>
    Math.max(0, ...sources.map((source) => Number(source[limit]) || 0)) || 6;
  const base = {
    searchResultView: 'Result_Panel',
    arrangementStyle: 'Style1',
    searchResultStyle: 'Classic',
    hint: plainText(
      text(config.allPlaceholder) ?? (sources.length === 1 ? sources[0]?.placeholder : undefined),
    ),
    // Each source had its own limits; now there is one for all of them.
    maxSuggestions: most('maxSuggestions'),
    recentSearchesMaxNumber: 6,
    resultMaxNumber: most('maxResults'),
    // Otherwise the text searched stays as a filter of the layers, for every widget.
    enableFiltering: false,
  };
  const onlyWorld = sources.every(
    (source) =>
      source.type !== 'query' &&
      WORLD_GEOCODER.test(source.url ?? '') &&
      // The default geocoder has no settings.
      !text(source.countryCode) &&
      !positive(source.zoomScale) &&
      source.searchInCurrentMapExtent !== true,
  );
  const zooming = sources.filter((source) => source.type === 'query' && positive(source.zoomScale));
  if (zooming.length > 0)
    app.report.info(
      'widget',
      label,
      `The scale of the map for the results of these layers is not kept: ${zooming.map(({ name }) => text(name) ?? 'layer').join(', ')}.`,
    );
  const addDefault = (): string =>
    app.addWidget({
      uri: 'widgets/common/search/',
      label,
      config: { ...base, sourceType: 'MapCentric' },
      useMapWidgetIds: [MAP_WIDGET_ID],
    });
  if (onlyWorld) return addDefault();

  const id = app.nextId('widget');
  const items: Json[] = [];
  const useDataSources: unknown[] = [];
  const useUtilities: Array<{ utilityId: string }> = [];
  const outputs: string[] = [];
  for (const source of sources) {
    const configId = `config_${items.length}`;
    const name = text(source.name)?.trim() ?? `Source ${items.length + 1}`;
    if (source.type === 'query') {
      const layer = await layerSource(source, configId, name, label, app);
      if (!layer) continue;
      items.push(layer.item);
      useDataSources.push(layer.ref);
    } else if (source.url) {
      const utilityId = app.addUtility('GEOCODING', source.url, name);
      const output = `${id}_output_${configId}`;
      items.push({
        configId,
        icon: null,
        label: name,
        hint: plainText(source.placeholder),
        searchServiceType: 'GeocodeService',
        useUtility: { utilityId },
        singleLineFieldName: source.singleLineFieldName || 'SingleLine',
        isSupportSuggest: true,
        ...geocoderSettings(source),
        outputDataSourceId: output,
        displayFields: [field('Default Address')],
        addressFields: [field('Default Address')],
        defaultAddressFieldName: 'Default Address',
        spatialReference: { wkid: 102100, latestWkid: 3857 },
      });
      app.dataSources[output] = {
        id: output,
        type: 'FEATURE_LAYER',
        label: name,
        originDataSources: [],
        isOutputFromWidget: true,
        isDataInDataSourceInstance: false,
        // Widgets that take the place found, as Near Me, need to know what it is.
        geometryType: 'esriGeometryPoint',
        schema: {
          label: name,
          idField: 'objectid',
          fields: {
            'Default Address': field('Default Address'),
            objectid: { jimuName: 'objectid', alias: 'OBJECTID', type: 'NUMBER', name: 'objectid' },
          },
        },
      };
      outputs.push(output);
      if (!useUtilities.some((entry) => entry.utilityId === utilityId)) useUtilities.push({ utilityId });
    } else app.report.unsupported('widget', `${label}: ${name}`, 'It has no geocoder address.');
  }
  if (items.length === 0) {
    app.report.warn('widget', label, 'None of its sources could be used: it searches places by address.');
    return addDefault();
  }
  return app.addWidget(
    {
      uri: 'widgets/common/search/',
      label,
      config: {
        ...base,
        sourceType: 'CustomSearchSources',
        datasourceConfig: items,
      },
      useDataSources: useDataSources as never,
      useUtilities,
      outputDataSources: outputs,
      useMapWidgetIds: [MAP_WIDGET_ID],
    },
    id,
  );
}
