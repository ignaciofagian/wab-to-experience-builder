import type { Extent, Json, WabWidget } from '../types.ts';
import { analysis, geoprocessing } from './analysis.ts';
import { MAP_DATA_SOURCE_ID, MAP_WIDGET_ID, type AppBuilder } from './app-builder.ts';
import { basemapGallery } from './basemaps.ts';
import { chart, coordinateConversion, groupFilter, infoSummary, summary, timeline } from './data-widgets.ts';
import { directions } from './directions.ts';
import { batchEdit, edit } from './edit.ts';
import {
  addHtml,
  layerViewId,
  list,
  MAP_VIEW_ID,
  obj,
  plainText,
  text,
  useMap,
  type WidgetConverter,
} from './helpers.ts';
import { infographic } from './infographic.ts';
import { addData, coordinate, draw, measurement, select } from './map-tools.ts';
import { businessAnalyst, daylight, distanceAndDirection, geocoder, geoLookup } from './more-widgets.ts';
import { nearMeConverters } from './near-me.ts';
import { convertCondition, query } from './query.ts';
import { districtLookup, relatedTableCharts } from './related.ts';
import { convertSearch } from './search.ts';

export function widgetName(widget: WabWidget): string {
  return widget.name ?? /widgets\/([^/]+)\//.exec(widget.uri ?? '')?.[1] ?? 'Unknown';
}

const filter: WidgetConverter = async (config, label, { app }) => {
  const items: Json[] = [];
  const fieldsBySource = new Map<string, Json>();
  for (const source of list(config.filters)) {
    const name = text(source.name) ?? 'Filter';
    const converted = await convertCondition(source.filter, source.layerId, source.url, name, label, app);
    if (!converted) continue;
    items.push({
      type: 'SINGLE',
      name,
      icon: null,
      useDataSources: [converted.ref],
      sqlExprObj: converted.expression,
      autoApplyWhenWidgetOpen: source.autoApplyWhenWidgetOpen === true,
      collapseFilterExprs: source.collapse === true,
    });
    const known = fieldsBySource.get(converted.ref.dataSourceId);
    const fields = [...new Set([...((known?.fields as string[]) ?? []), ...(converted.ref.fields ?? [])])];
    fieldsBySource.set(converted.ref.dataSourceId, { ...converted.ref, fields });
  }
  // Without filters of its own, all it did was to let readers write theirs.
  if (config.allowCustom === true || list(config.filters).length === 0) {
    const layers = app.featureLayers();
    // It starts with the top layer that the map shows.
    const start = Math.max(
      0,
      layers.findIndex(({ visible }) => visible),
    );
    if (layers.length > 0)
      items.push({
        type: 'CUSTOM',
        name: 'Custom filter',
        icon: null,
        useDataSources: layers.map(({ ref }, index) => ({ ...ref, checked: index === start })),
        sqlExprObj: null,
        autoApplyWhenWidgetOpen: false,
        collapseFilterExprs: items.length > 0,
      });
    else if (items.length > 0)
      app.report.warn(
        'widget',
        label,
        'Readers can no longer write their own filters, as the layers of the web map are not known: add a custom filter in its settings.',
      );
    for (const { ref } of layers)
      if (!fieldsBySource.has(ref.dataSourceId)) fieldsBySource.set(ref.dataSourceId, { ...ref });
  }
  if (items.length === 0) {
    app.report.unsupported(
      'widget',
      label,
      'None of its filters could be converted; the widget was dropped.',
    );
    return undefined;
  }
  const id = app.addWidget({
    uri: 'widgets/common/filter/',
    label,
    config: {
      logicalOperator: config.taskOper === 'OR' ? 'OR' : 'AND',
      groupByLayer: config.groupByLayer === true,
      filterItems: items,
      arrangeType: 'BLOCK',
      triggerType: 'TOGGLE',
      omitInternalStyle: true,
      resetAll: config.allowResetAll === true,
      turnOffAll: config.allowTurnOffAll === true,
    },
    useDataSources: [...fieldsBySource.values()] as never,
  });
  if (config.zoombackto === true)
    app.report.info(
      'widget',
      label,
      'The map no longer goes back to its first extent when a filter is turned off.',
    );
  if (config.zoomto === true)
    app.addMessage(id, 'DATA_SOURCE_FILTER_CHANGE', MAP_WIDGET_ID, 'zoomToFeature', {
      useDataSource: null,
      useDataSources: [],
      useAnyTriggerData: true,
      goToInitialMapExtentWhenSelectionCleared: false,
    });
  return id;
};

