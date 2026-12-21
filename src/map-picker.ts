import { MapPin, createElement } from 'lucide';
import type { LayerGroup, Map as LeafletMap, Marker } from 'leaflet';
import { bearingEndpoint, dailyAstronomy, tokyoTime } from './astronomy.ts';
import { addDays, todayInTokyo } from './dates.ts';
import type { Alignment } from './map-alignment.ts';
import { mountMapTarget } from './map-target.ts';
import type { MapWeather } from './map-target.ts';
import type { Coordinates } from './open-meteo.ts';
import { coordinateText, reverseAddress } from './places.ts';
import type { Place } from './places.ts';
import { sharedLink } from './share.ts';
import { element } from './ui.ts';
import 'leaflet/dist/leaflet.css';

const dialog = element<HTMLDialogElement>('map-dialog');
const confirm = element<HTMLButtonElement>('confirm-pin');
const canvas = element('map-canvas');
const toggle = element<HTMLInputElement>('map-show-directions');
let leaflet: typeof import('leaflet');
let map: LeafletMap | undefined;
let marker: Marker | undefined;
let candidate: Place | undefined;
let selection = 0;
let confirmPlace: ((place: Place) => void) | undefined;
let directionLayer: LayerGroup | undefined;
let selectedDate = '';
let observerElevation = 0;
let directionPoint: Coordinates | undefined;
let targetControls: ReturnType<typeof mountMapTarget>;
let weather: MapWeather = { threshold: .4 };
let alignment: Alignment | undefined;
let lastDirections: { key: string; events: ReturnType<typeof dailyAstronomy>['directions'] } | undefined;
let ignoreClickUntil = 0;
const sunColor = '#b74b08';
const moonColor = '#4d647e';

function drawDirections(point: Coordinates) {
  if (!map) return;
  directionPoint = point;
  directionLayer ??= leaflet.layerGroup().addTo(map);
  directionLayer.clearLayers();
  const legend = element('map-directions');
  const [year, month, day] = selectedDate.split('-').map(Number);
  const date = element<HTMLTimeElement>('map-date');
  date.dateTime = selectedDate;
  date.textContent = `${year}年${month}月${day}日`;
  legend.hidden = !toggle.checked;
  if (!toggle.checked) return;
  const key = `${selectedDate}:${point.latitude}:${point.longitude}:${observerElevation}`;
  if (lastDirections?.key !== key) lastDirections = { key, events: dailyAstronomy(selectedDate, point, observerElevation).directions };
  const events = lastDirections.events.map((entry) => ({ ...entry,
    color: entry.label.startsWith('日') ? sunColor : moonColor, sets: entry.label.endsWith('入り'), selected: false }));
  const aligned = alignment && { label: `${alignment.body === 'sun' ? '太陽' : '月'}（重なり）`, time: alignment.time, bearing: alignment.bearing,
    color: alignment.body === 'sun' ? sunColor : moonColor, sets: alignment.motion === '沈む', selected: true };
  legend.innerHTML = `<ul aria-label="日の出入りと月の出入り">${['日の出', '日の入り', '月の出', '月の入り'].map((label) => {
    const event = events.find((item) => item.label === label);
    return `<li>${event ? `<i${event.sets ? ' class="sets"' : ''} style="--direction-color:${event.color}"></i>` : ''}${label} ${event ? `${Math.round(event.bearing) % 360}°・${tokyoTime(event.time)}` : '—'}</li>`;
  }).join('')}</ul>${aligned ? `<p class="map-alignment-line">${aligned.label} ${tokyoTime(aligned.time)} ${Math.round(aligned.bearing) % 360}°</p>` : ''}`;
  const origin: [number, number] = [point.latitude, point.longitude];
  const size = map.getSize();
  const center = map.latLngToContainerPoint(origin);
  if (center.x < 0 || center.x > size.x || center.y < 0 || center.y > size.y) return;
  const radius = Math.min(size.x, size.y) * .42;
  const length = map.distance(origin, map.containerPointToLatLng([center.x + radius, center.y])) / 1000;
  const labels: { endpoint: [number, number]; x: number; y: number; text: string; color: string }[] = [];
  for (const event of aligned ? [...events, aligned] : events) {
    const endpoint = bearingEndpoint(point, event.bearing, length * (event.selected ? 1.15 : 1));
    const dashArray = event.sets ? '7 6' : undefined;
    leaflet.polyline([origin, endpoint], { color: '#ffffff', weight: 7, opacity: .9, interactive: false, dashArray }).addTo(directionLayer);
    leaflet.polyline([origin, endpoint], { color: event.color, weight: event.selected ? 5 : 3, opacity: 1, interactive: false,
      dashArray, className: event.selected ? 'alignment-bearing' : event.sets ? 'daily-bearing sets' : 'daily-bearing rises' }).addTo(directionLayer);
    leaflet.circleMarker(endpoint, { radius: 4, color: event.color, fillOpacity: 1, interactive: false }).addTo(directionLayer);
    const { x, y } = map.latLngToContainerPoint(endpoint);
    labels.push({ endpoint, x, y, text: `${event.label} ${tokyoTime(event.time)} ${Math.round(event.bearing) % 360}°`, color: event.color });
  }
  labels.sort((a, b) => a.y - b.y);
  const placed: { x: number; y: number }[] = [];
  for (const { endpoint, x, y, text, color } of labels) {
    const halfWidth = text.includes('重なり') ? 76 : 63;
    const labelX = Math.min(size.x - halfWidth, Math.max(halfWidth, x));
    const top = labelX - halfWidth < 58 ? 112 : 15;
    const bottom = size.y - 26;
    let labelY = Math.min(bottom, Math.max(top, y - 13));
    while (placed.some((item) => Math.abs(item.x - labelX) < 95 && Math.abs(item.y - labelY) < 23)) labelY += 23;
    if (labelY > bottom) {
      labelY = Math.min(bottom, Math.max(top, y - 13)) - 23;
      while (labelY > top && placed.some((item) => Math.abs(item.x - labelX) < 95 && Math.abs(item.y - labelY) < 23)) labelY -= 23;
    }
    labelY = Math.max(top, labelY);
    placed.push({ x: labelX, y: labelY });
    const caption = document.createElement('span');
    caption.textContent = text;
    caption.style.setProperty('--direction-color', color);
    leaflet.tooltip({ permanent: true, direction: 'center', offset: [labelX - x, labelY - y], className: 'direction-label', opacity: 1, interactive: false })
      .setLatLng(endpoint).setContent(caption).addTo(directionLayer);
  }
}

