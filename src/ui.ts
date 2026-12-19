import {
  Bookmark, Camera, ChevronLeft, ChevronRight, Cloud, CloudRain, createIcons, Droplet, Info, LocateFixed, Map,
  MapPin, Moon, Search, Snowflake, Star, Sun, Thermometer, Waves, Wind, X,
} from 'lucide';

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
