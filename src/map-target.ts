import type { Map as LeafletMap } from 'leaflet';
import { bearingLabel, tokyoTime } from './astronomy.ts';
import { todayInTokyo } from './dates.ts';
import { statsForDates } from './forecast-overview.ts';
import type { ForecastIndex, WeatherIndex } from './forecast-overview.ts';
import { downloadCalendarEvent } from './icalendar.ts';
import { targetGeometry } from './map-alignment.ts';
import type { Alignment, AlignmentMessage, AlignmentQuery, Heights } from './map-alignment.ts';
import { fetchWithTimeout } from './network.ts';
import type { Coordinates } from './open-meteo.ts';
import type { Place } from './places.ts';
import { cached } from './storage.ts';
import { indexDailyWeather } from './statistics.ts';
import { element, forecastNote, modelFootnote, textStatus } from './ui.ts';
import { forecastWeather, forecastWeatherFields, loadArchive, loadForecast } from './weather-data.ts';

type Weather = { index: WeatherIndex; forecasts: ForecastIndex; lastYear: number };
export type MapWeather = { threshold: number; known?: Weather & { place: Coordinates } };
const position = (point: Coordinates): [number, number] => [point.latitude, point.longitude];
const key = ({ latitude, longitude }: Coordinates) => `${latitude.toFixed(6)},${longitude.toFixed(6)}`;
const bodyName = (body: Alignment['body']) => body === 'sun' ? '太陽' : '月';

function elevation(point: Coordinates) {
  return cached(`gsi-elevation:${key(point)}`, async () => {
    const params = new URLSearchParams({ lat: point.latitude.toFixed(6), lon: point.longitude.toFixed(6), outtype: 'JSON' });
    const response = await fetchWithTimeout(`https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php?${params}`, {}, 7000);
    if (!response.ok) throw new Error('標高を取得できませんでした。');
    const { elevation } = await response.json() as { elevation?: unknown };
    return typeof elevation === 'number' && Number.isFinite(elevation) ? elevation : null;
  }, 30 * 86400_000).catch(() => null);
}

async function weatherFor(place: Place, today: string, known?: MapWeather['known']): Promise<Weather> {
  const same = known && key(known.place) === key(place) ? known : undefined;
  const fetcher: typeof fetch = (resource, init) => fetchWithTimeout(resource, init ?? {}, 15_000);
  const [archive, forecasts] = await Promise.all([
    same?.index.size ? null : loadArchive(place, new Date(), fetcher).catch(() => null),
    same?.forecasts && Object.keys(same.forecasts).length ? same.forecasts : loadForecast(place, today, fetcher).catch(() => ({})),
  ]);
  return { forecasts, index: archive ? indexDailyWeather(archive.records) : same?.index ?? new Map(),
    lastYear: archive?.lastYear ?? same?.lastYear ?? Number(today.slice(0, 4)) - 1 };
}

