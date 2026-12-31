import type { ArcGisClient } from '../arcgis/client.ts';
import type { MigrationReport } from '../report.ts';
import type {
  DataSourceRef,
  ExbConfig,
  ExbLayout,
  ExbWidget,
  Json,
  LayoutItem,
  WebMap,
  WebMapLayer,
} from '../types.ts';

/** Experience Builder release whose configuration format is written. */
export const EXB_VERSION = '1.22.0';

export const MAP_WIDGET_ID = 'widget_1';
export const MAP_DATA_SOURCE_ID = 'dataSource_1';

type WidgetInput = Omit<ExbWidget, 'id' | 'version'>;

/** Collects widgets, layouts, data sources and services, and gives them their ids. */
export class AppBuilder {
  readonly report: MigrationReport;
  readonly widgets: ExbConfig['widgets'] = {};
  readonly layouts: ExbConfig['layouts'] = {};
  readonly dataSources: ExbConfig['dataSources'] = {};
  readonly utilities: ExbConfig['utilities'] = {};
  readonly dialogs: ExbConfig['dialogs'] = {};

  private readonly client: ArcGisClient;
  private readonly counters = new Map<string, number>();
  /** Web map layer id → data source path below the web map, and the layer itself. */
  private readonly mapLayers = new Map<string, { path: string; layer: WebMapLayer }>();

  constructor(client: ArcGisClient, report: MigrationReport, webMap: WebMap | undefined) {
    this.client = client;
    this.report = report;
    this.indexLayers([...(webMap?.operationalLayers ?? []), ...(webMap?.tables ?? [])], MAP_DATA_SOURCE_ID);
  }

  private indexLayers(layers: readonly WebMapLayer[], parent: string): void {
    for (const layer of layers) {
      if (typeof layer.id !== 'string') continue;
      const path = `${parent}-${layer.id}`;
      this.mapLayers.set(layer.id, { path, layer });
      // Only group layers nest other layers; map services list numbered sub-layers.
      this.indexLayers(layer.layers ?? [], path);
    }
  }

  nextId(prefix: string): string {
    const next = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, next);
    return `${prefix}_${next}`;
  }

  addWidget(widget: WidgetInput, id = this.nextId('widget')): string {
    this.widgets[id] = { ...widget, id, version: EXB_VERSION };
    return id;
  }

  addStyle(id: string, style: Json): void {
    const widget = this.widgets[id];
    if (widget) widget.style = { ...widget.style, ...style };
  }

  addLayout(items: readonly LayoutItem[], label?: string): string {
    const id = this.nextId('layout');
    const layout: ExbLayout = {
      type: 'FIXED',
      ...(label ? { label } : {}),
      content: Object.fromEntries(items.map((item, index) => [String(index), item])),
      order: items.map((_, index) => String(index)),
    };
    this.layouts[id] = layout;
    return id;
  }

  /** Registers a service once and returns its id. */
  addUtility(type: 'GEOCODING' | 'PRINTING', url: string, label: string): string {
    const known = Object.entries(this.utilities).find(([, utility]) => utility.url === url);
    if (known) return known[0];
    const id = this.nextId('utility');
    const name = type === 'GEOCODING' ? 'geocode' : 'printTask';
    this.utilities[id] = { id, type, name, label, url, source: 'url' };
    return id;
  }

  /** Page layouts and file formats a print service offers; empty when it cannot be read. */
  async printOptions(url: string): Promise<{ layouts: string[]; formats: string[] }> {
    type Task = { parameters?: Array<{ name?: string; choiceList?: string[] }> };
    try {
      const { parameters = [] } = await this.client.getJson<Task>(url);
      const choices = (name: string): string[] =>
        parameters.find((parameter) => parameter.name === name)?.choiceList ?? [];
      return {
        layouts: choices('Layout_Template'),
        formats: choices('Format').map((name) => name.toLowerCase()),
      };
    } catch {
      return { layouts: [], formats: [] };
    }
  }

  /** Data source path of a top-level or grouped web map layer. */
  mapLayerPath(layerId: string): string | undefined {
    return this.mapLayers.get(layerId)?.path;
  }

  /**
   * Finds the layer a widget works on. Layers of the web map are preferred, so
   * the widget acts on the map; others become data sources of their own.
   */
  async layerRef(
    layerId: string | undefined,
    url: string | undefined,
    label: string,
    fields: readonly string[],
  ): Promise<DataSourceRef | undefined> {
    const names = [...new Set(fields)].filter(Boolean);
    const inMap = (layerId && (await this.pathInMap(layerId))) || (url && (await this.pathByUrl(url)));
    if (inMap) {
      return {
        dataSourceId: inMap,
        mainDataSourceId: inMap,
        rootDataSourceId: MAP_DATA_SOURCE_ID,
        fields: names,
      };
    }
    const match = /\/(?:FeatureServer|MapServer)\/(\d+)\/?$/i.exec(url ?? '');
    if (!url || !match) return undefined;
    const cleanUrl = url.replace(/\/+$/, '');
    const known = Object.entries(this.dataSources).find(([, source]) => source.url === cleanUrl);
    const id = known?.[0] ?? `dataSource_${Object.keys(this.dataSources).length + 1}`;
    this.dataSources[id] ??= {
      id,
      type: 'FEATURE_LAYER',
      sourceLabel: label,
      url: cleanUrl,
      layerId: match[1],
    };
    return { dataSourceId: id, mainDataSourceId: id, fields: names };
  }

  private async pathInMap(layerId: string): Promise<string | undefined> {
    const direct = this.mapLayers.get(layerId);
    if (direct) return direct.path;
    // Web AppBuilder names map service sub-layers `<layer id>_<number>`.
    const match = /^(.+)_(\d+)$/.exec(layerId);
    const parent = match && this.mapLayers.get(match[1] ?? '');
    return parent ? this.subLayerPath(parent, Number(match[2])) : undefined;
  }

  private async pathByUrl(url: string): Promise<string | undefined> {
    const normalize = (value: string): string =>
      value
        .replace(/^https?:/i, '')
        .replace(/\/+$/, '')
        .toLowerCase();
    const target = normalize(url);
    for (const entry of this.mapLayers.values()) {
      if (!entry.layer.url) continue;
      const own = normalize(entry.layer.url);
      if (own === target) return entry.path;
      const rest = target.startsWith(`${own}/`) ? target.slice(own.length + 1) : '';
      if (/^\d+$/.test(rest)) return this.subLayerPath(entry, Number(rest));
    }
    return undefined;
  }

  /** Sub-layers inside service groups carry the ids of those groups in their path. */
  private async subLayerPath(parent: { path: string; layer: WebMapLayer }, id: number): Promise<string> {
    const chain = [id];
    try {
      if (parent.layer.url) {
        type Service = { layers?: Array<{ id: number; parentLayerId?: number }> };
        const service = await this.client.getJson<Service>(parent.layer.url.replace(/\/+$/, ''));
        const parents = new Map((service.layers ?? []).map((layer) => [layer.id, layer.parentLayerId ?? -1]));
        for (let up = parents.get(id) ?? -1; up >= 0 && !chain.includes(up); up = parents.get(up) ?? -1) {
          chain.unshift(up);
        }
      }
    } catch {
      // Unreadable service: assume the sub-layer is not inside a group.
    }
    return [parent.path, ...chain].join('-');
  }
}
