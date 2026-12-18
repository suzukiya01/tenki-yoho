import { MapPin, createElement } from 'lucide';
import type { LayerGroup, Map as LeafletMap, Marker } from 'leaflet';
import { bearingEndpoint, dailyAstronomy, tokyoTime } from './astronomy.ts';
import { todayInTokyo } from './dates.ts';
import type { Coordinates } from './open-meteo.ts';
import { coordinateText, reverseAddress } from './places.ts';
import type { Place } from './places.ts';
import { element } from './ui.ts';
import 'leaflet/dist/leaflet.css';

const dialog = element<HTMLDialogElement>('map-dialog');
const confirm = element<HTMLButtonElement>('confirm-pin');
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

function drawDirections(point: Coordinates) {
  if (!map) return;
  directionPoint = point;
  directionLayer ??= leaflet.layerGroup().addTo(map);
  directionLayer.clearLayers();
  const events = dailyAstronomy(selectedDate, point, observerElevation).directions;
  const legend = element('map-directions');
  const [year, month, day] = selectedDate.split('-').map(Number);
  legend.innerHTML = `<h3>${year}年${month}月${day}日の方角</h3><ul>${['日の出', '日の入り', '月の出', '月の入り'].map((label) => {
    const event = events.find((item) => item.label === label);
    return `<li>${event ? `<i style="--direction-color:${event.color}"></i>` : ''}${label} ${event ? `${Math.round(event.bearing) % 360}°・${tokyoTime(event.time)}` : '—'}</li>`;
  }).join('')}</ul>`;
  const origin: [number, number] = [point.latitude, point.longitude];
  for (const event of events) {
    const length = Math.max(0.2, Math.min(32, 1.8 * 2 ** (13 - map.getZoom())));
    const endpoint = bearingEndpoint(point, event.bearing, length);
    leaflet.polyline([origin, endpoint], { color: event.color, weight: 4, interactive: false, dashArray: event.label.includes('月') ? '7 6' : undefined }).addTo(directionLayer);
    leaflet.circleMarker(endpoint, { radius: 4, color: event.color, fillOpacity: 1, interactive: false }).addTo(directionLayer);
  }
  leaflet.circleMarker(origin, { radius: 4, color: '#1e2a44', fillOpacity: 1, interactive: false }).addTo(directionLayer);
}

async function pin(point: Coordinates) {
  const request = ++selection;
  observerElevation = 0;
  drawDirections(point);
  const coordinates = coordinateText(point);
  candidate = { ...point, name: coordinates };
  element('pin-coordinates').textContent = coordinates;
  element('pin-address').textContent = '住所を確認しています。';
  confirm.disabled = true;
  const latlng: [number, number] = [point.latitude, point.longitude];
  if (marker) marker.setLatLng(latlng);
  else {
    const icon = leaflet.divIcon({
      html: createElement(MapPin, { 'aria-hidden': 'true' }).outerHTML,
      className: 'pin-icon', iconSize: [28, 32], iconAnchor: [14, 30],
    });
    marker = leaflet.marker(latlng, { icon, interactive: false, keyboard: false }).addTo(map!);
  }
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

export async function openMapPicker(place: Place, onConfirm?: (place: Place) => void, date = todayInTokyo(), elevation = 0) {
  leaflet ??= await import('leaflet');
  confirmPlace = onConfirm;
  if (dialog.open) return;
  candidate = undefined;
  selectedDate = date;
  observerElevation = elevation;
  element('map-title').textContent = onConfirm ? '地図で地点を選ぶ' : '太陽と月の方角';
  element('map-canvas').setAttribute('aria-label', onConfirm ? '地点選択の地図' : '太陽と月の方角の地図');
  element('center-pin').parentElement!.parentElement!.hidden = !onConfirm;
  confirm.disabled = true;
  element('pin-coordinates').textContent = '';
  element('pin-address').textContent = '地図をタップしてピンを置いてください。';
  dialog.showModal();
  if (!map) {
    map = leaflet.map('map-canvas', { minZoom: 5, maxZoom: 18, attributionControl: false, zoomControl: false, fadeAnimation: false });
    leaflet.control.zoom({ zoomInTitle: '拡大', zoomOutTitle: '縮小' }).addTo(map);
    leaflet.control.attribution({ prefix: false }).addTo(map);
    leaflet.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a>',
    }).addTo(map);
    map.on('click', ({ latlng }) => { if (confirmPlace) void pin({ latitude: latlng.lat, longitude: latlng.lng }); });
    map.on('zoomend', () => { if (directionPoint) drawDirections(directionPoint); });
  }
  marker?.remove();
  marker = undefined;
  directionPoint = place;
  map.setView([place.latitude, place.longitude], 13);
  map.invalidateSize();
  drawDirections(place);
  requestAnimationFrame(() => map?.invalidateSize());
}

element('center-pin').addEventListener('click', () => {
  if (!map) return;
  const point = map.getCenter();
  void pin({ latitude: point.lat, longitude: point.lng });
});
element('close-map').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
});
dialog.addEventListener('close', () => { selection += 1; });
confirm.addEventListener('click', () => {
  if (!candidate || !confirmPlace) return;
  dialog.close();
  confirmPlace(candidate);
});
