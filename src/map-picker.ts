import { MapPin, createElement } from 'lucide';
import type { Map as LeafletMap, Marker } from 'leaflet';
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
let confirmPlace: (place: Place) => void;

async function pin(point: Coordinates) {
  const request = ++selection;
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

export async function openMapPicker(place: Place, onConfirm: (place: Place) => void) {
  leaflet ??= await import('leaflet');
  confirmPlace = onConfirm;
  if (dialog.open) return;
  candidate = undefined;
  confirm.disabled = true;
  element('pin-coordinates').textContent = '';
  element('pin-address').textContent = '地図をタップしてピンを置いてください。';
  dialog.showModal();
  if (!map) {
    map = leaflet.map('map-canvas', { minZoom: 5, maxZoom: 18, attributionControl: false, zoomControl: false });
    leaflet.control.zoom({ zoomInTitle: '拡大', zoomOutTitle: '縮小' }).addTo(map);
    leaflet.control.attribution({ prefix: false }).addTo(map);
    leaflet.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a>',
    }).addTo(map);
    map.on('click', ({ latlng }) => { void pin({ latitude: latlng.lat, longitude: latlng.lng }); });
  }
  marker?.remove();
  marker = undefined;
  map.setView([place.latitude, place.longitude], 13);
  map.invalidateSize();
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
  if (!candidate) return;
  dialog.close();
  confirmPlace(candidate);
});
