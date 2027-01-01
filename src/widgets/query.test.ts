import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from '../arcgis/client.ts';
import { convertExpression, type WabExpression } from '../convert/expression.ts';
import { migrate } from '../migrate.ts';
import type { ExbWidget, Json } from '../types.ts';

const SERVICES = 'https://example.com/arcgis/rest/services';
const ROADS = `${SERVICES}/Roads/FeatureServer/0`;

const responses: Record<string, unknown> = {
  [ROADS]: {
    fields: [
      { name: 'OBJECTID', type: 'esriFieldTypeOID' },
      { name: 'KIND', alias: 'Kind', type: 'esriFieldTypeString' },
    ],
  },
};

async function convert(name: string, config: Json, others: Record<string, unknown> = {}, webMap: Json = {}) {
  const known = { ...responses, ...others };
  const client: ArcGisClient = {
    getJson: async <T>(url: string): Promise<T> => {
      if (!(url in known)) throw new Error(`No response for ${url}`);
      return known[url] as T;
    },
    getText: async () => '',
  };
  const { config: app, report } = await migrate(
    {
      source: 'https://www.arcgis.com/home/item.html?id=a',
      portalUrl: 'https://www.arcgis.com',
      app: {
        title: 'Parcels',
        map: { itemId: 'map1' },
        widgetPool: { widgets: [{ name, uri: `widgets/${name}/Widget`, config }] },
      },
      webMap: {
        operationalLayers: [
          { id: 'roads', title: 'Roads', url: ROADS },
          { id: 'trees', title: 'Trees', url: `${SERVICES}/Trees/FeatureServer/0` },
          { id: 'image', title: 'Image', url: `${SERVICES}/Image/ImageServer` },
        ],
        tables: [{ id: 'owners', title: 'Owners', url: `${SERVICES}/Owners/FeatureServer/1` }],
        ...webMap,
      },
    },
    client,
  );
  const find = (uri: string): ExbWidget => {
    const widget = Object.values(app.widgets).find((one) => one.uri === uri);
    if (!widget) throw new Error(`No ${uri}`);
    return widget;
  };
  return { app, find, messages: report.issues.map(({ message }) => message).join('\n') };
}

