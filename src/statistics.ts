import { addDays, dateKey, daysInMonth } from './dates.ts';
import type { DailyWeather } from './open-meteo.ts';

export type Weather = '晴れ' | 'くもり' | '雨';
export type WeatherRating = '晴れやすい' | 'ふつう' | '崩れやすい';
export type YearRange = { firstYear: number; lastYear: number };
export type StatisticsOptions = { smoothing?: boolean; sunshineThreshold?: number };
export const DEFAULT_SUNSHINE_THRESHOLD = 0.4;
export const DAY_RATING_POINTS = 4;

export function sunshineRatio(sunshine: number | null, daylight: number | null): number | null {
  return sunshine !== null && daylight !== null && daylight > 0 ? sunshine / daylight : null;
}

export function classifyWeather(
  precipitation: number | null, ratio: number | null, threshold = DEFAULT_SUNSHINE_THRESHOLD,
): Weather | null {
  if (precipitation === null) return null;
  if (precipitation >= 1) return '雨';
  if (ratio === null) return null;
  return ratio >= threshold ? '晴れ' : 'くもり';
}

export function wilsonInterval(success: number, total: number, z = 1.645) {
  if (!Number.isInteger(total) || !Number.isInteger(success) || success < 0 || total < success) {
    throw new RangeError('成功数とサンプル数を確認してください。');
  }
  if (total === 0) return null;
  const rate = success / total;
  const correction = z ** 2 / total;
  const center = (rate + correction / 2) / (1 + correction);
  const radius = (z / (1 + correction)) * Math.sqrt((rate * (1 - rate) + correction / 4) / total);
  return {
    lower: success === 0 ? 0 : Math.max(0, center - radius),
    upper: success === total ? 1 : Math.min(1, center + radius),
  };
}

export function rateWeatherDay(dayRate: number | null, monthRate: number | null): WeatherRating | null {
  if (dayRate === null || monthRate === null) return null;
  const difference = (dayRate - monthRate) * 100;
  if (difference >= DAY_RATING_POINTS - 1e-10) return '晴れやすい';
  if (difference <= -DAY_RATING_POINTS + 1e-10) return '崩れやすい';
  return 'ふつう';
}

function mean(samples: DailyWeather[], metric: keyof Pick<DailyWeather, 'high' | 'low' | 'cloudCover' | 'windSpeed' | 'humidity'>) {
  let count = 0;
  let sum = 0;
  for (const sample of samples) {
    const value = sample[metric];
    if (value === null) continue;
    count += 1;
    sum += value;
  }
  return count ? sum / count : null;
}

function roundTemperature(value: number | null) {
  if (value === null) return null;
  return Math.round(value) || 0;
}

function summarize(samples: DailyWeather[], threshold: number) {
  let sampleCount = 0;
  let sunnyCount = 0;
  let rainCount = 0;
  let snowfallCount = 0;
  let snowfallSampleCount = 0;
  for (const sample of samples) {
    const weather = classifyWeather(sample.precipitation, sunshineRatio(sample.sunshine, sample.daylight), threshold);
    if (weather !== null) sampleCount += 1;
    if (weather === '晴れ') sunnyCount += 1;
    if (weather === '雨') rainCount += 1;
    if (sample.snowfall !== null) {
      snowfallSampleCount += 1;
      if (sample.snowfall >= 1) snowfallCount += 1;
    }
  }
  return {
    sampleCount,
    sunnyCount,
    rainCount,
    sunnyRate: sampleCount ? sunnyCount / sampleCount : null,
    rainRate: sampleCount ? rainCount / sampleCount : null,
    sunnyInterval: wilsonInterval(sunnyCount, sampleCount),
    snowfallSampleCount,
    snowfallRate: snowfallSampleCount ? snowfallCount / snowfallSampleCount : null,
    high: roundTemperature(mean(samples, 'high')),
    low: roundTemperature(mean(samples, 'low')),
    cloudCover: mean(samples, 'cloudCover'),
    windSpeed: mean(samples, 'windSpeed'),
    humidity: mean(samples, 'humidity'),
  };
}

export function sampleDateKeys(
  years: YearRange, month: number, day: number, smoothing = true,
): string[] {
  const dates: string[] = [];
  const padding = smoothing ? 3 : 0;
  for (let year = years.firstYear; year <= years.lastYear; year += 1) {
    if (day < 1 || day > daysInMonth(year, month)) continue;
    const center = dateKey(year, month, day);
    for (let offset = -padding; offset <= padding; offset += 1) {
      dates.push(addDays(center, offset));
    }
  }
  return dates;
}

function collectSamples(index: ReadonlyMap<string, DailyWeather>, dates: string[]): DailyWeather[] {
  const samples: DailyWeather[] = [];
  for (const date of dates) {
    const sample = index.get(date);
    if (sample !== undefined) samples.push(sample);
  }
  return samples;
}

