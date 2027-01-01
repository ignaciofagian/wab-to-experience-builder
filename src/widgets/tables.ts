import { type AppBuilder } from '../convert/app-builder.ts';
import {
  layerViewId,
  list,
  MAP_VIEW_ID,
  obj,
  pathsOf,
  plainText,
  text,
  useMap,
  type WidgetConverter,
} from '../convert/helpers.ts';
import type { Json } from '../types.ts';

const tableFields = (layer: Json): Json[] => list(obj(layer.layer).fields).filter(({ name }) => text(name));

/** Settings of a layer of the table that shows only some of its fields. */
async function tableLayer(app: AppBuilder, layer: Json): Promise<Json[]> {
  const id = text(layer.id);
  const path = id && (await app.pathInMap(id));
  if (!path) return [];
  const url = text(obj(layer.layer).url);
  const info = await app.layerInfo(id, url);
  // The table also listed fields of related layers, which this one does not have.
  const exists = ({ name }: Json): boolean => !info.known || info.fields.some((field) => field.name === name);
  const fields = tableFields(layer).filter((field) => field.show !== false && exists(field));
  if (fields.length === 0) return [];
  const name = text(layer.name) ?? app.layerTitle(id) ?? id;
  const names = fields.map((field) => String(field.name));
  const ref = await app.layerRef(id, url, name, names);
  const describe = (field: string, alias: string): Json => ({
    jimuName: field,
    name: field,
    type: info.type(field),
    esriType: info.esriType(field),
    alias,
  });
  const shown = fields.map((field) => ({
    ...describe(String(field.name), plainText(text(field.alias) ?? info.alias(String(field.name)))),
    visible: true,
  }));
  return [
    {
      id: path,
      name,
      useDataSource: ref,
      allFields: info.known
        ? info.fields.map((field) => describe(field.name, info.alias(field.name)))
        : shown,
      tableFields: shown,
      overrideGeneralSettings: false,
      enableAttachments: false,
      enableEdit: false,
      allowCsv: false,
      enableSearch: false,
      searchFields: [],
      enableRefresh: true,
      enableShowHideColumn: true,
      enableSelect: true,
      enableDelete: false,
      selectMode: 'SINGLE',
      showCount: true,
      headerFontSetting: { backgroundColor: '', fontSize: 14, bold: false, color: '' },
      columnSetting: { responsiveType: 'FIXED', columnWidth: 200, wrapText: false, textAlign: 'start' },
      layerHonorMode: 'CUSTOM',
    },
  ];
}

export const attributeTable: WidgetConverter = async (config, label, { app }) => {
  const layers = list(config.layerInfos);
  const shown = layers.filter((layer) => layer.show !== false);
  if (layers.length > 0 && shown.length === 0) {
    app.report.unsupported('widget', label, 'All its layers were hidden; the widget was dropped.');
    return undefined;
  }
  const partial = shown.filter((layer) => tableFields(layer).some(({ show }) => show === false));
  const paths =
    shown.length < layers.length || partial.length > 0
      ? await pathsOf(
          app,
          shown.map(({ id }) => id),
        )
      : [];
  app.noteExport(label, config.hideExportButton !== true);
  const sorted = shown.filter(
    ({ sortField, isDescending }) =>
      text(sortField) && (isDescending === true || !/^(objectid|fid|oid)(_\d+)?$/i.test(String(sortField))),
  );
  const sorts = await Promise.all(
    sorted.map(({ id, layer, sortField, isDescending }) =>
      app.sortLayer(text(id) ?? '', text(obj(layer).url), String(sortField), isDescending === true),
    ),
  );
  const unsorted = sorted.filter((_, index) => !sorts[index]);
  if (unsorted.length > 0)
    app.report.info(
      'widget',
      label,
      `These tables no longer start sorted: ${unsorted.map(({ name, id, sortField }) => `${text(name) ?? id} by ${sortField}`).join(', ')}.`,
    );
  await app.readLayers({ urls: partial.map((layer) => obj(layer.layer).url) });
  const layersConfig = (await Promise.all(partial.map((layer) => tableLayer(app, layer)))).flat();
  return app.addWidget({
    uri: 'widgets/common/table/',
    label,
    config: {
      layersConfig: [],
      mapViewsConfig:
        paths.length > 0
          ? {
              [MAP_VIEW_ID]: {
                customizeLayers: true,
                customJimuLayerViewIds: paths.map(layerViewId),
                layersConfig,
              },
            }
          : {},
      tableMode: 'MAP',
      arrangeType: 'TABS',
      pagingStyle: 'SCROLL',
      pageSize: 50,
      enableAttachments: shown.some(({ showAttachments }) => showAttachments === true),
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
