import { text, useMap, type WidgetConverter } from '../convert/helpers.ts';

const ESRI_PRINT =
  'https://utility.arcgisonline.com/arcgis/rest/services/Utilities/PrintingTools/GPServer/Export%20Web%20Map%20Task';

export const print: WidgetConverter = async (config, label, { app, title }) => {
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
