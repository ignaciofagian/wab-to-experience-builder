import { ArcGisRequestError, type ArcGisClient } from '../arcgis/client.ts';
import { portalJson } from '../input.ts';
import { list, obj, text } from '../json.ts';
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

interface LayerField {
  name: string;
  alias?: string;
  type?: string;
  domain?: { codedValues?: Array<{ name?: string; code?: unknown }> } | null;
}

/** What a layer says about its fields; aliases and types fall back to safe values. */
export interface LayerInfo {
  /** Address of the layer, when it has one. */
  url?: string;
  /** False when the service could not be read. */
  known: boolean;
  objectIdField: string;
  displayField?: string;
  capabilities: string;
  fields: readonly LayerField[];
  relationships: readonly Json[];
  alias: (field: string) => string;
  esriType: (field: string) => string;
  /** Type in the terms of Experience Builder. */
  type: (field: string) => 'STRING' | 'NUMBER' | 'DATE';
}

interface SourceNode {
  childDataSourceJsons?: Record<string, SourceNode>;
  dataViews?: Record<string, Json>;
  disableExport?: boolean;
  query?: { orderBy: Json[] };
}

type WidgetInput = Omit<ExbWidget, 'id' | 'version'>;

export function jimuType(esriType: string): 'STRING' | 'NUMBER' | 'DATE' {
  if (/Date$|DateOnly$|TimestampOffset$/.test(esriType)) return 'DATE';
  return /Integer$|Double$|Single$|OID$/.test(esriType) ? 'NUMBER' : 'STRING';
}

/** Collects widgets, layouts, data sources and services, and gives them their ids. */
/** Addresses of the same layer differ in their protocol, their case and the last slash. */
const plainAddress = (url: string): string =>
  url
    .replace(/^https?:/i, '')
    .replace(/\/+$/, '')
    .toLowerCase();

export class AppBuilder {
  readonly report: MigrationReport;
  readonly widgets: ExbConfig['widgets'] = {};
  readonly layouts: ExbConfig['layouts'] = {};
  readonly dataSources: ExbConfig['dataSources'] = {};
  readonly utilities: ExbConfig['utilities'] = {};
  readonly dialogs: ExbConfig['dialogs'] = {};
  readonly messageConfigs: ExbConfig['messageConfigs'] = {};
  readonly sections: ExbConfig['sections'] = {};
  readonly views: ExbConfig['views'] = {};

  /** Whether the web map offers directions. */
  readonly routing: boolean;

  private readonly client: ArcGisClient;
  /** Without the web map, layers are taken to be where the app says. */
  private readonly trustsIds: boolean;
  /** Ids of the layers that lead to each path, which cannot be told from it: ids have hyphens too. */
  private readonly chains = new Map<string, string[]>();
  private readonly extentRules = new Map<
    string,
    { source: DataSourceRef; following: string[]; fixed: string[] }
  >();
  private readonly exporting = { allowed: [] as string[], hidden: [] as string[] };
  private readonly counters = new Map<string, number>();
  /** Web map layer id → data source path below the web map, and the layer itself. */
  private readonly mapLayers = new Map<string, { path: string; layer: WebMapLayer }>();

  /** Ids of the tables of the web map, which have no geometry. */
  private readonly tables: ReadonlySet<unknown>;

  constructor(client: ArcGisClient, report: MigrationReport, webMap: WebMap | undefined) {
    this.client = client;
    this.report = report;
    this.trustsIds = webMap === undefined;
    const viewing = obj(obj(webMap?.applicationProperties).viewing);
    this.routing = obj(viewing.routing).enabled === true;
    this.indexLayers(webMap?.operationalLayers, MAP_DATA_SOURCE_ID);
    this.indexLayers(webMap?.tables, MAP_DATA_SOURCE_ID);
    this.tables = new Set(list(webMap?.tables).map(({ id }) => id));
  }

  isTable(layerId: string | undefined): boolean {
    return layerId !== undefined && this.tables.has(layerId);
  }

