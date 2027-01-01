import { list, obj, useMap, type WidgetConverter } from '../convert/helpers.ts';

const LATITUDE = 'Y°N, X°E';
/** Notations of the Coordinate Conversion widget, with the pattern each one shows. */
const NOTATIONS: Record<string, [name: string, label: string, pattern: string]> = {
  DD: ['dd', 'DD', LATITUDE],
  DDM: ['ddm', 'DDM', "Y° A'N, X° B'E"],
  DMS: ['dms', 'DMS', 'Y° A\' B"N, X° C\' D"E'],
  MGRS: ['mgrs', 'MGRS', 'Z S X Y'],
  USNG: ['usng', 'USNG', 'Z S X Y'],
  UTM: ['utm', 'UTM', 'ZB X Y'],
};

export const coordinateConversion: WidgetConverter = (config, label, { app }) => {
  const asked = list(config.initialCoords).map((entry) =>
    // UTM is also written with the letter of the hemisphere.
    String(entry.notation).replace(/^UTM.*/, 'UTM'),
  );
  const lost = asked.filter((name) => !NOTATIONS[name]);
  if (lost.length > 0)
    app.report.warn('widget', label, `Notations without a counterpart: ${lost.join(', ')}.`);
  const outputSettings = Object.entries(NOTATIONS).map(([notation, [name, title, pattern]]) => ({
    name,
    label: title,
    defaultPattern: pattern,
    currentPattern: pattern,
    enabled: asked.length === 0 || asked.includes(notation),
    isCustom: false,
  }));
  const symbol = obj(obj(config.symbols).graphicLocationSymbol);
  return app.addWidget({
    uri: 'widgets/arcgis/coordinate-conversion/',
    label,
    config: {
      inputSettings: { defaultCoordinate: 'dd', format: LATITUDE },
      outputSettings,
      addressSettings: {
        minCandidateScore: 100,
        maxSuggestions: 6,
        useUtilitiesGeocodeService: [],
        displayFullAddress: false,
        geocodeServiceUrl: 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer',
      },
      generalSettings: {
        zoomScale: Number(obj(config.coordinateconversion).zoomScale) || 50_000,
        defaultPointSymbol: symbol.type
          ? symbol
          : {
              type: 'esriSMS',
              style: 'esriSMSCircle',
              color: [21, 99, 184, 255],
              size: 12,
              angle: 0,
              xoffset: 0,
              yoffset: 0,
              outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 255, 255, 255], width: 1 },
            },
      },
    },
    ...useMap,
  });
};
