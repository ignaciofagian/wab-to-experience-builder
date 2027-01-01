import type { Json } from '../types.ts';
import { analysis } from './analysis.ts';
import { tabbed } from './shared.ts';
import { list, obj, plainText, text, useMap, type WidgetConverter } from '../convert/helpers.ts';
import { convertSearch } from './search.ts';

/** Widgets of a few apps, turned into one with other tools. */

export const drawSettings = (drawingTools: readonly string[]): Json => ({
  arrangement: 'Panel',
  drawMode: 'continuous',
  drawingTools,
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
});

/** Lines and circles are drawn with their measurements. */
export const distanceAndDirection: WidgetConverter = (config, label, { app }) => {
  const feedback = obj(config.feedback);
  const shows = (symbol: string): boolean => obj(feedback[symbol]).showTab !== false;
  const tools = [...(shows('lineSymbol') ? ['polyline'] : []), ...(shows('circleSymbol') ? ['circle'] : [])];
  const lost = [
    ...(shows('lineSymbol') ? ['the angle of the lines'] : []),
    ...(shows('ellipseSymbol') ? ['ellipses'] : []),
    ...(shows('rangeRingSymbol') ? ['range rings'] : []),
    'typing coordinates and distances',
  ];
  if (tools.length === 0) {
    app.report.unsupported('widget', label, `Tools without a counterpart: ${lost.join(', ')}.`);
    return undefined;
  }
  app.report.warn(
    'widget',
    label,
    `Converted to Draw, which measures what is drawn. Not carried over: ${lost.join(', ')}.`,
  );
  return app.addWidget({
    uri: 'widgets/arcgis/draw/',
    label,
    config: drawSettings(tools),
    ...useMap,
  });
};

/** The search of the first versions of Web AppBuilder. */
export const geocoder: WidgetConverter = (config, label, { app }) => {
  const settings = obj(config.geocoder);
  const sources = list(settings.geocoders)
    .filter(({ url }) => text(url))
    .map((source) => ({ ...source, type: 'locator' }));
  return convertSearch({ sources }, label, app);
};

/** Its points came from a file, and got the values of the areas they were in. */
export const geoLookup: WidgetConverter = async (config, label, context) => {
  const { app } = context;
  const join = await analysis({ analysisTools: [{ name: 'JoinFeatures' }] }, 'Join Features', context);
  if (!join) return undefined;
  const file = app.addWidget({ uri: 'widgets/common/add-data/', label: 'Add Data', config: {}, ...useMap });
  const layers = list(config.enrichLayers).map((layer) => text(layer.label) ?? text(layer.id) ?? 'Layer');
  app.report.warn(
    'widget',
    label,
    `It takes two steps now: load the file with Add Data and join it to the areas with Join Features, which needs a reader signed in and uses credits.${layers.length > 0 ? ` Its areas were: ${layers.join(', ')}.` : ''}`,
  );
  return tabbed(app, label, [file, join]);
};

/** Names of the areas of the United States that can be chosen in the map. */
const US_LEVELS = [
  'Entire Country',
  'States',
  'DMAs',
  'Congressional Districts',
  'CBSAs',
  'Counties',
  'County Subdivisions',
  'ZIP Codes',
  'Cities and Towns (Places)',
  'Census Tracts',
  'Block Groups',
];