  /** What is selected in each layer of the web map, except the one given: the reader can use it as a geometry. */
  selections(except: string): DataSourceRef[] {
    return [...this.mapLayers].flatMap(([id, { path, layer }]) =>
      path !== except && !this.tables.has(id) && /\/(Feature|Map)Server\/\d+\/?$/i.test(layer.url ?? '')
        ? [
            {
              dataSourceId: `${path}-selection`,
              mainDataSourceId: path,
              rootDataSourceId: MAP_DATA_SOURCE_ID,
              dataViewId: 'selection',
            },
          ]
        : [],
    );
  }

  /** Reads a document of the portal of the app, given its address below `/sharing/rest`; undefined when it cannot. */
  async readPortal<T>(resource: string): Promise<T | undefined> {
    const portalUrl = text(this.dataSources[MAP_DATA_SOURCE_ID]?.portalUrl);
    if (!portalUrl) return undefined;
    return portalJson<T>(this.client, portalUrl, resource).catch(() => undefined);
  }

  /** Data source paths of the layers of the web map. */
  layerPaths(): string[] {
    return [...this.mapLayers.values()].map(({ path }) => path);
  }

  private indexLayers(layers: readonly WebMapLayer[] | undefined, parent: string): void {
    for (const entry of list(layers)) {
      const layer = entry as WebMapLayer;
      if (typeof layer.id !== 'string') continue;
      if (typeof layer.url !== 'string') delete layer.url;
      const path = `${parent}-${layer.id}`;
      this.mapLayers.set(layer.id, { path, layer });
      this.chains.set(path, [...(this.chains.get(parent) ?? []), layer.id]);
      // Only group layers nest other layers; map services list numbered sub-layers.
      this.indexLayers(layer.layers, path);
    }
  }

  /** Notes the current content; the function returned takes away what was added since. */
  checkpoint(): () => void {
    const parts = [this.widgets, this.layouts, this.utilities, this.views, this.sections] as Json[];
    const known = parts.map((part) => new Set(Object.keys(part)));
    const sources = structuredClone(this.dataSources);
    const messages = structuredClone(this.messageConfigs);
    const rules = structuredClone([...this.extentRules]);
    return () => {
      parts.forEach((part, index) => {
        for (const id of Object.keys(part)) if (!known[index]?.has(id)) delete part[id];
      });
      for (const id of Object.keys(this.dataSources)) delete this.dataSources[id];
      Object.assign(this.dataSources, sources);
      for (const id of Object.keys(this.messageConfigs)) delete this.messageConfigs[id];
      Object.assign(this.messageConfigs, messages);
      this.extentRules.clear();
      for (const [id, rule] of rules) this.extentRules.set(id, rule);
    };
  }

