import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from '../arcgis/client.ts';
import { migrate } from '../migrate.ts';
import type { Json } from '../types.ts';

const TREES = 'https://example.com/arcgis/rest/services/Trees/FeatureServer/0';
const BENCHES = 'https://example.com/arcgis/rest/services/Benches/FeatureServer/0';
const layer = {
  objectIdField: 'OBJECTID',
  capabilities: 'Query,Create,Update,Delete,Editing',
  fields: [
    { name: 'OBJECTID', type: 'esriFieldTypeOID' },
    { name: 'KIND', alias: 'Kind', type: 'esriFieldTypeString' },
    { name: 'STATE', alias: 'State', type: 'esriFieldTypeString' },
  ],
};
const client: ArcGisClient = {
  getJson: async <T>(): Promise<T> => layer as T,
  getText: async () => '',
};

async function convert(name: string, config: Json, benches: Json = {}) {
  const result = await migrate(
    {
      source: 'https://www.arcgis.com/home/item.html?id=a',
      portalUrl: 'https://www.arcgis.com',
      app: {
        title: 'Parks',
        map: { itemId: 'map1' },
        widgetPool: { widgets: [{ name, uri: `widgets/${name}/Widget`, config }] },
      },
      webMap: {
        operationalLayers: [
          { id: 'trees', title: 'Trees', url: TREES },
          { id: 'benches', title: 'Benches', url: BENCHES, ...benches },
        ],
      },
    },
    client,
  );
  const widget = Object.values(result.config.widgets).find(({ uri }) => uri === 'widgets/common/edit/');
  const settings = widget?.config ?? {};
  const [view] = Object.values(settings.mapViewsConfig as Record<string, { layersConfig: Json[] }>);
  return {
    settings,
    layers: view?.layersConfig ?? [],
    issues: result.report.issues.map(({ message }) => message).join('\n'),
  };
}

const trees = (extra: Json = {}): Json => ({ featureLayer: { id: 'trees' }, allowDelete: true, ...extra });

describe('edit widgets', () => {
  it('keeps the labels, the order and the read-only fields of the form', async () => {
    const fieldInfos = [
      { fieldName: 'STATE', label: 'Health', visible: true, isEditable: false },
      { fieldName: 'KIND', label: 'Species', visible: true, isEditable: true },
    ];
    const { layers } = await convert('Edit', { editor: { layerInfos: [trees({ fieldInfos })] } });
    expect(layers[0]?.groupedFields).toMatchObject([
      { name: 'STATE', alias: 'Health', editAuthority: false },
      { name: 'KIND', alias: 'Species', editAuthority: true },
    ]);
  });

  it('finds the layers that old apps name by address', async () => {
    const byAddress = trees({ featureLayer: { url: `${TREES.replace('https:', 'http:')}/` } });
    const { layers } = await convert('Edit', { editor: { layerInfos: [byAddress] } });
    expect(layers.map(({ name }) => name)).toEqual(['Trees']);
  });

  it('edits every layer of the map when the app followed the web map', async () => {
    const editor = { layerInfos: [trees()], honorSettingOfWebmap: true };
    const { layers } = await convert('Edit', { editor });
    expect(layers.map(({ name }) => name)).toEqual(['Trees', 'Benches']);
    expect(layers[0]).toMatchObject({ deleteRecords: true, layerHonorMode: 'WEBMAP' });
  });

  it('leaves out the layers whose editing is off in the web map', async () => {
    const editor = { layerInfos: [trees(), trees({ featureLayer: { id: 'benches' } })] };
    const { layers, issues } = await convert('Edit', { editor }, { capabilities: 'Query' });
    expect(layers.map(({ name }) => name)).toEqual(['Trees']);
    expect(issues).toContain('The layer Benches does not allow editing');
  });

  it('offers only the tools the app had', async () => {
    const toolbarOptions = { cutVisible: false, mergeVisible: true };
    const editor = { layerInfos: [trees()], toolbarVisible: true, toolbarOptions, useFilterEdit: false };
    const { settings } = await convert('Edit', { editor: { ...editor, snappingTolerance: 15 } });
    expect(settings).toMatchObject({
      splitButton: false,
      mergeButton: true,
      batchEditing: true,
      templateFilter: false,
      featureSnapping: true,
      snappingTolerance: 15,
    });
  });

  it('edits several features at once with the fields of the batch editor', async () => {
    const { settings, layers } = await convert('BatchAttributeEditor', {
      updateLayers: [{ id: 'trees', name: 'Trees' }],
      commonFields: [{ name: 'STATE', alias: 'Health' }],
      headerText: 'Draw an <b>area</b>',
    });
    expect(settings).toMatchObject({ batchEditing: true, description: 'Draw an area' });
    expect(layers[0]).toMatchObject({
      layerHonorMode: 'CUSTOM',
      showFields: [{ name: 'STATE', alias: 'Health' }],
    });
    expect(layers[0]?.showFields).toHaveLength(1);
  });

  it('does not let a batch editor without settings create or move features', async () => {
    const { settings, layers } = await convert('BatchAttributeEditor', {});
    expect(settings).toMatchObject({ batchEditing: true });
    expect(layers[0]).toMatchObject({ addRecords: false, deleteRecords: false, updateGeometries: false });
  });

  it('names the rules and values of the Smart Editor that are lost', async () => {
    const parts = [{ operator: 'stringOperatorIs' }];
    const editor = {
      presetInfos: {},
      editAddDataLayers: true,
      layerInfos: [
        trees({
          fieldInfos: [{ fieldName: 'STATE', label: 'Health', visible: true }],
          fieldValidations: {
            STATE: [{ actionName: 'Hide', filter: { parts } }],
            KIND: [{ actionName: 'Required' }],
          },
          fieldValues: { KIND: [{ actionName: 'Preset', enabled: true }] },
        }),
      ],
    };
    const { settings, issues } = await convert('SmartEditor', { editor });
    expect(issues).toContain('hidden by condition: Health; preset values: KIND');
    expect(issues).not.toContain('required');
    expect(settings.liveDataEditing).toBe(true);
  });

  it('says nothing about presets the app did not set', async () => {
    const attributeActionGroups = { Address: {}, Preset: {}, presetOrder: [] };
    const editor = { presetInfos: {}, layerInfos: [trees()] };
    const { issues } = await convert('SmartEditor', { editor, attributeActionGroups });
    expect(issues).toBe('');
  });
});