export function mountMapTarget(map: LeafletMap, leaflet: typeof import('leaflet'),
  onAlignment: (result: Alignment, point: Place, height: number, weather: Weather, threshold: number) => void,
  onTargetChange: () => void) {
  const layer = leaflet.layerGroup().addTo(map);
  const card = element('map-target');
  const info = element('target-info');
  const notice = element('target-notice');
  const indicator = element<HTMLProgressElement>('alignment-progress');
  const heading = element('alignment-heading');
  const status = element('alignment-status');
  const list = element('alignment-results');
  const note = element('alignment-model-source');
  const search = element<HTMLButtonElement>('search-alignments');
  const stop = element<HTMLButtonElement>('stop-alignments');
  let origin: Place;
  let weatherSettings: MapWeather = { threshold: .4 };
  let target: Coordinates | undefined;
  let heights: Heights | undefined;
  let heightRequest = 0;
  let searchRequest = 0;
  let worker: Worker | undefined;
  let results: Alignment[] = [];
  let resultWeather: Weather | undefined;

  function halt(message = '') {
    searchRequest++;
    worker?.terminate();
    worker = undefined;
    stop.hidden = true;
    indicator.hidden = true;
    search.disabled = !heights;
    results = [];
    resultWeather = undefined;
    list.replaceChildren();
    note.hidden = true;
    heading.hidden = true;
    textStatus(status, message);
  }

  function clearTarget() {
    heightRequest++;
    target = heights = undefined;
    halt();
    layer.clearLayers();
    card.hidden = true;
    onTargetChange();
  }

  function renderGeometry() {
    if (!target) return;
    const value = targetGeometry(origin, target, heights);
    info.innerHTML = `<div><dt>距離</dt><dd>${value.distance.toFixed(1)} km</dd></div>
      <div><dt>方位</dt><dd>${value.distance < .001 ? '—' : bearingLabel(value.bearing)}</dd></div>
      ${heights && value.altitude !== null ? `<div><dt>撮影地点の標高</dt><dd>${heights.origin.toFixed(1)} m</dd></div>
      <div><dt>ねらう場所の標高</dt><dd>${heights.target.toFixed(1)} m</dd></div>
      <div><dt>標高差</dt><dd>${value.delta!.toFixed(1)} m</dd></div><div><dt>仰角</dt><dd>${value.altitude.toFixed(2)}°</dd></div>` : ''}`;
    search.disabled = value.altitude === null;
    return value;
  }

  function aim(point: Coordinates) {
    target = point;
    heights = undefined;
    const request = ++heightRequest;
    halt();
    onTargetChange();
    card.hidden = false;
    layer.clearLayers();
    leaflet.polyline([position(origin), position(point)], { className: 'aim-line-halo', color: '#fff', weight: 7, interactive: false }).addTo(layer);
    leaflet.polyline([position(origin), position(point)], { className: 'aim-line', color: '#683b93', weight: 4, interactive: false }).addTo(layer);
    leaflet.circleMarker(position(point), { className: 'aim-point', color: '#683b93', fillColor: '#fff', fillOpacity: 1,
      radius: 7, weight: 3, interactive: false }).bindTooltip('ねらう場所', {
      permanent: true, direction: 'bottom', offset: [0, 7], className: 'aim-label',
    }).addTo(layer);
    const geometry = renderGeometry();
    if (!geometry || geometry.distance < .001) {
      textStatus(notice, '撮影地点から少し離れた場所をねらってください。');
      return;
    }
    textStatus(notice, '標高を取得しています。');
    void Promise.all([elevation(origin), elevation(point)]).then(([first, second]) => {
      if (request !== heightRequest) return;
      if (first === null || second === null) {
        textStatus(notice, '標高を取得できなかったため、距離と方位を表示しています。');
        return;
      }
      heights = { origin: first, target: second };
      renderGeometry();
      textStatus(notice, '');
    });
  }

  function renderResults(entries: Alignment[], weather: Weather) {
    results = entries;
    resultWeather = weather;
    const stats = statsForDates([...new Set(entries.map(({ date }) => date))], weather.index,
      { firstYear: weather.lastYear - 9, lastYear: weather.lastYear }, { smoothing: false, sunshineThreshold: weatherSettings.threshold });
    list.innerHTML = entries.map((item, i) => {
      const rate = stats.get(item.date)?.sunnyRate;
      const forecast = weather.forecasts[item.date];
      const prediction = forecast && forecastWeather(forecast, weatherSettings.threshold);
      return `<li><button type="button" class="opportunity-row" data-alignment-open="${i}">
        <span>${item.date.replaceAll('-', '/')} ${tokyoTime(item.time)} JST</span>
        <strong>${bodyName(item.body)}・${item.motion}${item.illumination === null ? '' : `・輝面比 ${Math.round(item.illumination * 100)}%`}</strong>
        <small>過去10年の晴天率 ${rate == null ? '—' : Math.round(rate * 100) + '%'}${prediction && forecast
          ? ` · 予報 ${prediction}${forecastNote(forecast, ...forecastWeatherFields(forecast))}` : ''}</small></button>
        <button type="button" class="opportunity-add" data-alignment-export="${i}" aria-label="${item.date} ${bodyName(item.body)}が重なる時刻をカレンダーに追加">カレンダーに追加</button></li>`;
    }).join('');
    note.textContent = modelFootnote;
    note.hidden = !list.querySelector('.forecast-note');
    heading.textContent = `${origin.name}から重なる日時`;
    heading.hidden = false;
    textStatus(status, `${entries.length}件の候補（JST）`);
  }

  search.addEventListener('click', () => {
    if (!target || !heights) return;
    const geometry = targetGeometry(origin, target, heights);
    if (geometry.altitude === null) return;
    halt();
    const request = searchRequest;
    const today = todayInTokyo();
    const query: AlignmentQuery = { from: today, point: origin, elevation: heights.origin,
      bearing: geometry.bearing, altitude: geometry.altitude };
    try {
      const job = new Worker(new URL('./map-alignment.worker.ts', import.meta.url), { type: 'module' });
      worker = job;
      const weather = weatherFor(origin, today, weatherSettings.known);
      search.disabled = true;
      stop.hidden = false;
      indicator.hidden = false;
      indicator.value = 0;
      textStatus(status, '重なる日を探しています。');
      job.onmessage = async ({ data }: MessageEvent<AlignmentMessage>) => {
        if (request !== searchRequest) return;
        if ('progress' in data) { indicator.value = data.progress; return; }
        if ('error' in data) { halt('計算できませんでした。もう一度お試しください。'); return; }
        job.terminate();
        worker = undefined;
        indicator.hidden = true;
        if (!data.results.length) { halt('この1年では重なる日がなさそう'); return; }
        textStatus(status, '候補の日の晴天率と予報を確認しています。');
        const values = await weather;
        if (request !== searchRequest) return;
        stop.hidden = true;
        search.disabled = false;
        renderResults(data.results, values);
      };
      job.onerror = () => { if (request === searchRequest) halt('計算できませんでした。もう一度お試しください。'); };
      job.postMessage(query);
    } catch { halt('計算を始められませんでした。'); }
  });
  stop.addEventListener('click', () => halt('探索を中止しました。'));
  element('clear-map-target').addEventListener('click', () => {
    clearTarget();
    element('aim-map-center').focus();
  });
  element('aim-map-center').addEventListener('click', () => {
    const center = map.getCenter().wrap();
    aim({ latitude: center.lat, longitude: center.lng });
  });
  list.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    const { alignmentOpen, alignmentExport } = button?.dataset ?? {};
    const match = results[Number(alignmentOpen ?? alignmentExport)];
    if (!match || !target || !heights || !resultWeather) return;
    if (alignmentOpen !== undefined) {
      onAlignment(match, origin, heights.origin, resultWeather, weatherSettings.threshold);
      return;
    }
    const title = `${bodyName(match.body)}がねらう場所に重なる`;
    downloadCalendarEvent(`tenki-yoho-${match.date}-${match.body}.ics`, {
      uid: `alignment-${match.body}-${match.time}-${key(origin)}-${key(target)}@tenki-yoho`,
      title, location: origin.name, start: match.time - 15 * 60_000, end: match.time + 15 * 60_000,
      description: `${match.motion}・${bearingLabel(match.bearing)}・高度 ${match.altitude.toFixed(2)}°\nねらう場所 ${key(target)}`,
    });
  });

  return {
    aim, clearTarget,
    setOrigin(place: Place, settings: MapWeather) {
      origin = place;
      weatherSettings = settings;
      if (target) aim(target);
    },
  };
}
