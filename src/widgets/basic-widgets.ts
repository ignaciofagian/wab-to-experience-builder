import { MAP_DATA_SOURCE_ID } from '../convert/app-builder.ts';
import {
  layerViewId,
  list,
  MAP_VIEW_ID,
  obj,
  pathsOf,
  text,
  useMap,
  type WidgetConverter,
} from '../convert/helpers.ts';
import type { Extent } from '../types.ts';

export const layerList: WidgetConverter = async (config, label, { app }) => {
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

export const bookmark: WidgetConverter = (config, label, { app }) => {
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

export const swipe: WidgetConverter = async (config, label, { app }) => {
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
const SHARE_ITEMS = ['embed', 'qrcode', 'email', 'facebook', 'twitter', 'pinterest', 'linkedin', 'sharelink'];

export const share: WidgetConverter = (config, label, { app }) => {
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
