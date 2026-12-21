import { moonSvg } from './astronomy.ts';
import { addDays, weekday } from './dates.ts';
import { japaneseHolidays } from './holidays.ts';
import { nightWindLabel } from './night-view.ts';
import type { DailyWeather } from './open-meteo.ts';
import type { Place } from './places.ts';
import { forecastConfidence, loadEnsemble } from './shooting-weather.ts';
import { calendarMonth } from './statistics.ts';
import type { StatisticsOptions, YearRange } from './statistics.ts';
import { element, forecastNote, modelFootnote, modelNote, renderIcons, weatherIcon } from './ui.ts';
import { GSM_LEAD_DAYS, forecastWeather, forecastWeatherFields } from './weather-data.ts';
import type { CalendarForecast } from './weather-data.ts';

type Day = ReturnType<typeof calendarMonth>['days'][number];
export type ForecastIndex = Readonly<Record<string, CalendarForecast>>;
export type WeatherIndex = ReadonlyMap<string, DailyWeather>;
export function statsForDates(dates: string[], index: WeatherIndex, years: YearRange, settings: StatisticsOptions) {
  const months = new Map<string, Day[]>();
  return new Map(dates.map((date) => {
    const key = date.slice(0, 7);
    const [year, month, day] = date.split('-').map(Number);
    let days = months.get(key);
    if (!days) {
      days = calendarMonth(index, years, year, month, settings).days;
      months.set(key, days);
    }
    return [date, days[day - 1]];
  }));
}

export function dateLabel(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  const dow = weekday(date);
  const holiday = year >= 2016 && year <= 2099 ? japaneseHolidays(year).find((item) => item.date === date)?.name : undefined;
  return {
    value: `${month}/${day}（${'日月火水木金土'[dow]}）`,
    tone: holiday || dow === 0 ? 'sunday' : dow === 6 ? 'saturday' : '',
    holiday,
  };
}

export function overviewForecast(record: CalendarForecast | undefined, threshold: number) {
  if (!record) return '';
  const weather = forecastWeather(record, threshold);
  return `<span class="overview-weather">${weatherIcon(weather)}<span>${weather ?? '—'}${weather ? forecastNote(record, ...forecastWeatherFields(record)) : ''}</span></span>
    <span class="overview-temperatures">${record.high ?? '—'}／${record.low ?? '—'}℃${forecastNote(record, 'high', 'low')}</span>
    <span class="overview-rain">降水 ${record.precipitationProbability == null ? '—' : `${record.precipitationProbability}%`}</span>`;
}

export function probabilityHeading(forecasts: (CalendarForecast | undefined)[]) {
  return `降水確率${modelNote(forecasts.some((forecast) => forecast?.fallback.includes('precipitationProbability')))}`;
}

export function confidenceCredit() { return '確からしさ：米国GFSアンサンブルによる目安'; }

export function renderWeekly(today: string, place: Place, forecasts: ForecastIndex, index: WeatherIndex, years: YearRange, settings: Required<StatisticsOptions>) {
  const panel = element('weekly-forecast');
  const grid = element('weekly-days');
  const credit = element('weekly-confidence-source');
  const dates = Array.from({ length: 7 }, (_, i) => addDays(today, i + 1)).filter((date) => forecasts[date]);
  panel.hidden = !dates.length;
  credit.hidden = true;
  if (!dates.length) { grid.replaceChildren(); return; }
  element('weekly-rain-heading').innerHTML = probabilityHeading(dates.map((date) => forecasts[date]));
  element('weekly-wind-heading').hidden = !dates.some((date) => forecasts[date].nightWeather);
  element('weekly-model-source').textContent = modelFootnote;
  const stats = statsForDates(dates, index, years, settings);
  const boundary = dates.find((date) => date >= addDays(today, GSM_LEAD_DAYS));
  grid.innerHTML = dates.map((date) => {
    const { value, tone, holiday } = dateLabel(date);
    const rate = stats.get(date)?.sunnyRate;
    const wind = forecasts[date].nightWeather?.wind;
    return `<button type="button" class="weekly-day${date === boundary ? ' gsm-start' : ''}" data-weekly-date="${date}">
      ${date === boundary ? '<span class="weekly-transition">ここから粗い予報（GSM）</span>' : ''}
      <span class="weekly-date ${tone}"><span class="weekly-date-line"><span>${value}</span>${moonSvg(date)}</span>${holiday ? `<small>${holiday}</small>` : ''}</span>
      ${overviewForecast(forecasts[date], settings.sunshineThreshold)}
      <span class="weekly-night-info"><small class="weekly-agreement" hidden></small>${wind ? `<small class="weekly-wind"><span class="sr-only">夜間の風 </span>${nightWindLabel(wind)}</small>` : ''}</span>
      <small class="overview-stat">過去の晴天率 ${rate == null ? '—' : Math.round(rate * 100) + '%'}</small>
    </button>`;
  }).join('');
  renderIcons(grid);
  const slots = grid.querySelectorAll<HTMLElement>('.weekly-agreement');
  credit.textContent = confidenceCredit();
  void loadEnsemble(place, today).then((data) => {
    let shown = false;
    dates.forEach((date, i) => {
      const slot = slots[i];
      if (!slot.isConnected) return;
      const record = forecasts[date];
      const weather = forecastWeather(record, settings.sunshineThreshold);
      const consistency = weather && weather !== '雪' ? forecastConfidence(data[date] ?? [], weather,
        record.daylight ?? 0, settings.sunshineThreshold) : null;
      if (!consistency) return;
      slot.textContent = `${weather}の確からしさ ${consistency.label}（${consistency.percent}%）`;
      slot.hidden = false;
      shown = true;
    });
    if (shown) credit.hidden = false;
  }).catch(() => undefined);
}

export function comparisonDates(today: string) {
  const saturday = addDays(today, ((12 - weekday(today)) % 7) + 1);
  return [today, addDays(today, 1), addDays(today, 2), saturday, addDays(saturday, 1)];
}

type Rankable = { forecast?: CalendarForecast; rate?: number | null };
export function bestLocation(rows: Rankable[], threshold: number) {
  const forecasts = rows.flatMap((row, index) => {
    const weather = row.forecast && forecastWeather(row.forecast, threshold);
    return weather ? [{ index, clear: weather === '晴れ', probability: row.forecast?.precipitationProbability ?? Infinity }] : [];
  });
  if (forecasts.length) {
    forecasts.sort((a, b) => Number(b.clear) - Number(a.clear) || a.probability - b.probability);
    return forecasts[0].index;
  }
  let best = -1;
  for (const [i, row] of rows.entries()) if (row.rate != null && (best < 0 || row.rate > rows[best].rate!)) best = i;
  return best;
}
