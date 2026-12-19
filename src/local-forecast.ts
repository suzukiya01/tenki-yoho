import { addDays, TOKYO_TIME_ZONE } from './dates.ts';
import { fetchWithTimeout } from './network.ts';
import type { Place } from './places.ts';
import { cached } from './storage.ts';
import { FORECAST_DAYS, FORECAST_MODEL, gridKey } from './weather-data.ts';

const modelUrl = 'https://api.open-meteo.com/v1/forecast';
const ttl = 3 * 3600_000;
const quarter = 15 * 60_000;
const hourlyFields = ['cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'relative_humidity_2m',
  'temperature_2m', 'dew_point_2m', 'wind_speed_10m', 'weather_code'] as const;
type Field = typeof hourlyFields[number];
type HourValues = Record<Field, number | null>;
type Columns = { time?: string[] } & Record<string, (string | number | null)[] | undefined>;
type Hour = { time: string; values: HourValues; fallback: Field[] };
type DayRain = { value: number; fallback: boolean };
type PhotoForecast = { hours: Hour[]; previousRain: Record<string, DayRain>; elevation: number | null; gridElevation: number | null };
type ApiResponse = { hourly?: Columns; daily?: Columns; minutely_15?: Columns; elevation?: number };
const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const jstTime = (time: string) => Date.parse(`${time}+09:00`);

async function weatherRequest(place: Place, params: Record<string, string>): Promise<ApiResponse> {
  if (navigator.onLine === false) throw new Error('オフラインです。');
  const query = new URLSearchParams({ latitude: String(place.latitude), longitude: String(place.longitude),
    timezone: TOKYO_TIME_ZONE, models: FORECAST_MODEL, ...params });
  const response = await fetchWithTimeout(`${modelUrl}?${query}`, {}, 9000);
  if (!response.ok) throw new Error('局地予報を取得できませんでした。');
  return response.json();
}

function getGridElevation(place: Place) {
  return cached(`native-grid-elevation:${FORECAST_MODEL}:${gridKey(place)}`, async () =>
    num((await weatherRequest(place, { elevation: 'nan', forecast_hours: '1', hourly: 'temperature_2m' })).elevation),
  30 * 86400_000);
}

function dateValues(series: Columns | undefined, field: string) {
  const values = new Map<string, number>();
  series?.time?.forEach((date, index) => {
    const value = num(series[field]?.[index]);
    if (value !== null) values.set(date, value);
  });
  return values;
}

export function loadPhotoForecast(place: Place, today: string) {
  const key = `photo-hours:${FORECAST_MODEL}:${gridKey(place)}:${today}`;
  return cached<PhotoForecast>(key, async () => {
    const parameters = { forecast_days: String(FORECAST_DAYS), past_days: '1', wind_speed_unit: 'ms' };
    const jma = await weatherRequest(place, { ...parameters, hourly: hourlyFields.join(','), daily: 'precipitation_sum' });
    const hours = (jma.hourly?.time ?? []).flatMap((time, i): Hour[] => {
      const values = Object.fromEntries(hourlyFields.map((key) => [key, num(jma.hourly?.[key]?.[i])])) as HourValues;
      return hourlyFields.some((field) => values[field] !== null) ? [{ time, values, fallback: [] }] : [];
    });
    if (!hours.length) throw new Error('撮影用の予報値がありません。');
    const missing = hourlyFields.filter((field) => hours.some(({ values }) => values[field] === null));
    const knownDays = new Set(hours.map(({ time }) => time.slice(0, 10)));
    const rain = dateValues(jma.daily, 'precipitation_sum');
    const missingRain = [...knownDays].some((day) => !rain.has(day));
    const supplement = missing.length || missingRain ? weatherRequest(place, { ...parameters, models: 'best_match',
      ...(missing.length ? { hourly: missing.join(',') } : {}), ...(missingRain ? { daily: 'precipitation_sum' } : {}),
    }).catch(() => undefined) : Promise.resolve(undefined);
    const [best, gridElevation] = await Promise.all([supplement, getGridElevation(place).catch(() => null)]);
    const indices = new Map(best?.hourly?.time?.map((time, index) => [time, index]) ?? []);
    for (const row of hours) {
      const i = indices.get(row.time);
      if (i === undefined) continue;
      for (const field of missing) {
        const value = num(best?.hourly?.[field]?.[i]);
        if (row.values[field] !== null || value === null) continue;
        row.values[field] = value;
        row.fallback.push(field);
      }
    }
    const backupRain = dateValues(best?.daily, 'precipitation_sum');
    const previousRain: Record<string, DayRain> = {};
    for (const day of knownDays) {
      const value = rain.get(day) ?? backupRain.get(day);
      if (value !== undefined) previousRain[day] = { value, fallback: !rain.has(day) };
    }
    return { hours, previousRain, elevation: num(jma.elevation), gridElevation };
  }, ttl);
}

export function glowRating(low: number, mid: number, high: number) {
  const upper = Math.max(mid, high);
  if (upper < 10 || low >= 70) return '焼けにくい';
  return upper >= 30 && upper <= 70 && low <= 30 ? '焼けそう' : 'ふつう';
}

