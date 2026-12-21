import { addDays, dateKey, weekday } from './dates.ts';
import { japaneseHolidays } from './holidays.ts';
import { calendarMonth, compareSunshinePeriods, DAY_RATING_POINTS, monthlySummaries } from './statistics.ts';
import type { DailyWeather } from './open-meteo.ts';
import { element, forecastNote, modelFootnote, renderIcons } from './ui.ts';
import { fullMoonOn, moonSvg } from './astronomy.ts';
import { forecastWeather, forecastWeatherFields } from './weather-data.ts';
import type { CalendarForecast } from './weather-data.ts';
import { peakShowers } from './data/meteor-showers.ts';
import { formatWindSpeed, windInMetersPerSecond, WIND_UNIT } from './wind.ts';

export type Metric = keyof typeof metricNames;
export const metricNames = { sunny: '晴天率', rain: '降水率', temp: '気温', cloud: '雲量', wind: '風速', humidity: '湿度', snow: '降雪率' } as const;
const metrics = { sunny: 'sunnyRate', rain: 'rainRate', temp: 'high', cloud: 'cloudCover', wind: 'windSpeed', humidity: 'humidity', snow: 'snowfallRate' } as const;
const ranges = { sunny: [10, 85], rain: [0, 70], temp: [-5, 30], cloud: [0, 100], wind: [0, 40], humidity: [0, 100], snow: [0, 100] } as const;
const signs = { 晴れやすい: '◎', ふつう: '○', 崩れやすい: '▽' } as const;
const allLevels = [0, 1, 2, 3, 4, 5, 6];
const numericPart = (value: string) => value.replace(/[℃%]$/, '');
const otherSummaryLabels = { cloud: '平均雲量', wind: '平均風速', humidity: '平均湿度', snow: '降雪率' } as const;
const meteorIcon = '<svg class="meteor-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="5" cy="11.5" r="2.1"/><path d="M6.8 10.2 13 4m-8 2 3-3m2 10 4-4"/></svg>';

type Month = ReturnType<typeof calendarMonth>;
type Monthly = ReturnType<typeof monthlySummaries>;
export type DailyIndex = ReadonlyMap<string, DailyWeather>;
export type Settings = {
  year: number; month: number; metric: Metric; today: string; chartOffset: number; firstYear: number; lastYear: number;
  smoothing: boolean; sunshineThreshold: number; loading: boolean;
  comparison?: DailyIndex; forecast: Readonly<Record<string, CalendarForecast>>; secondForecast?: Readonly<Record<string, CalendarForecast>>;
  stars: ReadonlySet<string>; filtered: ReadonlySet<string>; recorded: ReadonlySet<string>;
};

function metricValue(metric: Metric, value: number | null, includeWindUnit = false) {
  if (metric === 'wind') return formatWindSpeed(value === null ? null : windInMetersPerSecond(value), includeWindUnit);
  if (metric === 'cloud' || metric === 'humidity') return value === null ? '—' : `${Math.round(value)}%`;
  return format(value, metric === 'temp' ? '℃' : '%');
}

function chartValue(metric: Metric, value: number) {
  return metric === 'sunny' || metric === 'rain' || metric === 'snow' ? value * 100 : value;
}

function format(value: number | null, unit: '%' | '℃') {
  return value === null ? '—' : `${unit === '%' ? Math.round(value * 100) : value}${unit}`;
}

function colorLevel(metric: Metric, value: number | null) {
  if (value === null) return '';
  const [min, max] = ranges[metric];
  const scale = chartValue(metric, value);
  return Math.max(0, Math.min(6, Math.round(6 * (scale - min) / (max - min))));
}

