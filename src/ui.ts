import {
  Bookmark, Camera, ChevronLeft, ChevronRight, Cloud, CloudRain, createIcons, Droplet, Info, LocateFixed, Map,
  MapPin, Moon, Search, Snowflake, Star, Sun, Thermometer, Waves, Wind, X,
} from 'lucide';
import type { CalendarForecast, ForecastField, ForecastWeather } from './weather-data.ts';

const icons = {
  Bookmark, Camera, ChevronLeft, ChevronRight, Cloud, CloudRain, Droplet, Info, LocateFixed, Map, MapPin,
  Moon, Search, Snowflake, Star, Sun, Thermometer, Waves, Wind, X,
};

export function renderIcons(root: Document | HTMLElement = document) {
  createIcons({ icons, root, attrs: { 'aria-hidden': 'true', focusable: 'false' } });
}

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function forecastNote(forecast: CalendarForecast | undefined, ...fields: ForecastField[]) {
  return modelNote(fields.some((field) => forecast?.fallback.includes(field)));
}

export function modelNote(supplemented: boolean) {
  return supplemented ? '<small class="forecast-note">＊</small>' : '';
}

export const modelFootnote = '＊ 気象庁モデルにない値を別のモデルで補っています';

const weatherIcons = { 晴れ: 'sun', くもり: 'cloud', 雨: 'cloud-rain', 雪: 'snowflake' } as const;
export function weatherIcon(weather: ForecastWeather | null) {
  return weather ? `<i data-lucide="${weatherIcons[weather]}"></i>` : '';
}

export function textStatus(node: HTMLElement, message: string) {
  node.textContent = message;
  node.hidden = !message;
}

let toastTimer: ReturnType<typeof setTimeout>;
let toastExit: ReturnType<typeof setTimeout>;

export function toast(message: string) {
  const node = element('toast');
  node.classList.remove('toast-closing');
  textStatus(node, message);
  clearTimeout(toastTimer);
  clearTimeout(toastExit);
  toastTimer = setTimeout(() => {
    node.classList.add('toast-closing');
    toastExit = setTimeout(() => { node.hidden = true; }, 200);
  }, 2800);
}
