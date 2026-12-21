import { moonIllumination, moonlessPeriods } from './astronomy.ts';
import { addDays } from './dates.ts';
import type { Coordinates } from './open-meteo.ts';
import { windInMetersPerSecond } from './wind.ts';

export const skyFields = ['cloud_cover', 'precipitation'] as const;
type SkyField = typeof skyFields[number];
export type NightField = SkyField | 'wind_speed_10m' | 'wind_gusts_10m';
type HourlyValue<F> = (field: F, time: string) => number | null;
type WindLevel = '弱い' | 'やや強い' | '強い';
export type NightWind = { level: WindLevel; average: number; gust: number | null; gustComplete: boolean };
type NightSky = { cloud: number; dry: boolean; fallback: boolean };
export type NightWeather = { wind: NightWind; sky: NightSky | null };

function hourTimes(date: string, start: number, count: number) {
  const tomorrow = addDays(date, 1);
  return Array.from({ length: count }, (_, index) => {
    const hour = start + index;
    return `${hour < 24 ? date : tomorrow}T${String(hour % 24).padStart(2, '0')}:00`;
  });
}

// Precipitation and gusts describe the hour ending at the timestamp.
export function skyHours(date: string, field: SkyField) {
  return hourTimes(date, field === 'cloud_cover' ? 20 : 21, 7);
}

function average(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function windLevel(average: number, gust: number | null): WindLevel {
  if (average >= 6 || (gust !== null && gust >= 10)) return '強い';
  return average >= 3 ? 'やや強い' : '弱い';
}

export function summarizeNightWind(date: string, value: HourlyValue<NightField>): NightWind | null {
  const speeds = hourTimes(date, 18, 12).map((time) => value('wind_speed_10m', time)).filter((speed) => speed !== null);
  if (speeds.length !== 12) return null;
  const gusts = hourTimes(date, 19, 12).map((time) => value('wind_gusts_10m', time)).filter((speed) => speed !== null);
  // Drop floating-point noise at the rating boundaries, keeping display rounding separate.
  const mean = Number(windInMetersPerSecond(average(speeds)).toFixed(9));
  const gust = gusts.length ? windInMetersPerSecond(Math.max(...gusts)) : null;
  return { level: windLevel(mean, gust), average: mean, gust, gustComplete: gusts.length === 12 };
}

export function summarizeNightSky(date: string, primary: HourlyValue<SkyField>, supplement: HourlyValue<SkyField>): NightSky | null {
  let fallback = false;
  const values = (field: SkyField) => skyHours(date, field).map((time) => {
    const original = primary(field, time);
    if (original !== null) return original;
    const replacement = supplement(field, time);
    if (replacement !== null) fallback = true;
    return replacement;
  }).filter((value) => value !== null);
  const clouds = values('cloud_cover');
  const rain = values('precipitation');
  return clouds.length === 7 && rain.length === 7
    ? { cloud: average(clouds), dry: rain.every((value) => value === 0), fallback }
    : null;
}

type MoonConditions = { downFraction: number; illuminatedFraction: number };

export function moonDuringSkyHours(date: string, point: Coordinates, elevation: number): MoonConditions {
  const start = Date.parse(`${date}T20:00:00+09:00`);
  const end = Date.parse(`${addDays(date, 1)}T03:00:00+09:00`);
  const moonless = moonlessPeriods({ start, end }, point, elevation);
  return {
    downFraction: moonless.reduce((total, period) => total + period.end - period.start, 0) / (end - start),
    illuminatedFraction: moonIllumination((start + end) / 2),
  };
}

export function nextSkyChances(nights: Record<string, NightWeather>, moonConditions: (date: string) => MoonConditions) {
  let through: string | undefined;
  const candidates = Object.entries(nights).sort(([a], [b]) => a.localeCompare(b)).flatMap(([date, { wind, sky }]) => {
    if (!sky) return [];
    through = date;
    if (sky.cloud > 30 || !sky.dry || wind.level === '強い') return [];
    const { downFraction, illuminatedFraction } = moonConditions(date);
    if (downFraction <= .5 && illuminatedFraction > .3) return [];
    return [{ date, wind, cloud: sky.cloud, fallback: sky.fallback, moonlight: illuminatedFraction * (1 - downFraction) }];
  });
  candidates.sort((a, b) => a.cloud - b.cloud || a.moonlight - b.moonlight || a.date.localeCompare(b.date));
  return { through, candidates: candidates.slice(0, 2) };
}
