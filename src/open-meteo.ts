import { addDays, dateKey, daysInMonth, historyRange, TOKYO_TIME_ZONE } from './dates.ts';
import type { HistoryPeriod } from './dates.ts';

const endpoint = 'https://archive-api.open-meteo.com/v1/archive';
const dailyFields = {
  precipitation: 'precipitation_sum',
  snowfall: 'snowfall_sum',
  sunshine: 'sunshine_duration',
  daylight: 'daylight_duration',
  high: 'temperature_2m_max',
  low: 'temperature_2m_min',
  cloudCover: 'cloud_cover_mean',
  windSpeed: 'wind_speed_10m_max',
  humidity: 'relative_humidity_2m_mean',
} as const;
const hourlyFields = ['sunshine_duration', 'precipitation', 'cloud_cover'];
const dailyFallbacks = [
  [dailyFields.cloudCover, 'cloud_cover'],
  [dailyFields.humidity, 'relative_humidity_2m'],
] as const;

export type Coordinates = { latitude: number; longitude: number };
export type DateRange = { startDate: string; endDate: string };
type WeatherValues = Record<keyof typeof dailyFields, number | null>;
export type DailyWeather = WeatherValues & {
  date: string;
  sunrise: string | null;
  sunset: string | null;
};
export type HourlyWeather = {
  time: string;
  sunshine: number | null;
  precipitation: number | null;
  cloudCover: number | null;
};

type Series = Record<string, unknown> & { time: string[] };
type RequestOptions = { fetcher?: typeof fetch; signal?: AbortSignal };

class ArchiveError extends Error {
  status: number;
  reason: string;

  constructor(status: number, reason: string) {
    super(`気象データを取得できませんでした（HTTP ${status}）。${reason ? ` ${reason}` : ''}`);
    this.status = status;
    this.reason = reason;
  }
}

async function request(
  point: Coordinates, range: DateRange, resolution: 'daily' | 'hourly', fields: string[],
  { fetcher = fetch, signal }: RequestOptions,
) {
  const params = new URLSearchParams({
    latitude: String(point.latitude), longitude: String(point.longitude),
    start_date: range.startDate, end_date: range.endDate, timezone: TOKYO_TIME_ZONE,
    [resolution]: fields.join(','),
  });
  const response = await fetcher(`${endpoint}?${params}`, { signal });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ArchiveError(response.status, typeof payload?.reason === 'string' ? payload.reason : '');
  }
  const payload = await response.json();
  const series = payload?.[resolution];
  if (!Array.isArray(series?.time) || !series.time.every((value: unknown) => typeof value === 'string')) {
    throw new Error('気象データの日時を読み取れませんでした。');
  }
  return { series: series as Series, elevation: asNumber(payload.elevation) };
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readColumn(series: Series, key: string, index: number): unknown {
  const column = series[key];
  return Array.isArray(column) ? column[index] : null;
}

function numberAt(series: Series, key: string, index: number): number | null {
  return asNumber(readColumn(series, key, index));
}

function timeAt(series: Series, key: string, index: number): string | null {
  const time = readColumn(series, key, index);
  return typeof time === 'string' ? time : null;
}

export function* fiveYearChunks({ startDate, endDate }: DateRange): Generator<DateRange> {
  for (let start = startDate; start <= endDate;) {
    const [year, month, day] = start.split('-').map(Number);
    const anniversary = dateKey(year + 5, month, Math.min(day, daysInMonth(year + 5, month)));
    const end = addDays(anniversary, -1);
    yield { startDate: start, endDate: end < endDate ? end : endDate };
    start = anniversary;
  }
}

export async function fetchHourlyWeather(point: Coordinates, range: DateRange, options: RequestOptions = {}) {
  const records: HourlyWeather[] = [];
  for (const chunk of fiveYearChunks(range)) {
    const { series } = await request(point, chunk, 'hourly', hourlyFields, options);
    for (const [index, time] of series.time.entries()) {
      records.push({
        time,
        sunshine: numberAt(series, 'sunshine_duration', index),
        precipitation: numberAt(series, 'precipitation', index),
        cloudCover: numberAt(series, 'cloud_cover', index),
      });
    }
  }
  return records;
}

async function fetchDailySeries(point: Coordinates, range: DateRange, options: RequestOptions) {
  const fields = [...Object.values(dailyFields), 'sunrise', 'sunset'];
  for (;;) {
    try {
      return await request(point, range, 'daily', fields, options);
    } catch (error) {
      if (!(error instanceof ArchiveError) || error.status !== 400) throw error;
      const unsupported = dailyFallbacks.find(([field]) => fields.includes(field) && error.reason.includes(field));
      if (!unsupported) throw error;
      fields.splice(fields.indexOf(unsupported[0]), 1);
    }
  }
}

async function hourlyMeans(
  point: Coordinates, range: DateRange, fields: string[], options: RequestOptions,
) {
  const means = new Map<string, Record<string, number>>();
  for (const chunk of fiveYearChunks(range)) {
    const { series } = await request(point, chunk, 'hourly', fields, options);
    const byDate = new Map<string, number[]>();
    for (const [index, time] of series.time.entries()) {
      const date = time.slice(0, 10);
      const indices = byDate.get(date) ?? [];
      indices.push(index);
      byDate.set(date, indices);
    }
    for (const [date, indices] of byDate) {
      if (indices.length !== 24 || new Set(indices.map((index) => series.time[index])).size !== 24) continue;
      const values: Record<string, number> = {};
      for (const field of fields) {
        const hours = indices.map((index) => numberAt(series, field, index));
        if (hours.every((value) => value !== null)) {
          values[field] = hours.reduce((sum, value) => sum + value, 0) / hours.length;
        }
      }
      means.set(date, values);
    }
  }
  return means;
}

export async function fetchHistoricalWeather(
  point: Coordinates, period: HistoryPeriod, options: RequestOptions & { now?: Date } = {},
) {
  const range = historyRange(period, options.now);
  const { series, elevation } = await fetchDailySeries(point, range, options);
  const fallback = dailyFallbacks
    .filter(([field]) => !Array.isArray(series[field]))
    .map(([, field]) => field);
  const means = fallback.length ? await hourlyMeans(point, range, fallback, options) : undefined;
  const records: DailyWeather[] = series.time.map((date, index) => ({
    date,
    precipitation: numberAt(series, dailyFields.precipitation, index),
    snowfall: numberAt(series, dailyFields.snowfall, index),
    sunshine: numberAt(series, dailyFields.sunshine, index),
    daylight: numberAt(series, dailyFields.daylight, index),
    high: numberAt(series, dailyFields.high, index),
    low: numberAt(series, dailyFields.low, index),
    windSpeed: numberAt(series, dailyFields.windSpeed, index),
    cloudCover: numberAt(series, dailyFields.cloudCover, index) ?? means?.get(date)?.cloud_cover ?? null,
    humidity: numberAt(series, dailyFields.humidity, index) ?? means?.get(date)?.relative_humidity_2m ?? null,
    sunrise: timeAt(series, 'sunrise', index),
    sunset: timeAt(series, 'sunset', index),
  }));
  return { ...range, elevation, records };
}