export function glowNear(hours: Hour[], event: number | undefined) {
  if (event === undefined) return null;
  const fields = ['cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high'] as const;
  const nearby = hours.filter(({ time, values }) => Math.abs(jstTime(time) - event) <= 3600_000 && fields.every((key) => values[key] !== null));
  if (nearby.length < 2) return null;
  const averages = fields.map((key) => nearby.reduce((sum, row) => sum + row.values[key]!, 0) / nearby.length);
  return { label: glowRating(averages[0], averages[1], averages[2]), fallback: nearby.some((row) => fields.some((key) => row.fallback.includes(key))) };
}

export function fogRating(samples: { humidity: number; temperature: number; dewPoint: number; wind: number }[], previousRain: number, morningSunny: boolean) {
  let score = 0;
  for (const { humidity, temperature, dewPoint, wind } of samples) {
    const gap = Math.max(0, temperature - dewPoint);
    if (humidity >= 95 && gap <= 1 && wind <= 2) { score = 2; break; }
    if (humidity >= 90 && gap <= 2 && wind <= 3) score = 1;
  }
  return ['出にくい', 'ややあり', '出やすい'][Math.min(2, score + Number(previousRain >= 1 && morningSunny))];
}

export function fogOnDay(data: PhotoForecast, date: string) {
  const fields = ['relative_humidity_2m', 'temperature_2m', 'dew_point_2m', 'wind_speed_10m'] as const;
  const onDate = data.hours.filter(({ time }) => time.startsWith(date));
  const group = (from: string, to: string) => onDate.filter(({ time }) => time.slice(11) >= from && time.slice(11) <= to);
  const early = group('03:00', '06:00').filter(({ values }) => fields.every((key) => values[key] !== null));
  if (!early.length) return null;
  const morning = group('06:00', '09:00').filter(({ values }) => values.weather_code !== null);
  const sunny = morning.length >= 2 && morning.filter(({ values }) => values.weather_code! <= 1).length * 2 > morning.length;
  const previousRain = data.previousRain[addDays(date, -1)];
  const samples = early.map(({ values }) => ({ humidity: values.relative_humidity_2m!, temperature: values.temperature_2m!,
    dewPoint: values.dew_point_2m!, wind: values.wind_speed_10m! }));
  const boost = (previousRain?.value ?? 0) >= 1 && sunny && fogRating(samples, 0, false) !== '出やすい';
  const kind = data.elevation === null || data.gridElevation === null ? '霧・雲海'
    : data.elevation - data.gridElevation >= 100 ? '雲海' : '霧';
  const fallback = early.some((row) => fields.some((key) => row.fallback.includes(key))) ||
    Boolean(boost && (previousRain?.fallback || morning.some((row) => row.fallback.includes('weather_code'))));
  return { kind, label: fogRating(samples, previousRain?.value ?? 0, sunny), fallback };
}

type RainPoint = { time: number; value: number; fallback: boolean };
function rainPoints(values: Columns | undefined, fallback: boolean): RainPoint[] {
  return [...dateValues(values, 'precipitation')].flatMap(([time, value]) =>
    Number.isFinite(jstTime(time)) ? [{ time: jstTime(time), value, fallback }] : []);
}

export function loadRainForecast(place: Place) {
  return cached(`rain-quarter-hour:${FORECAST_MODEL}:${gridKey(place)}`, async () => {
    const query = { minutely_15: 'precipitation', forecast_minutely_15: '9', past_minutely_15: '1' };
    const primary = await weatherRequest(place, query).catch(() => undefined);
    const points = rainPoints(primary?.minutely_15, false);
    if (points.length === 10) return points;
    const extra = await weatherRequest(place, { ...query, models: 'best_match' }).catch(() => undefined);
    const merged = new Map(rainPoints(extra?.minutely_15, true).map((point) => [point.time, point]));
    for (const point of points) merged.set(point.time, point);
    if (!merged.size) throw new Error('15分降水を取得できませんでした。');
    return [...merged.values()].sort((a, b) => a.time - b.time);
  }, quarter);
}

export function rainNotice(points: RainPoint[], now: number) {
  // Precipitation at the timestamp covers the preceding 15 minutes.
  const boundary = Math.ceil(now / quarter) * quarter;
  const current = points.find(({ time }) => time === boundary);
  if (!current) return null;
  const future = points.filter(({ time }) => time > boundary);
  if (current.value > 0) {
    const dry = future.find(({ value }) => value === 0);
    return dry ? { kind: 'end' as const, time: dry.time - quarter, fallback: current.fallback ||
      future.some((point) => point.time <= dry.time && point.fallback) } : null;
  }
  const end = now + 4 * quarter;
  const hour = future.filter(({ time }) => time - quarter < end);
  const wet = hour.find(({ value }) => value > 0);
  const predictedRain = hour.reduce((sum, point) => sum + point.value * Math.min(1, (end - point.time + quarter) / quarter), 0);
  if (!wet || predictedRain < .5) return null;
  return { kind: 'start' as const, minutes: Math.max(0, Math.ceil((wet.time - quarter - now) / 60_000)),
    fallback: hour.some(({ fallback }) => fallback) };
}
