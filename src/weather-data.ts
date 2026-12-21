import { addDays, dateKey, daysInMonth, historyRange, todayInTokyo, TOKYO_TIME_ZONE } from './dates.ts';
import { fetchHistoricalWeather, fetchHourlyWeather } from './open-meteo.ts';
import type { Coordinates, HourlyWeather } from './open-meteo.ts';
import { classifyWeather, sunshineRatio } from './statistics.ts';
import type { Weather } from './statistics.ts';
import { cached, readLocal, writeLocal } from './storage.ts';
import { fetchWithTimeout } from './network.ts';
import { dailyAstronomy } from './astronomy.ts';
import { skyFields, skyHours, summarizeNightSky, summarizeNightWind } from './night-forecast.ts';
import type { NightField, NightWeather } from './night-forecast.ts';

export const FORECAST_MODEL = 'jma_seamless';
export const FORECAST_SOURCE = '予報：気象庁 MSM・GSM（Open-Meteo経由）';
export const FORECAST_DAYS = 11;
export const GSM_LEAD_DAYS = 5;

export type Forecast = {
  precipitation: number;
  snowfallWater: number | null;
  sunshine: number | null;
  daylight: number | null;
  weatherCode?: number | null;
};
export type ForecastWeather = Weather | '雪';
export type HourlyCloud = { time: string; cloudCover: number };
export type CalendarForecast = Forecast & {
  high: number | null; low: number | null; precipitationProbability: number | null;
  windSpeed: number | null; humidity: number | null; snowfall: number | null; nightCloud: HourlyCloud[];
  fallback: ForecastField[]; fetchedAt: number; nightWeather?: NightWeather; cloudCover?: number | null;
};
export type Archive = Awaited<ReturnType<typeof fetchHistoricalWeather>>;

export function gridKey(point: Coordinates) {
  return [point.latitude, point.longitude].map((value) => value.toFixed(2)).join(',');
}

function retryDelay(header: string | null) {
  if (!header) return 60_000;
  const seconds = Number(header);
  const milliseconds = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(milliseconds) ? Math.max(1000, milliseconds) : 60_000;
}