describe('query', () => {
  const query = async (source: Json, config: Json = {}, webMap?: Json) => {
    const { find, messages } = await convert(
      'Query',
      { ...config, queries: [{ name: 'Roads', webMapLayerId: 'roads', url: ROADS, ...source }] },
      {},
      webMap,
    );
    const widget = find('widgets/arcgis/query/');
    return { widget, item: (widget.config.queryItems as Json[])[0] ?? {}, messages };
  };

  it('keeps the ways to limit it to a part of the map', async () => {
    const { widget, item, messages } = await query({
      spatialFilter: {
        currentMapExtent: { default: false },
        drawing: {
          default: false,
          geometryTypes: ['POINT', 'EXTENT', 'POLYGON', 'FREEHAND_POLYGON', 'OTHER'],
          buffer: { defaultDistance: 10, defaultUnit: 'YARDS' },
        },
        useFeatures: {
          default: false,
          relationships: [{ relationship: 'SPATIAL_REL_CONTAINS' }, { relationship: 'SPATIAL_REL_TOUCHES' }],
          buffer: { defaultDistance: 2, defaultUnit: 'MILES' },
        },
        fullLayerExtent: { default: true },
      },
    });
    const selection = {
      dataSourceId: 'dataSource_1-trees-selection',
      mainDataSourceId: 'dataSource_1-trees',
      rootDataSourceId: 'dataSource_1',
      dataViewId: 'selection',
    };
    expect(item).toMatchObject({
      useSpatialFilter: true,
      spatialFilterTypes: ['CurrentMapExtent', 'InteractiveDrawMode'],
      spatialMapWidgetIds: ['widget_1'],
      spatialInteractiveCreateToolTypes: ['Point', 'Rectangle', 'Polygon'],
      spatialInteractiveEnableBuffer: true,
      spatialInteractiveBufferDistance: 30,
      spatialInteractiveBufferUnit: 'Feet',
      spatialRelationUseDataSources: [selection],
      spatialRelations: ['contains', 'touches'],
      spatialRelationEnableBuffer: true,
      spatialRelationBufferDistance: 2,
      spatialRelationBufferUnit: 'Miles',
    });
    expect(widget.useDataSources).toContainEqual(selection);
    expect(messages).not.toContain('spatial filter');
    expect(messages).toContain('first select them on the map');
  });

  it('says when the reader has to choose the filter it started with', async () => {
    const { item, messages } = await query({ spatialFilter: { currentMapExtent: { default: true } } });
    expect(item.spatialFilterTypes).toEqual(['CurrentMapExtent']);
    expect(messages).toContain('started limited by the current extent of the map');
  });

  it('has no spatial filter for the whole layer, for tables or without other layers', async () => {
    const whole = await query({ spatialFilter: { fullLayerExtent: { default: true } } });
    expect(whole.item.useSpatialFilter).toBe(false);
    const table = await query({ webMapLayerId: 'owners', spatialFilter: { currentMapExtent: {} } });
    expect(table.item.useSpatialFilter).toBe(false);
    const alone = await query(
      { spatialFilter: { useFeatures: { default: true } } },
      {},
      { operationalLayers: [{ id: 'roads', url: ROADS }] },
    );
    expect(alone.item.useSpatialFilter).toBe(false);
    expect(alone.messages).toContain('no other feature layer');
  });

  it('keeps the order, the fields and the title of its results', async () => {
    const { widget, item, messages } = await query(
      {
        orderByFields: ['KIND DESC', 'NAME'],
        popupInfo: {
          readFromWebMap: false,
          title: 'Road {NAME}{relationships/0/X}',
          fieldInfos: [
            { fieldName: 'KIND', visible: true },
            { fieldName: 'HIDDEN', visible: false },
            { fieldName: 'relationships/0/X', visible: true },
          ],
          mediaInfos: [{ type: 'image' }],
        },
      },
      { criteiraLabel: 'Criteria', labelResults: 'Found' },
    );
    expect(item).toMatchObject({
      sortOptions: [
        { jimuFieldName: 'KIND', order: 'DESC' },
        { jimuFieldName: 'NAME', order: 'ASC' },
      ],
      resultFieldsType: 'SelectAttributes',
      resultDisplayFields: ['KIND'],
      resultTitleExpression: 'Road {NAME}',
      resultsLabel: 'Found',
    });
    expect((item.useDataSource as { fields: string[] }).fields).toEqual(['KIND', 'NAME']);
    expect(widget.config.resultPagingStyle).toBe('LazyLoad');
    expect(messages).toContain('without the charts and images of its popup');
  });

  it('applies its fixed conditions without waiting for the reader', async () => {
    const part = (valueObj: Json, interactiveObj?: Json): Json => ({
      fieldObj: { name: 'KIND' },
      operator: 'stringOperatorIs',
      valueObj,
      ...(interactiveObj ? { interactiveObj } : {}),
    });
    const sqlOf = async (...parts: Json[]) => {
      const { item } = await query(
        { filter: { logicalOperator: 'AND', parts } },
        { criteiraLabel: 'Criteria' },
      );
      return [(item.sqlExprObj as Json).sql, item.attributeFilterLabel];
    };
    const asked = part({ value: null }, { prompt: 'Kind' });
    expect(await sqlOf(part({ value: 'main' }))).toEqual(['1=1', '']);
    expect(await sqlOf(asked)).toEqual(['', 'Criteria']);
    expect(await sqlOf(asked, part({ value: 'main' }))).toEqual(['1=1', 'Criteria']);
  });

  it('names the queries whose results had a symbol of their own', async () => {
    const symbolOf = async (color: number[]) =>
      (await query({ resultsSymbol: { type: 'esriSFS', color } })).messages;
    expect(await symbolOf([255, 0, 0, 255])).toContain('without the symbols chosen for Roads');
    expect(await symbolOf([155, 187, 89, 128])).not.toContain('symbols');
  });

  it('reads the popups of the first versions and follows the web map when told to', async () => {
    const old = await query(
      { popup: { title: '${KIND}', fields: [{ name: 'NAME' }, null] } },
      { showFilterLabel: false },
    );
    expect(old.item).toMatchObject({
      resultDisplayFields: ['NAME'],
      resultTitleExpression: '{KIND}',
      spatialFilterLabel: '',
    });
    const fromMap = await query({
      popupInfo: { readFromWebMap: true, fieldInfos: [{ fieldName: 'KIND', visible: true }] },
    });
    expect(fromMap.item.resultFieldsType).toBe('PopupSetting');
    expect(fromMap.item).not.toHaveProperty('resultDisplayFields');
  });
});