function renderDays(index: DailyIndex, data: Month, comparison: Month | undefined, settings: Settings) {
  const { year, month, metric, today, lastYear, smoothing, sunshineThreshold, loading } = settings;
  const holidays = new Map(japaneseHolidays(year).map((holiday) => [holiday.date, holiday.name]));
  const start = weekday(dateKey(year, month, 1));
  const stars = new Set((metric === 'rain' ? data.rainTop : data.sunnyTop).map(({ day }) => day));
  const days = element('calendar-days');
  days.setAttribute('role', 'group');
  days.setAttribute('aria-label', `${year}年${month}月の${metricNames[metric]}`);
  days.innerHTML = '<div class="gap-cell" aria-hidden="true"></div>'.repeat(start) + data.days.map((day) => {
    const date = dateKey(year, month, day.day);
    const holiday = holidays.get(date);
    const dow = weekday(date);
    const weekend = holiday || dow === 0 ? 'sunday' : dow === 6 ? 'saturday' : '';
    const value = day[metrics[metric]];
    const main = metricValue(metric, value);
    const temperature = metric === 'temp' || metric === 'sunny' || metric === 'rain';
    const sub = metric === 'temp' ? format(day.low, '℃') : `${day.high ?? '—'}/${day.low ?? '—'}`;
    const trend = day.sampleCount ? compareSunshinePeriods(index, lastYear, month, day.day, { smoothing, sunshineThreshold }).trend : null;
    const trendText = trend === '↑' ? '直近10年で晴天率が上昇' : '直近10年で晴天率が低下';
    const starred = stars.has(day.day) && (metric === 'sunny' || metric === 'rain');
    const rating = metric === 'rain' ? day.rainRating : day.rating;
    const other = comparison?.days[day.day - 1];
    const otherValue = other ? metricValue(metric, other[metrics[metric]]) : '';
    const predictions = [settings.forecast[date], settings.secondForecast?.[date]];
    const forecast = predictions.flatMap((item, side) => {
      if (!item) return [];
      const weather = forecastWeather(item, sunshineThreshold);
      return weather ? [{ value: `${comparison ? `${side + 1} ` : ''}${weather} ${item.high ?? '—'}/${item.low ?? '—'}`,
        note: forecastNote(item, ...forecastWeatherFields(item), 'high', 'low') }] : [];
    });
    const night = settings.stars.has(date);
    const meteors = peakShowers(date);
    const bonus = night && [addDays(date, -1), date, addDays(date, 1)].some((key) => peakShowers(key).length);
    const recorded = settings.recorded.has(date);
    const supermoon = fullMoonOn(date)?.kind === 'スーパームーン';
    const label = [
      `${month}月${day.day}日`, holiday, date === today ? '今日' : '', `${metricNames[metric]} ${metricValue(metric, value, true)}`,
      other ? `地点2 ${metricValue(metric, other[metrics[metric]], true)}` : '', temperature && !other ? (metric === 'temp' ? `平均最低 ${sub}` : `平均最高／最低 ${sub}℃`) : '', rating, trend ? trendText : '',
      starred ? '上位3日' : '', night ? '星空に向く夜' : '', bonus ? '流星群の極大前後' : '',
      ...meteors.map(({ name }) => `${name}の極大`), supermoon ? 'スーパームーン' : '', recorded ? '撮影の記録あり' : '',
      ...forecast.map(({ value, note }) => value + (note ? '（別モデルの補完値を含む）' : '')), `${day.sampleCount}サンプル`,
    ].filter(Boolean).join('、');
    return `<button type="button" aria-label="${label}" class="cell${holiday ? ' has-holiday' : ''}${date === today ? ' today' : ''}${loading ? ' skeleton' : ''}${settings.filtered.has(date) ? ' candidate-day' : ''}${other ? ' paired-cell' : ''}${recorded ? ' has-photo' : ''}" data-date="${date}" data-mode="${metric}" data-level="${colorLevel(metric, value)}">
      <span class="cell-top"><span class="date-part ${weekend}"><span class="date-number">${day.day}</span>${holiday ? `<span class="holiday-name"><span class="holiday-full">${holiday}</span><span class="holiday-short">${[...holiday].slice(0, 4).join('')}</span></span>` : ''}</span>
      <span class="cell-marks">${trend ? `<span title="${trendText}">${trend}</span>` : ''}${starred ? '<span class="star" title="上位3日"><i data-lucide="star"></i></span>' : ''}${night ? `<span class="night-star${bonus ? ' meteor-bonus' : ''}" title="${bonus ? '星空に向く夜・流星群の極大前後' : '星空に向く夜'}"><span>✧</span>${bonus ? meteorIcon : ''}</span>` : ''}</span></span>
      ${other ? `<span class="paired-values"><span data-mode="${metric}" data-level="${colorLevel(metric, value)}">${numericPart(main)}</span><span data-mode="${metric}" data-level="${colorLevel(metric, other[metrics[metric]])}">${numericPart(otherValue)}</span></span>` : `<span class="main-value">${main}</span>${temperature ? `<span class="sub-value">${sub}${metric === 'temp' ? '' : '<span class="sub-unit">℃</span>'}</span>` : ''}`}
      ${rating ? `<span class="rating" title="${rating}"><span class="rating-label">${rating}</span><span class="rating-sign">${signs[rating]}</span></span>` : ''}
      <span class="cell-moon">${moonSvg(date)}${supermoon ? '<span class="supermoon-mark" title="スーパームーン" aria-hidden="true"></span>' : ''}${meteors.length && !bonus ? `<span class="meteor-mark" title="${meteors.map(({ name }) => name).join('・')}の極大">${meteorIcon}</span>` : ''}</span>${forecast.length ? `<span class="cell-forecast"><span>予報</span>${forecast.map(({ value, note }) => `<span>${value}${note}</span>`).join('')}</span>` : ''}
      ${recorded ? '<span class="photo-mark" title="撮影の記録あり"><i data-lucide="camera"></i></span>' : ''}
    </button>`;
  }).join('');
  renderIcons(days);
}

