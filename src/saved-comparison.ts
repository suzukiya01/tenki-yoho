import { bestLocation, comparisonDates, dateLabel, overviewForecast, probabilityHeading, statsForDates } from './forecast-overview.ts';
import type { ForecastIndex } from './forecast-overview.ts';
import { fetchWithTimeout } from './network.ts';
import type { Place, SavedPlace } from './places.ts';
import { indexDailyWeather } from './statistics.ts';
import type { StatisticsOptions } from './statistics.ts';
import { element, modelFootnote, renderIcons } from './ui.ts';
import { loadArchive, loadForecast } from './weather-data.ts';

export const SAVE_LIMIT = 10;
type Row = { place: SavedPlace; forecasts: ForecastIndex; stats: ReturnType<typeof statsForDates>; pending: boolean };
type Options = Required<StatisticsOptions> & { today: string; now: Date; period: number; select: (place: Place) => void };
let generation = 0;

function renderRows(body: HTMLTableSectionElement, rows: Row[], dates: string[], options: Options) {
  const rainHeading = element('comparison-rain-heading');
  const forecasts = rows.flatMap((row) => dates.map((date) => row.forecasts[date]));
  rainHeading.hidden = !forecasts.some(Boolean);
  rainHeading.innerHTML = probabilityHeading(forecasts);
  const leaders = dates.map((date) => bestLocation(rows.map((row) => ({
    forecast: row.forecasts[date], rate: row.stats.get(date)?.sunnyRate,
  })), options.sunshineThreshold));
  body.replaceChildren(...rows.map((row, index) => {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = row.place.name;
    button.addEventListener('click', () => {
      element<HTMLDialogElement>('saved-comparison-dialog').close();
      options.select(row.place);
    });
    th.append(button);
    tr.append(th);
    dates.forEach((date, i) => {
      const cell = document.createElement('td');
      const forecast = overviewForecast(row.forecasts[date], options.sunshineThreshold);
      const stats = row.stats.get(date);
      const rate = stats?.sunnyRate;
      const selected = leaders[i] === index;
      cell.classList.toggle('best-location', selected);
      cell.innerHTML = row.pending ? '<span class="muted">取得中</span>' : `${selected ? '<strong class="best-location-label">おすすめ</strong>' : ''}
        ${forecast}<small class="overview-stat">晴天率 ${rate == null ? '—' : Math.round(rate * 100) + '%'}</small>
        ${stats?.rating ? `<small class="overview-stat">${stats.rating}</small>` : ''}`;
      tr.append(cell);
    });
    return tr;
  }));
  renderIcons(body);
}

export async function openSavedComparison(places: SavedPlace[], options: Options) {
  const dialog = element<HTMLDialogElement>('saved-comparison-dialog');
  const request = ++generation;
  const active = () => generation === request && dialog.open;
  const status = element('saved-comparison-status');
  const table = element<HTMLTableElement>('saved-comparison-table');
  element('comparison-model-source').textContent = modelFootnote;
  const dates = comparisonDates(options.today);
  const labels = ['今日', '明日', 'あさって', '次の土曜', '次の日曜'];
  const rows: Row[] = places.slice(0, SAVE_LIMIT).map((place) => ({ place, forecasts: {}, stats: new Map(), pending: true }));
  status.textContent = rows.length ? `保存地点 ${rows.length}件・過去${options.period}年${places.length > SAVE_LIMIT ? '（比較は先頭10地点まで）' : ''}` : '地点を保存すると比較できます。';
  table.hidden = !rows.length;
  table.tHead!.innerHTML = `<tr><th scope="col">地点</th>${dates.map((date, index) => {
    const label = dateLabel(date);
    return `<th scope="col"><span>${labels[index]}</span><span class="${label.tone}">${label.value}${label.holiday ? `<br>${label.holiday}` : ''}</span></th>`;
  }).join('')}</tr>`;
  const body = table.tBodies[0];
  renderRows(body, rows, dates, options);
  dialog.showModal();
  const fetcher: typeof fetch = (url, init) => fetchWithTimeout(url, init ?? {}, 16_000);
  for (const [i, row] of rows.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 400));
    if (!active()) return;
    const [history, forecast] = await Promise.allSettled([
      loadArchive(row.place, options.now, fetcher), loadForecast(row.place, options.today, fetcher),
    ]);
    if (!active()) return;
    if (forecast.status === 'fulfilled') row.forecasts = forecast.value;
    if (history.status === 'fulfilled') {
      const { records, lastYear } = history.value;
      row.stats = statsForDates(dates, indexDailyWeather(records), { firstYear: lastYear - options.period + 1, lastYear }, options);
    }
    row.pending = false;
    renderRows(body, rows, dates, options);
  }
}
