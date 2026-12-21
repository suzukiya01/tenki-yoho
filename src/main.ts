import './style.css';
import { registerAppWorker } from './pwa.ts';
import { moonlessNight, moonSvg } from './astronomy.ts';
import { openDayDetail } from './day-detail.ts';
import { renderWeekly } from './forecast-overview.ts';
import { historicalNightCloud } from './hourly.ts';
import { japaneseHolidays } from './holidays.ts';
import { metricNames, renderCalendar } from './calendar-view.ts';
import type { Metric } from './calendar-view.ts';
import { characterState, noonMoon } from './character/character.ts';
import { dateKey, daysInMonth, historyRange, todayInTokyo, weekday } from './dates.ts';
import type { HistoryPeriod } from './dates.ts';
import { coordinateText, currentCoordinates, reverseAddress, searchPlaces, TOKYO_STATION } from './places.ts';
import type { Place, SavedPlace } from './places.ts';
import { placeNotices } from './place-notices.ts';
import { openOpportunities, refreshOpportunities } from './opportunity-view.ts';
import { openSavedComparison, SAVE_LIMIT } from './saved-comparison.ts';
import { exportPhotoRecords, importPhotoRecords, onPhotoRecordsChanged, photoDates, photoPlaceKey } from './photo-records.ts';
import { calendarMonth, indexDailyWeather, sampleDateKeys } from './statistics.ts';
import { readLocal, writeLocal } from './storage.ts';
import { readSharedView, sharedLink } from './share.ts';
import { renderToday } from './today-view.ts';
import { element, forecastNote, renderIcons, textStatus, toast } from './ui.ts';
import { fetchWithLimit, forecastWeather, forecastWeatherFields, gridKey, loadArchive, loadForecast, loadHourlyMonth } from './weather-data.ts';
import type { Archive, CalendarForecast } from './weather-data.ts';
import { WIND_UNIT } from './wind.ts';