function renderLegend(metric: Metric) {
  const [min, max] = ranges[metric];
  const scaleLabel = (value: number) => metric === 'wind' ? metricValue(metric, value, true) : `${value}${metric === 'temp' ? '℃' : '%'}`;
  const legend = element('calendar-legend');
  const ratingRate = metric === 'rain' ? '降水率' : '晴天率';
  const direction = metric === 'rain' ? ['低い', '高い'] : ['高い', '低い'];
  legend.innerHTML = `<span class="legend-scale">${scaleLabel(min)}<span class="scale-bar" aria-hidden="true">${allLevels.map((level) => `<i data-mode="${metric}" data-level="${level}"></i>`).join('')}</span>${scaleLabel(max)}</span>
    ${metric === 'sunny' || metric === 'rain' ? `<span class="legend-item"><i data-lucide="star"></i>${metric === 'rain' ? '雨になりやすい日' : '晴れやすい日'}</span>` : ''}
    <span class="legend-item"><span class="today-dot"></span>今日</span><span class="legend-item"><span class="weekend-dot saturday">土</span><span class="weekend-dot sunday">日・祝</span></span>
    <span>◎ 晴れやすい（${ratingRate}が月平均より${DAY_RATING_POINTS}ポイント以上${direction[0]}）<br>○ ふつう　▽ 崩れやすい（${ratingRate}が月平均より${DAY_RATING_POINTS}ポイント以上${direction[1]}）</span><span>↑↓ 直近10年の晴天率の変化</span>
    <span>月相は白が光、黒が影</span><span class="legend-item"><i class="supermoon-mark" aria-hidden="true"></i>スーパームーン</span><span>✧ 星空に向く夜</span><span class="legend-item shooting-legend">${meteorIcon} 流星群の極大（✧と重なる場合は極大前後）</span><span class="legend-item shooting-legend"><i data-lucide="camera"></i>撮影の記録</span><span>予報は最高／最低気温（℃）</span>
    ${metric === 'temp' ? '<span>下段は平均最低気温（℃）</span>' : metric === 'sunny' || metric === 'rain' ? '<span>下段は平均最高／最低気温（℃）</span>' : ''}
    <p class="model-footnote">${modelFootnote}</p>`;
  renderIcons(legend);
}

function daysList(days: Month['days'], key: 'sunnyRate' | 'rainRate', empty: string) {
  return days.length ? `<ol>${days.map((day) => `<li>${day.day}日　${format(day[key], '%')}</li>`).join('')}</ol>` : `<p class="muted">${empty}</p>`;
}

