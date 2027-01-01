import type { Json } from '../types.ts';
import { findLayer } from './shared.ts';
import {
  layerViewId,
  list,
  MAP_VIEW_ID,
  obj,
  text,
  useMap,
  plainText,
  type WidgetConverter,
} from '../convert/helpers.ts';

/** Edit, Smart Editor and Batch Attribute Editor. */

/** Names of a list, with the number of the ones left out when there are many. */
const naming = (names: Iterable<string>): string => {
  const all = [...new Set(names)];
  return all.length > 10 ? `${all.slice(0, 10).join(', ')} and ${all.length - 10} more` : all.join(', ');
};

const labelsOf = (layer: Json): ((name: string) => string) => {
  const labels = new Map(list(layer.fieldInfos).map(({ fieldName, label }) => [fieldName, text(label)]));
  return (name) => labels.get(name) ?? name;
};

const RULES: Record<string, string> = { Hide: 'hidden', Required: 'required', Disabled: 'read-only' };

/** Rules that depended on other values, which now belong to the form of the layer in the web map. */
function lostRules(layers: readonly Json[]): string[] {
  const byAction = new Map<string, string[]>();
  let attachments = false;
  for (const layer of layers) {
    const label = labelsOf(layer);
    // An action without conditions is one the author did not set.
    const isSet = (rule: Json): boolean => list(obj(rule.filter).parts).length > 0;
    for (const [field, rules] of Object.entries(obj(layer.fieldValidations)))
      for (const rule of list(rules).filter(isSet)) {
        const action = RULES[String(rule.actionName)] ?? String(rule.actionName);
        byAction.set(action, [...(byAction.get(action) ?? []), label(field)]);
      }
    attachments ||= list(obj(layer.attachmentValidations).Actions).some(isSet);
  }
  return [
    ...[...byAction].map(([action, fields]) => `${action} by condition: ${naming(fields)}`),
    ...(attachments ? ['the conditions of the attachments'] : []),
  ];
}

/** Values the Smart Editor wrote by itself: presets, coordinates, addresses and values of other layers. */
function lostValues(config: Json, layers: readonly Json[]): string[] {
  const byAction = new Map<string, string[]>();
  const add = (action: string, names: string[]): void => {
    if (names.length > 0) byAction.set(action, [...(byAction.get(action) ?? []), ...names]);
  };
  for (const layer of layers) {
    const label = labelsOf(layer);
    for (const [field, actions] of Object.entries(obj(layer.fieldValues)))
      for (const action of list(actions))
        if (action.enabled === true) add(String(action.actionName), [label(field)]);
    for (const field of list(layer.fieldInfos))
      if (field.canPresetValue === true) add('Preset', [label(String(field.fieldName))]);
  }
  if (byAction.size === 0) {
    const { presetOrder: _, ...groups } = obj(config.attributeActionGroups);
    for (const [action, group] of Object.entries(groups)) add(action, Object.keys(obj(group)));
    add('Preset', Object.keys(obj(obj(config.editor).presetInfos)));
  }
  return [...byAction].map(([action, names]) => `${action.toLowerCase()} values: ${naming(names)}`);
}

