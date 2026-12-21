import { dailyAstronomy, nightAstronomy, moonSvg, tokyoTime } from './astronomy.ts';
import type { TimeWindow } from './astronomy.ts';
import { mountSkyChart, noonMoonDetails, twilightTable } from './astronomy-view.ts';
import { characterState, noonMoon } from './character/character.ts';
import { japaneseHolidays } from './holidays.ts';
import { todayInTokyo } from './dates.ts';
import { mountPhotoRecord } from './photo-record-view.ts';
import { nightWindSummary } from './night-view.ts';
import { shootingAstronomy, showAir, showConfidence, showLocalShooting } from './shooting-view.ts';
import { historicalNightCloud, summarizeDayparts } from './hourly.ts';
import type { DailyWeather, HourlyWeather } from './open-meteo.ts';
import type { Place } from './places.ts';
import { calendarMonth, classifyWeather, compareSunshinePeriods, sampleDateKeys, sunshineRatio, wilsonInterval } from './statistics.ts';
import type { YearRange } from './statistics.ts';
import { element, forecastNote, modelFootnote, textStatus } from './ui.ts';
import { fetchWithLimit, forecastWeather, forecastWeatherFields, loadHourlyMonth } from './weather-data.ts';
import type { CalendarForecast } from './weather-data.ts';
import { googleCalendarLink } from './share.ts';

const dialog = element<HTMLDialogElement>('day-dialog');
let generation = 0;
let swipe: { x: number; y: number; top: number } | undefined;

function rate(value: number | null) { return value === null ? '—' : `${Math.round(value * 100)}%`; }
function measurement(value: number | null | undefined, unit: string) { return value == null ? '—' : `${value}${unit}`; }
function temperature(value: number | null | undefined) { return value == null ? '—' : value.toFixed(1); }
function windowText(window: TimeWindow | null, date: string) { return window ? `${tokyoTime(window.start, date)}〜${tokyoTime(window.end, date)}` : '—'; }

type Detail = {
  date: string; place: Place; elevation: number; years: YearRange; index: ReadonlyMap<string, DailyWeather>;
  smoothing: boolean; sunshineThreshold: number; shareUrl: string; useRainRating: boolean;
  forecast?: CalendarForecast;
  forecasts?: Readonly<Record<string, CalendarForecast>>;
  alternate?: () => Detail;
};