const assets = import.meta.glob('../assets/character/parts/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const savedKey = 'saved-places';
const activeKey = 'active-place';
const noRecords = indexDailyWeather([]);
const shared = readSharedView(location.search);
let place = shared?.place ?? TOKYO_STATION;
let placeFromLink = Boolean(shared);
let saveDefault = place.name;
let savedPlaces: SavedPlace[] = [];
let today = todayInTokyo();
let now = new Date();
let year = shared?.year ?? Number(today.slice(0, 4));
let month = shared?.month ?? Number(today.slice(5, 7));
let chartOffset = 0;
let archive: Archive | null = null;
let index = noRecords;
let archiveState: 'loading' | 'ready' | 'error' = 'loading';
let forecasts: Record<string, CalendarForecast> = {};
let forecastPending = true;
let moon = noonMoon(today);
let taps = 0;
let condition = '';
let period: HistoryPeriod = shared?.period ?? 10;
let metric: Metric = shared?.metric ?? 'sunny';
let weatherRequest = 0;
let placeRequest = 0;
const waits = { archive: new Set<string>(), forecast: new Set<string>() };
type Compared = { place: Place; archive: Archive; index: typeof noRecords; forecasts: Record<string, CalendarForecast> };
let compared: [Compared, Compared] | undefined;
let compareRequest = 0;
let filter: { month: number; kinds: Set<string>; min: number } | undefined;
let nightEnabled = false;
let nightKey = '';
let nightDates = new Set<string>();
let marksKey = '';
let marksRequest = 0;
let recordedDates = new Set<string>();

const thresholdInput = element<HTMLInputElement>('threshold');
const smoothInput = element<HTMLInputElement>('smoothing');
const searchInput = element<HTMLInputElement>('place-search');
const saveInput = element<HTMLInputElement>('save-name');
const saveForm = element<HTMLFormElement>('save-form');
const saveButton = element<HTMLButtonElement>('save-place');
const locate = element<HTMLButtonElement>('locate');
const rememberPlace = element<HTMLButtonElement>('remember-place');
const searchButton = element<HTMLButtonElement>('search-submit');
const searchResults = element<HTMLUListElement>('search-results');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
if (shared) {
  thresholdInput.value = String(shared.threshold);
  smoothInput.checked = shared.smoothing;
  element<HTMLSelectElement>('period').value = String(shared.period);
}
const savedReady = readLocal<SavedPlace[]>(savedKey).then((values) => { savedPlaces = values ?? []; renderSaved(); });

function weatherKey(selected: Place, date: string) {
  return `${selected.latitude.toFixed(2)},${selected.longitude.toFixed(2)}:${date}`;
}

function setImage(image: HTMLImageElement, filename: string) {
  const source = assets[`../assets/character/parts/${filename}.png`];
  if (image.getAttribute('src') !== source) image.src = source;
}

function renderCharacter(animate = false) {
  const forecast = forecasts[today];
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
  element('hero-moon').innerHTML = `${moonSvg(today)}<p>${moonText}${moon ? `（${moon.reading}）` : ''}</p>`;
  element('character-line').textContent = current.line;
  element('character').dataset.condition = current.condition;
  if (current.event) element('character').dataset.event = current.event;
  else delete element('character').dataset.event;
  const caption = element('character-weather');
  caption.textContent = `今日 ${place.name}・${weather ?? (forecastPending ? '予報を取得中' : '予報なし')}`;
  if (weather && forecast) caption.insertAdjacentHTML('beforeend', forecastNote(forecast, ...forecastWeatherFields(forecast)));
}

function renderWeatherStatus() {
  const node = element('data-status');
  const key = weatherKey(place, today);
  const waiting = waits.archive.has(key) || waits.forecast.has(key);
  node.dataset.error = String(!waiting && archiveState === 'error');
  textStatus(node, waiting ? 'データ取得の上限に達したため少し待っています'
    : archiveState === 'loading' ? 'データを読み込んでいます'
      : archiveState === 'error' ? (navigator.onLine ? 'データを取得できませんでした。再読み込みしてください' : 'この地点の保存済みの気象データはありません。') : '');
  element('retry').hidden = waiting || archiveState !== 'error';
}

function renderLocation() {
  element('place-title').textContent = place.name;
  element('place-coordinates').textContent = coordinateText(place);
  element('place-elevation').textContent = archive?.elevation != null ? `標高 約${Math.round(archive.elevation)}m（データ格子）` : '標高 —（データ格子）';
  rememberPlace.hidden = !placeFromLink;
}

function renderMetrics() {
  const { firstYear, lastYear } = displayedYears();
  const primary = compared?.[0].index ?? index;
  const yearForToday = Number(today.slice(0, 4));
  const monthForToday = Number(today.slice(5, 7));
  const dayForToday = Number(today.slice(8));
  const todayEnd = compared?.[0].archive.lastYear ?? archive?.lastYear ?? lastYear;
  const options = weatherOptions();
  const dayStat = primary.size ? calendarMonth(primary, {firstYear: todayEnd - 9, lastYear: todayEnd}, yearForToday, monthForToday, options).days[dayForToday - 1] : undefined;
  renderToday({ date: today, place, elevation: archive?.elevation ?? 0, forecasts, pending: forecastPending,
    threshold: options.sunshineThreshold, moon, stats: dayStat });
  renderWeekly(today, place, forecasts, primary, { firstYear, lastYear }, options);
  refreshOpportunities({ index: primary, lastYear: todayEnd, forecasts, threshold: options.sunshineThreshold });
  placeNotices(place);
  const selection = updateFilter(primary, { firstYear, lastYear });
  updateNights({ firstYear, lastYear }, primary.size > 0);
  const recordPlaces = compared ? compared.map((entry) => entry.place) : [place];
  const nextKey = recordPlaces.map(photoPlaceKey).join(';');
  if (marksKey !== nextKey) {
    marksKey = nextKey;
    recordedDates = new Set();
    const request = ++marksRequest;
    void Promise.all(recordPlaces.map(photoDates)).then((dates) => {
      if (request !== marksRequest) return;
      recordedDates = new Set(dates.flatMap((entries) => [...entries]));
      if (recordedDates.size) renderMetrics();
    });
  }
  renderCalendar(primary, {
    year, month, metric, today, chartOffset, firstYear, lastYear, ...options, loading: !compared && archiveState === 'loading',
    comparison: compared?.[1].index, forecast: compared?.[0].forecasts ?? forecasts, secondForecast: compared?.[1].forecasts,
    filtered: selection, stars: nightDates, recorded: recordedDates,
  }, compared && [compared[0].place.name, compared[1].place.name]);
  const names = compared ? `${compared[0].place.name}／${compared[1].place.name}` : place.name;
  const printMetric = metric === 'wind' ? `${metricNames[metric]}（${WIND_UNIT}）` : metricNames[metric];
  element('print-context').textContent = `${names}　${printMetric}　${firstYear}〜${lastYear}年（${period}年）　日照率${thresholdInput.value}%以上で晴れ・日降水量1mm以上で雨　平滑化${smoothInput.checked ? 'あり（前後3日）' : 'なし'}`;
}

onPhotoRecordsChanged(() => {
  marksKey = '';
  renderMetrics();
});

const photoFile = element<HTMLInputElement>('photo-file');
element('photo-import').addEventListener('click', () => photoFile.click());
photoFile.addEventListener('change', async () => {
  const file = photoFile.files?.[0];
  photoFile.value = '';
  if (!file) return;
  try { toast(`撮影記録を${await importPhotoRecords(file)}件読み込みました。`); }
  catch { toast('JSONの撮影記録を読み込めませんでした。'); }
});
element('photo-export').addEventListener('click', () => {
  void exportPhotoRecords().catch(() => toast('撮影記録を書き出せませんでした。'));
});

function displayedYears() {
  const defaultEnd = historyRange(period, now).lastYear;
  const lastYear = compared ? Math.min(compared[0].archive.lastYear, compared[1].archive.lastYear) : archive?.lastYear ?? defaultEnd;
  return { lastYear, firstYear: lastYear - period + 1 };
}

function linkForCurrentView() {
  return sharedLink(new URL(import.meta.env.BASE_URL, location.origin).href, {
    place: compared?.[0].place ?? place, comparison: compared?.[1].place, year, month, metric, period,
    smoothing: smoothInput.checked, threshold: Number(thresholdInput.value),
  });
}

element('copy-link').addEventListener('click', async () => {
  const url = linkForCurrentView();
  try {
    await navigator.clipboard.writeText(url);
    toast('リンクをコピーしました');
  } catch {
    const field = element<HTMLInputElement>('share-url');
    field.value = url;
    element<HTMLDialogElement>('copy-dialog').showModal();
    field.focus();
    field.select();
  }
});
element('print-month').addEventListener('click', () => window.print());

function weatherOptions() { return { smoothing: smoothInput.checked, sunshineThreshold: Number(thresholdInput.value) / 100 }; }

function updateFilter(primary: typeof index, years: Pick<Archive, 'firstYear' | 'lastYear'>) {
  const selection = new Set<string>();
  const results = element('filter-results');
  results.hidden = !filter;
  if (!filter) return selection;
  const holidays = new Set(japaneseHolidays(year).map(({ date }) => date));
  const monthOfFilter = filter.month;
  const data = calendarMonth(primary, years, year, monthOfFilter, weatherOptions());
  const candidates = data.days.filter(({ sunnyRate, day }) => {
    if (!filter || sunnyRate === null || sunnyRate * 100 < filter.min) return false;
    const date = dateKey(year, monthOfFilter, day);
    const dow = weekday(date);
    const kind = holidays.has(date) ? 'holiday' : dow === 0 ? 'sun' : dow === 6 ? 'sat' : 'weekday';
    if (!filter.kinds.has(kind)) return false;
    selection.add(date);
    return true;
  });
  results.innerHTML = `<p>${year}年${monthOfFilter}月に${candidates.length}件${compared ? '（地点1の晴天率）' : ''}</p><ul class="candidate-list">${candidates.map(({ day, sunnyRate }) => `<li><button type="button" data-candidate="${dateKey(year, monthOfFilter, day)}">${monthOfFilter}月${day}日 <strong>${Math.round(sunnyRate! * 100)}%</strong></button></li>`).join('')}</ul>`;
  return selection;
}

function updateNights(years: Pick<Archive, 'firstYear' | 'lastYear'>, ready: boolean) {
  const selected = compared?.[0].place ?? place;
  const status = element('stargazing-status');
  const key = nightEnabled && ready ? `${gridKey(selected)}:${year}:${month}:${years.firstYear}:${years.lastYear}:${smoothInput.checked}` : '';
  if (key === nightKey) return;
  nightKey = key;
  nightDates = new Set();
  textStatus(status, key ? `過去の夜間雲量を取得しています。${compared ? '（地点1）' : ''}` : '');
  if (!key) return;
  const selectedMonth = month;
  const selectedYear = year;
  const smoothing = smoothInput.checked;
  const elevation = compared?.[0].archive.elevation ?? archive?.elevation ?? 0;
  const nights = Array.from({ length: daysInMonth(year, month) }, (_, i) => {
    const date = dateKey(year, month, i + 1);
    return { date, day: i + 1, windows: moonlessNight(date, selected, elevation) };
  }).filter(({ windows }) => windows.reduce((sum, window) => sum + window.end - window.start, 0) >= 7200_000);
  if (!nights.length) { textStatus(status, '月が地平線下に2時間以上ある夜はありません。'); return; }
  const sampleYears = Array.from({ length: years.lastYear - years.firstYear + 1 }, (_, i) => years.firstYear + i);
  void loadHourlyMonth(selected, sampleYears, selectedMonth, fetchWithLimit((waiting) => {
    if (nightKey === key) textStatus(status, waiting ? 'データ取得の上限に達したため少し待っています' : '過去の夜間雲量を取得しています。');
  }), () => nightKey === key).then((hours) => {
    if (nightKey !== key || year !== selectedYear) return;
    let hasCloud = false;
    for (const { date, day, windows } of nights) {
      const cloud = historicalNightCloud(date, windows, sampleDateKeys(years, selectedMonth, day, smoothing), hours);
      if (cloud.mean !== null) { hasCloud = true; if (cloud.mean <= 40) nightDates.add(date); }
    }
    textStatus(status, hasCloud ? `星空に向く夜 ${nightDates.size}日${compared ? '（地点1）' : ''}` : '夜間の雲量データがありません。');
    renderMetrics();
  }).catch(() => { if (nightKey === key) textStatus(status, '夜間の雲量を取得できませんでした。星空の検索を入れ直して再試行できます。'); });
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
  forecasts = {};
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
    if (request === weatherRequest) forecasts = value;
  }).catch(() => undefined).finally(() => {
    if (request !== weatherRequest) return;
    forecastPending = false;
    renderCharacter();
    renderWeatherStatus();
    renderMetrics();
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
  placeFromLink = false;
  void writeLocal(activeKey, value);
  if (compared) { compared = undefined; renderCompare(); renderMetrics(); }
  compareRequest += 1;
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
    renderMetrics();
  }
}

