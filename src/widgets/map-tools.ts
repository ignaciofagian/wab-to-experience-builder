import type { DataSourceRef, Json } from '../types.ts';
import { MAP_DATA_SOURCE_ID } from '../convert/app-builder.ts';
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
import { drawSettings } from './more-widgets.ts';

const LENGTHS: Record<string, string> = {
  esriMiles: 'miles',
  esriKilometers: 'kilometers',
  esriFeet: 'feet',
  esriFeetUS: 'us-feet',
  esriMeters: 'meters',
  esriYards: 'yards',
  esriNauticalMiles: 'nautical-miles',
};
const AREAS: Record<string, string> = {
  esriAcres: 'acres',
  esriHectares: 'hectares',
  esriSquareMiles: 'square-miles',
  esriSquareKilometers: 'square-kilometers',
  esriSquareFeet: 'square-feet',
  esriSquareFeetUS: 'square-us-feet',
  esriSquareMeters: 'square-meters',
  esriSquareYards: 'square-yards',
};

export const measurement: WidgetConverter = (config, label, { app }) => {
  // The units outside `measurement` are those of the template, not the ones the author chose.
  const settings = { ...config, ...obj(config.measurement) };
  if (settings.showLocation === true)
    app.report.info(
      'widget',
      label,
      'It measures distances and areas; the Coordinates widget shows locations.',
    );
  return app.addWidget({
    uri: 'widgets/arcgis/measurement/',
    label,
    config: {
      enableDistance: settings.showDistance !== false && config.showDistance !== false,
      defaultDistanceUnit: LENGTHS[String(settings.defaultLengthUnit)] ?? 'imperial',
      enableArea: settings.showArea !== false && config.showArea !== false,
      defaultAreaUnit: AREAS[String(settings.defaultAreaUnit)] ?? 'imperial',
      arrangement: 'CLASSIC',
    },
    ...useMap,
  });
};

const isAngle = (unit: string): boolean => /^(DEGREE|DECIMAL_DEGREES|MGRS|USNG|GRAD)/.test(unit);

/** A coordinate system, with the unit its coordinates are shown in. */
function coordinateSystem(source: Json, index: number): Json | undefined {
  const wkid = text(source.wkid) ?? (typeof source.wkid === 'number' ? String(source.wkid) : undefined);
  if (!wkid) return undefined;
  const options = obj(source.options);
  const unit = String(source.outputUnit ?? '').toUpperCase();
  const displayUnit = unit === 'DEGREE' ? 'DECIMAL_DEGREES' : unit;
  const ownUnit = text(options.defaultUnit) ?? 'Meter';
  // Degrees of a projected system are those of the geographic system it comes from.
  const spheroid = Number(options.spheroidCS);
  const id = isAngle(unit) && options.isGeographicCS !== true && spheroid > 0 ? String(spheroid) : wkid;
  const name = text(source.label) ?? id;
  return {
    id: `system-${index + 1}`,
    name: text(source.alias) ?? name,
    wkid: id,
    displayUnit,
    elevationUnit: /FOOT|FEET|MILE|YARD/.test(unit) ? 'IMPERIAL' : 'METRIC',
    ...(source.transformationWkid
      ? {
          datumWkid: String(source.transformationWkid),
          datumName: text(source.transformationLabel) ?? '',
          transformForward: source.transformForward === true,
        }
      : {}),
    // The widget only reads from this text the unit to convert from.
    crs: { name, wkid: Number(id), wkt: `PROJCS["${name}",UNIT["${ownUnit}",1.0]]` },
  };
}

export const coordinate: WidgetConverter = (config, label, { app }) => {
  const sources = list(config.spatialReferences);
  const ordered = [
    ...sources.filter(({ isDefault }) => isDefault === true),
    ...sources.filter(({ isDefault }) => isDefault !== true),
  ];
  const systems = ordered.flatMap((source, index) => coordinateSystem(source, index) ?? []);
  const places = Number(config.decimalPlaces ?? 3);
  return app.addWidget({
    uri: 'widgets/arcgis/coordinates/',
    label,
    config: {
      coordinateSystem:
        systems.length > 0
          ? systems
          : [
              {
                id: 'system-1',
                name: 'GCS_WGS_1984',
                wkid: '4326',
                displayUnit: config.outputunit === 'dms' ? 'DEGREE_MINUTE_SECONDS' : 'DECIMAL_DEGREES',
                elevationUnit: 'METRIC',
                crs: { name: 'GCS_WGS_1984', wkid: 4326 },
              },
            ],
      coordinateDecimal: Number.isInteger(places) && places >= 0 ? places : 3,
      altitudeDecimal: 2,
      showSeparators: config.addSeparator === true,
      displayOrder: config.displayOrderLonLat === false ? 'YX' : 'XY',
      widgetStyle: 'CLASSIC',
    },
    ...useMap,
  });
};