const layerList: WidgetConverter = async (config, label, { app }) => {
  const options = Object.entries(obj(config.layerOptions));
  const menu = obj(config.contextMenu);
  const allows = (action: string): boolean => menu[action] !== false;
  const hidden = await pathsOf(
    app,
    options.filter(([, option]) => obj(option).display === false).map(([id]) => id),
  );
  return app.addWidget({
    uri: 'widgets/arcgis/map-layers/',
    label,
    config: {
      useMapWidget: true,
      useTickBoxes: true,
      enableLegend: config.showLegend === true,
      expandAllLayers: config.expandAllLayersByDefault === true,
      goto: allows('ZoomTo'),
      opacity: allows('Transparency'),
      popup: allows('EnableOrDisablePopup'),
      reorderLayers: allows('MoveupOrMovedown'),
      label: allows('ControlLabels'),
      visibilityRange: allows('SetVisibilityRange'),
      information: allows('DescriptionOrShowItemDetailsOrDownload'),
      customizeLayerOptions:
        hidden.length > 0
          ? {
              [MAP_VIEW_ID]: { isEnabled: true, hiddenJimuLayerViewIds: hidden.map(layerViewId) },
            }
          : {},
    },
    // Opening the table of a layer is one of these actions.
    enableDataAction: allows('OpenAttributeTable'),
    ...useMap,
  });
};

/** Metres per unit of a spatial reference: only degrees need a factor; the rest are taken as metres. */
function metersPerUnit(extent: Extent): number {
  return extent.spatialReference?.wkid === 4326 ? 111_319.49 : 1;
}

const bookmark: WidgetConverter = (config, label, { app }) => {
  const own = list(config.bookmarks2D).filter((entry) => entry.isInWebmap !== true && entry.extent);
  const bookmarks = own.map((entry, index) => {
    const extent = entry.extent as Extent;
    const { xmin, ymin, xmax, ymax, spatialReference } = extent;
    // Scale that fits the extent in a map 1000 pixels wide, at 96 dots per inch.
    const scale = ((xmax - xmin) * metersPerUnit(extent) * 96 * 39.37) / 1000;
    const name = text(entry.displayName) ?? text(entry.name) ?? `Bookmark ${index + 1}`;
    return {
      id: index + 1,
      name,
      title: name,
      type: '2d',
      imgParam: {},
      snapParam: {},
      extent: { xmin, ymin, xmax, ymax, spatialReference },
      viewpoint: {
        rotation: 0,
        scale,
        targetGeometry: { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2, spatialReference },
      },
      graphics: [],
      showFlag: true,
      mapViewId: MAP_VIEW_ID,
      mapDataSourceId: MAP_DATA_SOURCE_ID,
      layersConfig: {},
      layoutName: '',
      layoutId: '',
    };
  });
  return app.addWidget({
    uri: 'widgets/arcgis/bookmark/',
    label,
    config: {
      templateType: 'LIST',
      isTemplateConfirm: true,
      isInitialed: true,
      style: { id: 'default' },
      bookmarks,
      displayFromWeb: obj(config.syncMode).webmap !== false,
      runtimeAddAllow: config.editable === true,
      initBookmark: false,
      autoPlayAllow: false,
      direction: 'VERTICAL',
      pageStyle: 'SCROLL',
      space: 10,
      scrollBarOpen: true,
      navigatorOpen: false,
      transition: 'None',
      displayType: 'ALL',
      itemHeight: 240,
      itemWidth: 240,
    },
    ...useMap,
  });
};

const ESRI_PRINT =
  'https://utility.arcgisonline.com/arcgis/rest/services/Utilities/PrintingTools/GPServer/Export%20Web%20Map%20Task';

