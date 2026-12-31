import type { Extent, Json, WabWidget } from '../types.ts';
import { MAP_DATA_SOURCE_ID, MAP_WIDGET_ID, type AppBuilder } from './app-builder.ts';
import { convertExpression, type WabExpression } from './expression.ts';
import { convertHtml } from './html.ts';
import { convertSearch } from './search.ts';

export interface WidgetContext {
  app: AppBuilder;
  title: string;
  /** Replaces `${itemId}` and relative paths in links to images of the app. */
  assetUrl: (url: string) => string;
}

/** Turns one Web AppBuilder widget into an Experience Builder widget; returns its id, or nothing when dropped. */
type WidgetConverter = (
  config: Json,
  label: string,
  context: WidgetContext,
) => string | undefined | Promise<string | undefined>;

const useMap = { useMapWidgetIds: [MAP_WIDGET_ID] };

const obj = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(obj) : []);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;

export function widgetName(widget: WabWidget): string {
  return widget.name ?? /widgets\/([^/]+)\//.exec(widget.uri ?? '')?.[1] ?? 'Unknown';
}

/** Adds a text widget with the HTML of the original app. */
export function addHtml(context: WidgetContext, label: string, html: string, style?: Json): string {
  return context.app.addWidget({
    uri: 'widgets/common/text/',
    label,
    config: { text: convertHtml(html, context.assetUrl), style: { verticalAlign: 'start', wrap: true } },
    ...(style ? { style } : {}),
  });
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
  if (items.length === 0) {
    app.report.unsupported(
      'widget',
      label,
      'None of its filters could be converted; the widget was dropped.',
    );
    return undefined;
  }
  if (config.allowCustom === true)
    app.report.warn('widget', label, 'Custom filters written by the reader are not carried over.');
  return app.addWidget({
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
};

const query: WidgetConverter = async (config, label, { app }) => {
  const id = app.nextId('widget');
  const items: Json[] = [];
  const sources: Json[] = [];
  const outputs: string[] = [];
  for (const [index, source] of list(config.queries).entries()) {
    const name = text(source.name) ?? `Query ${index + 1}`;
    const converted = await convertCondition(
      source.filter,
      source.webMapLayerId,
      source.url,
      name,
      label,
      app,
    );
    if (!converted) continue;
    const configId = String(index + 1);
    const output = `${id}_output_${configId}`;
    const hasConditions = (converted.expression.parts as unknown[]).length > 0;
    items.push({
      configId,
      name,
      useDataSource: converted.ref,
      outputDataSourceId: output,
      useAttributeFilter: hasConditions,
      sqlExprObj: hasConditions ? converted.expression : null,
      useSpatialFilter: false,
      spatialRelationUseDataSources: [],
      resultFieldsType: 'PopupSetting',
      resultExpandByDefault: source.defaultExpand === true,
    });
    const spatial = Object.values(obj(source.spatialFilter)).some(Boolean);
    if (spatial) app.report.warn('widget', `${label}: ${name}`, 'Its spatial filter must be set again.');
    app.dataSources[output] = {
      id: output,
      type: 'FEATURE_LAYER',
      label: `${name} result`,
      originDataSources: [converted.ref],
      isOutputFromWidget: true,
    };
    outputs.push(output);
    sources.push(converted.ref as unknown as Json);
  }
  if (items.length === 0) {
    app.report.unsupported(
      'widget',
      label,
      'None of its queries could be converted; the widget was dropped.',
    );
    return undefined;
  }
  return app.addWidget(
    {
      uri: 'widgets/arcgis/query/',
      label,
      config: {
        queryItems: items,
        arrangeType: 'BLOCK',
        arrangeWrap: false,
        resultListDirection: 'Vertical',
        resultPagingStyle: 'MultiPage',
      },
      useDataSources: sources as never,
      outputDataSources: outputs,
    },
    id,
  );
};

async function convertCondition(
  source: unknown,
  layerId: unknown,
  url: unknown,
  name: string,
  widget: string,
  app: AppBuilder,
) {
  const subject = `${widget}: ${name}`;
  const { expression, fields, unsupported, droppedDates } = convertExpression(obj(source) as WabExpression);
  if (unsupported.length > 0) {
    app.report.unsupported('widget', subject, `Conditions without a counterpart: ${unsupported.join(', ')}.`);
    return undefined;
  }
  const ref = await app.layerRef(text(layerId), text(url), name, fields);
  if (!ref) {
    app.report.unsupported('widget', subject, 'Its layer is not in the web map and has no service address.');
    return undefined;
  }
  if (droppedDates.length > 0)
    app.report.warn('widget', subject, `The initial dates of ${droppedDates.join(', ')} start empty.`);
  return { expression, ref };
}

const layerList: WidgetConverter = (config, label, { app }) => {
  const hidden = Object.entries(obj(config.layerOptions))
    .filter(([, options]) => obj(options).display === false)
    .flatMap(([id]) => app.mapLayerPath(id) ?? []);
  const view = `${MAP_WIDGET_ID}-${MAP_DATA_SOURCE_ID}`;
  return app.addWidget({
    uri: 'widgets/arcgis/map-layers/',
    label,
    config: {
      useMapWidget: true,
      useTickBoxes: true,
      enableLegend: config.showLegend === true,
      expandAllLayers: config.expandAllLayersByDefault === true,
      goto: true,
      opacity: true,
      information: true,
      customizeLayerOptions:
        hidden.length > 0
          ? {
              [view]: {
                isEnabled: true,
                hiddenJimuLayerViewIds: hidden.map((id) => `${MAP_WIDGET_ID}-${id}`),
              },
            }
          : {},
    },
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
      mapViewId: `${MAP_WIDGET_ID}-${MAP_DATA_SOURCE_ID}`,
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

const swipe: WidgetConverter = (config, label, { app }) => {
  // The mode is saved as `mult`; older apps only had one layer and saved none.
  const ids = String(config.layerMode).startsWith('mult') ? config.defaultLayers : [config.layer];
  if (config.style === 'scope')
    app.report.warn('widget', label, 'The spyglass was replaced by a vertical bar.');
  const paths = (Array.isArray(ids) ? ids : []).flatMap((id) => app.mapLayerPath(String(id)) ?? []);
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
        [`${MAP_WIDGET_ID}-${MAP_DATA_SOURCE_ID}`]: {
          leadingLayersId: paths.map((path) => `${MAP_WIDGET_ID}-${path}`),
          trailingLayersId: [],
        },
      },
      styleConfig: { defaultActivation: true },
    },
    ...useMap,
  });
};

const attributeTable: WidgetConverter = (config, label, { app }) => {
  if (list(config.layerInfos).some((layer) => layer.show === false))
    app.report.warn(
      'widget',
      label,
      'It lists every layer of the map, including those hidden in the original table.',
    );
  return app.addWidget({
    uri: 'widgets/common/table/',
    label,
    config: {
      layersConfig: [],
      mapViewsConfig: {},
      tableMode: 'MAP',
      arrangeType: 'TABS',
      pagingStyle: 'SCROLL',
      pageSize: 50,
      enableAttachments: false,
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

const measurement: WidgetConverter = (config, label, { app }) => {
  const settings = { ...obj(config.measurement), ...config };
  const metric = /meter|hectare/i.test(`${settings.defaultLengthUnit} ${settings.defaultAreaUnit}`);
  const unit = metric ? 'metric' : 'imperial';
  return app.addWidget({
    uri: 'widgets/arcgis/measurement/',
    label,
    config: {
      enableDistance: settings.showDistance !== false,
      defaultDistanceUnit: unit,
      enableArea: settings.showArea !== false,
      defaultAreaUnit: unit,
      arrangement: 'CLASSIC',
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

/** A widget that works with its default settings. */
const simple =
  (uri: string, config: Json = {}, note?: string): WidgetConverter =>
  (_, label, { app }) => {
    if (note) app.report.warn('widget', label, note);
    return app.addWidget({ uri, label, config, ...useMap });
  };

/** Converters by Web AppBuilder widget name. */
export const widgetConverters: Record<string, WidgetConverter> = {
  About: (config, label, context) =>
    addHtml(context, label, text(obj(config.about).aboutContent) ?? '<p></p>', {
      padding: { number: [10], unit: 'px' },
    }),
  AddData: simple('widgets/common/add-data/'),
  AttributeTable: attributeTable,
  BasemapGallery: (config, label, { app }) => {
    if (list(obj(config.basemapGallery).basemaps).length > 0)
      app.report.warn(
        'widget',
        label,
        'Its own list of basemaps was replaced by the basemaps of the organization.',
      );
    return app.addWidget({
      uri: 'widgets/arcgis/basemap-gallery/',
      label,
      config: { basemapsType: 'ORGANIZATION', customBasemaps: [] },
      ...useMap,
    });
  },
  Bookmark: bookmark,
  Coordinate: simple('widgets/arcgis/coordinates/', {
    coordinateSystem: [
      {
        id: 'system-1',
        name: 'GCS_WGS_1984',
        wkid: '4326',
        displayUnit: 'DECIMAL_DEGREES',
        elevationUnit: 'METRIC',
        crs: { name: 'GCS_WGS_1984', wkid: 4326 },
      },
    ],
    coordinateDecimal: 5,
    altitudeDecimal: 2,
    showSeparators: false,
    displayOrder: 'XY',
    widgetStyle: 'CLASSIC',
  }),
  Directions: simple(
    'widgets/arcgis/directions/',
    {},
    'Choose its route and geocoding services in the settings.',
  ),
  Draw: simple('widgets/arcgis/draw/', {
    arrangement: 'Panel',
    drawMode: 'continuous',
    drawingTools: ['point', 'polyline', 'polygon', 'rectangle', 'circle', 'text'],
    layerListMode: 'hide',
    measurementsInfo: {
      enableMeasurements: true,
      fontsColor: [0, 0, 0, 1],
      fontsSize: 12,
      haloColor: [255, 255, 255, 1],
      haloSize: 2,
      decimalPlaces: { point: 5, line: 3, area: 3 },
    },
    measurementsUnitsInfos: [],
    drawingElevationMode3D: 'on-the-ground',
  }),
  Filter: filter,
  LayerList: layerList,
  Legend: (config, label, { app }) => {
    if (Object.values(obj(config.layerState)).some((state) => obj(state).selected === false))
      app.report.warn(
        'widget',
        label,
        'It shows every layer of the map, including those hidden in the original legend.',
      );
    return app.addWidget({
      uri: 'widgets/arcgis/legend/',
      label,
      config: { cardStyle: false, showBaseMap: config.showLegendForBasemap === true },
      ...useMap,
    });
  },
  Measurement: measurement,
  Print: print,
  Query: query,
  Search: (config, label, { app }) => convertSearch(config, label, app),
  Select: simple('widgets/common/select/', {
    useMap: true,
    dataAttributeInfo: { allowGenerated: false, dataSourceItems: [] },
    mapInfo: {},
    interactiveTools: { tools: ['rectangle', 'polygon', 'point'], partiallyWithin: true },
    spatialSelection: {
      enable: false,
      useDataSources: [],
      relationships: ['Intersects'],
      buffer: { enable: false, distance: 0, unit: 'Meters' },
    },
  }),
  Share: share,
  Swipe: swipe,
};

/** What to use by hand for widgets that are not converted. */
export const MANUAL_REPLACEMENTS: Record<string, string> = {
  Analysis: 'Analysis widget',
  BatchAttributeEditor: 'Edit widget',
  Chart: 'Chart widget',
  CoordinateConversion: 'Coordinate Conversion widget',
  Edit: 'Edit widget',
  Geoprocessing: 'Analysis widget with a custom tool',
  GroupFilter: 'Filter widget',
  Infographic: 'Chart or Text widget with dynamic content',
  InfoSummary: 'List or Feature Info widget',
  NearMe: 'Near Me widget',
  RelatedTableCharts: 'Chart widget',
  ReviewerDashboard: 'Chart widget',
  Screening: 'Near Me widget, with its report option',
  SituationAwareness: 'Near Me widget',
  SmartEditor: 'Edit widget',
  Summary: 'Text widget with statistics',
  Survey123: 'Survey widget',
  TimeSlider: 'Timeline widget',
};