/** Units of Draw: name in Web AppBuilder, value, name shown and abbreviation. */
const DRAW_LENGTHS = [
  ['KILOMETERS', 'kilometers', 'Kilometers', 'km'],
  ['METERS', 'meters', 'Meters', 'm'],
  ['MILES', 'miles', 'Miles', 'mi'],
  ['FEET', 'feet', 'Feet', 'ft'],
  ['NAUTICAL_MILES', 'nautical-miles', 'Nautical miles', 'nmi'],
  ['YARDS', 'yards', 'Yards', 'yd'],
] as const;
const DRAW_AREAS = [
  ['SQUARE_KILOMETERS', 'square-kilometers', 'Square kilometers', 'sq km'],
  ['SQUARE_METERS', 'square-meters', 'Square meters', 'sq m'],
  ['HECTARES', 'hectares', 'Hectares', 'ha'],
  ['ACRES', 'acres', 'Acres', 'ac'],
  ['SQUARE_MILES', 'square-miles', 'Square miles', 'sq mi'],
  ['SQUARE_FEET', 'square-feet', 'Square feet', 'sq ft'],
  ['SQUARE_YARDS', 'square-yards', 'Square yards', 'sq yd'],
] as const;

/** The units of the app in its order, or all of them when it lists none. */
function drawUnits(
  units: unknown,
  known: ReadonlyArray<readonly [string, string, string, string]>,
  type: string,
): Json[] {
  const own = list(units).flatMap(({ unit, abbr }) => {
    const found = known.find(([name]) => name === unit);
    return found ? [[...found.slice(0, 3), text(abbr) ?? found[3]]] : [];
  });
  return (own.length > 0 ? own : known).map(([, value, note, abbr]) => ({
    activated: true,
    type,
    value,
    note,
    label: abbr,
  }));
}

export const draw: WidgetConverter = (config, label, { app }) => {
  const settings = drawSettings(['point', 'polyline', 'polygon', 'rectangle', 'circle', 'text']);
  const hasUnits = list(config.distanceUnits).length + list(config.areaUnits).length > 0;
  return app.addWidget({
    uri: 'widgets/arcgis/draw/',
    label,
    config: {
      ...settings,
      layerListMode: config.isOperationalLayer === true ? 'show' : 'hide',
      measurementsUnitsInfos: hasUnits
        ? [
            { activated: true, type: 'Point', value: 'dd', note: 'DD', label: 'Y°N, X°E' },
            { activated: true, type: 'Point', value: 'dms', note: 'DMS', label: 'Y°A\'B"N, X°C\'D"E' },
            ...drawUnits(config.distanceUnits, DRAW_LENGTHS, 'Polyline'),
            ...drawUnits(config.areaUnits, DRAW_AREAS, 'Polygon'),
          ]
        : [],
    },
    ...useMap,
  });
};

/** Places to look for data: name in Web AppBuilder and in Experience Builder. */
const SCOPES = [
  ['MyContent', 'MY_CONTENT'],
  ['MyOrganization', 'MY_ORGANIZATION'],
  ['Curated', 'CURATED'],
  ['ArcGISOnline', 'PUBLIC'],
] as const;

export const addData: WidgetConverter = (config, label, { app }) => {
  const scopes = obj(config.scopeOptions);
  const allowed = SCOPES.filter(
    ([name]) => obj(scopes[name]).allow === true && (name !== 'Curated' || text(obj(scopes[name]).filter)),
  ).sort(([one], [other]) => Number(other === scopes.defaultScope) - Number(one === scopes.defaultScope));
  const isOff = (way: unknown): boolean => obj(way).allow === false;
  return app.addWidget({
    uri: 'widgets/common/add-data/',
    label,
    config: {
      ...(allowed.length > 0
        ? {
            itemCategoriesInfo: allowed.map(([name, type]) => ({
              id: type === 'CURATED' ? 'CURATED_1' : type,
              type,
              customLabel: text(obj(scopes[name]).label) ?? '',
              enabled: true,
              ...(type === 'CURATED' ? { curatedFilter: obj(scopes[name]).filter } : {}),
            })),
          }
        : {}),
      ...(allowed.length === 0 && Object.keys(scopes).length > 0 ? { disableAddBySearch: true } : {}),
      ...(isOff(config.addFromUrl) ? { disableAddByUrl: true } : {}),
      ...(isOff(config.addFromFile) ? { disableAddByFile: true } : {}),
    },
    ...useMap,
  });
};

