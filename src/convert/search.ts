import type { DataSourceRef, Json } from '../types.ts';
import { MAP_WIDGET_ID, type AppBuilder } from './app-builder.ts';
import { list, text, texts } from './helpers.ts';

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
}

const field = (name: string, type = 'STRING', alias = name): Json => ({ jimuName: name, name, type, alias });

export const searchSources = (config: Json): WabSearchSource[] =>
  list(config.sources).map((source) => ({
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
    hint: source.placeholder ?? '',
    searchServiceType: 'FeatureService',
    useDataSource: ref,
    searchFields: searched.map(known),
    displayFields: (displayed.length > 0 ? displayed : searched).map(known),
    searchExact: source.exactMatch === true,
    searchInCurrentMapExtent: source.searchInCurrentMapExtent === true,
  };
  return { item, ref };
}

/** Search with the default geocoder needs no sources; anything else lists its own. */
export async function convertSearch(config: Json, label: string, app: AppBuilder): Promise<string> {
  const sources = searchSources(config);
  const base = {
    searchResultView: 'Result_Panel',
    arrangementStyle: 'Style1',
    searchResultStyle: 'Classic',
    maxSuggestions: 6,
    recentSearchesMaxNumber: 6,
    resultMaxNumber: 6,
    // Otherwise the text searched stays as a filter of the layers, for every widget.
    enableFiltering: false,
  };
  const onlyWorld = sources.every(
    (source) => source.type !== 'query' && WORLD_GEOCODER.test(source.url ?? ''),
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
        hint: source.placeholder ?? '',
        searchServiceType: 'GeocodeService',
        useUtility: { utilityId },
        singleLineFieldName: source.singleLineFieldName || 'SingleLine',
        isSupportSuggest: true,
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
