import { addDays, dateKey, daysInMonth, historyRange, todayInTokyo, TOKYO_TIME_ZONE } from './dates.ts';
import { fetchHistoricalWeather, fetchHourlyWeather } from './open-meteo.ts';
import type { Coordinates, HourlyWeather } from './open-meteo.ts';
import { classifyWeather, sunshineRatio } from './statistics.ts';
import type { Weather } from './statistics.ts';
import { cached, readLocal, writeLocal } from './storage.ts';
import { fetchWithTimeout } from './network.ts';

export type Forecast = {
  precipitation: number;
  snowfallWater: number;
  sunshine: number;
  daylight: number;
};
export type ForecastWeather = Weather | '雪';
export type HourlyCloud = { time: string; cloudCover: number };
export type CalendarForecast = Forecast & {
  high: number | null; low: number | null; precipitationProbability: number | null;
  windSpeed: number | null; humidity: number | null; nightCloud: HourlyCloud[];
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

export async function fetchForecastDays(point: Coordinates, today: string, fetcher: typeof fetch, days: number) {
  const dailyFields = 'precipitation_sum,snowfall_water_equivalent_sum,sunshine_duration,daylight_duration,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max';
  const params = new URLSearchParams({
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    timezone: TOKYO_TIME_ZONE,
    forecast_days: String(days),
    daily: `${dailyFields},relative_humidity_2m_mean`,
    hourly: 'cloud_cover,relative_humidity_2m',
  });
  const get = () => fetcher(`https://api.open-meteo.com/v1/forecast?${params}`);
  let response = await get();
  if (response.status === 400) {
    const problem = await response.json().catch(() => null);
    if (typeof problem?.reason === 'string' && problem.reason.includes('relative_humidity_2m_mean')) {
      params.set('daily', dailyFields);
      response = await get();
    }
  }
  if (!response.ok) throw new Error('今日の予報を取得できませんでした。');
  const { daily, hourly } = await response.json();
  const tomorrow = addDays(today, 1);
  const end = addDays(today, days - 1);
  const humidities = new Map<string, number[]>();
  const nightCloud: HourlyCloud[] = [];
  const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
  for (const [index, time] of (Array.isArray(hourly?.time) ? hourly.time : []).entries()) {
    if (typeof time !== 'string') continue;
    const date = time.slice(0, 10);
    const humidity = finite(hourly?.relative_humidity_2m?.[index]);
    const cover = finite(hourly?.cloud_cover?.[index]);
    if (humidity !== null) {
      const values = humidities.get(date) ?? [];
      values.push(humidity);
      humidities.set(date, values);
    }
    if (cover !== null && (date === today || date === tomorrow)) nightCloud.push({ time, cloudCover: cover });
  }
  const records: Record<string, CalendarForecast> = {};
  for (const [index, date] of (Array.isArray(daily?.time) ? daily.time : []).entries()) {
    if (typeof date !== 'string' || date < today || date > end) continue;
    const precipitation = daily?.precipitation_sum?.[index];
    const snowfallWater = daily?.snowfall_water_equivalent_sum?.[index];
    const sunshine = daily?.sunshine_duration?.[index];
    const daylight = daily?.daylight_duration?.[index];
    if (![precipitation, snowfallWater, sunshine, daylight].every(Number.isFinite)) continue;
    const high = daily?.temperature_2m_max?.[index];
    const low = daily?.temperature_2m_min?.[index];
    const hourlyHumidity = humidities.get(date);
    records[date] = { precipitation, snowfallWater, sunshine, daylight,
      high: Number.isFinite(high) ? Math.round(high) : null, low: Number.isFinite(low) ? Math.round(low) : null,
      precipitationProbability: finite(daily?.precipitation_probability_max?.[index]), windSpeed: finite(daily?.wind_speed_10m_max?.[index]),
      humidity: finite(daily?.relative_humidity_2m_mean?.[index]) ?? (hourlyHumidity?.length === 24 ? hourlyHumidity.reduce((sum, value) => sum + value, 0) / 24 : null),
      nightCloud: date === today ? nightCloud : [],
    };
  }
  return records;
}

export async function fetchTodayForecast(point: Coordinates, today: string, fetcher: typeof fetch): Promise<Forecast> {
  const { [today]: result } = await fetchForecastDays(point, today, fetcher, 1);
  if (!result) throw new Error('今日の予報データがそろっていません。');
  const { precipitation, snowfallWater, sunshine, daylight } = result;
  return { precipitation, snowfallWater, sunshine, daylight };
}

export function loadForecast(point: Coordinates, today: string, fetcher: typeof fetch) {
  const key = `${gridKey(point)}:${today}`;
  if (globalThis.navigator?.onLine === false) {
    return readLocal<{ value: Record<string, CalendarForecast> }>(`forecast-window-v2:${key}`).then(async (current) =>
      current?.value ?? (await readLocal<{ value: Record<string, CalendarForecast> }>(`forecast-window:${key}`))?.value ?? {});
  }
  return cached(`forecast-window-v2:${key}`, () => fetchForecastDays(point, today, fetcher, 15), 3 * 3600_000);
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
  if (forecast.precipitation >= 1 && forecast.snowfallWater >= forecast.precipitation / 2) return '雪';
  return classifyWeather(forecast.precipitation, sunshineRatio(forecast.sunshine, forecast.daylight), threshold);
}
