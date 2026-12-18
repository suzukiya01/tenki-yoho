import { addDays } from './dates.ts';
import type { HistoryPeriod } from './dates.ts';
import type { Metric } from './calendar-view.ts';
import type { Place } from './places.ts';

export type SharedView = {
  place: Place;
  comparison?: Place;
  year: number;
  month: number;
  metric: Metric;
  period: HistoryPeriod;
  smoothing: boolean;
  threshold: number;
};

const metrics = new Set(['sunny', 'rain', 'temp', 'cloud', 'wind', 'humidity', 'snow']);
const periods = new Set([5, 10, 20, 30]);

function readPlace(params: URLSearchParams, suffix = ''): Place | undefined {
  const lat = params.get(`lat${suffix}`);
  const lon = params.get(`lon${suffix}`);
  const name = params.get(`name${suffix}`)?.trim().slice(0, 150);
  if (!lat?.trim() || !lon?.trim() || !name) return;
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return;
  return { latitude, longitude, name };
}

export function readSharedView(search: string): SharedView | undefined {
  const params = new URLSearchParams(search);
  const place = readPlace(params);
  const year = Number(params.get('year'));
  const month = Number(params.get('month'));
  const metric = params.get('tab') ?? '';
  const period = Number(params.get('period'));
  const smoothing = params.get('smooth');
  const thresholdText = params.get('threshold');
  const threshold = Number(thresholdText);
  if (!place || !Number.isInteger(year) || year < 2016 || year > 2099 || !Number.isInteger(month) || month < 1 || month > 12 || !metrics.has(metric) || !periods.has(period) || (smoothing !== '1' && smoothing !== '0') || !thresholdText?.trim() || !Number.isInteger(threshold) || threshold < 0 || threshold > 100) return;
  return { place, comparison: readPlace(params, '2'), year, month, metric: metric as Metric, period: period as HistoryPeriod, smoothing: smoothing === '1', threshold };
}

export function sharedLink(base: string, view: SharedView) {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  const setPlace = (place: Place, suffix = '') => {
    url.searchParams.set(`lat${suffix}`, String(place.latitude));
    url.searchParams.set(`lon${suffix}`, String(place.longitude));
    url.searchParams.set(`name${suffix}`, place.name);
  };
  setPlace(view.place);
  if (view.comparison) setPlace(view.comparison, '2');
  for (const [key, value] of Object.entries({ year: view.year, month: view.month, tab: view.metric, period: view.period, smooth: view.smoothing ? 1 : 0, threshold: view.threshold })) {
    url.searchParams.set(key, String(value));
  }
  return url.href;
}

export function googleCalendarLink(date: string, place: string, lines: string[], shareUrl: string) {
  const url = new URL('https://calendar.google.com/calendar/render');
  url.search = new URLSearchParams({
    action: 'TEMPLATE', text: `撮影候補：${place}`, dates: `${date.replaceAll('-', '')}/${addDays(date, 1).replaceAll('-', '')}`,
    details: [...lines, '', `共有リンク ${shareUrl}`].join('\n'), ctz: 'Asia/Tokyo',
  }).toString();
  return url.href;
}
