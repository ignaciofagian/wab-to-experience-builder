import type { AppBuilder } from '../convert/app-builder.ts';
import { list, obj, useMap, type WidgetConverter } from '../convert/helpers.ts';
import type { Json } from '../types.ts';

/** Time units, with how many of them each original one is. */
const TIME_UNITS: Record<string, [count: number, unit: string]> = {
  esriTimeUnitsSeconds: [1, 'second'],
  esriTimeUnitsMinutes: [1, 'minute'],
  esriTimeUnitsHours: [1, 'hour'],
  esriTimeUnitsDays: [1, 'day'],
  esriTimeUnitsWeeks: [7, 'day'],
  esriTimeUnitsMonths: [1, 'month'],
  esriTimeUnitsYears: [1, 'year'],
  esriTimeUnitsDecades: [10, 'year'],
  esriTimeUnitsCenturies: [100, 'year'],
};

const duration = (amount: unknown, unit: unknown): Json | undefined => {
  const [count, name] = TIME_UNITS[String(unit)] ?? [];
  const val = Math.round(Number(amount)) * (count ?? 0);
  return val > 0 ? { val, unit: name } : undefined;
};

const VIRTUAL_TIMES: Record<string, string> = { min: 'MIN', max: 'MAX', now: 'NOW', today: 'TODAY' };

/** An end of the time line: a saved moment, or one that depends on the data or on the clock. */
function timeEnd(end: unknown): Json | undefined {
  const { timeMode, time, calender } = obj(obj(end).timeConfig);
  if (timeMode === 'time') return typeof time === 'number' ? { value: time } : undefined;
  const value = VIRTUAL_TIMES[String(timeMode)];
  if (!value) return undefined;
  const { operator, number, unit } = obj(calender);
  const offset = value === 'TODAY' || value === 'NOW' ? duration(number, unit) : undefined;
  if (!offset) return { value };
  return { value, offset: { ...offset, val: operator === '-' ? -Number(offset.val) : offset.val } };
}

/** The dates, interval and layers of a slider that did not use those of the web map. */
async function timeSettings(config: Json, app: AppBuilder): Promise<Json | undefined> {
  const custom = obj(config.customTimeConfig);
  const startTime = timeEnd(custom.startTime);
  const endTime = timeEnd(custom.endTime);
  const interval = obj(custom.interval);
  const stepLength = duration(interval.number, interval.units);
  if (!startTime || !endTime || !stepLength) return undefined;
  const layers = list(config.customLayersConfig);
  const moving = layers.filter(({ isTimeEnable }) => isTimeEnable !== false);
  const paths = await Promise.all(moving.map(({ id }) => app.pathInMap(String(id))));
  const layerList = paths.flatMap((path) => (path ? [{ dataSourceId: path }] : []));
  // An empty list would move every layer of the map.
  if (layers.length > 0 && layerList.length === 0) return undefined;
  return {
    layerList: layerList.length > 0 ? layerList : null,
    startTime,
    endTime,
    timeDisplayStrategy: custom.displayAllData === true ? 'CUMULATIVE' : 'CURRENT',
    dividedCount: null,
    playPosition: 'START',
    accuracy: stepLength.unit,
    stepLength,
    speed: 'MEDIUM',
  };
}

export const timeline: WidgetConverter = async (config, label, { app }) => {
  const own = config.isHonorWebMap === false ? await timeSettings(config, app) : undefined;
  if (config.isHonorWebMap === false && !own)
    app.report.warn(
      'widget',
      label,
      'Its own dates and interval must be set again; it uses the time settings of the web map.',
    );
  return app.addWidget({
    uri: 'widgets/common/timeline/',
    label,
    config: {
      dataSourceType: 'WEB_MAP',
      honorTimeSettings: !own,
      timeStyle: 'CLASSIC',
      enablePlayControl: true,
      autoPlay: config.autoPlay === true,
      LoopContinuously: config.loopPlay === true,
      timeSettings: own ?? null,
      addSourceByData: false,
      applyFilteringByDefault: true,
      enableDisplayAccuracy: false,
      displayAccuracy: 'second',
    },
    useDataSources: [],
    ...useMap,
  });
};