export const businessAnalyst: WidgetConverter = (config, label, { app }) => {
  if (config.infographicsDisabled === true) {
    app.report.unsupported(
      'widget',
      label,
      'It only offered classic reports, which have no counterpart; the widget was dropped.',
    );
    return undefined;
  }
  const country = text(config.defaultCountryID) ?? 'US';
  const buffers = (['ring', 'driveTime', 'walkTime'] as const).map((kind) => {
    const sizes = Array.isArray(config[`${kind}Defaults`]) ? (config[`${kind}Defaults`] as unknown[]) : [];
    const usual = kind === 'ring' ? [1, 3, 5] : [5, 10, 15];
    const isMetric = /kilomet/i.test(String(config[`${kind}UnitDefault`]));
    return {
      name: kind === 'ring' ? 'Rings' : kind === 'driveTime' ? 'Drivetime' : 'Walktime',
      key: kind.toLowerCase(),
      isShown: config[`${kind}Disabled`] !== true,
      sizes: usual.map((size, index) => Number(sizes[index]) || size),
      unit: /mile/i.test(String(config[`${kind}UnitDefault`]))
        ? 'miles'
        : isMetric
          ? 'kilometers'
          : kind === 'ring'
            ? 'miles'
            : 'minutes',
    };
  });
  const isOn = (name: string): boolean => config[name] !== false;
  const draws = isOn('drawPolygonOption') || isOn('drawFreehandPolygonOption');
  if (config.reportsDisabled !== true)
    app.report.warn('widget', label, 'Classic reports are not carried over, only infographics.');
  app.report.warn('widget', label, 'As before, it needs a reader signed in and uses credits.');
  const intro = plainText(text(config.firstPageText));
  return app.addWidget({
    uri: 'widgets/ba-infographic/',
    label,
    config: {
      widgetMode: 'WORKFLOW',
      viewMode: 'auto',
      sourceCountry: country,
      langCode: 'en-us',
      workflowIntroText: intro,
      workflowIntroTextReports: '',
      workflowIntroTextBuffers: '',
      workflowDisplayIntroText: intro !== '',
      workflowIntroTextReportCheckbox: false,
      workflowIntroTextBuffersCheckbox: false,
      backgroundColor: '#525659',
      displayHeader: true,
      headerColor: '#151515',
      headerTextColor: '#FFFFFF',
      runReportOnClick: false,
      allowExport: true,
      imageExport: isOn('exportInfographicsImageOption'),
      pdf: isOn('exportInfographicsPDFOption'),
      dynamicHtml: isOn('exportInfographicsDynamicHTMLOption'),
      print: isOn('exportInfographicsPrintOption'),
      excel: false,
      fullscreen: true,
      zoomLevel: true,
      workflowEnableSearch: isOn('searchTextBoxOption'),
      pointsOfInterest: true,
      geographies: true,
      restrictSearch: true,
      searchtype: '0',
      drawPointEnabled: isOn('dropPinOption'),
      drawPolygonEnabled: draws,
      drawSelectEnabled: false,
      workflowEnableInfographicChoice: true,
      workflowEnableUserConfigBuffers: true,
      workflowBuffer: buffers.find(({ isShown }) => isShown)?.key ?? 'ring',
      ...Object.fromEntries(
        buffers.flatMap(({ name, isShown, sizes, unit }) => [
          [`workflowAvailableBuffer${name}`, isShown],
          [`workflow${name}BufferUnit`, unit],
          ...sizes.map((size, index) => [`workflow${name}Buffer${index + 1}`, size]),
        ]),
      ),
      availableGeographyLevels: country === 'US' ? US_LEVELS : [],
      selectedGeographyLevels: country === 'US' ? US_LEVELS : [],
      presetSelectedReport: null,
      presetSelectedReportName: null,
      presetSearchSelectedObject: null,
      workflowSearchSelectedObject: null,
      travelDirection: 'Away From Facility',
      useTrafficEnabled: true,
      useTrafficChecked: false,
      selectedHierarchy: null,
    },
    ...useMap,
  });
};

/** Sunlight of a web scene by date and time. */
export const daylight: WidgetConverter = (_config, label, { app }) =>
  app.addWidget({
    uri: 'widgets/arcgis/3d-toolbox/',
    label,
    config: {
      arrangement: { style: 'list', direction: 'vertical' },
      tools: [
        {
          id: 'daylight',
          enable: true,
          activedOnLoad: true,
          config: {
            timezone: true,
            timeSliderSteps: 5,
            playButtons: true,
            playSpeedMultiplier: '1.0',
            dateTimeAutoPlay: false,
            datePicker: true,
            dateOrSeason: 'date',
            currentSeason: 'syncedWithMap',
            isShowShadows: true,
            dateTimeToggle: true,
            defaultTimeSettingMode: 'syncWithScene',
          },
        },
        // The widget does not open unless it knows of all its tools.
        ...['weather', 'shadowcast', 'lineofsight', 'slice'].map((id) => ({
          id,
          enable: false,
          activedOnLoad: false,
          config: {},
        })),
      ],
    },
    ...useMap,
  });