function summaryContents(data: Month, settings: Settings) {
  const { summary } = data;
  const { month, metric, firstYear, lastYear, smoothing, sunshineThreshold } = settings;
  const detailedRate = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(1)}%`;
  const stats = [
    ['晴天率', detailedRate(summary.sunnyRate), 'sunny'], ['降水率', detailedRate(summary.rainRate), 'rain'],
    ['平均最高', format(summary.high, '℃'), 'temp'], ['平均最低', format(summary.low, '℃'), 'temp'],
  ];
  if (metric in otherSummaryLabels) stats.unshift([otherSummaryLabels[metric as keyof typeof otherSummaryLabels], metricValue(metric, summary[metrics[metric]], true), metric]);
  stats.sort((a, b) => Number(b[2] === metric) - Number(a[2] === metric));
  return `<dl class="summary-metrics">${stats.map(([label, value, key]) => `<div${metric === key ? ' class="active"' : ''}><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    <div class="top-days"><div><h3>晴れやすい日TOP3</h3>${daysList(data.sunnyTop, 'sunnyRate', summary.sampleCount ? 'はっきり晴れやすい日はありません' : '集計データなし')}</div>
    <div><h3>雨になりやすい日TOP3</h3>${daysList(data.rainTop, 'rainRate', summary.sampleCount ? 'はっきり雨になりやすい日はありません' : '集計データなし')}</div></div>
    <p class="summary-note">${firstYear}〜${lastYear}年の${month}月${summary.sampleCount ? `・${summary.sampleCount}サンプル` : ''}。日照率${Math.round(sunshineThreshold * 100)}%以上で晴れ。日別の平滑化${smoothing ? 'あり（前後3日）' : 'なし'}。</p>`;
}

export function chartStart(today: string, offset: number) {
  const [year, month] = today.split('-').map(Number);
  return Math.min(2099 * 12, Math.max(2016 * 12, (year + offset) * 12 + month - 1));
}

function renderChart(data: Monthly, { year, month, metric, today, chartOffset }: Settings) {
  element('chart-title').textContent = metric === 'temp' ? '月別の平均最高・最低気温' : `月別の${metricNames[metric]}`;
  const start = chartStart(today, chartOffset);
  const dateAt = (index: number) => ({ year: Math.floor(index / 12), month: index % 12 + 1 });
  const first = dateAt(start);
  const last = dateAt(start + 11);
  element('chart-range').textContent = `${first.year}年${first.month}月〜${last.year}年${last.month}月`;
  element<HTMLButtonElement>('chart-prev').disabled = chartStart(today, chartOffset - 1) === start;
  element<HTMLButtonElement>('chart-next').disabled = chartStart(today, chartOffset + 1) === start;
  element<HTMLButtonElement>('chart-reset').disabled = chartOffset === 0;
  const temperatures = data.flatMap(({ high, low }) => [high, low]).filter((value) => value !== null);
  const min = metric === 'temp' ? Math.min(-5, ...temperatures) : 0;
  const max = metric === 'temp' ? Math.max(30, ...temperatures) : metric === 'wind' ? Math.max(40, ...data.map((item) => item.windSpeed ?? 0)) : 100;
  const percent = (value: number) => 100 * value / (max - min);
  const plotBar = (value: number | null, label: string, cls = '', amount = '') => value === null ? '' :
    `<span class="bar ${cls}" style="--bar:${percent(Math.abs(value))}%;--bottom:${percent(Math.min(0, value) - min)}%"><span class="bar-value">${label}${amount ? `<small>${amount}</small>` : ''}</span></span>`;
  const node = element('monthly-chart');
  node.innerHTML = `<div class="graph" data-mode="${metric}"><div class="chart-bars">${Array.from({ length: 12 }, (_, i) => {
    const date = dateAt(start + i);
    const item = data[date.month - 1];
    const value = item[metrics[metric]];
    const readable = metric === 'temp' ? `最高 ${format(value, '℃')}・最低 ${format(item.low, '℃')}` : metricValue(metric, value, true);
    const amount = metric === 'rain' && item.monthlyPrecipitation !== null ? `${Math.round(item.monthlyPrecipitation)}mm` : '';
    const bar = metric === 'temp' ? plotBar(item.high, String(item.high)) + plotBar(item.low, String(item.low), 'low-bar') : plotBar(value === null ? null : chartValue(metric, value), metricValue(metric, value), '', amount);
    const label = `${date.month}月 ${readable}${amount ? `、月平均降水量 ${amount}` : ''}（${date.year}年）`;
    const key = dateKey(date.year, date.month, 1);
    return `<button type="button" class="chart-bar" data-month="${key}" aria-current="${date.year === year && date.month === month}" aria-label="${label}を表示" title="${label}">
      <span class="bar-area" aria-hidden="true" style="--baseline:${percent(-min)}%">${bar}</span><span aria-hidden="true">${date.month}月 <small class="chart-year">${i === 0 || date.month === 1 ? date.year : ''}</small></span></button>`;
  }).join('')}</div><div class="graph-key">
    ${metric === 'temp' ? '<span><i></i>平均最高（℃）</span><span><i class="low-bar"></i>平均最低（℃）</span>' : metric === 'rain' ? '<span>降水率（%）／月平均降水量（mm）</span>' : metric === 'wind' ? `<span>${WIND_UNIT}</span>` : ''}</div></div>`;
}

let previousMonthKey = '';
let previousMetric: Metric | undefined;

const readingSelector = '.main-value, .paired-values, .sub-value';

function previousReadings(grid: HTMLElement) {
  const readings = new Map<string, HTMLElement[]>();
  for (const cell of grid.querySelectorAll<HTMLElement>('.cell[data-date]')) {
    const ghosts = Array.from(cell.querySelectorAll<HTMLElement>(readingSelector), (node) => {
      const ghost = node.cloneNode(true) as HTMLElement;
      ghost.classList.add('previous-reading');
      ghost.style.top = `${node.offsetTop}px`;
      ghost.setAttribute('aria-hidden', 'true');
      return ghost;
    });
    readings.set(cell.dataset.date!, ghosts);
  }
  return readings;
}

function crossFade(grid: HTMLElement, previous: ReadonlyMap<string, HTMLElement[]>) {
  const animation = { duration: 200, easing: 'cubic-bezier(.2,0,0,1)' };
  for (const cell of grid.querySelectorAll<HTMLElement>('.cell[data-date]')) {
    for (const node of cell.querySelectorAll(readingSelector)) node.animate([{ opacity: 0 }, { opacity: 1 }], animation);
    for (const ghost of previous.get(cell.dataset.date!) ?? []) {
      cell.append(ghost);
      ghost.animate([{ opacity: 1 }, { opacity: 0 }], animation).onfinish = () => ghost.remove();
    }
  }
}

export function renderCalendar(index: DailyIndex, settings: Settings, labels?: [string, string]) {
  const { year, month, metric, sunshineThreshold } = settings;
  const years = { firstYear: settings.firstYear, lastYear: settings.lastYear };
  const data = calendarMonth(index, years, year, month, settings);
  const comparison = settings.comparison && calendarMonth(settings.comparison, years, year, month, settings);
  element('month-title').textContent = `${year}年${month}月・${metricNames[metric]}`;
  element<HTMLButtonElement>('prev-month').disabled = year === 2016 && month === 1;
  element<HTMLButtonElement>('next-month').disabled = year === 2099 && month === 12;
  const grid = element('calendar-days');
  const metricChange = previousMetric !== undefined && previousMetric !== metric;
  const animate = metricChange && !settings.loading && typeof Element.prototype.animate === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const previous = animate ? previousReadings(grid) : undefined;
  grid.dataset.loading = String(settings.loading);
  renderDays(index, data, comparison, settings);
  if (metricChange) grid.classList.remove('data-values');
  if (previous) crossFade(grid, previous);
  renderLegend(metric);
  const summary = element('month-summary');
  element('summary-title').textContent = `${month}月のサマリー`;
  if (comparison && labels) {
    const sections = [data, comparison].map((entry, i) => {
      const section = document.createElement('section');
      section.innerHTML = `<h3></h3>${summaryContents(entry, settings)}`;
      section.querySelector('h3')!.textContent = `${i + 1} ${labels[i]}`;
      return section;
    });
    summary.replaceChildren(...sections);
  } else summary.innerHTML = summaryContents(data, settings);
  summary.classList.toggle('paired-summary', !!comparison);
  element<HTMLButtonElement>('tab-snow').classList.toggle('quiet-tab', !data.summary.snowfallRate && !comparison?.summary.snowfallRate);
  renderChart(monthlySummaries(index, years, sunshineThreshold), settings);
  const key = `${year}:${month}:${metric}:${settings.loading}:${settings.firstYear}:${settings.smoothing}:${sunshineThreshold}`;
  if (key !== previousMonthKey && !settings.loading && !metricChange) {
    grid.classList.remove('data-values');
    requestAnimationFrame(() => grid.classList.add('data-values'));
  }
  previousMonthKey = key;
  previousMetric = metric;
}