const print: WidgetConverter = async (config, label, { app, title }) => {
  const url = text(config.serviceURL) ?? ESRI_PRINT;
  const titleText = text(config.defaultTitle) ?? title;
  const commonSetting = {
    scalePreserved: false,
    layoutOptions: { titleText },
    outScale: 36978595.474472,
    exportOptions: { dpi: 96 },
    printExtentType: 'CURRENT MAP EXTENT',
    forceFeatureAttributes: false,
    enableTitle: true,
    enableMapPrintExtents: true,
    enableOutputSpatialReference: false,
    enableQuality: true,
    enableFeatureAttribution: true,
  };

  const { layouts, formats } = await app.printOptions(url);
  if (layouts.length === 0)
    app.report.warn(
      'widget',
      label,
      'The print service could not be read: open its settings once to load the templates.',
    );
  // Layout and format names differ in case between app versions and services.
  const same = (value: string, other: unknown): boolean =>
    value.toLowerCase() === String(other).toLowerCase();
  const format = formats.find((name) => same(name, config.defaultFormat)) ?? formats[0] ?? 'pdf';
  const author = text(config.defaultAuthor);
  const copyright = text(config.defaultCopyright);
  const choices = layouts.map((layout) => {
    const page = layout !== 'MAP_ONLY';
    return {
      label: layout,
      layout,
      layoutTemplate: layout,
      format,
      layoutOptions: {
        titleText,
        authorText: author ?? '',
        copyrightText: copyright ?? '',
        legend: page,
        scalebarUnit: 'Miles',
        legendLayers: [],
        customTextElements: [],
        elementOverrides: {},
      },
      hasAuthorText: page,
      hasCopyrightText: page,
      hasLegend: page,
      hasTitleText: page,
      enableLegend: page,
      enableAuthor: page,
      enableCopyright: page,
      enableScalebarUnit: page,
      enableNorthArrow: false,
      customTextElementEnableList: [],
    };
  });
  const first = choices.findIndex((choice) => same(choice.layout, config.defaultLayout));
  if (first > 0) choices.unshift(...choices.splice(first, 1));
  const templates = choices.map(({ layoutTemplate: _, ...choice }, index) => ({
    ...commonSetting,
    ...choice,
    templateId: `config_custom_${index}`,
    attributionVisible: false,
    legendEnabled: choice.hasLegend,
    enableMapSize: true,
    enableCustomTextElements: true,
    overrideCommonSetting: false,
    selectedFormatList: formats,
  }));

  const utilityId = app.addUtility('PRINTING', url, 'Printing');
  return app.addWidget({
    uri: 'widgets/common/print/',
    label,
    config: {
      printServiceType: 'CUSTOMIZE',
      printTemplateType: 'CUSTOMIZE',
      modeType: 'CLASSIC',
      commonSetting,
      previewBackgroundColor: 'rgba(0,216,237,1)',
      enablePreview: true,
      previewOutLine: { color: '#000', size: '4px' },
      hasInitBorder: true,
      useUtility: { utilityId },
      formatList: formats,
      defaultFormat: format,
      layoutChoiceList: choices,
      printCustomTemplate: templates,
    },
    useUtilities: [{ utilityId }],
    ...useMap,
  });
};

const swipe: WidgetConverter = async (config, label, { app }) => {
  // The mode is saved as `mult`; older apps only had one layer and saved none.
  const ids = String(config.layerMode).startsWith('mult') ? config.defaultLayers : [config.layer];
  if (config.style === 'scope')
    app.report.warn('widget', label, 'The spyglass was replaced by a vertical bar.');
  const chosen = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && id !== '');
  const paths = await pathsOf(app, chosen);
  const first = app.topLayer(text(config.layer));
  if (paths.length === 0 && first) {
    paths.push(first.path);
    app.report.warn(
      'widget',
      label,
      chosen.length === 0
        ? `It named no layer to swipe, so the reader chose one: now it starts with ${first.title}.`
        : `Its layers are no longer in the web map: now it starts with ${first.title}.`,
    );
  }
  if (paths.length === 0) {
    app.report.unsupported('widget', label, 'Its layers are not in the web map; the widget was dropped.');
    return undefined;
  }
  return app.addWidget({
    uri: 'widgets/arcgis/swipe/',
    label,
    config: {
      swipeStyle: config.style === 'horizontal' ? 'SIMPLE_VERTICAL' : 'SIMPLE_HORIZONTAL',
      swipeMode: 'SWIPE_BETWEEN_LAYERS_OF_ONE_MAP',
      swipeMapViewList: {
        [MAP_VIEW_ID]: { leadingLayersId: paths.map(layerViewId), trailingLayersId: [] },
      },
      styleConfig: { defaultActivation: true },
    },
    ...useMap,
  });
};

/** Data source paths of the layers with these ids that are in the web map. */
async function pathsOf(app: AppBuilder, ids: readonly unknown[]): Promise<string[]> {
  const known = ids.filter((id) => typeof id === 'string' && id !== '') as string[];
  const paths = await Promise.all(known.map((id) => app.pathInMap(id)));
  return paths.flatMap((path) => path ?? []);
}

const tableFields = (layer: Json): Json[] => list(obj(layer.layer).fields).filter(({ name }) => text(name));

