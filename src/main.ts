import './style.css';
import { renderCalendar } from './calendar-view.ts';
import type { Metric } from './calendar-view.ts';
import { characterState, noonMoon } from './character/character.ts';
import { dateKey, historyRange, todayInTokyo } from './dates.ts';
import type { HistoryPeriod } from './dates.ts';
import { coordinateText, currentCoordinates, reverseAddress, searchPlaces, TOKYO_STATION } from './places.ts';
import type { Place, SavedPlace } from './places.ts';
import { indexDailyWeather } from './statistics.ts';
import { readLocal, writeLocal } from './storage.ts';
import { element, renderIcons, textStatus, toast } from './ui.ts';
import { fetchWithLimit, forecastWeather, loadArchive, loadForecast } from './weather-data.ts';
import type { Archive, Forecast } from './weather-data.ts';

const assets = import.meta.glob('../assets/character/parts/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const savedKey = 'saved-places';
const noRecords = indexDailyWeather([]);
let place = TOKYO_STATION;
let saveDefault = place.name;
let savedPlaces: SavedPlace[] = [];
let today = todayInTokyo();
let now = new Date();
let year = Number(today.slice(0, 4));
let month = Number(today.slice(5, 7));
let archive: Archive | null = null;
let index = noRecords;
let archiveState: 'loading' | 'ready' | 'error' = 'loading';
let forecast: Forecast | null = null;
let forecastPending = true;
let moon = noonMoon(today);
let taps = 0;
let condition = '';
let period: HistoryPeriod = 10;
let metric: Metric = 'sunny';
let weatherRequest = 0;
let placeRequest = 0;
const waits = { archive: new Set<string>(), forecast: new Set<string>() };

const thresholdInput = element<HTMLInputElement>('threshold');
const smoothInput = element<HTMLInputElement>('smoothing');
const searchInput = element<HTMLInputElement>('place-search');
const saveInput = element<HTMLInputElement>('save-name');
const saveForm = element<HTMLFormElement>('save-form');
const saveButton = element<HTMLButtonElement>('save-place');
const locate = element<HTMLButtonElement>('locate');
const searchButton = element<HTMLButtonElement>('search-submit');
const searchResults = element<HTMLUListElement>('search-results');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const savedReady = readLocal<SavedPlace[]>(savedKey).then((values) => { savedPlaces = values ?? []; renderSaved(); });

function weatherKey(selected: Place, date: string) {
  return `${selected.latitude.toFixed(2)},${selected.longitude.toFixed(2)}:${date}`;
}

function setImage(image: HTMLImageElement, filename: string) {
  const source = assets[`../assets/character/parts/${filename}.png`];
  if (image.getAttribute('src') !== source) image.src = source;
}

function renderCharacter(animate = false) {
  const weather = forecast ? forecastWeather(forecast, Number(thresholdInput.value) / 100) : null;
  const state = characterState(today, weather, moon?.age, taps);
  const changed = state.condition !== condition;
  if (changed) taps = 0;
  condition = state.condition;
  const current = changed ? characterState(today, weather, moon?.age) : state;
  const body = element<HTMLImageElement>('character-body');
  const tail = element<HTMLImageElement>('character-tail');
  setImage(body, `stand_${current.stand}`);
  setImage(tail, `tail_${current.tail}`);
  tail.dataset.pose = current.tail;
  if (current.tail === 'up' && !motion.matches && (changed || animate)) {
    tail.classList.remove('wag');
    void tail.offsetWidth;
    tail.classList.add('wag');
  } else if (current.tail !== 'up' || motion.matches) {
    tail.classList.remove('wag');
  }
  const moonText = moon ? `月齢 ${moon.age.toFixed(1)} ${moon.name}` : '月齢 —';
  element('moon-label').querySelector('span')!.textContent = moonText;
  element('character-line').textContent = current.line;
  element('character').dataset.condition = current.condition;
  element('character-weather').textContent = `今日 ${place.name}・${weather ?? (forecastPending ? '予報を取得中' : '予報なし')}`;
}

function renderWeatherStatus() {
  const node = element('data-status');
  const key = weatherKey(place, today);
  const waiting = waits.archive.has(key) || waits.forecast.has(key);
  node.dataset.error = String(!waiting && archiveState === 'error');
  textStatus(node, waiting ? 'データ取得の上限に達したため少し待っています'
    : archiveState === 'loading' ? '過去の気象データを取得しています。'
      : archiveState === 'error' ? '過去の気象データを取得できませんでした。しばらくしてもう一度お試しください。' : '');
  element('retry').hidden = waiting || archiveState !== 'error';
}

function renderLocation() {
  element('place-title').textContent = place.name;
  element('place-coordinates').textContent = coordinateText(place);
  element('place-elevation').textContent = archive?.elevation != null ? `標高 約${Math.round(archive.elevation)}m（データ格子）` : '標高 —（データ格子）';
}

function renderMetrics() {
  const { firstYear, lastYear } = historyRange(period, now);
  renderCalendar(index, {
    year, month, metric, today, firstYear, lastYear, smoothing: smoothInput.checked,
    sunshineThreshold: Number(thresholdInput.value) / 100, loading: archiveState === 'loading',
  });
}

function renderRule() {
  const percent = thresholdInput.value;
  element('threshold-value').textContent = `${percent}%`;
  element('weather-rule').querySelector('span')!.textContent = `日降水量1mm以上は雨。1mm未満で日照時間÷可照時間が${percent}%以上なら晴れ、${percent}%未満ならくもり。`;
}

async function refreshWeather() {
  const request = ++weatherRequest;
  const selected = place;
  const requestedDate = today;
  archive = null;
  index = noRecords;
  forecast = null;
  forecastPending = true;
  archiveState = 'loading';
  taps = 0;
  renderLocation();
  renderWeatherStatus();
  renderCharacter();
  renderMetrics();
  const notifyWait = (kind: keyof typeof waits) => (waiting: boolean) => {
    const key = weatherKey(selected, requestedDate);
    if (waiting) waits[kind].add(key);
    else waits[kind].delete(key);
    renderWeatherStatus();
  };
  const todayRequest = loadForecast(selected, requestedDate, fetchWithLimit(notifyWait('forecast'))).then((value) => {
    if (request === weatherRequest) forecast = value;
  }).catch(() => undefined).finally(() => {
    if (request !== weatherRequest) return;
    forecastPending = false;
    renderCharacter();
    renderWeatherStatus();
  });
  const archiveRequest = loadArchive(selected, now, fetchWithLimit(notifyWait('archive'))).then((value) => {
    if (request !== weatherRequest) return;
    archive = value;
    index = indexDailyWeather(value.records);
    archiveState = 'ready';
  }).catch(() => {
    if (request === weatherRequest) archiveState = 'error';
  }).finally(() => {
    if (request !== weatherRequest) return;
    renderLocation();
    renderWeatherStatus();
    renderMetrics();
  });
  await Promise.all([todayRequest, archiveRequest]);
}

function setPlace(value: Place, suggestedName = value.name) {
  const changed = place.latitude !== value.latitude || place.longitude !== value.longitude;
  placeRequest += 1;
  place = value;
  saveDefault = suggestedName;
  textStatus(element('location-error'), '');
  textStatus(element('search-status'), '');
  searchResults.hidden = true;
  searchButton.disabled = false;
  locate.disabled = false;
  saveForm.hidden = true;
  saveButton.setAttribute('aria-expanded', 'false');
  if (changed || archiveState === 'error') void refreshWeather();
  else {
    renderLocation();
    renderCharacter();
  }
}

element('search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;
  const request = ++placeRequest;
  searchButton.disabled = true;
  locate.disabled = false;
  searchResults.hidden = true;
  const status = element('search-status');
  textStatus(status, '住所・地名を検索しています。');
  try {
    const places = await searchPlaces(query);
    if (request !== placeRequest) return;
    if (places.length === 1) {
      setPlace(places[0], query);
      return;
    }
    textStatus(status, places.length ? '表示する地点を選んでください。' : '地点が見つかりませんでした。別の名前や地図でお試しください。');
    searchResults.replaceChildren(...places.map((result) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = result.name;
      button.addEventListener('click', () => { setPlace(result, query); searchInput.focus(); });
      item.append(button);
      return item;
    }));
    searchResults.hidden = !places.length;
  } catch {
    if (request === placeRequest) textStatus(status, '住所検索に接続できませんでした。しばらくしてもう一度お試しください。');
  } finally {
    if (request === placeRequest) searchButton.disabled = false;
  }
});

