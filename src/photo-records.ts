import { addDays, TOKYO_TIME_ZONE } from './dates.ts';
import { fetchWithTimeout } from './network.ts';
import type { Place } from './places.ts';
import { cached, readLocal, updateLocal } from './storage.ts';
import { FORECAST_MODEL } from './weather-data.ts';

const recordKey = 'photo-records-v1';
const ratings = ['', '◎', '○', '△'] as const;
export type PhotoRating = typeof ratings[number];
type ActualWeather = { code: number; high: number; low: number; rain: number; source: 'archive' | 'forecast' };
export type PhotoRecord = {
  place: Place; date: string; went: boolean; rating: PhotoRating; memo: string; updatedAt: number; weather?: ActualWeather;
};
type Records = Record<string, PhotoRecord>;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const photoPlaceKey = (place: Place) => `${place.latitude.toFixed(5)},${place.longitude.toFixed(5)}`;
const id = (place: Place, date: string) => `${photoPlaceKey(place)}:${date}`;
const changeEvent = new EventTarget();

export async function photoDates(place: Place): Promise<Set<string>> {
  const prefix = `${photoPlaceKey(place)}:`;
  return new Set(Object.keys(await readLocal<Records>(recordKey) ?? {}).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)));
}

export function onPhotoRecordsChanged(listener: () => void) { changeEvent.addEventListener('change', listener); }

export async function getPhotoRecord(place: Place, date: string) {
  return (await readLocal<Records>(recordKey))?.[id(place, date)];
}

async function changeRecords(change: (records: Records) => void) {
  await updateLocal<Records>(recordKey, (old) => {
    const records = { ...old };
    change(records);
    return records;
  });
  changeEvent.dispatchEvent(new Event('change'));
}

export async function savePhotoRecord(record: PhotoRecord) {
  const key = id(record.place, record.date);
  const hasEntry = record.went || record.rating || record.memo;
  await changeRecords((records) => {
    if (hasEntry) records[key] = record;
    else delete records[key];
  });
  return Boolean(hasEntry);
}

export async function attachActualWeather(record: PhotoRecord, weather: ActualWeather) {
  const key = id(record.place, record.date);
  await changeRecords((records) => {
    if (records[key]?.updatedAt === record.updatedAt) records[key] = { ...record, weather };
  });
}

export function actualWeather(place: Place, date: string, today: string) {
  const older = date <= addDays(today, -5);
  const source = older ? 'archive' : 'forecast';
  const key = `photo-weather:${older ? source : FORECAST_MODEL}:${id(place, date)}`;
  return cached<ActualWeather>(key, async () => {
    if (navigator.onLine === false || date >= today) throw new Error('過去天気がありません。');
    const params = new URLSearchParams({ latitude: String(place.latitude), longitude: String(place.longitude),
      timezone: TOKYO_TIME_ZONE, daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum' });
    if (older) {
      params.set('start_date', date);
      params.set('end_date', date);
    } else {
      params.set('models', FORECAST_MODEL);
      params.set('past_days', String(Math.round((Date.parse(today) - Date.parse(date)) / 86400_000)));
      params.set('forecast_days', '1');
    }
    const endpoint = older ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
    const response = await fetchWithTimeout(`${endpoint}?${params}`, {}, 15_000);
    if (!response.ok) throw new Error('過去天気を取得できませんでした。');
    const { daily } = await response.json();
    const i = daily?.time?.indexOf(date) ?? -1;
    const code = daily?.weather_code?.[i];
    const high = daily?.temperature_2m_max?.[i];
    const low = daily?.temperature_2m_min?.[i];
    const rain = daily?.precipitation_sum?.[i];
    if (![code, high, low, rain].every(finite)) throw new Error('過去天気が欠測です。');
    return { code, high, low, rain, source };
  }, older ? Infinity : 3 * 3600_000);
}

export function describeActualWeather(weather: ActualWeather) {
  const { code } = weather;
  const condition = code === 0 ? '晴れ' : code < 4 ? 'くもり' : code < 50 ? '霧' : (code >= 71 && code <= 77) || code === 85 || code === 86 ? '雪' : code >= 95 ? '雷雨' : '雨';
  return `${condition}・最高 ${weather.high}℃／最低 ${weather.low}℃・降水量 ${weather.rain}mm（${weather.source === 'archive' ? '過去の再解析' : '直近の保存予報値'}）`;
}

function isRecord(value: unknown): value is PhotoRecord {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<PhotoRecord>;
  const point = item.place;
  const weather = item.weather;
  const parsed = typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? new Date(`${item.date}T00:00:00Z`) : null;
  return Boolean(parsed && Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === item.date &&
    item.date! >= '2016-01-01' && item.date! <= '2099-12-31' && point && typeof point.name === 'string' &&
    point.name.length <= 512 && finite(point.latitude) && Math.abs(point.latitude) <= 90 && finite(point.longitude) &&
    Math.abs(point.longitude) <= 180 && typeof item.went === 'boolean' && ratings.includes(item.rating as PhotoRating) &&
    typeof item.memo === 'string' && item.memo.length <= 200 && finite(item.updatedAt) &&
    (weather === undefined || (weather && [weather.code, weather.high, weather.low, weather.rain].every(finite) &&
      Number.isInteger(weather.code) && weather.code >= 0 && weather.code <= 99 && weather.rain >= 0 &&
      (weather.source === 'archive' || weather.source === 'forecast'))));
}

export function parsePhotoBackup(text: string): PhotoRecord[] {
  const payload: unknown = JSON.parse(text);
  if (!payload || typeof payload !== 'object' || !('version' in payload) || payload.version !== 1 ||
    !('records' in payload) || !Array.isArray(payload.records) || payload.records.length > 20_000 || !payload.records.every(isRecord)) {
    throw new Error('記録ファイルの形式が正しくありません。');
  }
  return payload.records;
}

export async function importPhotoRecords(file: File) {
  if (file.size > 20_000_000) throw new Error('記録ファイルが大きすぎます。');
  const incoming = parsePhotoBackup(await file.text());
  let count = 0;
  await changeRecords((records) => {
    for (const record of incoming) {
      const key = id(record.place, record.date);
      if (records[key] && records[key].updatedAt >= record.updatedAt) continue;
      records[key] = record;
      count += 1;
    }
  });
  return count;
}

export async function exportPhotoRecords() {
  const records = Object.values(await readLocal<Records>(recordKey) ?? {});
  const href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, records }, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = 'tenki-yoho-photo-records.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}
