import type { Json } from '../types.ts';
import { MAP_WIDGET_ID, type AppBuilder } from './app-builder.ts';

const WORLD_GEOCODER = /geocode(-api)?\.arcgis\.com\/arcgis\/rest\/services\/World\/GeocodeServer/i;

interface WabSearchSource {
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

const field = (name: string): Json => ({ jimuName: name, name, type: 'STRING', alias: name });

/** Search with the default geocoder needs no sources; anything else lists its own. */
export async function convertSearch(config: Json, label: string, app: AppBuilder): Promise<string> {
  const sources = (Array.isArray(config.sources) ? config.sources : []) as WabSearchSource[];
  const base = {
    searchResultView: 'Result_Panel',
    arrangementStyle: 'Style1',
    searchResultStyle: 'Classic',
    maxSuggestions: 6,
    recentSearchesMaxNumber: 6,
    resultMaxNumber: 6,
  };
  const onlyWorld = sources.every(
    (source) => source.type !== 'query' && WORLD_GEOCODER.test(source.url ?? ''),
  );
  if (onlyWorld) {
    return app.addWidget({
      uri: 'widgets/common/search/',
      label,
      config: { ...base, enableFiltering: false, sourceType: 'MapCentric' },
      useMapWidgetIds: [MAP_WIDGET_ID],
    });
  }

  const id = app.nextId('widget');
  const items: Json[] = [];
  const useDataSources: unknown[] = [];
  const useUtilities: Array<{ utilityId: string }> = [];
  const outputs: string[] = [];
  for (const source of sources) {
    const configId = `config_${items.length}`;
    const name = source.name?.trim() || `Source ${items.length + 1}`;
    if (source.type === 'query') {
      const displayed = source.displayField ? [source.displayField] : [];
      const searched = source.searchFields?.length ? source.searchFields : displayed;
      const ref =
        searched.length > 0
          ? await app.layerRef(source.layerId, source.url, name, [...searched, ...displayed])
          : undefined;
      if (!ref) {
        app.report.unsupported('widget', `${label}: ${name}`, 'Its layer or search fields are unknown.');
        continue;
      }
      items.push({
        configId,
        icon: null,
        label: name,
        hint: source.placeholder ?? '',
        searchServiceType: 'FeatureService',
        useDataSource: ref,
        searchFields: searched.map(field),
        displayFields: (displayed.length > 0 ? displayed : searched).map(field),
        searchExact: source.exactMatch === true,
        searchInCurrentMapExtent: source.searchInCurrentMapExtent === true,
      });
      useDataSources.push(ref);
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
    }
  }
  return app.addWidget(
    {
      uri: 'widgets/common/search/',
      label,
      config: {
        ...base,
        enableFiltering: items.length > 1,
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
