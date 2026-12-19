import type { Coordinates } from './open-meteo.ts';
import { cached, readLocal, writeLocal } from './storage.ts';

export type Place = Coordinates & { name: string };
export type SavedPlace = Place & { id: string };
export const TOKYO_STATION: Place = { name: '東京駅', latitude: 35.6812, longitude: 139.7671 };

async function get(url: string, params: Record<string, string>) {
  const address = new URL(url);
  for (const [key, value] of Object.entries(params)) address.searchParams.set(key, value);
  const response = await fetchWithTimeout(address, { referrerPolicy: 'strict-origin-when-cross-origin' }, 10_000);
  if (!response.ok) throw new Error('住所サービスに接続できませんでした。');
  return response;
}

function place(name: unknown, latitude: unknown, longitude: unknown): Place[] {
  if (typeof name !== 'string' || !name.trim()) return [];
  if (![latitude, longitude].every((value) => typeof value === 'number' || (typeof value === 'string' && value.trim()))) return [];
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return [];
  return [{ name, latitude: lat, longitude: lon }];
}

async function nominatim(query: string): Promise<Place[]> {
  const config = await fetchWithTimeout(`${import.meta.env.BASE_URL}geocoding.json`, {}, 10_000);
  if (!config.ok) throw new Error('住所検索の設定を読み込めませんでした。');
  const { nominatimSearchUrl } = await config.json();
  if (!nominatimSearchUrl) return [];
  const lookup = () => cached(`address:nominatim:${nominatimSearchUrl}:${query}`, async () => {
    const last = await readLocal<number>('address:nominatim:last-request');
    const wait = 1100 - (Date.now() - (last ?? 0));
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    await writeLocal('address:nominatim:last-request', Date.now());
    const response = await get(nominatimSearchUrl, { q: query, format: 'jsonv2', countrycodes: 'jp', limit: '5', 'accept-language': 'ja' });
    const records: { lat: string; lon: string; display_name: string }[] = await response.json();
    return records.flatMap((record) => place(record.display_name, record.lat, record.lon));
  }, 30 * 86400_000);
  return navigator.locks ? navigator.locks.request('tenki-yoho-nominatim', lookup) : lookup();
}

export function searchPlaces(query: string) {
  return cached(`address:gsi:${query}`, async () => {
    const response = await get('https://msearch.gsi.go.jp/address-search/AddressSearch', { q: query });
    const results: { geometry?: { coordinates?: unknown[] }; properties?: { title?: string } }[] = await response.json();
    return results.flatMap((record) => {
      const [longitude, latitude] = record.geometry?.coordinates ?? [];
      return place(record.properties?.title, latitude, longitude);
    }).slice(0, 5);
  }, 30 * 86400_000).then((results) => results.length ? results : nominatim(query));
}

let municipalities: Promise<Map<string, string>> | undefined;

function municipalityNames() {
  municipalities ??= (async () => {
    const response = await get('https://maps.gsi.go.jp/js/muni.js', {});
    const source = await response.text();
    const entries = new Map<string, string>();
    for (const [, code, prefecture, city] of source.matchAll(/MUNI_ARRAY\["(\d+)"\]\s*=\s*'\d+,([^,]+),\d+,([^']+)'/g)) {
      entries.set(code, prefecture + city.replace(/\s+/g, ''));
    }
    return entries;
  })().catch((error) => {
    municipalities = undefined;
    throw error;
  });
  return municipalities;
}

export function reverseMunicipality({ latitude, longitude }: Coordinates) {
  const lat = latitude.toFixed(5);
  const lon = longitude.toFixed(5);
  return cached(`address:reverse-gsi:${lat},${lon}`, async () => {
    const response = await get('https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress', { lat, lon });
    const { results } = await response.json();
    return typeof results?.muniCd === 'string' && /^\d{4,5}$/.test(results.muniCd)
      ? { muniCd: results.muniCd.padStart(5, '0') as string, town: typeof results.lv01Nm === 'string' ? results.lv01Nm as string : '' }
      : null;
  }, 30 * 86400_000);
}

export async function reverseAddress(point: Coordinates) {
  const results = await reverseMunicipality(point);
  if (!results) return null;
  const names = await municipalityNames().catch(() => undefined);
  const city = names?.get(String(Number(results.muniCd))) ?? '';
  return `${city}${results.town}` || null;
}

export function coordinateText({ latitude, longitude }: Coordinates) {
  return `緯度 ${latitude.toFixed(4)}、経度 ${longitude.toFixed(4)}`;
}

export function currentCoordinates(): Promise<Coordinates> {
  return new Promise((resolve, reject) => {
    if (!isSecureContext) {
      reject(new Error('現在地を使うにはHTTPSで開いてください。'));
      return;
    }
    if (!navigator.geolocation) {
      reject(new Error('この端末またはブラウザは現在地の取得に対応していません。'));
      return;
    }
    navigator.geolocation.getCurrentPosition(({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
      ({ code }) => reject(new Error({
        1: '現在地へのアクセスが拒否されました。ブラウザの位置情報の許可を確認してください。',
        2: '現在地を特定できませんでした。別の方法で地点を選べます。',
        3: '現在地の取得がタイムアウトしました。もう一度お試しください。',
      }[code] ?? '現在地を取得できませんでした。')), { timeout: 12_000, maximumAge: 60_000 });
  });
}
import { fetchWithTimeout } from './network.ts';
