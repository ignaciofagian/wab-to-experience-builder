import { MAP_DATA_SOURCE_ID } from '../convert/app-builder.ts';
import {
  addHtml,
  layerViewId,
  MAP_VIEW_ID,
  obj,
  pathsOf,
  text,
  useMap,
  type WidgetConverter,
} from '../convert/helpers.ts';
import { analysis, geoprocessing } from './analysis.ts';
import { basemapGallery } from './basemaps.ts';
import { bookmark, layerList, share, swipe } from './basic-widgets.ts';
import { chart } from './chart-widget.ts';
import { coordinateConversion } from './coordinate-conversion.ts';
import { directions } from './directions.ts';
import { batchEdit, edit } from './edit.ts';
import { filter } from './filter.ts';
import { groupFilter } from './group-filter.ts';
import { infographic } from './infographic.ts';
import { addData, coordinate, draw, measurement, select } from './map-tools.ts';
import { businessAnalyst, daylight, distanceAndDirection, geocoder, geoLookup } from './more-widgets.ts';
import { nearMeConverters } from './near-me.ts';
import { print } from './print.ts';
import { query } from './query.ts';
import { districtLookup, relatedTableCharts } from './related.ts';
import { convertSearch } from './search.ts';
import { infoSummary, summary } from './summary.ts';
import { attributeTable } from './tables.ts';
import { timeline } from './timeline.ts';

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