/** Settings of a layer of the table that shows only some of its fields. */
async function tableLayer(app: AppBuilder, layer: Json): Promise<Json[]> {
  const id = text(layer.id);
  const path = id && (await app.pathInMap(id));
  if (!path) return [];
  const url = text(obj(layer.layer).url);
  const info = await app.layerInfo(id, url);
  // The table also listed fields of related layers, which this one does not have.
  const exists = ({ name }: Json): boolean => !info.known || info.fields.some((field) => field.name === name);
  const fields = tableFields(layer).filter((field) => field.show !== false && exists(field));
  if (fields.length === 0) return [];
  const name = text(layer.name) ?? app.layerTitle(id) ?? id;
  const names = fields.map((field) => String(field.name));
  const ref = await app.layerRef(id, url, name, names);
  const describe = (field: string, alias: string): Json => ({
    jimuName: field,
    name: field,
    type: info.type(field),
    esriType: info.esriType(field),
    alias,
  });
  const shown = fields.map((field) => ({
    ...describe(String(field.name), plainText(text(field.alias) ?? info.alias(String(field.name)))),
    visible: true,
  }));
  return [
    {
      id: path,
      name,
      useDataSource: ref,
      allFields: info.known
        ? info.fields.map((field) => describe(field.name, info.alias(field.name)))
        : shown,
      tableFields: shown,
      overrideGeneralSettings: false,
      enableAttachments: false,
      enableEdit: false,
      allowCsv: false,
      enableSearch: false,
      searchFields: [],
      enableRefresh: true,
      enableShowHideColumn: true,
      enableSelect: true,
      enableDelete: false,
      selectMode: 'SINGLE',
      showCount: true,
      headerFontSetting: { backgroundColor: '', fontSize: 14, bold: false, color: '' },
      columnSetting: { responsiveType: 'FIXED', columnWidth: 200, wrapText: false, textAlign: 'start' },
      layerHonorMode: 'CUSTOM',
    },
  ];
}

const attributeTable: WidgetConverter = async (config, label, { app }) => {
  const layers = list(config.layerInfos);
  const shown = layers.filter((layer) => layer.show !== false);
  if (layers.length > 0 && shown.length === 0) {
    app.report.unsupported('widget', label, 'All its layers were hidden; the widget was dropped.');
    return undefined;
  }
  const partial = shown.filter((layer) => tableFields(layer).some(({ show }) => show === false));
  const paths =
    shown.length < layers.length || partial.length > 0
      ? await pathsOf(
          app,
          shown.map(({ id }) => id),
        )
      : [];
  app.noteExport(label, config.hideExportButton !== true);
  const sorted = shown.filter(
    ({ sortField, isDescending }) =>
      text(sortField) && (isDescending === true || !/^(objectid|fid|oid)(_\d+)?$/i.test(String(sortField))),
  );
  const sorts = await Promise.all(
    sorted.map(({ id, layer, sortField, isDescending }) =>
      app.sortLayer(text(id) ?? '', text(obj(layer).url), String(sortField), isDescending === true),
    ),
  );
  const unsorted = sorted.filter((_, index) => !sorts[index]);
  if (unsorted.length > 0)
    app.report.info(
      'widget',
      label,
      `These tables no longer start sorted: ${unsorted.map(({ name, id, sortField }) => `${text(name) ?? id} by ${sortField}`).join(', ')}.`,
    );
  await app.readLayers({ urls: partial.map((layer) => obj(layer.layer).url) });
  const layersConfig = (await Promise.all(partial.map((layer) => tableLayer(app, layer)))).flat();
  return app.addWidget({
    uri: 'widgets/common/table/',
    label,
    config: {
      layersConfig: [],
      mapViewsConfig:
        paths.length > 0
          ? {
              [MAP_VIEW_ID]: {
                customizeLayers: true,
                customJimuLayerViewIds: paths.map(layerViewId),
                layersConfig,
              },
            }
          : {},
      tableMode: 'MAP',
      arrangeType: 'TABS',
      pagingStyle: 'SCROLL',
      pageSize: 50,
      enableAttachments: shown.some(({ showAttachments }) => showAttachments === true),
      enableRelatedRecords: false,
      columnSetting: { responsiveType: 'FIXED', columnWidth: 200, wrapText: false, textAlign: 'start' },
      headerFontSetting: { backgroundColor: '', fontSize: 14, bold: false, color: '' },
      enableSelect: true,
      selectMode: 'SINGLE',
      enableRefresh: true,
      enableDelete: false,
      enableShowHideColumn: true,
      showCount: true,
      editMode: 'SINGLE',
      enableMapExtentFilter: true,
      defaultExtentFilterEnabled: config.filterByMapExtent === true,
    },
    ...useMap,
  });
};

const SHARE_ITEMS = ['embed', 'qrcode', 'email', 'facebook', 'twitter', 'pinterest', 'linkedin', 'sharelink'];