rememberPlace.addEventListener('click', async () => {
  const selected = place;
  const stored = await writeLocal(activeKey, selected);
  if (stored && place === selected) {
    placeFromLink = false;
    renderLocation();
  }
  toast(stored ? 'この地点を記憶しました。' : '端末の保存領域に地点を記憶できませんでした。');
});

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

let selectedMapDay: string | undefined;
element('pick-map').addEventListener('click', async () => {
  const button = element<HTMLButtonElement>('pick-map');
  button.disabled = true;
  try {
    const { openMapPicker } = await import('./map-picker.ts');
    button.disabled = false;
    await openMapPicker(place, setPlace, selectedMapDay ?? today, archive?.elevation ?? 0, { threshold: weatherOptions().sunshineThreshold,
      known: { place, index, forecasts, lastYear: archive?.lastYear ?? historyRange(10, now).lastYear } });
  } catch {
    textStatus(element('location-error'), '地図を開けませんでした。');
  } finally {
    button.disabled = false;
  }
});

function comparisonOptions(): SavedPlace[] {
  const choices = [...savedPlaces];
  if (shared?.comparison) [shared.place, shared.comparison].forEach((point, i) => {
    if (!choices.some((saved) => saved.latitude === point.latitude && saved.longitude === point.longitude)) choices.push({ ...point, id: `shared-${i + 1}` });
  });
  return choices;
}

