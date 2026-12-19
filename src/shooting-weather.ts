import { fetchWithTimeout } from './network.ts';
import { cached } from './storage.ts';
import { classifyWeather, sunshineRatio } from './statistics.ts';
import type { Weather } from './statistics.ts';
import { TOKYO_TIME_ZONE } from './dates.ts';
import type { Coordinates } from './open-meteo.ts';
import { gridKey } from './weather-data.ts';

type Series = Record<string, unknown[]>;
type Member = { sunshine: number; precipitation: number };
const ttl = 3 * 3600_000;
export const AIR_FORECAST_DAYS = 7;
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

function hoursByDate(hourly: Series) {
  const days = new Map<string, { index: number; hour: number }[]>();
  for (const [index, time] of (hourly.time ?? []).entries()) {
    if (typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(time)) continue;
    const date = time.slice(0, 10);
    const hours = days.get(date) ?? [];
    hours.push({ index, hour: Number(time.slice(11, 13)) });
    days.set(date, hours);
  }
  return days;
}

function samples(series: unknown[] = [], hours: { index: number }[]) {
  return hours.map(({ index }) => number(series[index])).filter((value) => value !== null);
}

export function summarizeAir(hourly: Series) {
  return Object.fromEntries([...hoursByDate(hourly)].flatMap(([date, hours]) => {
    const daylight = hours.filter(({ hour }) => hour >= 8 && hour < 18);
    const mean = (key: string) => {
      const values = samples(hourly[key], daylight);
      return values.length >= 6 ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };
    const aod = mean('aerosol_optical_depth');
    if (aod === null) return [];
    const dust = mean('dust');
    return [[date, { aod, dust, pm25: mean('pm2_5'), label: aod + 1e-12 < .1 ? 'すっきり' : aod + 1e-12 < .3 ? 'ややかすむ' : 'かすむ', dusty: dust !== null && dust >= 30 }]] as const;
  }));
}

export function summarizeEnsemble(hourly: Series) {
  const suffixes = Object.keys(hourly).flatMap((key) => {
    const match = /^sunshine_duration(_member\d+)?$/.exec(key);
    return match ? [match[1] ?? ''] : [];
  });
  return Object.fromEntries([...hoursByDate(hourly)].map(([date, hours]) => [
    date, hours.length === 24 && new Set(hours.map(({ hour }) => hour)).size === 24 ? suffixes.flatMap((suffix): Member[] => {
      const sun = samples(hourly[`sunshine_duration${suffix}`], hours);
      const rain = samples(hourly[`precipitation${suffix}`], hours);
      if (sun.length !== 24 || rain.length !== 24) return [];
      return [{ sunshine: sun.reduce((a, b) => a + b, 0), precipitation: rain.reduce((a, b) => a + b, 0) }];
    }) : [],
  ]));
}

export function forecastConfidence(members: Member[], weather: Weather, daylight: number, threshold: number) {
  if (members.length < 2 || (weather !== '雨' && daylight <= 0)) return null;
  const fraction = members.filter(({ sunshine, precipitation }) => classifyWeather(precipitation, sunshineRatio(sunshine, daylight), threshold) === weather).length / members.length;
  return { percent: Math.round(fraction * 100), label: fraction >= .8 ? '高い' : fraction >= .6 ? 'ふつう' : '揺れている' };
}

const cooldowns = new Map<string, number>();
function load<T>(service: string, point: Coordinates, today: string, url: string, params: Record<string, string>, parse: (series: Series) => T) {
  const key = `shooting:${service}:${gridKey(point)}:${today}`;
  return cached(key, async () => {
    if (navigator.onLine === false || (cooldowns.get(key) ?? 0) > Date.now()) throw new Error('現在は取得できません。');
    const query = new URLSearchParams({ latitude: String(point.latitude), longitude: String(point.longitude), timezone: TOKYO_TIME_ZONE, ...params });
    try {
      const response = await fetchWithTimeout(`${url}?${query}`, {}, 15_000);
      if (!response.ok) throw new Error('撮影の見込みを取得できませんでした。');
      const data = await response.json();
      if (!Array.isArray(data?.hourly?.time)) throw new Error('時間別のデータがありません。');
      return parse(data.hourly);
    } catch (error) {
      cooldowns.set(key, Date.now() + 60_000);
      throw error;
    }
  }, ttl);
}

export function loadAir(point: Coordinates, today: string) {
  return load('air', point, today, 'https://air-quality-api.open-meteo.com/v1/air-quality',
    { hourly: 'pm2_5,dust,aerosol_optical_depth', forecast_days: String(AIR_FORECAST_DAYS) }, summarizeAir);
}

export function loadEnsemble(point: Coordinates, today: string) {
  return load('ensemble', point, today, 'https://ensemble-api.open-meteo.com/v1/ensemble',
    { hourly: 'precipitation,sunshine_duration', forecast_days: '8', models: 'gfs025' }, summarizeEnsemble);
}
