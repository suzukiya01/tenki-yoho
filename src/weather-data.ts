import { dateKey, historyRange, todayInTokyo, TOKYO_TIME_ZONE } from './dates.ts';
import { fetchHistoricalWeather } from './open-meteo.ts';
import type { Coordinates } from './open-meteo.ts';
import { classifyWeather, sunshineRatio } from './statistics.ts';
import type { Weather } from './statistics.ts';
import { cached } from './storage.ts';

export type Forecast = {
  precipitation: number;
  snowfallWater: number;
  sunshine: number;
  daylight: number;
};
export type ForecastWeather = Weather | '雪';
export type Archive = Awaited<ReturnType<typeof fetchHistoricalWeather>>;

function gridKey(point: Coordinates) {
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
        const response = await fetch(resource, { ...init, signal: AbortSignal.timeout(45_000) });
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

export function loadArchive(point: Coordinates, now: Date, fetcher: typeof fetch) {
  // A single 30-year response serves every supported period and the two trend samples.
  const { firstYear, lastYear } = historyRange(30, now);
  const today = todayInTokyo(now);
  // Give the previous December and adjacent January dates time to appear in the archive.
  const version = today < dateKey(lastYear + 1, 1, 10) ? today : 'complete';
  return cached(`archive:${gridKey(point)}:${firstYear}-${lastYear}:${version}`,
    () => fetchHistoricalWeather(point, 30, { now, fetcher }));
}

export async function fetchTodayForecast(point: Coordinates, today: string, fetcher: typeof fetch): Promise<Forecast> {
  const params = new URLSearchParams({
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    timezone: TOKYO_TIME_ZONE,
    forecast_days: '1',
    daily: 'precipitation_sum,snowfall_water_equivalent_sum,sunshine_duration,daylight_duration',
  });
  const response = await fetcher(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (!response.ok) throw new Error('今日の予報を取得できませんでした。');
  const { daily } = await response.json();
  const index = Array.isArray(daily?.time) ? daily.time.indexOf(today) : -1;
  const precipitation = daily?.precipitation_sum?.[index];
  const snowfallWater = daily?.snowfall_water_equivalent_sum?.[index];
  const sunshine = daily?.sunshine_duration?.[index];
  const daylight = daily?.daylight_duration?.[index];
  if (![precipitation, snowfallWater, sunshine, daylight].every(Number.isFinite)) {
    throw new Error('今日の予報データがそろっていません。');
  }
  return { precipitation, snowfallWater, sunshine, daylight };
}

export function loadForecast(point: Coordinates, today: string, fetcher: typeof fetch) {
  return cached(`forecast:${gridKey(point)}:${today}`, () => fetchTodayForecast(point, today, fetcher), 3 * 3600_000);
}

export function forecastWeather(forecast: Forecast, threshold: number): ForecastWeather | null {
  if (forecast.precipitation >= 1 && forecast.snowfallWater >= forecast.precipitation / 2) return '雪';
  return classifyWeather(forecast.precipitation, sunshineRatio(forecast.sunshine, forecast.daylight), threshold);
}