export function openDayDetail(detail: Detail) {
  const request = ++generation;
  const { date, place, elevation, years, index, smoothing, sunshineThreshold, forecast } = detail;
  const [year, month, day] = date.split('-').map(Number);
  const holiday = japaneseHolidays(year).find((entry) => entry.date === date)?.name;
  const options = { smoothing, sunshineThreshold };
  const stats = calendarMonth(index, years, year, month, options).days[day - 1];
  const rating = detail.useRainRating ? stats.rainRating : stats.rating;
  const interval = detail.useRainRating ? wilsonInterval(stats.rainCount, stats.sampleCount) : stats.sunnyInterval;
  const margin = interval ? `・誤差の目安±${((interval.upper - interval.lower) * 50).toFixed(1)}ポイント` : '';
  const comparison = compareSunshinePeriods(index, years.lastYear, month, day, options);
  const night = nightAstronomy(date, place, elevation);
  const atNight = night.moonless;
  const astronomy = dailyAstronomy(date, place, elevation);
  const moon = noonMoon(date);
  const predictedWeather = forecast && forecastWeather(forecast, sunshineThreshold);
  const speechWeather = stats.rating === '晴れやすい' ? '晴れ' : stats.rating === '崩れやすい' ? '雨' : stats.rating ? 'くもり' : null;
  const character = characterState(date, speechWeather, moon?.age);
  const dates = sampleDateKeys(years, month, day, false);
  const weatherRows = dates.map((key) => {
    const sample = index.get(key);
    const ratio = sample ? sunshineRatio(sample.sunshine, sample.daylight) : null;
    const weather = classifyWeather(sample?.precipitation ?? null, ratio, sunshineThreshold);
    const tone = weather === '晴れ' ? 'sunny' : weather === '雨' ? 'rain' : weather === 'くもり' ? 'cloud' : '';
    return { key, sample, ratio, weather, tone };
  });
  const node = element('day-content');
  element('day-title').textContent = `${year}年${month}月${day}日${holiday ? ` · ${holiday}` : ''}`;
  node.innerHTML = `<p class="detail-place"></p>${detail.alternate ? '<button type="button" id="detail-alternate">もう一方の地点の詳細</button>' : ''}
    <div class="detail-factors"><span>晴天率 <strong>${rate(stats.sunnyRate)}</strong></span><span>降水率 <strong>${rate(stats.rainRate)}</strong></span><span>${rating ?? '評価なし'}</span></div>
    <p class="muted">サンプル数${stats.sampleCount}${margin}</p>
    <p class="detail-quote"></p>
    ${forecast ? `<section class="detail-forecast"><h3>予報</h3><div class="detail-factors"><span><strong>${predictedWeather ?? '—'}</strong>${predictedWeather ? forecastNote(forecast, ...forecastWeatherFields(forecast)) : ''}</span>
      <span>最高／最低 <strong>${measurement(forecast.high, '℃')}／${measurement(forecast.low, '℃')}</strong>${forecastNote(forecast, 'high', 'low')}</span>
      <span><span>最大降水確率${forecastNote(forecast, 'precipitationProbability')}</span> <strong>${measurement(forecast.precipitationProbability, '%')}</strong></span>
      <span>降水量 <strong>${measurement(forecast.precipitation, 'mm')}</strong>${forecastNote(forecast, 'precipitation')}</span></div></section>` : ''}
    <section class="shooting-detail"><h3>撮影の見込み</h3>${nightWindSummary(forecast?.nightWeather?.wind, true)}${shootingAstronomy(date, place, elevation, night, astronomy)}
      <div class="local-shooting" hidden></div><p class="distant-view" hidden></p><p class="forecast-confidence" hidden></p></section>
    <section class="photo-record"><h3>記録</h3>
      <form><div class="photo-fields"><label><input name="went" type="checkbox">撮影に行った</label>
      <label>評価 <select name="rating"><option value="">未評価</option><option>◎</option><option>○</option><option>△</option></select></label></div>
      <label class="photo-memo">メモ <textarea name="memo" maxlength="200" rows="2" placeholder="200字まで"></textarea></label>
      <button type="submit" disabled>記録を保存</button></form>
      <p class="photo-weather muted" hidden></p><p role="status" class="muted"></p></section>
    <section><h3>各年の天気</h3><div class="weather-strip" aria-label="各年の天気">${weatherRows.map(({ key, weather, tone }) => `<span class="strip-${tone}" title="${key.slice(0, 4)}年 ${weather ?? '欠測'}">${key.slice(2, 4)}</span>`).join('')}</div>
    <div class="strip-key"><span class="strip-sunny">晴れ</span><span class="strip-cloud">くもり</span><span class="strip-rain">雨</span></div>
    <table class="weather-table"><thead><tr><th scope="col">年</th><th scope="col">天気</th><th scope="col">日照率</th><th scope="col">降水量</th><th scope="col">最高／最低（℃）</th></tr></thead><tbody>${weatherRows.map(({ key, weather, ratio, sample }) => `<tr><th scope="row">${key.slice(0, 4)}</th><td>${weather ?? '—'}</td><td>${rate(ratio)}</td><td>${measurement(sample?.precipitation, 'mm')}</td><td>${temperature(sample?.high)}／${temperature(sample?.low)}</td></tr>`).join('')}</tbody></table></section>
    <section><h3>時間帯別晴天率</h3><p id="hourly-status" role="status">時間別のデータを取得しています。</p><div id="dayparts" class="dayparts" aria-busy="true"><span>朝 <i class="detail-skeleton"></i></span><span>昼 <i class="detail-skeleton"></i></span><span>夕方 <i class="detail-skeleton"></i></span></div></section>
    <section><h3>太陽と月</h3><dl class="detail-astro">
      ${['日の出', '日の入り', '月の出', '月の入り'].map((label) => { const event = astronomy.directions.find((entry) => entry.label === label); return `<div><dt>${label}</dt><dd>${event ? `${tokyoTime(event.time)}・${Math.round(event.bearing) % 360}°` : '—'}</dd></div>`; }).join('')}
      <div><dt>ゴールデンアワー</dt><dd>${astronomy.golden.map((window) => windowText(window, date)).join('／')}</dd></div><div><dt>ブルーアワー</dt><dd>${astronomy.blue.map((window) => windowText(window, date)).join('／')}</dd></div>
      <div><dt>正午の月齢</dt><dd class="detail-moon moon-value">${moonSvg(date)}<span>${moon ? `${moon.age.toFixed(1)} ${moon.name}（${moon.reading}）` : '—'}</span></dd><dd>${noonMoonDetails(date)}</dd></div>
      ${astronomy.fullMoon ? `<div><dt>満月</dt><dd>${tokyoTime(astronomy.fullMoon)}</dd></div>` : ''}
    </dl>${twilightTable(astronomy)}<button type="button" id="view-directions">方角を地図で見る</button></section>
    <section class="sky-motion"><h3>1日の太陽と月の動き</h3><div id="sky-motion-chart"></div></section>
    <section><h3>星空に向く夜</h3><p>月の沈み〜薄明の始まり（日没後、月が地平線下の時間帯）</p><p>${atNight.length ? atNight.map((window) => windowText(window, date)).join('／') : '該当する時間帯なし'}</p><p id="night-cloud" class="muted">${atNight.length ? '過去の雲量を確認しています。' : ''}</p></section>
    <section><h3>10年と30年の晴天率</h3><p>過去10年 <strong>${rate(comparison.tenYearRate)}</strong>　過去30年 <strong>${rate(comparison.thirtyYearRate)}</strong>${comparison.trend ? `　${comparison.trend}` : ''}</p></section>
    <a id="add-calendar" class="action-link" target="_blank" rel="noopener noreferrer">Googleカレンダーに追加</a>
    <p class="model-footnote">${modelFootnote}</p>`;
  node.querySelector('.detail-place')!.textContent = place.name;
  node.querySelector('.detail-quote')!.textContent = character.line;
  const today = todayInTokyo();
  mountSkyChart(element('sky-motion-chart'), date, place, elevation, astronomy);
  if (forecast) showLocalShooting(node.querySelector('.local-shooting')!, date, today, place, astronomy);
  showAir(node.querySelector('.distant-view')!, date, today, place);
  showConfidence(node.querySelector('.forecast-confidence')!, [{ date, forecast: detail.forecast }], today, place, sunshineThreshold);
  mountPhotoRecord(node.querySelector('.photo-record')!, place, date, today);
  const sunTime = (label: string) => {
    const event = astronomy.directions.find((entry) => entry.label === label);
    return event ? tokyoTime(event.time, date) : '—';
  };
  element<HTMLAnchorElement>('add-calendar').href = googleCalendarLink(date, place.name, [
    `晴天率${rate(stats.sunnyRate)}・降水率${rate(stats.rainRate)}・3段階評価 ${rating ?? 'データなし'}`,
    `月齢 ${moon ? `${moon.age.toFixed(1)} ${moon.name}` : '—'}`,
    `日の出 ${sunTime('日の出')}／日の入り ${sunTime('日の入り')}`,
    `ゴールデンアワー ${astronomy.golden.map((window) => windowText(window, date)).join('／')}`,
  ], detail.shareUrl);
  element('detail-alternate')?.addEventListener('click', () => { if (detail.alternate) openDayDetail(detail.alternate()); });
  element('view-directions').addEventListener('click', async () => {
    try {
      const { openMapPicker } = await import('./map-picker.ts');
      if (request === generation && dialog.open) await openMapPicker(place, undefined, date, elevation, {
        threshold: sunshineThreshold,
        known: { place, index, lastYear: years.lastYear, forecasts: detail.forecasts ?? (forecast ? { [date]: forecast } : {}) },
      });
    } catch { textStatus(element('hourly-status'), '方角の地図を開けませんでした。'); }
  });
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  const selectedDates = sampleDateKeys(years, month, day, smoothing);
  const daily = selectedDates.flatMap((key) => index.get(key) ?? []);
  const usable = () => request === generation && dialog.open;
  const finish = (hours: ReadonlyMap<string, HourlyWeather>) => {
    if (!usable()) return;
    const dayparts = element('dayparts');
    dayparts.setAttribute('aria-busy', 'false');
    dayparts.innerHTML = summarizeDayparts(daily, hours, sunshineThreshold).map(({ name, sunnyRate, sampleCount }) =>
      `<span>${name} <strong>${rate(sunnyRate)}</strong><small>${sampleCount}件</small></span>`).join('');
    textStatus(element('hourly-status'), '');
    const cloud = historicalNightCloud(date, atNight, selectedDates, hours);
    if (atNight.length) {
      const enoughDark = atNight.reduce((sum, window) => sum + window.end - window.start, 0) >= 7200_000;
      element('night-cloud').textContent = cloud.mean === null ? '過去の雲量データなし' : `過去平均雲量 ${Math.round(cloud.mean)}%（${cloud.count}件）${enoughDark && cloud.mean <= 40 ? '・星空に向く夜' : ''}`;
    }
  };
  if (!daily.length) finish(new Map());
  else void loadHourlyMonth(place, [...new Set(dates.map((key) => Number(key.slice(0, 4))))], month,
    fetchWithLimit((waiting) => { if (usable()) textStatus(element('hourly-status'), waiting ? 'データ取得の上限に達したため少し待っています' : '時間別のデータを取得しています。'); }), usable,
  ).then(finish).catch(() => {
    if (!usable()) return;
    finish(new Map());
    textStatus(element('hourly-status'), '時間別の気象データを取得できませんでした。詳細を開き直して再試行できます。');
  });
}

element('day-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => { if (!dialog.open) generation += 1; });
dialog.addEventListener('click', (event) => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
});
dialog.addEventListener('touchstart', (event) => {
  const touch = event.touches[0];
  if (touch && matchMedia('(max-width: 767px)').matches) swipe = { x: touch.clientX, y: touch.clientY, top: dialog.scrollTop };
}, { passive: true });
dialog.addEventListener('touchend', (event) => {
  const touch = event.changedTouches[0];
  if (swipe && touch && swipe.top === 0 && touch.clientY - swipe.y > 70 && Math.abs(touch.clientX - swipe.x) < 60) dialog.close();
  swipe = undefined;
}, { passive: true });
