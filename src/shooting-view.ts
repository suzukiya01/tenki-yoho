import { aboveAltitude, dailyAstronomy, equatorialAltitude, milkyWayWindows, moonIllumination, nightAstronomy, tokyoTime } from './astronomy.ts';
import { noonMoon } from './character/character.ts';
import { activeShowers } from './data/meteor-showers.ts';
import { addDays } from './dates.ts';
import { confidenceCredit } from './forecast-overview.ts';
import { fogOnDay, glowNear, loadPhotoForecast } from './local-forecast.ts';
import type { Place } from './places.ts';
import { modelNote } from './ui.ts';
import { AIR_FORECAST_DAYS, forecastConfidence, loadAir, loadEnsemble } from './shooting-weather.ts';
import { forecastWeather } from './weather-data.ts';
import type { Forecast } from './weather-data.ts';

type Night = ReturnType<typeof nightAstronomy>;
type Astro = ReturnType<typeof dailyAstronomy>;
const oneDay = 86400_000;

export function shootingAstronomy(date: string, place: Place, elevation: number, night: Night, astro: Astro) {
  const visible = milkyWayWindows(night.window, place, elevation);
  const range = (start: number, end: number) => `${tokyoTime(start, date)}〜${tokyoTime(end, date)}`;
  const showers = activeShowers(date);
  const noon = Date.parse(`${date}T12:00:00+09:00`);
  const next = showers.length ? dailyAstronomy(addDays(date, 1), place, elevation) : undefined;
  const eventTime = (label: string) => {
    const event = [...astro.directions, ...(next?.directions ?? [])].find((entry) => entry.label === label && entry.time >= noon && entry.time < noon + oneDay);
    return event ? tokyoTime(event.time, date) : 'なし';
  };
  const showerRows = showers.map((shower) => {
    const altitude = equatorialAltitude(place, elevation, shower.ra, shower.dec);
    const radiant = aboveAltitude({ start: noon, end: noon + oneDay }, altitude, 0);
    const rise = radiant.find(({ start }) => start > noon);
    const moonAge = noonMoon(date);
    const moonless = night.moonless.reduce((sum, window) => sum + window.end - window.start, 0);
    const length = night.window ? night.window.end - night.window.start : 0;
    const light = length ? moonIllumination((night.window!.start + night.window!.end) / 2) * (1 - moonless / length) : null;
    const influence = light === null ? '判定なし' : light < .15 ? '小さい' : light < .45 ? 'ややあり' : '大きい';
    const peak = shower.date.split('-').map(Number);
    const from = shower.start.split('-').map(Number);
    const to = shower.end.split('-').map(Number);
    const zenithRate = shower.zhr.endsWith('以上') ? shower.zhr.replace('以上', '個以上') : `約${shower.zhr}個`;
    return `<div class="meteor-detail"><h4>${shower.name}</h4><p>極大 ${peak[1]}月${peak[2]}日 ${tokyoTime(shower.time)}ごろ${shower.estimated ? '（推算）' : ''}・1時間あたり${zenithRate}（ZHR）</p>
      <p class="muted">活動期間 ${from[0]}/${from[1]}〜${to[0]}/${to[1]}<br>放射点 ${rise ? tokyoTime(rise.start, date) + 'に昇る' : radiant.length ? 'すでに昇っている' : '地平線上に昇らない'}</p>
      <p class="muted">月明かりの影響 ${influence}・月齢 ${moonAge?.age.toFixed(1) ?? '—'}<br>月の出 ${eventTime('月の出')}／月の入り ${eventTime('月の入り')}</p></div>`;
  });
  return `<p class="milky-way">${visible.length ? `天の川の見ごろ ${visible.map(({ start, end }) => range(start, end)).join('／')}` : 'この時期は天の川の中心が見えません'}</p>${showerRows.join('')}`;
}

export function showAir(target: HTMLElement, date: string, today: string, place: Place) {
  if (date < today || date > addDays(today, AIR_FORECAST_DAYS - 1)) return;
  void loadAir(place, today).then((days) => {
    const data = days[date];
    if (!target.isConnected || !data) return;
    target.textContent = `遠景のすっきり度：${data.label}${data.dusty ? '・黄砂あり' : ''}`;
    if (data.pm25 !== null) target.title = `昼間の平均 PM2.5 ${data.pm25.toFixed(1)}µg/m³`;
    target.hidden = false;
  }).catch(() => undefined);
}

export function showLocalShooting(target: HTMLElement, date: string, today: string, place: Place, astro: Astro) {
  void loadPhotoForecast(place, today).then((data) => {
    if (!target.isConnected) return;
    const color = [['朝焼け', '日の出'], ['夕焼け', '日の入り']].flatMap(([label, event]) => {
      const crossing = astro.directions.find((direction) => direction.label === event);
      const rating = glowNear(data.hours, crossing?.time);
      return rating ? [`<span>${label}：<strong>${rating.label}</strong>${modelNote(rating.fallback)}</span>`] : [];
    });
    const fog = fogOnDay(data, date);
    target.innerHTML = `${color.length ? `<p class="glow-rating">${color.join('')}</p>
      <small class="muted">上空の雲が適度にあり、低い雲が少ないと焼けやすい</small>` : ''}
      ${fog ? `<p class="fog-rating">${fog.kind}：<strong>${fog.label}</strong>${modelNote(fog.fallback)}</p>` : ''}`;
    target.hidden = !color.length && !fog;
  }).catch(() => undefined);
}

export function showConfidence(target: HTMLElement, dates: { date: string; label?: string; forecast?: Forecast }[],
  today: string, place: Place, threshold: number) {
  const end = addDays(today, 7);
  const available = dates.flatMap(({ date, label, forecast }) => {
    if (!forecast || date < today || date > end) return [];
    const weather = forecastWeather(forecast, threshold);
    return weather && weather !== '雪' ? [{ date, label, weather, daylight: forecast.daylight }] : [];
  });
  if (!available.length) return;
  void loadEnsemble(place, today).then((summaries) => {
    if (!target.isConnected) return;
    const results = available.flatMap(({ date, label, weather, daylight }) => {
      const result = forecastConfidence(summaries[date] ?? [], weather, daylight ?? 0, threshold);
      return result ? [`${label ? label + '　' : ''}${weather}の確からしさ：${result.label}（メンバーの${result.percent}%が${weather}）`] : [];
    });
    target.replaceChildren(...results.map((text) => Object.assign(document.createElement('span'), { textContent: text })));
    if (results.length) target.append(Object.assign(document.createElement('small'), {
      textContent: confidenceCredit(), className: 'muted',
    }));
    target.hidden = !results.length;
  }).catch(() => undefined);
}