  /** Takes away a widget and the data it produced. */
  removeWidget(id: string): void {
    for (const output of this.widgets[id]?.outputDataSources ?? []) delete this.dataSources[output];
    delete this.widgets[id];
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
  addUtility(type: 'GEOCODING' | 'PRINTING' | 'ROUTING' | 'GPTask', url: string, label: string): string {
    const known = Object.entries(this.utilities).find(([, utility]) => utility.url === url);
    if (known) return known[0];
    const id = this.nextId('utility');
    if (type === 'GPTask') {
      this.utilities[id] = { id, type, label, url, source: 'custom' };
      return id;
    }
    const name = { GEOCODING: 'geocode', PRINTING: 'printTask', ROUTING: 'route' }[type];
    this.utilities[id] = { id, type, name, label, url, source: 'url' };
    return id;
  }

  /** Adds what happens after a message. Only the first entry for each widget and message is read, so they share it. */
  private addAction(from: string, messageType: string, action: Json): void {
    const known = Object.values(this.messageConfigs).find(
      (one) => one.widgetId === from && one.messageType === messageType,
    );
    if (known) {
      (known.actions as Json[]).push(action);
      return;
    }
    const id = this.nextId('messageConfig');
    this.messageConfigs[id] = { id, widgetId: from, messageType, actions: [action] };
  }

  /** Makes a widget act when another one says that something happened. */
  addMessage(from: string, messageType: string, to: string, actionName: string, config?: Json): void {
    this.addAction(from, messageType, {
      actionId: `${to}-${actionName}-${this.nextId('action')}`,
      widgetId: to,
      messageWidgetId: from,
      actionName,
      description: null,
      ...(config ? { config } : {}),
      version: EXB_VERSION,
    });
  }

  /** Makes something happen in the data of a layer when a widget says that something happened in another. */
  addDataMessage(
    from: string,
    messageType: string,
    actionName: string,
    config: { messageUseDataSource: DataSourceRef; actionUseDataSource: DataSourceRef } & Json,
  ): void {
    this.addAction(from, messageType, {
      actionId: `${actionName.replaceAll(' ', '-')}-${this.nextId('action')}`,
      messageWidgetId: from,
      actionName,
      description: null,
      config,
      version: EXB_VERSION,
      useDataSources: [config.messageUseDataSource, config.actionUseDataSource],
    });
  }

  /** Reads the layers named in the settings of a widget at once, so that it does not wait for each one. */
  async readLayers(config: Json): Promise<void> {
    const found = JSON.stringify(config).matchAll(/"(https?:\/\/[^"\\?]+\/(?:Map|Feature)Server\/\d+)\/*"/g);
    const urls = [...new Set([...found].map(([, url = '']) => url))];
    const next = async (): Promise<void> => {
      for (let url = urls.pop(); url; url = urls.pop())
        // A layer that cannot be read is handled by the widget.
        await this.client.getJson(url).catch(() => undefined);
    };
    await Promise.all(Array.from({ length: 8 }, next));
  }

  /** Description of a geoprocessing task: `gone` when its server says there is none, nothing when it cannot be read. */
  async geoprocessingTask(url: string): Promise<Json | 'gone' | undefined> {
    try {
      return obj(await this.client.getJson<Json>(url));
    } catch (error) {
      const code = error instanceof ArcGisRequestError ? error.code : undefined;
      return code === 400 || code === 404 ? 'gone' : undefined;
    }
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

  /** Whether features of the layer can be selected; map services and groups have none of their own. */
  hasFeatures(layerId: string): boolean {
    const known = this.mapLayers.get(layerId)?.layer;
    if (!known) return /_\d+$/.test(layerId);
    return known.url ? /\/(Feature|Map)Server\/\d+\/?$/i.test(known.url) : !known.layers;
  }

  /** Layers of the web map whose features can be filtered, from the top one. */
  featureLayers(): Array<{ ref: DataSourceRef; visible: boolean }> {
    return [...this.mapLayers]
      .filter(([id, { layer }]) => !this.tables.has(id) && this.hasFeatures(id) && !layer.layers)
      .map(([, { path, layer }]) => ({
        ref: { dataSourceId: path, mainDataSourceId: path, rootDataSourceId: MAP_DATA_SOURCE_ID },
        visible: layer.visibility !== false,
      }))
      .reverse();
  }

  /** The layer given, or the one drawn above the others. */
  topLayer(layerId: string | undefined): { path: string; title: string } | undefined {
    const id = layerId && this.mapLayers.has(layerId) ? layerId : undefined;
    const last = [...this.mapLayers]
      .filter(([one, { layer }]) => !this.tables.has(one) && !layer.layers)
      .at(-1);
    const [name, found] = id ? [id, this.mapLayers.get(id)] : (last ?? []);
    return name && found ? { path: found.path, title: found.layer.title ?? name } : undefined;
  }

  /** Layers of the web map that come from an editable type of service, by id. */
  featureLayerIds(): string[] {
    return [...this.mapLayers].flatMap(([id, { layer }]) =>
      /\/FeatureServer\/\d+\/?$/i.test(layer.url ?? '') ? [id] : [],
    );
  }

  layerByTitle(title: string): string | undefined {
    return [...this.mapLayers].find(([, { layer }]) => layer.title === title)?.[0];
  }

  /** The author of the web map turned off the editing of the layer. */
  editingOff(layerId: string): boolean {
    const allowed = this.mapLayers.get(layerId)?.layer.capabilities;
    return typeof allowed === 'string' && allowed !== '' && !/Editing|Create|Update|Delete/i.test(allowed);
  }

  /** Without popups, clicking the features of a layer does not select them. */
  popupOff({ mainDataSourceId }: DataSourceRef): boolean {
    return [...this.mapLayers.values()].some(
      ({ path, layer }) => path === mainDataSourceId && layer.disablePopup === true,
    );
  }

  layerTitle(layerId: string): string | undefined {
    return this.mapLayers.get(layerId)?.layer.title;
  }

  private layerUrl(layerId: string | undefined, url: string | undefined): string | undefined {
    if (url && /\/\d+\/?$/.test(url)) return url;
    const direct = this.mapLayers.get(layerId ?? '')?.layer.url;
    if (direct) return direct;
    const match = /^(.+)_(\d+)$/.exec(layerId ?? '');
    const parent = match && this.mapLayers.get(match[1] ?? '')?.layer.url;
    return parent ? `${parent.replace(/\/+$/, '')}/${match[2]}` : undefined;
  }

  /** Reads the fields of a layer from its service. */
  async layerInfo(layerId: string | undefined, url: string | undefined): Promise<LayerInfo> {
    type Layer = {
      objectIdField?: string;
      displayField?: string;
      capabilities?: string;
      fields?: LayerField[] | null;
      relationships?: unknown;
    };
    let layer: Layer = {};
    const address = this.layerUrl(layerId, url);
    try {
      if (address) layer = await this.client.getJson<Layer>(address.replace(/\/+$/, ''));
    } catch {
      // Unreadable layer: its fields are used by name.
    }
    const fields = Array.isArray(layer.fields) ? layer.fields : [];
    const find = (name: string) => fields.find((field) => field.name.toLowerCase() === name.toLowerCase());
    const objectId = layer.objectIdField ?? fields.find(({ type }) => type === 'esriFieldTypeOID')?.name;
    const esriType = (name: string): string => find(name)?.type ?? 'esriFieldTypeString';
    return {
      ...(address ? { url: address.replace(/\/+$/, '') } : {}),
      known: fields.length > 0,
      objectIdField: objectId ?? 'OBJECTID',
      ...(layer.displayField ? { displayField: layer.displayField } : {}),
      capabilities: layer.capabilities ?? '',
      fields,
      relationships: list(layer.relationships),
      alias: (name) => find(name)?.alias || name,
      esriType,
      type: (name) => jimuType(esriType(name)),
    };
  }

  /** Settings of a layer of the web map, which go below those of the map. */
  private childSource(path: string): SourceNode | undefined {
    let node = this.dataSources[MAP_DATA_SOURCE_ID] as SourceNode | undefined;
    for (const id of this.chains.get(path) ?? []) {
      if (!node) break;
      node.childDataSourceJsons ??= {};
      node = node.childDataSourceJsons[id] ??= {};
    }
    return node;
  }

  /** Notes whether a widget let readers export its data. */
  noteExport(label: string, allowed: boolean): void {
    (allowed ? this.exporting.allowed : this.exporting.hidden).push(label);
  }

  /** In Experience Builder each layer, and not each widget, says whether it can be exported. */
  async applyExportRules(): Promise<void> {
    const { allowed, hidden } = this.exporting;
    if (hidden.length === 0) return;
    if (allowed.length > 0) {
      this.report.warn(
        'widget',
        hidden.join(', '),
        `It did not let readers export data, but ${allowed.join(', ')} did, so now all of them do. To avoid it, turn off the export of those layers in their data settings.`,
      );
      return;
    }
    if (this.trustsIds)
      this.report.warn(
        'widget',
        hidden.join(', '),
        'It did not let readers export data. Without the web map, that could only be kept for the layers that the widgets use: turn off the export of the others in their data settings.',
      );
    // The layers of a map service do not take the setting from it.
    await Promise.all(
      [...this.mapLayers.values()]
        .filter(
          ({ layer }) => /\/MapServer\/?$/i.test(layer.url ?? '') && !/Tiled/i.test(layer.layerType ?? ''),
        )
        .map(async (parent) => {
          const ids = [...(await this.serviceParents(parent.layer.url)).keys()];
          await Promise.all(ids.map((id) => this.subLayerPath(parent, id)));
        }),
    );
    for (const path of this.chains.keys()) {
      const node = this.childSource(path);
      if (node) node.disableExport = true;
    }
    for (const [id, source] of Object.entries(this.dataSources))
      if (id !== MAP_DATA_SOURCE_ID && source.isOutputFromWidget !== true) source.disableExport = true;
  }

  /**
   * Sorts the features of a layer in the widgets that list them. Returns whether it could:
   * a layer has only one order, and an unknown field would leave its widgets empty.
   */
  async sortLayer(
    layerId: string,
    url: string | undefined,
    field: string,
    descending: boolean,
  ): Promise<boolean> {
    const info = await this.layerInfo(layerId, url);
    const known = info.fields.find(({ name }) => name.toLowerCase() === field.toLowerCase());
    const path = await this.pathInMap(layerId);
    const node = path && known ? this.childSource(path) : undefined;
    if (!node || !known) return false;
    const orderBy = [{ jimuFieldName: known.name, order: descending ? 'DESC' : 'ASC' }];
    if (node.query) return JSON.stringify(node.query.orderBy) === JSON.stringify(orderBy);
    node.query = { orderBy };
    return true;
  }

  /** Part of a layer: the features that meet a condition. The map keeps showing all of them. */
  addDataView(ref: DataSourceRef, label: string, expression: Json): DataSourceRef {
    const node = ref.rootDataSourceId
      ? this.childSource(ref.dataSourceId)
      : (this.dataSources[ref.dataSourceId] as SourceNode | undefined);
    if (!node) return ref;
    node.dataViews ??= {};
    const id = `dataView_${Object.keys(node.dataViews).length + 1}`;
    node.dataViews[id] = { id, label, where: expression };
    return { ...ref, dataSourceId: `${ref.dataSourceId}-${id}`, dataViewId: id };
  }

  /** Values of a field with their labels, in order; empty when the layer cannot be queried. */
  async fieldValues(
    info: LayerInfo,
    field: string,
    where = '1=1',
  ): Promise<Array<{ id: string; label: string }>> {
    if (!info.url || !info.known) return [];
    type Answer = { features?: Array<{ attributes?: Record<string, unknown> }> };
    try {
      const { features = [] } = await this.client.getJson<Answer>(`${info.url}/query`, {
        where,
        outFields: field,
        orderByFields: field,
        returnDistinctValues: true,
        returnGeometry: false,
        resultRecordCount: 100,
      });
      const domain = info.fields.find(({ name }) => name === field)?.domain?.codedValues ?? [];
      return features.flatMap(({ attributes = {} }) => {
        const value = attributes[field];
        if (value === null || value === undefined) return [];
        const label = domain.find(({ code }) => code === value)?.name ?? String(value);
        return [{ id: String(value), label }];
      });
    } catch {
      return [];
    }
  }

  /**
   * Notes whether a widget only counted what the map showed. In Experience
   * Builder that is a filter of the layer, which every widget on it shares.
   */
  noteExtent(ref: DataSourceRef, label: string, follows: boolean): void {
    const { fields: _, ...source } = ref;
    const known = this.extentRules.get(ref.dataSourceId) ?? { source, following: [], fixed: [] };
    (follows ? known.following : known.fixed).push(label);
    this.extentRules.set(ref.dataSourceId, known);
  }

  /** Filters by the visible part of the map the layers noted for it. */
  applyExtentRules(): void {
    for (const { source, following, fixed } of this.extentRules.values()) {
      if (following.length === 0) continue;
      if (fixed.length > 0) {
        this.report.warn(
          'widget',
          following.join(', '),
          `It showed only what was visible in the map; now it uses the whole layer, as ${fixed.join(', ')} does with the same data.`,
        );
        continue;
      }
      this.addAction(MAP_WIDGET_ID, 'EXTENT_CHANGE', {
        actionId: `filter-data-record-action-${this.nextId('action')}`,
        messageWidgetId: MAP_WIDGET_ID,
        actionName: 'filter data record action',
        description: null,
        config: [
          {
            messageUseDataSource: null,
            actionUseDataSource: source,
            sqlExprObj: null,
            enabledDataRelationShip: true,
            enableQueryWithCurrentExtent: true,
          },
        ],
        version: '1.7.0',
        useDataSources: [{ ...source, fields: [] }],
      });
    }
  }

  /** Data source path of a layer or of a numbered sub-layer of a map service. */
  async pathInMap(layerId: string): Promise<string | undefined> {
    const direct = this.mapLayers.get(layerId);
    if (direct) return direct.path;
    // Web AppBuilder names map service sub-layers `<layer id>_<number>`.
    const match = /^(.+)_(\d+)$/.exec(layerId);
    const parent = match && this.mapLayers.get(match[1] ?? '');
    return parent ? this.subLayerPath(parent, Number(match[2])) : this.trustedPath(layerId);
  }

  private trustedPath(layerId: string): string | undefined {
    if (!this.trustsIds || !layerId) return undefined;
    const path = `${MAP_DATA_SOURCE_ID}-${layerId}`;
    this.chains.set(path, [layerId]);
    return path;
  }

  /** Id in the web map of the layer with an address. */
  layerIdByUrl(url: string): string | undefined {
    const target = plainAddress(url);
    return [...this.mapLayers].find(([, { layer }]) => plainAddress(layer.url ?? '') === target)?.[0];
  }

  private async pathByUrl(url: string): Promise<string | undefined> {
    const target = plainAddress(url);
    for (const entry of this.mapLayers.values()) {
      if (!entry.layer.url) continue;
      const own = plainAddress(entry.layer.url);
      if (own === target) return entry.path;
      const rest = target.startsWith(`${own}/`) ? target.slice(own.length + 1) : '';
      if (/^\d+$/.test(rest)) return this.subLayerPath(entry, Number(rest));
    }
    return undefined;
  }

  /** Ids of the layers of a map service, with that of the group each one is in; empty when it cannot be read. */
  private async serviceParents(url: string | undefined): Promise<Map<number, number>> {
    type Service = { layers?: Array<{ id: number; parentLayerId?: number }> | null };
    if (!url) return new Map();
    try {
      const { layers } = await this.client.getJson<Service>(url.replace(/\/+$/, ''));
      return new Map(list(layers).map(({ id, parentLayerId }) => [Number(id), Number(parentLayerId ?? -1)]));
    } catch {
      return new Map();
    }
  }

  /** Sub-layers inside service groups carry the ids of those groups in their path. */
  private async subLayerPath(parent: { path: string; layer: WebMapLayer }, id: number): Promise<string> {
    const chain = [id];
    // When the service cannot be read, the sub-layer is taken to be outside any group.
    const parents = await this.serviceParents(parent.layer.url);
    for (let up = parents.get(id) ?? -1; up >= 0 && !chain.includes(up); up = parents.get(up) ?? -1)
      chain.unshift(up);
    const path = [parent.path, ...chain].join('-');
    this.chains.set(path, [...(this.chains.get(parent.path) ?? []), ...chain.map(String)]);
    return path;
  }
}