function renderSaved() {
  const node = element('saved-places');
  node.hidden = !savedPlaces.length;
  element('saved-comparison-open').hidden = !savedPlaces.length;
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
  const choices = comparisonOptions();
  for (const [position, id] of ['compare-first', 'compare-second'].entries()) {
    const input = element<HTMLSelectElement>(id);
    const previous = input.value;
    const fromLink = position === 0 ? shared?.place : shared?.comparison;
    const preferred = fromLink && choices.find((point) => point.latitude === fromLink.latitude && point.longitude === fromLink.longitude);
    input.replaceChildren(...choices.map((item) => new Option(item.name, item.id)));
    input.value = choices.some((item) => item.id === previous) ? previous : (preferred || choices[position])?.id ?? '';
  }
  element<HTMLButtonElement>('compare-start').disabled = choices.length < 2;
  if (choices.length < 2 && !compared) textStatus(element('compare-message'), '比較するには地点を2つ保存してください。');
  else if (!compared) textStatus(element('compare-message'), '');
}

function renderCompare() {
  const key = element('compare-key');
  key.hidden = !compared;
  const unit = metric === 'temp' ? '℃' : metric === 'wind' ? WIND_UNIT : '%';
  key.textContent = compared ? `左 1 ${compared[0].place.name}　右 2 ${compared[1].place.name}（${unit}）` : '';
  element('compare-stop').hidden = !compared;
}