describe('relative dates', () => {
  const convertDate = (operator: string, valueObj: Json, interactiveObj?: Json, expr?: string) => {
    const part = {
      fieldObj: { name: 'DAY' },
      operator,
      valueObj,
      ...(interactiveObj ? { interactiveObj } : {}),
    };
    const { expression, unsupported, droppedDates } = convertExpression({
      parts: [part],
      expr,
    } as WabExpression);
    return { part: (expression.parts as Json[])[0], unsupported, droppedDates };
  };

  it('converts "in the last" with its unit', () => {
    expect(convertDate('dateOperatorInTheLast', { value: 30, range: 'dateOperatorDays' }).part).toMatchObject(
      {
        operator: 'DATE_OPERATOR_IS_IN_THE_LAST',
        displayType: 'NONE',
        valueOptions: { inputEditor: 'NUMBER_LIST_SELECTOR', value: [{ value: 30, label: 'DAY' }] },
      },
    );
    const asked = convertDate(
      'dateOperatorNotInTheLast',
      { value: null, range: 'dateOperatorWeeks' },
      { prompt: 'Last' },
    );
    expect(asked.part).toMatchObject({
      operator: 'DATE_OPERATOR_IS_NOT_IN_THE_LAST',
      valueOptions: { value: [{ value: null, label: 'WEEK' }] },
    });
    expect(convertDate('dateOperatorInTheLast', { value: null }).unsupported).toHaveLength(1);
  });

  it('converts today, yesterday and the current periods', () => {
    const today = { valueOptions: { inputEditor: 'DATE_PICKER', value: [{ value: 'TODAY' }] } };
    // The date beside it is the one of the day the app was saved.
    const saved = { value: '2020-01-02 00:00:00', virtualDate: 'today' };
    expect(convertDate('dateOperatorIsOn', saved).part).toMatchObject(today);
    expect(convertDate('dateOperatorIsBefore', saved, { prompt: 'Before' })).toMatchObject({
      part: today,
      droppedDates: [],
    });
    const month = { value1: '2020-01-01', value2: '2020-01-31', virtualDate: 'thisMonth' };
    expect(convertDate('dateOperatorIsIn', month).part).toMatchObject({
      operator: 'DATE_OPERATOR_IS_IN',
      valueOptions: { inputEditor: 'DATE_RANGE_SELECTOR', value: [{ value: 'THIS_MONTH' }] },
    });
  });

  it('keeps fixed dates at the moments the author saved', () => {
    const utc = (iso: string): number => Date.parse(`${iso}Z`);
    // Saved eight hours behind UTC; the end reaches the start of the next day.
    const year = { value1: '2026-01-01 00:00:00', value2: '2026-12-31 00:00:00' };
    const sql = "DAY BETWEEN timestamp '2026-01-01 08:00:00' AND timestamp '2027-01-01 08:00:00'";
    expect(convertDate('dateOperatorIsBetween', year, undefined, sql)).toMatchObject({
      part: {
        operator: 'DATE_OPERATOR_IS_BETWEEN',
        valueOptions: {
          inputEditor: 'DOUBLE_DATE_PICKER',
          value: [
            { value: utc('2026-01-01T08:00:00'), label: '1/1/2026', isUTC: true },
            { value: utc('2026-12-31T08:00:00'), label: '12/31/2026', isUTC: true },
          ],
        },
      },
      unsupported: [],
    });
    // Seven hours ahead, and with an initial value that the reader can change.
    const day = "DAY BETWEEN timestamp '2026-03-09 17:00:00' AND timestamp '2026-03-10 17:00:00'";
    expect(
      convertDate('dateOperatorIsOn', { value: '2026-03-10 00:00:00' }, { prompt: 'On' }, day),
    ).toMatchObject({
      part: { valueOptions: { value: [{ value: utc('2026-03-09T17:00:00') }] } },
      droppedDates: [],
    });
  });

  it('keeps the day of authors more than twelve hours ahead', () => {
    // 10 January in New Zealand, thirteen hours ahead: eleven hours behind would also fit one end.
    const on = "DAY BETWEEN timestamp '2026-01-09 11:00:00' AND timestamp '2026-01-10 11:00:00'";
    const value = { value: '2026-01-10 00:00:00' };
    const expected = { valueOptions: { value: [{ value: Date.UTC(2026, 0, 9, 11) }] } };
    expect(convertDate('dateOperatorIsOn', value, undefined, on).part).toMatchObject(expected);
    const after = "DAY > timestamp '2026-01-10 10:59:59'";
    expect(convertDate('dateOperatorIsAfter', value, undefined, after).part).toMatchObject(expected);
    const before = "DAY < timestamp '2026-01-09 11:00:00'";
    expect(convertDate('dateOperatorIsBefore', value, undefined, before).part).toMatchObject(expected);
  });

  it('finds one time zone for two times of the same day', () => {
    const times = { value1: '2026-01-01 10:00:00', value2: '2026-01-01 12:00:00', enableTime1: true };
    const sql = "DAY BETWEEN timestamp '2026-01-01 18:00:00' AND timestamp '2026-01-01 20:00:00'";
    expect(convertDate('dateOperatorIsBetween', times, undefined, sql).part).toMatchObject({
      valueOptions: {
        inputEditor: 'DOUBLE_DATE_TIME_PICKER',
        value: [{ value: Date.UTC(2026, 0, 1, 18) }, { value: Date.UTC(2026, 0, 1, 20) }],
      },
    });
  });

  it('refuses a fixed date that its SQL does not explain', () => {
    const on = { value: '2026-03-10 00:00:00' };
    expect(convertDate('dateOperatorIsOn', on).unsupported).toHaveLength(1);
    const other = "DAY = timestamp '2020-01-01 00:00:00'";
    expect(convertDate('dateOperatorIsOn', on, undefined, other).unsupported).toHaveLength(1);
  });

  it('refuses a range with a fixed end, unless the reader is asked for it', () => {
    const range = { value1: '2020-01-01', virtualDate1: '', virtualDate2: 'today' };
    expect(convertDate('dateOperatorIsBetween', range).unsupported).toHaveLength(1);
    expect(convertDate('dateOperatorIsBetween', range, { prompt: 'Between' })).toMatchObject({
      part: { valueOptions: { inputEditor: 'DOUBLE_DATE_PICKER', value: [null, { value: 'TODAY' }] } },
      droppedDates: ['DAY'],
    });
  });
});