locate.addEventListener('click', async () => {
  const request = ++placeRequest;
  const status = element('location-error');
  locate.disabled = true;
  searchButton.disabled = false;
  searchResults.hidden = true;
  textStatus(element('search-status'), '');
  textStatus(status, '現在地を確認しています。');
  try {
    const point = await currentCoordinates();
    const address = await reverseAddress(point).catch(() => null);
    if (request === placeRequest) setPlace({ ...point, name: address ?? '現在地' });
  } catch (error) {
    if (request === placeRequest) textStatus(status, error instanceof Error ? error.message : '現在地を取得できませんでした。');
  } finally {
    if (request === placeRequest) locate.disabled = false;
  }
});

element('pick-map').addEventListener('click', async () => {
  const button = element<HTMLButtonElement>('pick-map');
  button.disabled = true;
  try {
    const { openMapPicker } = await import('./map-picker.ts');
    button.disabled = false;
    await openMapPicker(place, setPlace);
  } catch {
    textStatus(element('location-error'), '地図を開けませんでした。');
  } finally {
    button.disabled = false;
  }
});

function renderSaved() {
  const node = element('saved-places');
  node.hidden = !savedPlaces.length;
  node.replaceChildren(...savedPlaces.map(({ id, ...saved }) => {
    const chip = document.createElement('li');
    const select = document.createElement('button');
    select.type = 'button';
    select.textContent = saved.name;
    select.addEventListener('click', () => setPlace(saved));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.setAttribute('aria-label', `${saved.name}を削除`);
    remove.innerHTML = '<i data-lucide="x"></i>';
    remove.addEventListener('click', async () => {
      savedPlaces = savedPlaces.filter((entry) => entry.id !== id);
      renderSaved();
      saveButton.focus();
      toast(await writeLocal(savedKey, savedPlaces) ? '保存地点を削除しました。' : '端末の保存領域に変更を反映できませんでした。');
    });
    chip.append(select, remove);
    return chip;
  }));
  renderIcons(node);
}