element('compare-start').addEventListener('click', () => {
  const choices = comparisonOptions();
  const first = choices.find(({ id }) => id === element<HTMLSelectElement>('compare-first').value);
  const second = choices.find(({ id }) => id === element<HTMLSelectElement>('compare-second').value);
  void comparePlaces(first, second);
});

async function comparePlaces(first?: Place, second?: Place, fromLink = false) {
  const request = ++compareRequest;
  const status = element('compare-message');
  if (!first || !second || (first.latitude === second.latitude && first.longitude === second.longitude)) {
    textStatus(status, '異なる保存地点を2つ選んでください。');
    return;
  }
  textStatus(status, '比較地点のデータを取得しています。');
  const load = async (point: Place): Promise<Compared> => {
    const fetcher = fetchWithLimit((waiting) => {
      if (request === compareRequest) textStatus(status, waiting ? 'データ取得の上限に達したため少し待っています' : '比較地点のデータを取得しています。');
    });
    const weather = await loadArchive(point, now, fetcher);
    const forecast = await loadForecast(point, today, fetcher).catch(() => ({}));
    return { place: point, archive: weather, index: indexDailyWeather(weather.records), forecasts: forecast };
  };
  try {
    const result = await Promise.all([load(first), load(second)]);
    if (request !== compareRequest) return;
    weatherRequest += 1;
    placeRequest += 1;
    compared = result;
    const primary = result[0];
    place = primary.place;
    if (!fromLink) placeFromLink = false;
    saveDefault = place.name;
    archive = primary.archive;
    index = primary.index;
    forecasts = primary.forecasts;
    archiveState = 'ready';
    forecastPending = false;
    if (!fromLink) void writeLocal(activeKey, place);
    textStatus(element('location-error'), '');
    renderLocation();
    renderCharacter();
    renderWeatherStatus();
    textStatus(status, '');
    renderCompare();
    renderMetrics();
  } catch { if (request === compareRequest) textStatus(status, '比較地点のデータを取得できませんでした。'); }
}

element('compare-stop').addEventListener('click', () => {
  compareRequest += 1;
  compared = undefined;
  textStatus(element('compare-message'), '');
  renderCompare();
  renderMetrics();
  element('compare-start').focus();
});

function openDate(date: string) {
  selectedMapDay = date;
  const years = displayedYears();
  const shareUrl = linkForCurrentView();
  const pair = compared;
  if (pair) {
    function member(side: 0 | 1): Parameters<typeof openDayDetail>[0] {
      const entry = pair![side];
      return { date, place: entry.place, index: entry.index, elevation: entry.archive.elevation ?? 0, years, shareUrl,
        useRainRating: metric === 'rain', forecast: entry.forecasts[date], forecasts: entry.forecasts, ...weatherOptions(), alternate: () => member(side === 0 ? 1 : 0) };
    }
    openDayDetail(member(0));
  } else openDayDetail({ date, place, index, years, shareUrl, useRainRating: metric === 'rain',
    forecast: forecasts[date], forecasts, elevation: archive?.elevation ?? 0, ...weatherOptions() });
}

element('calendar-days').addEventListener('click', (event) => {
  const date = (event.target as Element).closest<HTMLButtonElement>('[data-date]')?.dataset.date;
  if (date) openDate(date);
});