export function indexDailyWeather(records: DailyWeather[]): ReadonlyMap<string, DailyWeather> {
  return new Map(records.map((record) => [record.date, record]));
}

function summarizeMonth(index: ReadonlyMap<string, DailyWeather>, years: YearRange, month: number, threshold: number) {
  const prefix = `-${String(month).padStart(2, '0')}-`;
  const samples = [...index.values()].filter(({ date }) => {
    const year = Number(date.slice(0, 4));
    return year >= years.firstYear && year <= years.lastYear && date.slice(4, 8) === prefix;
  });
  const totals = new Map<number, { sum: number; days: number }>();
  for (const { date, precipitation } of samples) {
    if (precipitation === null) continue;
    const year = Number(date.slice(0, 4));
    const total = totals.get(year) ?? { sum: 0, days: 0 };
    total.sum += precipitation;
    total.days += 1;
    totals.set(year, total);
  }
  const complete = [...totals].filter(([year, total]) => total.days === daysInMonth(year, month));
  const monthlyPrecipitation = complete.length ? complete.reduce((sum, [, total]) => sum + total.sum, 0) / complete.length : null;
  return { ...summarize(samples, threshold), monthlyPrecipitation };
}

export function monthlySummaries(
  index: ReadonlyMap<string, DailyWeather>, years: YearRange, threshold = DEFAULT_SUNSHINE_THRESHOLD,
) {
  return Array.from({ length: 12 }, (_, position) => ({
    month: position + 1,
    ...summarizeMonth(index, years, position + 1, threshold),
  }));
}

export function calendarMonth(
  index: ReadonlyMap<string, DailyWeather>, years: YearRange, displayYear: number, month: number,
  { smoothing = true, sunshineThreshold = DEFAULT_SUNSHINE_THRESHOLD }: StatisticsOptions = {},
) {
  const summary = summarizeMonth(index, years, month, sunshineThreshold);
  const days = Array.from({ length: daysInMonth(displayYear, month) }, (_, position) => {
    const day = position + 1;
    const dates = sampleDateKeys(years, month, day, smoothing);
    const weather = summarize(collectSamples(index, dates), sunshineThreshold);
    return { day, ...weather, rating: rateWeatherDay(weather.sunnyRate, summary.sunnyRate),
      rainRating: rateWeatherDay(summary.rainRate, weather.rainRate) };
  });
  const sunnyTop = days.filter((day) => day.rating === '晴れやすい')
    .sort((a, b) => (b.sunnyRate ?? 0) - (a.sunnyRate ?? 0) || a.day - b.day).slice(0, 3);
  const rainTop = days.filter((day) => day.rainRating === '崩れやすい')
    .sort((a, b) => (b.rainRate ?? 0) - (a.rainRate ?? 0) || a.day - b.day).slice(0, 3);
  return { days, summary, sunnyTop, rainTop };
}

export function compareSunshinePeriods(
  index: ReadonlyMap<string, DailyWeather>, lastYear: number, month: number, day: number,
  { smoothing = true, sunshineThreshold = DEFAULT_SUNSHINE_THRESHOLD }: StatisticsOptions = {},
) {
  const recentDates = sampleDateKeys({ firstYear: lastYear - 9, lastYear }, month, day, smoothing);
  const olderDates = sampleDateKeys({ firstYear: lastYear - 29, lastYear: lastYear - 10 }, month, day, smoothing);
  const recent = summarize(collectSamples(index, recentDates), sunshineThreshold);
  const older = summarize(collectSamples(index, olderDates), sunshineThreshold);
  const total = recent.sampleCount + older.sampleCount;
  const thirtyYearRate = total ? (recent.sunnyCount + older.sunnyCount) / total : null;
  let trend: '↑' | '↓' | null = null;
  const recent95 = wilsonInterval(recent.sunnyCount, recent.sampleCount, 1.959963984540054);
  const older95 = wilsonInterval(older.sunnyCount, older.sampleCount, 1.959963984540054);
  if (recent.sunnyRate !== null && older.sunnyRate !== null && recent95 && older95) {
    // Compare disjoint groups with the Newcombe/Wilson interval for a difference in proportions.
    // 10-year rate minus 30-year rate is the same difference scaled by the older sample weight.
    const difference = recent.sunnyRate - older.sunnyRate;
    const lower = difference - Math.hypot(
      recent.sunnyRate - recent95.lower, older95.upper - older.sunnyRate,
    );
    const upper = difference + Math.hypot(
      recent95.upper - recent.sunnyRate, older.sunnyRate - older95.lower,
    );
    if (lower > 0) trend = '↑';
    if (upper < 0) trend = '↓';
  }
  return { tenYearRate: recent.sunnyRate, thirtyYearRate, trend };
}
