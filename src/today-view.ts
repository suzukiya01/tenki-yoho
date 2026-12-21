import { dailyAstronomy, moonIllumination, moonSvg, nightAstronomy, tokyoTime } from './astronomy.ts';
import type { TimeWindow } from './astronomy.ts';
import { noonMoonDetails, twilightTable } from './astronomy-view.ts';
import type { noonMoon } from './character/character.ts';
import { addDays, weekday } from './dates.ts';
import { dateLabel } from './forecast-overview.ts';
import { japaneseHolidays } from './holidays.ts';
import { moonDuringSkyHours, nextSkyChances } from './night-forecast.ts';
import { nightWindLabel, nightWindSummary } from './night-view.ts';
import type { Place } from './places.ts';
import { skyOutlook } from './sky-outlook.ts';
import { shootingAstronomy, showAir, showLocalShooting } from './shooting-view.ts';
import type { WeatherRating } from './statistics.ts';
import { element, forecastNote, modelFootnote, modelNote, renderIcons, weatherIcon } from './ui.ts';
import { FORECAST_SOURCE, GSM_LEAD_DAYS, forecastWeather, forecastWeatherFields } from './weather-data.ts';
import type { CalendarForecast } from './weather-data.ts';
import { formatWindSpeed, windInMetersPerSecond } from './wind.ts';

const fetchedTime = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
type Today = {
  date: string; place: Place; elevation: number; forecasts: Readonly<Record<string, CalendarForecast>>; pending: boolean; threshold: number;
  moon: ReturnType<typeof noonMoon>; stats?: { sunnyRate: number | null; rating: WeatherRating | null };
};

function format(value: number | null | undefined, unit: string, digits = 0) {
  return value == null ? '—' : `${value.toFixed(digits)}${unit}`;
}

function periodText(window: TimeWindow | null) {
  return window ? `${tokyoTime(window.start)}〜${tokyoTime(window.end)}` : '—';
}

function skyChances(date: string, forecasts: Today['forecasts'], place: Place, elevation: number) {
  const nights = Object.fromEntries(Object.entries(forecasts).flatMap(([day, forecast]) =>
    forecast.nightWeather ? [[day, forecast.nightWeather] as const] : []));
  const { candidates, through } = nextSkyChances(nights, (day) => moonDuringSkyHours(day, place, elevation));
  if (!through) return '';
  if (!candidates.length) {
    const [, month, day] = through.split('-').map(Number);
    return `<p class="sky-chances sky-chances-empty">予報の範囲（〜${month}/${day}）に星空チャンスはなさそう</p>`;
  }
  const gsm = addDays(date, GSM_LEAD_DAYS);
  return `<section class="sky-chances" aria-labelledby="sky-chances-title"><h3 id="sky-chances-title">次の星空チャンス</h3>
    <ul>${candidates.map((night) => `<li><button type="button" data-sky-date="${night.date}">
      <span><strong>${dateLabel(night.date).value}の夜</strong>${modelNote(night.fallback)}${night.date >= gsm ? ' <small>粗い予報</small>' : ''}</span>
      <span>雲量${Math.round(night.cloud)}%・${night.moonlight === 0 ? '月明かりなし' : '月明かり少なめ'}・風 ${nightWindLabel(night.wind)}</span>
    </button></li>`).join('')}</ul>
    ${candidates.some(({ wind }) => !wind.gustComplete) ? '<p class="notice-source">最大瞬間風速は取得できた時間帯のみ使用</p>' : ''}</section>`;
}

let lastAstronomy: { key: string; value: ReturnType<typeof dailyAstronomy>; night: ReturnType<typeof nightAstronomy>; shooting?: string } | undefined;