function placeMarker(point: Coordinates) {
  const latlng: [number, number] = [point.latitude, point.longitude];
  if (marker) marker.setLatLng(latlng);
  else {
    const icon = leaflet.divIcon({
      html: createElement(MapPin, { 'aria-hidden': 'true' }).outerHTML,
      className: 'pin-icon', iconSize: [28, 32], iconAnchor: [14, 30],
    });
    marker = leaflet.marker(latlng, { icon, interactive: false, keyboard: false }).addTo(map!);
  }
}

async function pin(point: Coordinates) {
  const request = ++selection;
  observerElevation = 0;
  alignment = undefined;
  directionPoint = point;
  map?.panTo([point.latitude, point.longitude], { animate: false });
  drawDirections(point);
  const coordinates = coordinateText(point);
  candidate = { ...point, name: coordinates };
  targetControls.setOrigin(candidate, weather);
  element('pin-coordinates').textContent = coordinates;
  element('pin-address').textContent = '住所を確認しています。';
  confirm.disabled = true;
  placeMarker(point);
  try {
    const address = await reverseAddress(point);
    if (request !== selection || !candidate) return;
    element('pin-address').textContent = address ?? 'この位置の住所が見つかりませんでした。';
    if (address) candidate.name = address;
  } catch {
    if (request === selection) element('pin-address').textContent = '住所を取得できませんでした。座標で表示できます。';
  } finally {
    if (request === selection) confirm.disabled = false;
  }
}