export function fetchWithLimit(onWait: (waiting: boolean) => void): typeof fetch {
  return async (resource, init) => {
    let waiting = false;
    try {
      for (let attempt = 0; ; attempt += 1) {
        if (navigator.onLine === false) throw new Error('オフラインのため取得できません。');
        const response = await fetchWithTimeout(resource, init ?? {}, 45_000);
        if (response.status !== 429 || attempt === 2) return response;
        const delay = retryDelay(response.headers.get('Retry-After'));
        await response.body?.cancel();
        if (!waiting) {
          waiting = true;
          onWait(true);
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    } finally {
      if (waiting) onWait(false);
    }
  };
}

export async function loadArchive(point: Coordinates, now: Date, fetcher: typeof fetch) {
  // A single 30-year response serves every supported period and the two trend samples.
  const { firstYear, lastYear } = historyRange(30, now);
  const today = todayInTokyo(now);
  // Give the previous December and adjacent January dates time to appear in the archive.
  const version = today < dateKey(lastYear + 1, 1, 10) ? today : 'complete';
  const key = `archive:${gridKey(point)}:${firstYear}-${lastYear}:${version}`;
  const latest = `archive-latest:${gridKey(point)}`;
  try {
    const archive = await cached(key, () => fetchHistoricalWeather(point, 30, { now, fetcher }));
    await writeLocal(latest, key);
    return archive;
  } catch (error) {
    if (globalThis.navigator?.onLine === false) {
      const previousKey = await readLocal<string>(latest);
      if (previousKey) {
        const previous = await readLocal<{ value: Archive }>(previousKey);
        if (previous) return previous.value;
      }
    }
    throw error;
  }
}

const fields = {
  precipitation: ['precipitation_sum', 'precipitation', 'sum'],
  snowfallWater: ['snowfall_water_equivalent_sum', 'snowfall_water_equivalent', 'sum'],
  snowfall: ['snowfall_sum', 'snowfall', 'sum'],
  sunshine: ['sunshine_duration', 'sunshine_duration', 'sum'],
  daylight: ['daylight_duration', '', 'sum'],
  weatherCode: ['weather_code', 'weather_code', 'max'],
  high: ['temperature_2m_max', 'temperature_2m', 'max'],
  low: ['temperature_2m_min', 'temperature_2m', 'min'],
  precipitationProbability: ['precipitation_probability_max', 'precipitation_probability', 'max'],
  windSpeed: ['wind_speed_10m_max', 'wind_speed_10m', 'max'],
  humidity: ['relative_humidity_2m_mean', 'relative_humidity_2m', 'mean'],
} as const;
export type ForecastField = keyof typeof fields;
const fieldKeys = Object.keys(fields) as ForecastField[];
const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
type Series = { time?: unknown[] } & Record<string, unknown[] | undefined>;
type ForecastResponse = { daily?: Series; hourly?: Series };

function aggregate(series: unknown[] | undefined, indices: ReadonlyMap<string, number> | undefined, operation: 'max' | 'min' | 'mean' | 'sum') {
  if (!series || indices?.size !== 24) return null;
  const values = [...indices.values()].map((index) => finite(series[index])).filter((value) => value !== null);
  if (values.length !== 24) return null;
  if (operation === 'max') return Math.max(...values);
  if (operation === 'min') return Math.min(...values);
  const sum = values.reduce((total, value) => total + value, 0);
  return operation === 'sum' ? sum : sum / 24;
}

function daylightFromSun(date: string, point: Coordinates) {
  const { directions } = dailyAstronomy(date, point);
  const rise = directions.find((item) => item.label === '日の出');
  const set = directions.find((item) => item.label === '日の入り');
  return rise && set && set.time > rise.time ? (set.time - rise.time) / 1000 : null;
}

export async function fetchForecastDays(point: Coordinates, today: string, fetcher: typeof fetch, days: number, fallbackFetcher = fetcher) {
  const dailyFields = fieldKeys.map((key) => fields[key][0]);
  const hourlyFields = new Set([...skyFields, 'wind_gusts_10m', ...fieldKeys.map((key) => fields[key][1]).filter(Boolean)]);
  const params = new URLSearchParams({
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    timezone: TOKYO_TIME_ZONE,
    forecast_days: String(days),
    models: FORECAST_MODEL, daily: dailyFields.join(','), hourly: [...hourlyFields].join(','),
  });
  const get = () => fetcher(`https://api.open-meteo.com/v1/forecast?${params}`);
  let response = await get();
  if (response.status === 400) {
    const problem = await response.json().catch(() => null);
    if (typeof problem?.reason === 'string' && problem.reason.includes('relative_humidity_2m_mean')) {
      params.set('daily', dailyFields.filter((field) => field !== 'relative_humidity_2m_mean').join(','));
      response = await get();
    }
  }
  if (!response.ok) throw new Error('今日の予報を取得できませんでした。');
  const fetchedAt = Date.now(); // The Forecast API response has no model issue timestamp.
  const { daily, hourly }: ForecastResponse = await response.json();
  const tomorrow = addDays(today, 1);
  const end = addDays(today, days - 1);
  const indicesByDate = new Map<string, Map<string, number>>();
  const nightCloud: HourlyCloud[] = [];
  for (const [index, time] of (Array.isArray(hourly?.time) ? hourly.time : []).entries()) {
    if (typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00$/.test(time)) continue;
    const date = time.slice(0, 10);
    const indices = indicesByDate.get(date) ?? new Map<string, number>();
    indices.set(time.slice(11, 13), index);
    indicesByDate.set(date, indices);
    const cover = finite(hourly?.cloud_cover?.[index]);
    if (cover !== null && (date === today || date === tomorrow)) nightCloud.push({ time, cloudCover: cover });
  }
  const rows = new Map<string, Record<ForecastField, number | null>>();
  const missing = new Set<ForecastField>();
  for (const [index, date] of (Array.isArray(daily?.time) ? daily.time : []).entries()) {
    if (typeof date !== 'string' || date < today || date > end) continue;
    const row = Object.fromEntries(fieldKeys.map((key) => {
      const [dailyKey, hourlyKey, operation] = fields[key];
      return [key, finite(daily?.[dailyKey]?.[index]) ?? aggregate(hourly?.[hourlyKey], indicesByDate.get(date), operation)];
    })) as Record<ForecastField, number | null>;
    // Astronomical daylight can continue after the GSM run; it does not extend the forecast.
    if ([row.precipitation, row.high, row.low, row.weatherCode].every((value) => value === null)) continue;
    if (row.snowfallWater === null && row.snowfall !== null) row.snowfallWater = row.snowfall / .7;
    row.daylight ??= daylightFromSun(date, point);
    for (const key of fieldKeys) if (key !== 'daylight' && row[key] === null) missing.add(key);
    rows.set(date, row);
  }
  const hourlyValue = (field: NightField, time: string) => {
    const index = indicesByDate.get(time.slice(0, 10))?.get(time.slice(11, 13));
    return index === undefined ? null : finite(hourly?.[field]?.[index]);
  };
  const winds = new Map([...rows.keys()].map((date) => [date, summarizeNightWind(date, hourlyValue)]));
  const missingSky = skyFields.filter((field) => [...winds].some(([date, wind]) =>
    wind && skyHours(date, field).some((time) => hourlyValue(field, time) === null)));
  let supplements: ForecastResponse | undefined;
  if (missing.size || missingSky.length) {
    params.set('models', 'best_match');
    if (missing.size) params.set('daily', [...missing].map((key) => fields[key][0]).join(','));
    else params.delete('daily');
    if (missingSky.length) params.set('hourly', missingSky.join(','));
    else params.delete('hourly');
    try {
      const result = await fallbackFetcher(`https://api.open-meteo.com/v1/forecast?${params}`);
      if (result.ok) supplements = await result.json() as ForecastResponse;
    } catch { /* The available JMA fields remain useful without the supplements. */ }
  }
  const supplementIndices = new Map((supplements?.daily?.time ?? []).map((date, i) => [date, i]));
  const supplementHours = new Map((supplements?.hourly?.time ?? []).map((time, i) => [time, i]));
  const supplementValue = (field: NightField, time: string) => {
    const index = supplementHours.get(time);
    return index === undefined ? null : finite(supplements?.hourly?.[field]?.[index]);
  };
  const records: Record<string, CalendarForecast> = {};
  for (const [date, row] of rows) {
    const fallback: ForecastField[] = [];
    const i = supplementIndices.get(date);
    if (i !== undefined) for (const key of missing) {
      const value = finite(supplements?.daily?.[fields[key][0]]?.[i]);
      if (row[key] !== null || value === null) continue;
      row[key] = value;
      fallback.push(key);
    }
    if (row.precipitation === null) continue;
    const wind = winds.get(date);
    records[date] = { ...row, precipitation: row.precipitation, fallback, fetchedAt,
      high: row.high === null ? null : Math.round(row.high), low: row.low === null ? null : Math.round(row.low),
      cloudCover: aggregate(hourly?.cloud_cover, indicesByDate.get(date), 'mean'),
      nightCloud: date === today ? nightCloud : [],
      ...(wind ? { nightWeather: { wind, sky: summarizeNightSky(date, hourlyValue, supplementValue) } } : {}) };
  }
  return records;
}

export async function fetchTodayForecast(point: Coordinates, today: string, fetcher: typeof fetch): Promise<Forecast> {
  const { [today]: result } = await fetchForecastDays(point, today, fetcher, 1);
  if (!result || result.snowfallWater === null || result.sunshine === null || result.daylight === null) throw new Error('今日の予報データがそろっていません。');
  const { precipitation, snowfallWater, sunshine, daylight } = result;
  return { precipitation, snowfallWater, sunshine, daylight };
}

export function loadForecast(point: Coordinates, today: string, fetcher: typeof fetch) {
  const legacyKey = `forecast-window:${FORECAST_MODEL}:${gridKey(point)}:${today}`;
  const nightKey = `${legacyKey}:night`;
  const key = `${nightKey}:cloud`;
  if (globalThis.navigator?.onLine === false) {
    type Stored = { value: Record<string, CalendarForecast> };
    return readLocal<Stored>(key).then(async (current) => (current ?? await readLocal<Stored>(nightKey) ?? await readLocal<Stored>(legacyKey))?.value ?? {});
  }
  return cached(key, () => fetchForecastDays(point, today, fetcher, FORECAST_DAYS, (url) => fetchWithTimeout(url, {}, 8_000)), 3 * 3600_000);
}

export async function loadHourlyMonth(point: Coordinates, years: readonly number[], month: number, fetcher: typeof fetch, active = () => true) {
  const hours = new Map<string, HourlyWeather>();
  const lastAvailable = addDays(todayInTokyo(), -1);
  for (const year of years) {
    if (!active()) break;
    const startDate = addDays(dateKey(year, month, 1), -3);
    const lastDay = addDays(dateKey(year, month, daysInMonth(year, month)), 4);
    const endDate = lastDay > lastAvailable ? lastAvailable : lastDay;
    if (endDate < startDate) continue;
    const key = `hourly-month:${gridKey(point)}:${startDate}:${endDate}`;
    const records = globalThis.navigator?.onLine === false
      ? (await readLocal<{ value: HourlyWeather[] }>(key))?.value ?? []
      : await cached(key, () => fetchHourlyWeather(point, { startDate, endDate }, { fetcher }));
    for (const record of records) hours.set(record.time, record);
  }
  return hours;
}

export function forecastWeather(forecast: Forecast, threshold: number): ForecastWeather | null {
  const code = forecast.weatherCode;
  if (forecast.precipitation >= 1 && (forecast.snowfallWater !== null
    ? forecast.snowfallWater >= forecast.precipitation / 2
    : code != null && (code >= 71 && code <= 77 || code === 85 || code === 86))) return '雪';
  return classifyWeather(forecast.precipitation, sunshineRatio(forecast.sunshine, forecast.daylight), threshold)
    ?? (code != null && code >= 0 && code <= 3 ? code <= 1 ? '晴れ' : 'くもり' : null);
}

export function forecastWeatherFields(forecast: Forecast): ForecastField[] {
  if (forecast.precipitation >= 1) return ['precipitation', forecast.snowfallWater === null ? 'weatherCode' : 'snowfallWater'];
  return sunshineRatio(forecast.sunshine, forecast.daylight) === null ? ['precipitation', 'weatherCode'] : ['precipitation', 'sunshine', 'daylight'];
}