const filterMonth = element<HTMLSelectElement>('filter-month');
filterMonth.replaceChildren(...Array.from({ length: 12 }, (_, i) => new Option(`${i + 1}月`, String(i + 1))));
filterMonth.value = String(month);
element('filter-form').addEventListener('submit', (event) => {
  event.preventDefault();
  filter = { month: Number(filterMonth.value), kinds: new Set(Array.from(document.querySelectorAll<HTMLInputElement>('#filter-days input:checked'), (input) => input.value)), min: Number(element<HTMLInputElement>('filter-rate').value) };
  setMonth(dateKey(year, filter.month, 1));
});
element('filter-clear').addEventListener('click', () => { filter = undefined; renderMetrics(); });
element('filter-results').addEventListener('click', (event) => {
  const date = (event.target as Element).closest<HTMLButtonElement>('[data-candidate]')?.dataset.candidate;
  if (date) openDate(date);
});
element('stargazing').addEventListener('click', () => {
  nightEnabled = !nightEnabled;
  element('stargazing').setAttribute('aria-pressed', String(nightEnabled));
  element('stargazing').textContent = nightEnabled ? '星空の検索を解除' : '星空に向く夜を調べる';
  renderMetrics();
});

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
  if (!savedPlaces.some((entry) => entry.id === id)) {
    if (savedPlaces.length >= SAVE_LIMIT) { toast('保存地点は10地点までです。'); return; }
    savedPlaces = [...savedPlaces, { ...selected, id }];
  }
  renderSaved();
  saveForm.hidden = true;
  saveButton.setAttribute('aria-expanded', 'false');
  saveButton.focus();
  toast(await writeLocal(savedKey, savedPlaces) ? '地点を保存しました。' : '端末の保存領域に地点を保存できませんでした。');
});

element('saved-comparison-open').addEventListener('click', () => {
  void openSavedComparison(savedPlaces, { today, now, period, ...weatherOptions(), select: setPlace });
});

element('weekly-days').addEventListener('click', (event) => {
  const date = (event.target as Element).closest<HTMLElement>('[data-weekly-date]')?.dataset.weeklyDate;
  if (date) openDate(date);
});

element('today-content').addEventListener('click', (event) => {
  if ((event.target as Element).closest('#open-opportunities')) {
    openOpportunities({ today, place, elevation: archive?.elevation ?? 0, index: compared?.[0].index ?? index,
      lastYear: archive?.lastYear ?? historyRange(10, now).lastYear, forecasts, threshold: weatherOptions().sunshineThreshold, openDate });
    return;
  }
  const date = (event.target as Element).closest<HTMLButtonElement>('[data-sky-date]')?.dataset.skyDate;
  if (date) openDate(date);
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
  if (compared) renderCompare();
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
for (const [id, delta] of [['chart-prev', -1], ['chart-next', 1], ['chart-reset', 0]] as const) {
  element(id).addEventListener('click', () => {
    chartOffset = delta === 0 ? 0 : chartOffset + delta;
    renderMetrics();
  });
}
element('monthly-chart').addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-month]');
  if (!button) return;
  setMonth(button.dataset.month!);
  const heading = element('month-title');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ behavior: 'auto', block: 'center' });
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
  const yearChanged = current.slice(0, 4) !== today.slice(0, 4);
  const wasThisMonth = year === Number(today.slice(0, 4)) && month === Number(today.slice(5, 7));
  today = current;
  now = new Date();
  moon = noonMoon(today);
  if (compared) {
    const pair = compared;
    if (yearChanged) {
      compared = undefined;
      compareRequest += 1;
      renderCompare();
    } else for (const entry of pair) {
      entry.forecasts = {};
      void loadForecast(entry.place, current, fetchWithLimit(() => {})).then((value) => {
        if (compared === pair && today === current) { entry.forecasts = value; renderMetrics(); }
      }).catch(() => undefined);
    }
  }
  if (wasThisMonth) setMonth(today);
  void refreshWeather();
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) updateToday(); });
setInterval(updateToday, 60_000);
renderIcons();
renderRule();
if (shared) setMetric(shared.metric);
registerAppWorker();

function renderConnectivity() { element('offline-status').hidden = navigator.onLine; }
window.addEventListener('offline', renderConnectivity);
window.addEventListener('online', () => {
  renderConnectivity();
  if (!compared && (archiveState === 'error' || !forecasts[today])) void refreshWeather();
});
renderConnectivity();
async function startWeather() {
  if (!shared) {
    const remembered = await readLocal<Place>(activeKey);
    if (weatherRequest !== 0) return;
    place = remembered ?? TOKYO_STATION;
    saveDefault = place.name;
  }
  const initial = refreshWeather();
  if (shared?.comparison) {
    element<HTMLDetailsElement>('compare-settings').open = true;
    await Promise.all([initial, comparePlaces(shared.place, shared.comparison, true)]);
  } else await initial;
}
void startWeather();