export const edit: WidgetConverter = async (config, label, { app }) => {
  const editor = obj(config.editor);
  const batch = Array.isArray(config.updateLayers);
  // With this option, the widget edited all the layers of the map and not the ones of its list.
  const asInMap = editor.honorSettingOfWebmap === true;
  const chosen = asInMap
    ? []
    : [...list(editor.layerInfos), ...list(editor.tableInfos), ...list(config.updateLayers)];
  const wanted = chosen
    .filter((layer) => layer._editFlag !== false || chosen.every(({ _editFlag }) => _editFlag === false))
    .map((layer) => {
      const { id, url } = obj(layer.featureLayer);
      // Old apps name their layers by address.
      const byUrl = text(url) ? app.layerIdByUrl(String(url)) : undefined;
      return { layer, id: text(id) ?? text(layer.id) ?? byUrl };
    });
  // Without a choice, the widget edited every editable layer of the map.
  const entries =
    wanted.length > 0
      ? wanted
      : app.featureLayerIds().map((id) => ({ layer: { allowDelete: true } as Json, id }));
  // The batch editor offers the same fields for all its layers.
  const common = list(config.commonFields).map(({ name, alias }) => ({ fieldName: name, label: alias }));

  const paths: string[] = [];
  const layersConfig: Json[] = [];
  for (const { layer, id } of entries) {
    const path = id && (await app.pathInMap(id));
    if (!path) continue;
    const found = await findLayer(app, id, undefined, text(layer.name));
    if (!found) continue;
    const { info, name } = found;
    if (app.editingOff(id) || (info.known && !/Editing|Create|Update|Delete/i.test(info.capabilities))) {
      if (wanted.length > 0)
        app.report.warn('widget', label, `The layer ${name} does not allow editing and was left out.`);
      continue;
    }
    const fieldInfos: Json[] = batch ? common : list(layer.fieldInfos);
    if (!info.known && fieldInfos.length > 0)
      app.report.warn('widget', label, `The layer ${name} could not be read: choose its fields again.`);
    const { fields: _, ...ref } = found.ref;
    const visible = fieldInfos.filter((field) => field.visible !== false);
    const system = /OID$|GlobalID$|Geometry$/;
    const own = info.fields.filter(({ type }) => !system.test(type ?? ''));
    const describe = ({ name: field, type, alias }: (typeof own)[number], title?: string): Json => ({
      jimuName: field,
      name: field,
      type: info.type(field),
      esriType: type,
      alias: title?.trim() || alias || field,
    });
    const editable = new Map(fieldInfos.map((field) => [field.fieldName, field.isEditable]));
    // Fields keep the order and the labels of the original form.
    const showFields =
      visible.length > 0
        ? visible.flatMap((field) => {
            const known = own.find((one) => one.name === field.fieldName);
            return known ? [describe(known, text(field.label))] : [];
          })
        : own.map((field) => describe(field));
    // Services list what they allow; older ones only say that they can be edited.
    const allows = (action: string): boolean =>
      !/Create|Update|Delete/i.test(info.capabilities) || new RegExp(action, 'i').test(info.capabilities);
    paths.push(path);
    layersConfig.push({
      id: path,
      name,
      layerId: id,
      useDataSource: ref,
      addRecords: !batch && allows('Create') && layer.allowCreate !== false && layer.allowUpdateOnly !== true,
      deleteRecords: !batch && allows('Delete') && layer.allowDelete === true,
      updateRecords: allows('Update'),
      updateAttributes: allows('Update'),
      updateGeometries: !batch && allows('Update') && layer.disableGeometryUpdate !== true,
      featureSnapping: false,
      showFields,
      groupedFields: showFields.map((field) => {
        const canEdit = editable.get(field.name) !== false;
        // The form takes the second one as the permission of the reader.
        return { ...field, editable: canEdit, editAuthority: canEdit, subDescription: '' };
      }),
      layerHonorMode: visible.length > 0 && showFields.length > 0 ? 'CUSTOM' : 'WEBMAP',
    });
  }
  if (layersConfig.length === 0) {
    app.report.unsupported('widget', label, 'It has no layers that can be edited; the widget was dropped.');
    return undefined;
  }
  if (batch) app.report.warn('widget', label, 'Several features can be edited at once after selecting them.');
  const layers = wanted.map(({ layer }) => layer);
  const lost = [
    ...lostRules(layers),
    ...lostValues(config, layers),
    ...(editor.createNewFeaturesFromExisting === true ? ['new features made from existing ones'] : []),
  ];
  if (lost.length > 0)
    app.report.warn(
      'widget',
      label,
      `Set these in the form of the layer, in the web map, as they are not carried over: ${lost.join('; ')}.`,
    );

  const tools = editor.toolbarVisible === false ? {} : obj(editor.toolbarOptions);
  const merges = tools.mergeVisible === true;
  const tolerance = Number(editor.snappingTolerance);
  // The original snapped to every layer while the reader pressed a key.
  const snaps = tolerance > 0;
  return app.addWidget({
    uri: 'widgets/common/edit/',
    label,
    config: {
      layersConfig: [],
      editMode: 'GEOMETRY',
      selfSnapping: snaps,
      featureSnapping: snaps,
      defaultSelfEnabled: false,
      defaultFeatureEnabled: false,
      defaultSnapLayers: snaps ? paths : [],
      ...(snaps ? { snappingTolerance: tolerance } : {}),
      tooltip: true,
      templateFilter: editor.useFilterEdit !== false && editor.useFilterEditor !== false,
      splitButton: tools.cutVisible === true,
      mergeButton: merges,
      // Merging needs to select several features too.
      batchEditing: batch || merges,
      relatedRecords: true,
      liveDataEditing: editor.editAddDataLayers === true,
      description: plainText(text(editor.editDescription) ?? text(config.headerText)),
      noDataMessage: '',
      snapSettingMode: 'FLEXIBLE',
      mapViewsConfig: {
        [MAP_VIEW_ID]: {
          customizeLayers: true,
          customJimuLayerViewIds: paths.map(layerViewId),
          layersConfig,
        },
      },
    },
    ...useMap,
  });
};

/** Without settings of its own, it still only changes values of what is selected. */
export const batchEdit: WidgetConverter = (config, label, context) =>
  edit({ ...config, updateLayers: list(config.updateLayers) }, label, context);
