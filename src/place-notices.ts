import { tokyoTime } from './astronomy.ts';
import { loadRainForecast, rainNotice } from './local-forecast.ts';
import { fetchWithTimeout } from './network.ts';
import { reverseMunicipality } from './places.ts';
import type { Place } from './places.ts';
import { cached } from './storage.ts';
import { element, modelNote } from './ui.ts';

const jma = 'https://www.jma.go.jp/bosai/';
const minute = 60_000;
const warningTTL = 10 * minute;
type Area = { parent: string; name: string };
type Areas = { class20s: Record<string, Area>; class15s: Record<string, Area>; class10s: Record<string, Area> };
type AreaMatch = { office: string; codes: string[]; name: string };
type Bulletin = { reportDatetime: string; dataTypeCode: string;
  warning?: { class20Items?: { areaCode: string; kinds: { code?: string; status: string }[] }[] } };
type Warning = { label: string; level: number };
const designated = [[1100, 1110], [4100, 4105], [11100, 11110], [12100, 12106],
  [14100, 14118], [14130, 14137], [14150, 14153], [15100, 15108], [22100, 22103], [22130, 22139],
  [23100, 23116], [26100, 26111], [27100, 27128], [27140, 27147], [28100, 28111],
  [33100, 33104], [34100, 34108], [40100, 40109], [40130, 40137], [43100, 43105]];

export function warningArea(areas: Areas, muni: string): AreaMatch | null {
  const codesFor = (prefix: string) => Object.keys(areas.class20s).filter((code) => code.startsWith(prefix.padStart(5, '0')));
  let codes = codesFor(muni);
  if (!codes.length) {
    const parent = designated.find(([first, last]) => Number(muni) >= first && Number(muni) <= last);
    if (parent) codes = codesFor(String(parent[0]));
  }
  if (!codes.length) return null;
  const district = areas.class20s[codes[0]];
  const office = areas.class10s[areas.class15s[district.parent]?.parent]?.parent;
  if (!office || !/^\d{6}$/.test(office)) return null;
  return { office, codes, name: codes.length === 1 ? district.name : '' };
}

// Codes and levels from the current JMA warning page (R8 format).
const warningCodes: Record<string, [number, string]> = {
  '02': [3, '暴風雪警報'], '03': [3, 'レベル3大雨警報'], '05': [3, '暴風警報'], '06': [3, '大雪警報'],
  '07': [3, '波浪警報'], '08': [3, 'レベル3高潮警報'], '09': [3, 'レベル3土砂災害警報'],
  '10': [2, 'レベル2大雨注意報'], '12': [2, '大雪注意報'], '13': [2, '風雪注意報'], '14': [2, '雷注意報'],
  '15': [2, '強風注意報'], '16': [2, '波浪注意報'], '17': [2, '融雪注意報'], '19': [2, 'レベル2高潮注意報'],
  '20': [2, '濃霧注意報'], '21': [2, '乾燥注意報'], '22': [2, 'なだれ注意報'], '23': [2, '低温注意報'],
  '24': [2, '霜注意報'], '25': [2, '着氷注意報'], '26': [2, '着雪注意報'], '29': [2, 'レベル2土砂災害注意報'],
  '32': [5, '暴風雪特別警報'], '33': [5, 'レベル5大雨特別警報'], '35': [5, '暴風特別警報'], '36': [5, '大雪特別警報'],
  '37': [5, '波浪特別警報'], '38': [5, 'レベル5高潮特別警報'], '39': [5, 'レベル5土砂災害特別警報'],
  '43': [4, 'レベル4大雨危険警報'], '48': [4, 'レベル4高潮危険警報'], '49': [4, 'レベル4土砂災害危険警報'],
};

export function activeWarnings(bulletins: Bulletin[], codes: readonly string[]) {
  // Each bulletin type is an independent snapshot. A release in the newest
  // snapshot must never be replaced by a still-active entry from an older one.
  const latest = new Map<string, Bulletin>();
  for (const entry of bulletins) {
    if (!entry.warning?.class20Items || !Number.isFinite(Date.parse(entry.reportDatetime))) continue;
    const old = latest.get(entry.dataTypeCode);
    if (!old || Date.parse(old.reportDatetime) < Date.parse(entry.reportDatetime)) latest.set(entry.dataTypeCode, entry);
  }
  const active = new Map<string, Warning>();
  for (const entry of latest.values()) for (const item of entry.warning?.class20Items ?? []) {
    if (!codes.includes(item.areaCode)) continue;
    for (const kind of item.kinds) {
      if (!kind.code || !/^(発表|継続|切替|変更|警報から注意報)$/.test(kind.status)) continue;
      const details = warningCodes[kind.code];
      if (details) active.set(kind.code, { level: details[0], label: details[1] });
    }
  }
  return [...active.values()].sort((a, b) => b.level - a.level);
}