export async function openMapPicker(place: Place, onConfirm?: (place: Place) => void, date = todayInTokyo(), elevation = 0,
  settings: MapWeather = { threshold: .4 }) {
  leaflet ??= await import('leaflet');
  if (dialog.open) {
    element<HTMLDialogElement>('day-dialog').close();
    return;
  }
  confirmPlace = onConfirm;
  weather = settings;
  candidate = undefined;
  alignment = undefined;
  toggle.checked = true;
  selectedDate = date;
  observerElevation = elevation;
  element('map-title').textContent = onConfirm ? '地図で地点を選ぶ' : '太陽と月の方角';
  element('map-canvas').setAttribute('aria-label', onConfirm ? '地点選択の地図' : '太陽と月の方角の地図');
  element('map-selection').hidden = !onConfirm;
  confirm.disabled = true;
  element('pin-coordinates').textContent = '';
  element('pin-address').textContent = '地図をタップしてピンを置いてください。';
  dialog.showModal();
  if (!map) {
    map = leaflet.map('map-canvas', { minZoom: 5, maxZoom: 18, attributionControl: false, zoomControl: false,
      fadeAnimation: false, zoomAnimation: !matchMedia('(prefers-reduced-motion: reduce)').matches });
    leaflet.control.zoom({ zoomInTitle: '拡大', zoomOutTitle: '縮小' }).addTo(map);
    leaflet.control.attribution({ prefix: false }).addTo(map);
    leaflet.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a>',
    }).addTo(map);
    targetControls = mountMapTarget(map, leaflet, async (match, point, height, data, threshold) => {
      alignment = match;
      selectedDate = match.date;
      toggle.checked = true;
      drawDirections(point);
      const { openDayDetail } = await import('./day-detail.ts');
      if (!dialog.open || alignment !== match) return;
      element<HTMLDialogElement>('day-dialog').close();
      const [year, month] = match.date.split('-').map(Number);
      openDayDetail({ date: match.date, place: point, elevation: height, index: data.index, forecasts: data.forecasts,
        forecast: data.forecasts[match.date], years: { firstYear: data.lastYear - 9, lastYear: data.lastYear },
        smoothing: false, sunshineThreshold: threshold, useRainRating: false,
        shareUrl: sharedLink(location.href, { place: point, year, month, metric: 'sunny', period: 10, smoothing: false, threshold: Math.round(threshold * 100) }) });
    }, () => { if (alignment) { alignment = undefined; redraw(); } });
    map.on('click', ({ latlng }) => {
      if (confirmPlace && performance.now() > ignoreClickUntil) void pin(coordinates(latlng.wrap()));
    });
    map.on('contextmenu', ({ latlng }) => {
      if (performance.now() > ignoreClickUntil) targetControls.aim(coordinates(latlng.wrap()));
    });
    map.on('moveend resize', redraw);
    mountLongPress(map);
  }
  ignoreClickUntil = 0;
  targetControls.clearTarget();
  targetControls.setOrigin(place, weather);
  placeMarker(place);
  directionPoint = place;
  map.setView([place.latitude, place.longitude], 13);
  map.invalidateSize();
  drawDirections(place);
  requestAnimationFrame(() => map?.invalidateSize());
}

const coordinates = (point: { lat: number; lng: number }) => ({ latitude: point.lat, longitude: point.lng });
function redraw() {
  if (dialog.open && directionPoint) drawDirections(directionPoint);
}

function mountLongPress(instance: LeafletMap) {
  let press: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout>; fired: boolean } | undefined;
  const cancel = () => {
    if (!press) return;
    clearTimeout(press.timer);
    if (press.fired) ignoreClickUntil = performance.now() + 600;
    press = undefined;
  };
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || (event.target as Element).closest('.leaflet-control')) return;
    if (press || !event.isPrimary) { cancel(); return; }
    const { pointerId, clientX, clientY } = event;
    const timer = setTimeout(() => {
      if (!dialog.open || !press) return;
      press.fired = true;
      ignoreClickUntil = Infinity;
      targetControls.aim(coordinates(instance.mouseEventToLatLng(event).wrap()));
    }, 550);
    press = { id: pointerId, x: clientX, y: clientY, timer, fired: false };
  });
  canvas.addEventListener('pointermove', (event) => {
    if (press?.id === event.pointerId && !press.fired && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancel();
  });
  canvas.addEventListener('pointerup', cancel);
  canvas.addEventListener('pointercancel', cancel);
  dialog.addEventListener('close', cancel);
}

for (const [id, offset] of [['map-prev-day', -1], ['map-next-day', 1]] as const) {
  element(id).addEventListener('click', () => {
    selectedDate = addDays(selectedDate, offset);
    alignment = undefined;
    redraw();
  });
}
toggle.addEventListener('change', redraw);
element('center-pin').addEventListener('click', () => {
  if (!map) return;
  void pin(coordinates(map.getCenter().wrap()));
});
element('close-map').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
});
dialog.addEventListener('close', () => { if (!dialog.open) { selection += 1; targetControls?.clearTarget(); } });
confirm.addEventListener('click', () => {
  if (!candidate || !confirmPlace) return;
  dialog.close();
  confirmPlace(candidate);
});