saveButton.addEventListener('click', () => {
  saveForm.hidden = !saveForm.hidden;
  saveButton.setAttribute('aria-expanded', String(!saveForm.hidden));
  if (!saveForm.hidden) {
    saveInput.value = saveDefault.slice(0, saveInput.maxLength);
    saveInput.focus();
    saveInput.select();
  }
});

saveForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = saveInput.value.trim();
  if (!name) return;
  const selected = { ...place, name };
  const id = JSON.stringify([selected.latitude, selected.longitude, name]);
  await savedReady;
  if (!savedPlaces.some((entry) => entry.id === id)) savedPlaces = [...savedPlaces, { ...selected, id }];
  renderSaved();
  saveForm.hidden = true;
  saveButton.setAttribute('aria-expanded', 'false');
  saveButton.focus();
  toast(await writeLocal(savedKey, savedPlaces) ? '地点を保存しました。' : '端末の保存領域に地点を保存できませんでした。');
});

const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-metric]'));
function setMetric(value: Metric) {
  metric = value;
  for (const button of tabs) {
    const active = button.dataset.metric === value;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  }
  element('metrics-panel').setAttribute('aria-labelledby', `tab-${value}`);
  renderMetrics();
}

for (const [position, button] of tabs.entries()) {
  button.addEventListener('click', () => setMetric(button.dataset.metric as Metric));
  button.addEventListener('keydown', (event) => {
    const keys: Record<string, number> = { ArrowRight: position + 1, ArrowLeft: position - 1, Home: 0, End: tabs.length - 1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const next = tabs[(keys[event.key] + tabs.length) % tabs.length];
    next.focus();
    next.click();
  });
}

function setMonth(target: string) {
  year = Number(target.slice(0, 4));
  month = Number(target.slice(5, 7));
  renderMetrics();
}

element('prev-month').addEventListener('click', () => setMonth(dateKey(year, month - 1, 1)));
element('next-month').addEventListener('click', () => setMonth(dateKey(year, month + 1, 1)));
element('this-month').addEventListener('click', () => setMonth(today));
element('monthly-chart').addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-month]');
  if (!button) return;
  setMonth(dateKey(year, Number(button.dataset.month), 1));
  const heading = element('month-title');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ behavior: 'instant', block: 'center' });
});

element<HTMLSelectElement>('period').addEventListener('change', (event) => {
  period = Number((event.target as HTMLSelectElement).value) as HistoryPeriod;
  renderMetrics();
});
smoothInput.addEventListener('change', renderMetrics);
thresholdInput.addEventListener('input', renderRule);
thresholdInput.addEventListener('change', () => { renderMetrics(); renderCharacter(); });
element('retry').addEventListener('click', () => { void refreshWeather(); });
element('character').addEventListener('click', () => { taps += 1; renderCharacter(true); });
element('character-tail').addEventListener('animationend', (event) => {
  (event.currentTarget as HTMLElement).classList.remove('wag');
});
motion.addEventListener('change', () => renderCharacter());

function updateToday() {
  const current = todayInTokyo();
  if (current === today) return;
  const wasThisMonth = year === Number(today.slice(0, 4)) && month === Number(today.slice(5, 7));
  today = current;
  now = new Date();
  moon = noonMoon(today);
  if (wasThisMonth) setMonth(today);
  void refreshWeather();
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) updateToday(); });
setInterval(updateToday, 60_000);
renderIcons();
renderRule();
void refreshWeather();