const share: WidgetConverter = (config, label, { app }) => {
  const media = obj(config.socialMedias);
  const items = SHARE_ITEMS.map((id) => ({ id, enable: media[id] !== false }));
  return app.addWidget({
    uri: 'widgets/common/share/',
    label,
    config: {
      uiMode: 'INLINE',
      popup: { icon: '', items, tooltip: '' },
      inline: {
        items,
        design: {
          direction: 'VERTICAL',
          hideLabel: false,
          btnRad: 0,
          btnColor: '',
          iconColor: '',
          size: 'default',
        },
      },
    },
  });
};

/** Converters by Web AppBuilder widget name. */
export const widgetConverters: Record<string, WidgetConverter> = {
  About: (config, label, context) =>
    addHtml(context, label, text(obj(config.about).aboutContent) ?? '<p></p>', {
      padding: { number: [10], unit: 'px' },
    }),
  AddData: addData,
  Analysis: analysis,
  AttributeTable: attributeTable,
  BasemapGallery: basemapGallery,
  BatchAttributeEditor: batchEdit,
  Bookmark: bookmark,
  BusinessAnalyst: businessAnalyst,
  Chart: chart,
  Coordinate: coordinate,
  CoordinateConversion: coordinateConversion,
  Directions: directions,
  Draw: draw,
  Daylight: daylight,
  DistanceAndDirection: distanceAndDirection,
  DistrictLookup: districtLookup,
  Edit: edit,
  ElevationProfile: (_, label, { app }) =>
    app.addWidget({
      uri: 'widgets/arcgis/elevation-profile/',
      label,
      config: {
        useMapWidget: true,
        activeDataSource: MAP_DATA_SOURCE_ID,
        generalSettings: {
          allowExport: true,
          keepResultsWhenClosed: true,
          isSelectToolActive: false,
          isDrawToolActive: false,
          showGridAxis: true,
          showAxisTitles: false,
          showLegend: true,
          buttonStyle: 'ICONTEXT',
        },
        configInfo: {},
      },
      ...useMap,
    }),
  Filter: filter,
  Geocoder: geocoder,
  GeoLookup: geoLookup,
  Geoprocessing: geoprocessing,
  GroupFilter: groupFilter,
  Infographic: infographic,
  InfoSummary: infoSummary,
  LayerList: layerList,
  Legend: async (config, label, { app }) => {
    const states = Object.entries(obj(config.layerState));
    const hidden = states.filter(([, state]) => obj(state).selected === false).map(([id]) => id);
    const lost = await pathsOf(app, hidden);
    const isHidden = (path: string): boolean =>
      lost.some((one) => path === one || path.startsWith(`${one}-`));
    const known = app.layerPaths();
    // Without the web map there is no list of layers to choose from.
    const isUnread = hidden.length > 0 && known.length === 0;
    if (isUnread || lost.some((path) => !known.some((one) => one === path || one.startsWith(`${path}-`))))
      app.report.warn(
        'widget',
        label,
        'Some layers hidden in it are shown again: hide them in its settings.',
      );
    const layers =
      lost.length > 0 && !isUnread
        ? {
            [MAP_VIEW_ID]: {
              isEnabled: true,
              hiddenJimuLayerViewIds: [],
              // The legend lists only the layers named here.
              showJimuLayerViewIds: known.filter((path) => !isHidden(path)).map(layerViewId),
              showRuntimeAddedLayers: true,
            },
          }
        : {};
    return app.addWidget({
      uri: 'widgets/arcgis/legend/',
      label,
      config: {
        cardStyle: false,
        showBaseMap: config.showLegendForBasemap === true,
        customizeLayerOptions: layers,
      },
      ...useMap,
    });
  },
  Measurement: measurement,
  Measurement3D: measurement,
  Print: print,
  Query: query,
  RelatedTableCharts: relatedTableCharts,
  Search: (config, label, { app }) => convertSearch(config, label, app),
  Select: select,
  Share: share,
  Slides: bookmark,
  SmartEditor: edit,
  SuitabilityModeler: (_, label, { app }) =>
    app.addWidget({
      uri: 'widgets/arcgis/suitability-modeler/',
      label,
      config: {
        allowExport: true,
        displayLabel: true,
        lockSlider: false,
        serviceUrl: null,
        itemId: null,
        itemTitle: null,
      },
      ...useMap,
    }),
  Summary: summary,
  Swipe: swipe,
  TimeSlider: timeline,
  ...nearMeConverters(filter),
};

/** What to use by hand for widgets that are not converted. */
export const MANUAL_REPLACEMENTS: Record<string, string> = {
  ReviewerDashboard: 'Chart widget',
  Survey123: 'Survey widget',
  UrlButton: 'Button widget',
};