async function getJSON(url: string) {
  if (navigator.onLine === false) throw new Error('オフラインです。');
  const result = await fetchWithTimeout(url, {}, 9000);
  if (!result.ok) throw new Error('気象庁の情報を取得できませんでした。');
  return result.json();
}

async function areaFor(place: Place) {
  if (place.latitude < 20 || place.latitude > 46 || place.longitude < 122 || place.longitude > 154) return null;
  const municipality = await reverseMunicipality(place);
  if (!municipality) return null;
  const map = await cached<Areas>('jma-warning-areas', () => getJSON(`${jma}common/const/area.json`), 30 * 86400_000);
  return warningArea(map, municipality.muniCd);
}

function warningLink(area: AreaMatch, text: string) {
  const link = document.createElement('a');
  const filter = area.codes.length === 1 ? `class20s&area_code=${area.codes[0]}` : `offices&area_code=${area.office}`;
  link.href = `${jma}warning/#area_type=${filter}`;
  link.textContent = text;
  return link;
}

let selected: Place | undefined;
let identifier = '';
let warningTimer: ReturnType<typeof setTimeout>;
let rainTimer: ReturnType<typeof setTimeout>;
let generation = 0;

function isCurrent(request: number) { return request === generation && !document.hidden; }

async function showWarnings(place: Place, request: number) {
  const node = element('today-warnings');
  const area = await areaFor(place).catch(() => null);
  if (!isCurrent(request)) return;
  if (!area) { node.hidden = true; node.replaceChildren(); return; }
  try {
    const result = await cached<{ reports: Bulletin[]; fetchedAt: number }>(`jma-warning-r8:${area.office}`, async () => {
      const reports = await getJSON(`${jma}warning/data/r8/${area.office}.json`);
      if (!Array.isArray(reports)) throw new Error('気象庁の警報形式を確認できません。');
      return { reports, fetchedAt: Date.now() };
    }, warningTTL);
    if (!isCurrent(request)) return;
    if (Date.now() - result.fetchedAt >= warningTTL) throw new Error('更新時刻を確認してください。');
    const notices = activeWarnings(result.reports, area.codes);
    node.replaceChildren();
    node.hidden = !notices.length;
    if (!notices.length) return;
    for (const urgent of [true, false]) {
      const group = notices.filter(({ level }) => (level >= 3) === urgent);
      if (!group.length) continue;
      const band = document.createElement('p');
      band.className = urgent ? 'alert-band warning-band' : 'alert-band advisory-band';
      band.textContent = group.map(({ label }) => label).join('・');
      node.append(band);
    }
    const source = document.createElement('small');
    source.className = 'notice-source';
    const timestamp = new Date(result.fetchedAt).toISOString();
    source.append(warningLink(area, '気象庁'), '　取得 ', Object.assign(document.createElement('time'),
      { dateTime: timestamp, textContent: `${tokyoTime(result.fetchedAt)}（JST）` }));
    node.append(source);
  } catch {
    if (!isCurrent(request)) return;
    node.replaceChildren(warningLink(area, '警報・注意報を気象庁で見る'));
    node.hidden = false;
  }
}

async function showRain(place: Place, request: number) {
  const node = element('today-rain');
  const points = await loadRainForecast(place).catch(() => []);
  if (!isCurrent(request)) return;
  const notice = rainNotice(points, Date.now());
  node.hidden = !notice;
  node.innerHTML = notice ? `${notice.kind === 'end' ? `雨がやむのは${tokyoTime(notice.time)}ごろの見込み`
    : notice.minutes === 0 ? 'まもなく雨の可能性' : `${notice.minutes}分後ごろから雨の可能性`}${modelNote(notice.fallback)}` : '';
}

function refreshNotices() {
  clearTimeout(warningTimer);
  clearTimeout(rainTimer);
  const request = ++generation;
  const place = selected;
  if (!place || document.hidden) return;
  const rain = () => {
    if (!isCurrent(request)) return;
    void showRain(place, request);
    rainTimer = setTimeout(rain, 15 * minute);
  };
  const warnings = () => {
    if (!isCurrent(request)) return;
    void showWarnings(place, request);
    warningTimer = setTimeout(warnings, warningTTL);
  };
  rain();
  warnings();
}

export function placeNotices(place: Place) {
  const key = `${place.latitude},${place.longitude}`;
  if (identifier === key) return;
  if (!identifier) {
    document.addEventListener('visibilitychange', refreshNotices);
    window.addEventListener('online', refreshNotices);
  }
  identifier = key;
  selected = place;
  for (const id of ['today-warnings', 'today-rain']) {
    const node = element(id);
    node.hidden = true;
    node.replaceChildren();
  }
  refreshNotices();
}