const SELECT_TOOLS: Record<string, string> = {
  EXTENT: 'rectangle',
  POINT: 'point',
  POLYLINE: 'polyline',
  POLYGON: 'polygon',
  FREEHAND_POLYGON: 'polygon',
  CIRCLE: 'circle',
};

export const select: WidgetConverter = async (config, label, { app }) => {
  const own = texts(config.geometryTypes).flatMap((type) => SELECT_TOOLS[type] ?? []);
  const tools = own.length > 0 ? [...new Set(own)] : ['rectangle'];
  const states = Object.entries(obj(config.layerState));
  const isOn = (state: unknown): boolean => obj(state).selected !== false;
  const refs: DataSourceRef[] = [];
  // Without layers left out, the widget offers those of the map.
  if (states.some(([, state]) => !isOn(state)))
    for (const [id, state] of states) {
      const path = isOn(state) && app.hasFeatures(id) ? await app.pathInMap(id) : undefined;
      if (path)
        refs.push({
          dataSourceId: path,
          mainDataSourceId: path,
          rootDataSourceId: MAP_DATA_SOURCE_ID,
        });
    }
  app.noteExport(label, config.allowExport === true);
  return app.addWidget({
    uri: 'widgets/common/select/',
    label,
    config: {
      useMap: true,
      dataAttributeInfo: { allowGenerated: false, dataSourceItems: [] },
      mapInfo:
        refs.length > 0
          ? {
              [MAP_VIEW_ID]: {
                syncWithMap: false,
                allowGenerated: config.includeRuntimeLayers !== false,
                enableAttributeSelection: false,
                dataSourceItems: refs.map((ref, index) => ({
                  uid: `layer-${index + 1}`,
                  sqlHint: '',
                  sqlExpression: null,
                  useDataSource: ref,
                  jimuLayerViewId: layerViewId(ref.dataSourceId),
                })),
              },
            }
          : {},
      interactiveTools: {
        tools,
        partiallyWithin: config.selectionMode !== 'wholly',
        ...(config.enableByDefault === true ? { defaultTool: tools[0], activateByDefault: true } : {}),
      },
      spatialSelection: {
        enable: false,
        useDataSources: [],
        relationships: ['Intersects'],
        buffer: { enable: false, distance: 0, unit: 'Meters' },
      },
    },
    ...useMap,
    ...(refs.length > 0 ? { useDataSources: refs } : {}),
  });
};

const SCALE_UNITS: Record<string, string> = { english: 'imperial', metric: 'metric', dual: 'dual' };
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** Settings of a tool of the map, or nothing when the app kept the usual ones. */
export function mapToolOptions(name: string, config: Json): Json | undefined {
  if (name === 'Scalebar') {
    const { scalebarStyle, scalebarUnit, decimalPlaces, addSeparator } = obj(config.scalebar);
    const unit = SCALE_UNITS[String(scalebarUnit)];
    const style = text(scalebarStyle);
    if (!unit && !style) return undefined;
    return {
      style: style && ['line', 'ruler', 'number'].includes(style) ? style : 'line',
      unit: unit ?? 'imperial',
      decimalPlace: Math.max(0, Number(decimalPlaces) || 0),
      thousandSeparator: addSeparator === true,
    };
  }
  if (name === 'MyLocation') {
    const { scale, useTracking } = obj(config.locateButton);
    const size = Number(scale);
    const options = {
      ...(size > 0 ? { scale: size } : {}),
      ...(useTracking === true
        ? {
            track: {
              locationOnlyStateEnabled: true,
              mapNorthUpStateEnabled: true,
              mapRotateStateEnabled: config.useCompass === true,
            },
          }
        : {}),
    };
    return Object.keys(options).length > 0 ? options : undefined;
  }
  if (name === 'OverviewMap') {
    const { visible, attachTo } = obj(config.overviewMap);
    const corner = CORNERS.find((one) => one === attachTo);
    if (visible !== true && !corner) return undefined;
    return { position: corner ?? 'bottom-right', initiallyExpand: visible === true };
  }
  return undefined;
}
