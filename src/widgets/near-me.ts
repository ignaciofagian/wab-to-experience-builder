import { plainText, useMap, type WidgetContext, type WidgetConverter } from '../convert/helpers.ts';
import { addController, fill, place } from '../layout/arrangement.ts';
import type { DataSourceRef, Json } from '../types.ts';
import { directions } from './directions.ts';
import { convertSearch } from './search.ts';
import { findLayer, tabbed, type Layer } from './shared.ts';

import { AREA_SYMBOL, SETUPS, type Analysis, type Setup } from './near-me-setups.ts';

/** Writes Near Me, which takes the place of all the widgets that look around a place. */

/** Near Me fails to open without the style of each of its texts. */
const TEXT_STYLE = {
  fontFamily: 'Avenir Next',
  fontBold: false,
  fontItalic: false,
  fontUnderline: false,
  fontStrike: false,
  fontColor: 'var(--sys-color-surface-paper-text)',
  fontSize: '13px',
};

/** Unit and distance in the terms of Near Me, which has no yards. */
function distanceOf(value: unknown, unit: unknown): { bufferDistance: number; distanceUnits: string } {
  const number = value === null || value === '' ? NaN : Number(value ?? 1);
  const distance = Number.isFinite(number) && number >= 0 ? number : 1;
  const name = String(unit ?? '').toLowerCase();
  if (name.includes('yard')) return { bufferDistance: distance * 3, distanceUnits: 'feet' };
  const [, distanceUnits = 'miles'] =
    [
      ['nautical', 'nauticalMiles'],
      ['kilomet', 'kilometers'],
      ['meter', 'meters'],
      ['feet', 'feet'],
      ['foot', 'feet'],
    ].find(([part = '']) => name.includes(part)) ?? [];
  return { bufferDistance: distance, distanceUnits };
}

function analysisInfo(
  analysis: Analysis,
  layer: Layer,
  setup: Setup,
  index: number,
): { info: Json; fields: string[] } {
  const { info } = layer;
  /** Fields of the layer; without its service, any plain name is taken as one. */
  const real = (name: string | undefined): string | undefined =>
    info.known
      ? info.fields.find((field) => field.name.toLowerCase() === name?.toLowerCase())?.name
      : /^\w+$/.test(name ?? '')
        ? name
        : undefined;
  const { type } = analysis;
  const exported = [...new Set((analysis.fields ?? []).flatMap((name) => real(name) ?? []))];
  const displayField =
    real(analysis.displayField) ??
    [info.displayField, ...exported].find((name) => name && name !== info.objectIdField) ??
    info.objectIdField;
  const measures = setup.showDistance !== false;
  const extra = [
    ...(measures && type !== 'summary' ? ['esriCTApproxDistance'] : []),
    ...(analysis.clips && type === 'proximity' ? ['esriCTClippedInfo'] : []),
  ];
  const shared = {
    analysisId: String(index + 1),
    analysisType: type,
    expandOnOpen: index === 0,
    highlightResultsOnMap: true,
    highlightColorOnMap: setup.highlight ?? '#00ffff',
    returnIntersectedPolygons: analysis.intersects === true,
    fieldsToExport: exported.length > 0 ? [...exported, ...extra] : [],
    displayFeatureCount: true,
  };
  if (type === 'summary') {
    const statistics = (analysis.statistics ?? []).flatMap((one) => {
      const field = real(one.field);
      return field ? [{ ...one, field }] : [];
    });
    return {
      fields: [...exported, ...statistics.map(({ field }) => field)],
      info: {
        ...shared,
        isSingleColorMode: true,
        singleFieldColor: '#FFFFFF00',
        selectedColorStrip: ['#5E8FD0', '#77B484', '#DF6B35', '#DBCF4E', '#41546D'],
        summaryFields: statistics.map(({ function: operation, field, label }) => ({
          fieldLabel: label?.trim() || info.alias(field),
          fieldColor: '#FFFFFF00',
          summaryFieldInfo: {
            name: label?.trim() || info.alias(field),
            parts: [
              { type: 'FUNCTION', exp: operation },
              { type: 'OPERATOR', exp: '(' },
              {
                type: 'FIELD',
                exp: `{${info.alias(field)}}`,
                dataSourceId: layer.ref.dataSourceId,
                jimuFieldName: field,
              },
              { type: 'OPERATOR', exp: ')' },
            ],
          },
        })),
      },
    };
  }
  if (type === 'closest')
    return { fields: [...exported], info: { ...shared, includeApproxDistance: measures } };
  const sortField = real(analysis.sortBy?.field);
  const groupField = real(analysis.groupBy);
  return {
    fields: [displayField, ...exported, ...[sortField, groupField].flatMap((name) => name ?? [])],
    info: {
      ...shared,
      displayField,
      sortFeaturesByDistance: !sortField,
      sortFeatures: {
        sortFeaturesByField: sortField ?? '',
        sortFeaturesOrder: analysis.sortBy?.descending ? 'DESC' : 'ASC',
      },
      groupFeaturesEnabled: Boolean(groupField),
      groupByField: true,
      groupFeatures: {
        groupFeaturesByField: groupField ?? '',
        groupFeaturesOrder: 'ASC',
        sortGroupsByCount: false,
        noValueGroupLabel: '',
      },
      subGroupFeatures: {
        subGroupFeaturesByField: '',
        subGroupFeaturesOrder: 'ASC',
        sortSubGroupsByCount: false,
        noValueSubGroupLabel: '',
      },
      groupUniqueAttributesFeatures: {
        groupUniqueAttributes: [],
        groupUniqueAttributesByField: '',
        groupUniqueAttributesOrder: 'ASC',
        sortGroupUniqueAttributesByCount: false,
        noValueGroupUniqueAttributesLabel: '',
      },
      expandFeatureDetails: false,
      clipFeatures: analysis.clips === true,
      includeApproxDistance: measures,
    },
  };
}