export function renderToday({ date, place, elevation, forecasts, pending, threshold, moon, stats }: Today) {
  const [year, month, day] = date.split('-').map(Number);
  const holiday = year >= 2016 && year <= 2099 ? japaneseHolidays(year).find((item) => item.date === date)?.name : undefined;
  const forecast = forecasts[date];
  const weather = forecast ? forecastWeather(forecast, threshold) : null;
  const key = `${date}:${place.latitude}:${place.longitude}:${elevation}`;
  if (lastAstronomy?.key !== key) lastAstronomy = { key, value: dailyAstronomy(date, place, elevation), night: nightAstronomy(date, place, elevation) };
  const { value: astro, night } = lastAstronomy;
  const outlook = night.window && forecast?.nightCloud?.length ? skyOutlook(night.window, night.moonless,
    moonIllumination((night.window.start + night.window.end) / 2), forecast.nightCloud) : null;
  const time = (label: string) => {
    const event = astro.directions.find((entry) => entry.label === label);
    return event ? tokyoTime(event.time) : '—';
  };
  const note = stats?.sunnyRate != null ? format(stats.sunnyRate * 100, '%', 1) : '—';
  const status = pending ? '予報を読み込んでいます' : '予報を取得できませんでした';
  const updated = forecast && new Date(forecast.fetchedAt);
  const maximumWind = forecast?.windSpeed == null ? null : windInMetersPerSecond(forecast.windSpeed);
  const node = element('today-content');
  const open = node.querySelector<HTMLDetailsElement>('.shooting-today')?.open ?? matchMedia('(min-width: 768px)').matches;
  node.innerHTML = `<div class="today-heading"><h2 id="today-title">今日 <time datetime="${date}">${month}月${day}日（${'日月火水木金土'[weekday(date)]}）</time></h2><p class="today-place"></p></div>
    <div class="today-layout"><div class="today-main">
      <div class="today-forecast"><span class="today-label">予報</span><span class="today-condition">${weatherIcon(weather)}<span>${weather ?? status}${weather && forecast ? forecastNote(forecast, ...forecastWeatherFields(forecast)) : ''}</span></span><div class="today-temperatures"><span><small>最高</small> <strong>${format(forecast?.high, '℃')}</strong>${forecastNote(forecast, 'high')}</span><span><small>最低</small> <strong>${format(forecast?.low, '℃')}</strong>${forecastNote(forecast, 'low')}</span></div></div>
      <p class="forecast-source">${FORECAST_SOURCE}${updated ? `<span>取得 <time datetime="${updated.toISOString()}">${fetchedTime.format(updated)}</time>（JST）</span>` : ''}</p>
      ${skyChances(date, forecasts, place, elevation)}
      <button type="button" id="open-opportunities" aria-haspopup="dialog">写真の機会</button>
      <dl class="today-measures"><div><dt>最大降水確率${forecastNote(forecast, 'precipitationProbability')}</dt><dd>${format(forecast?.precipitationProbability, '%')}</dd></div><div><dt>降水量</dt><dd>${format(forecast?.precipitation, 'mm', 1)}${forecastNote(forecast, 'precipitation')}</dd></div><div><dt>日照時間</dt><dd>${format(forecast?.sunshine == null ? null : forecast.sunshine / 3600, '時間', 1)}${forecastNote(forecast, 'sunshine')}</dd></div><div><dt>最大風速</dt><dd>${formatWindSpeed(maximumWind)}${forecastNote(forecast, 'windSpeed')}</dd></div><div><dt>平均湿度</dt><dd>${format(forecast?.humidity, '%')}${forecastNote(forecast, 'humidity')}</dd></div></dl>
      <dl class="today-astro"><div><dt>日の出／日の入り</dt><dd>${time('日の出')}／${time('日の入り')}</dd></div><div><dt>ゴールデンアワー</dt><dd>朝 ${periodText(astro.golden[0])}<br>夕 ${periodText(astro.golden[1])}</dd></div><div><dt>ブルーアワー</dt><dd>朝 ${periodText(astro.blue[0])}<br>夕 ${periodText(astro.blue[1])}</dd></div></dl>
      <details class="today-twilight"${node.querySelector<HTMLDetailsElement>('.today-twilight')?.open ? ' open' : ''}><summary>薄明の時刻</summary>${twilightTable(astro)}</details>
      <dl class="today-astro today-night"><div><dt>月齢</dt><dd class="moon-value">${moonSvg(date)}<span>${moon ? `${moon.age.toFixed(1)} ${moon.name}（${moon.reading}）` : '—'}</span></dd><dd>${noonMoonDetails(date)}</dd></div><div><dt>月の出／月の入り</dt><dd>${time('月の出')}／${time('月の入り')}</dd></div><div><dt>今夜の星空の見込み</dt><dd>${outlook ? `<strong>${outlook.label}</strong><br><small>夜間平均雲量 ${format(outlook.cloud, '%')}</small>` : '—'}</dd></div></dl>
    </div><aside class="today-aside" aria-label="過去の統計">
      <div class="today-historical"><span class="today-label">過去の統計</span><span>この日の晴天率（10年）</span><strong>${note}</strong><span>${stats?.rating ?? '—'}</span></div>
    </aside></div>
    <details class="shooting-today"${open ? ' open' : ''}><summary>撮影の見込み</summary>
      <div class="shooting-content">${nightWindSummary(forecast?.nightWeather?.wind)}<div class="local-shooting" hidden></div><p class="distant-view" hidden></p><div class="shooting-astronomy"></div></div>
    </details><p class="model-footnote">${modelFootnote}</p>`;
  node.querySelector('.today-place')!.textContent = holiday ? `${place.name} · ${holiday}` : place.name;
  const details = node.querySelector<HTMLDetailsElement>('.shooting-today')!;
  const astronomySlot = details.querySelector<HTMLElement>('.shooting-astronomy')!;
  const memo = lastAstronomy;
  const loadShooting = () => {
    if (!details.open || !details.isConnected || astronomySlot.childElementCount) return;
    astronomySlot.innerHTML = memo.shooting ??= shootingAstronomy(date, place, elevation, night, astro);
    showAir(details.querySelector('.distant-view')!, date, date, place);
    if (forecast) showLocalShooting(details.querySelector('.local-shooting')!, date, date, place, astro);
  };
  details.addEventListener('toggle', loadShooting);
  loadShooting();
  renderIcons(node);
}
