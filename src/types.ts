/** The parts of Web AppBuilder, web map and Experience Builder documents this tool reads or writes. */

import type { GridNode } from './layout/arrangement.ts';

export type Json = Record<string, unknown>;

export interface WabPosition {
  left?: number | string;
  right?: number | string;
  top?: number | string;
  bottom?: number | string;
  width?: number;
  height?: number;
  paddingRight?: number;
  relativeTo?: string;
}

export interface WabWidget {
  id?: string;
  uri?: string;
  name?: string;
  label?: string;
  visible?: boolean;
  openAtStart?: boolean;
  /** Place among the widgets and groups of the bar. */
  index?: number;
  position?: WabPosition;
  /** Address of the button image. */
  icon?: string;
  /** Settings, or the path of the file that holds them (Developer Edition). */
  config?: Json | string;
}

export interface WabWidgetSet {
  widgets?: WabWidget[];
  groups?: Array<{
    id?: string;
    label?: string;
    visible?: boolean;
    openAtStart?: boolean;
    index?: number;
    panel?: { position?: WabPosition };
    widgets?: WabWidget[];
  }>;
}

export interface WabConfig {
  title?: string;
  subtitle?: string;
  logo?: string;
  logoLink?: string;
  logoAlt?: string;
  portalUrl?: string;
  links?: Array<{ label?: string; url?: string }>;
  theme?: { name?: string; styles?: string[]; customStyles?: { mainBackgroundColor?: string } };
  map?: {
    itemId?: string;
    portalUrl?: string;
    '3D'?: boolean;
    mapOptions?: { extent?: Extent; viewpoint?: Json };
  };
  widgetOnScreen?: WabWidgetSet;
  widgetPool?: WabWidgetSet;
  titleColor?: string;
  /** Data sources shared by several widgets. */
  dataSource?: { dataSources?: Record<string, Json> };
  /** Grid of the Dashboard theme. */
  layoutDefinition?: { layout?: { config?: { content?: GridNode[] } } };
}

export interface Extent {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  spatialReference?: { wkid?: number; latestWkid?: number };
}

export interface WebMapLayer {
  id?: string;
  title?: string;
  url?: string;
  /** What the author of the map allows, when it is less than the service does. */
  capabilities?: unknown;
  disablePopup?: unknown;
  visibility?: unknown;
  layerType?: string;
  layers?: WebMapLayer[];
}

export interface WebMap {
  operationalLayers?: WebMapLayer[];
  tables?: WebMapLayer[];
  applicationProperties?: Json;
}

export interface DataSourceRef {
  dataSourceId: string;
  mainDataSourceId: string;
  rootDataSourceId?: string;
  dataViewId?: string;
  fields?: string[];
}

/** Layout of each screen size; the LARGE one stands in for those left out. */
export type SizeLayouts = Partial<Record<'LARGE' | 'SMALL', string>>;

export interface ExbWidget {
  id: string;
  uri: string;
  version: string;
  label: string;
  config: Json;
  useMapWidgetIds?: string[];
  useDataSources?: DataSourceRef[];
  useDataSourcesEnabled?: boolean;
  enableDataAction?: boolean;
  outputDataSources?: string[];
  useUtilities?: Array<{ utilityId: string }>;
  layouts?: Record<string, SizeLayouts>;
  style?: Json;
  icon?: Json;
}

export interface LayoutItem {
  type: 'WIDGET' | 'SECTION';
  widgetId?: string;
  sectionId?: string;
  bbox: Partial<Record<'left' | 'right' | 'top' | 'bottom' | 'width' | 'height', string>>;
  setting?: Json;
}

export interface ExbLayout {
  type: 'FIXED';
  label?: string;
  content: Record<string, LayoutItem>;
  order: string[];
}

export interface ExbConfig {
  exbVersion: string;
  mainSizeMode: 'LARGE';
  theme: string;
  template: string;
  customTheme?: Json;
  header?: Json;
  pages: Record<string, Json>;
  pageStructure: Array<Record<string, unknown[]>>;
  layouts: Record<string, ExbLayout>;
  widgets: Record<string, ExbWidget>;
  dialogs: Record<string, Json>;
  /** Place of the panels of each controller. */
  controllerPanels: Record<string, Json>;
  dataSources: Record<string, Json>;
  utilities: Record<string, Json>;
  views: Record<string, Json>;
  /** Areas that show one of their views at a time. */
  sections: Record<string, Json>;
  messageConfigs: Record<string, Json>;
  widgetsManifest: Json;
  forBuilderAttributes: Json;
  attributes: Json;
}