/** The usual print service needs no mention: Near Me takes the one of the organization. */
function pdfReport(
  setup: Setup,
  label: string,
  context: WidgetContext,
): { settings: Json; utilities: string[] } {
  const { title, logo, notes, printUrl } = setup.report ?? {};
  const own = printUrl && !/\/\/utility\.arcgisonline\.com\//i.test(printUrl);
  const utilityId = own ? context.app.addUtility('PRINTING', printUrl, 'Printing') : undefined;
  const url = logo && context.assetUrl(logo.replace('${appPath}/', ''));
  return {
    utilities: utilityId ? [utilityId] : [],
    settings: {
      useUtility: utilityId ? { utilityId } : null,
      title: plainText(title) || label,
      logo: url ? { url, originalUrl: url, imgSourceType: 'BY_URL' } : null,
      notes: plainText(notes),
    },
  };
}

export async function convertSetup(
  setup: Setup,
  label: string,
  context: WidgetContext,
  filter: WidgetConverter,
): Promise<string | undefined> {
  const { app } = context;
  const id = app.nextId('widget');
  const outputs: string[] = [];
  const sources = new Map<string, DataSourceRef>();
  const layersInfo: Json[] = [];
  const closed = new Set<string>();
  for (const analysis of setup.analyses) {
    const undo = app.checkpoint();
    const layer = await findLayer(app, analysis.id, analysis.url, analysis.label);
    const name = analysis.label ?? layer?.name ?? 'Layer';
    // Near Me finds nothing in layers that are not in the map.
    if (!layer?.ref.rootDataSourceId) {
      undo();
      app.report.warn('widget', label, `The layer ${name} is not in the web map and was left out.`);
      continue;
    }
    // Experience Builder asks for this permission in the layers hosted in ArcGIS Online.
    const { known: isKnown, capabilities, url = '' } = layer.info;
    if (isKnown && !/Extract/i.test(capabilities) && /\/\/services\d*\.arcgis\.com\//i.test(url))
      closed.add(name);
    const { info, fields } = analysisInfo(analysis, layer, setup, layersInfo.length);
    const { fields: _, ...ref } = layer.ref;
    layersInfo.push({ useDataSource: ref, label: name, analysisInfo: info });
    const output = `${id}_output_${analysis.type}_${info.analysisId}`;
    app.dataSources[output] = {
      id: output,
      type: 'FEATURE_LAYER',
      label: `${name} (${analysis.type})`,
      originDataSources: [ref],
      isOutputFromWidget: true,
    };
    outputs.push(output);
    const known = sources.get(ref.dataSourceId)?.fields ?? [];
    sources.set(ref.dataSourceId, { ...ref, fields: [...new Set([...known, ...fields])] });
  }
  if (layersInfo.length === 0) {
    app.report.unsupported('widget', label, 'None of its layers could be found; the widget was dropped.');
    return undefined;
  }

  const { settings, utilities } = pdfReport(setup, label, context);
  const highlight = setup.highlight ?? '#00ffff';
  const tools = setup.tools ?? { point: true, line: true, polygon: true };
  const isProximity = setup.proximity === true;
  const noFeature = { enabled: false, useDataSource: null };
  app.addWidget(
    {
      uri: 'widgets/arcgis/near-me/',
      label,
      config: {
        useMapWidget: true,
        generalSettings: {
          highlightColor: highlight,
          searchAreaSymbol: setup.areaSymbol ?? AREA_SYMBOL,
          keepResultsWhenClosed: true,
          urlParametersEnabled: false,
          noResultsFoundText: plainText(setup.noResults) || 'No results found.',
          noResultMsgStyleSettings: TEXT_STYLE,
          promptTextMessage: plainText(setup.prompt),
          promptTextMsgStyleSettings: TEXT_STYLE,
        },
        configInfo: {
          dataSource_1: {
            analysisSettings: {
              layersInfo,
              displayAnalysisIcon: false,
              displayMapSymbols: true,
              showDistFromInputLocation: true,
              onlyShowLayersResult: setup.onlyResults === true,
              displayAllLayersResult: setup.hiddenLayers !== undefined,
              displayAllLayersResultOnMap: setup.hiddenLayers === 'show',
              enableProximitySearch: isProximity,
              maxResultsForProximitySummary: setup.maximum !== undefined,
              proximitySummaryMaxResults: setup.maximum ?? 100,
              saveFeatures: {
                saveInputLocation: false,
                pointFeature: noFeature,
                polylineFeature: noFeature,
                polygonFeature: noFeature,
                searchAreaFeature: noFeature,
              },
            },
            searchSettings: {
              headingLabel: plainText(setup.heading) || 'Location',
              headingLabelStyle: TEXT_STYLE,
              ...distanceOf(setup.distance, setup.unit),
              showDistanceSettings: setup.showDistance !== false,
              sketchTools: { showPoint: tools.point, showPolyline: tools.line, showPolygon: tools.polygon },
              activeToolWhenWidgetOpens: setup.clicks && tools.point ? 'point' : 'none',
              searchByActiveMapArea: false,
              includeFeaturesOutsideMapArea: false,
              showInputAddress: true,
              findResultsWithinSearchArea: true,
            },
          },
        },
        pdfReportSettings: settings,
      },
      useDataSources: [...sources.values()],
      outputDataSources: outputs,
      ...(utilities.length > 0 ? { useUtilities: utilities.map((utilityId) => ({ utilityId })) } : {}),
      ...useMap,
    },
    id,
  );
  const lost = setup.lost.length > 0 ? ` Not carried over: ${setup.lost.join(', ')}.` : '';
  app.report.warn('widget', label, `Converted to Near Me: check its analyses.${lost}`);
  if (setup.exports && closed.size > 0)
    app.report.warn(
      'widget',
      label,
      `To export the results, allow it in the settings of the hosted layers: ${[...closed].join(', ')}.`,
    );
  if (setup.directions)
    app.report.warn(
      'widget',
      label,
      'Its directions open from a button, or with "Plan route" on a result that is a point.',
    );

  const tabs = [setup.search || setup.directions ? await withTools(label, id, setup, context) : id];
  if (setup.filters) {
    const filters = await filter(setup.filters, 'Filters', context);
    if (filters) tabs.push(filters);
  }
  if (setup.upload)
    tabs.push(
      app.addWidget({
        uri: 'widgets/common/add-data/',
        label: plainText(setup.upload),
        config: {},
        ...useMap,
      }),
    );
  return tabbed(app, label, tabs);
}

/** Near Me has no search box: it takes the place from a Search widget above it. */
async function withTools(label: string, id: string, setup: Setup, context: WidgetContext): Promise<string> {
  const { app } = context;
  const items = [fill(id, { top: '44px' })];
  if (setup.search) {
    const search = await convertSearch(setup.search, `${label} search`, app);
    app.addMessage(search, 'DATA_RECORDS_SELECTION_CHANGE', id, 'locate');
    const across = { left: false, right: false, top: false, bottom: true, width: 'STRETCH' };
    const right = setup.directions ? '50px' : '10px';
    items.push(place(search, { left: '10px', right, top: '8px', height: '32px' }, across));
  }
  if (setup.directions) {
    const { routeUrl } = setup.directions;
    const config = { routeTaskUrl: routeUrl, searchOptions: setup.search };
    const route = await directions(config, 'Directions', context);
    // Behind a button, as its route service may ask to sign in as soon as it loads.
    const button = addController(app, {}, route ? [route] : [], {
      button: 24,
      icon: 16,
      step: 34,
      color: '#ffffff',
      iconColor: '#242424',
      activeColor: '#e0e0e0',
    });
    const corner = { left: true, right: false, top: false, bottom: true };
    items.push(place(button, { right: '8px', top: '6px', width: '36px', height: '36px' }, corner));
  }
  const layout = app.addLayout(items, label);
  return app.addWidget({
    uri: 'widgets/layout/fixed/',
    label,
    config: {},
    layouts: { DEFAULT: { LARGE: layout } },
  });
}

/** Converters of the widgets that become Near Me; its filters go through the one of the Filter widget. */
export const nearMeConverters = (filter: WidgetConverter): Record<string, WidgetConverter> =>
  Object.fromEntries(
    Object.entries(SETUPS).map(([name, setup]): [string, WidgetConverter] => [
      name,
      (config, label, context) => convertSetup(setup(config, context.app, label), label, context, filter),
    ]),
  );
