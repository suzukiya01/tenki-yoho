import { addDays } from './dates.ts';
import { dateLabel, statsForDates } from './forecast-overview.ts';
import type { ForecastIndex, WeatherIndex } from './forecast-overview.ts';
import { calendarEvent } from './icalendar.ts';
import { findPhotoOpportunities, opportunityKinds, opportunityTime } from './photo-opportunities.ts';
import type { PhotoOpportunity } from './photo-opportunities.ts';
import type { Place } from './places.ts';
import { element, forecastNote, modelFootnote } from './ui.ts';
import { forecastWeather, forecastWeatherFields } from './weather-data.ts';

type Options = {
  today: string; place: Place; elevation: number; index: WeatherIndex; lastYear: number;
  forecasts: ForecastIndex; threshold: number; openDate: (date: string) => void;
};
const dialog = element<HTMLDialogElement>('opportunities-dialog');
const filters = element('opportunity-filters');
const list = element('opportunity-list');
let options: Options;
let selected: keyof typeof opportunityKinds | 'all' = 'all';
let memo: { key: string; events: PhotoOpportunity[] } | undefined;
let visible: { event: PhotoOpportunity; sunny: string; predicted: string }[] = [];

function render() {
  const { today, place, elevation, index, lastYear, forecasts, threshold } = options;
  const key = `${today}:${place.latitude}:${place.longitude}:${elevation}`;
  if (memo?.key !== key) memo = { key, events: findPhotoOpportunities(today, place, elevation) };
  const events = memo.events.filter(({ kind }) => selected === 'all' || selected === kind);
  const stats = statsForDates([...new Set(events.map(({ date }) => date))], index,
    { firstYear: lastYear - 9, lastYear }, { sunshineThreshold: threshold, smoothing: false });
  visible = [];
  list.innerHTML = events.map((event, i) => {
    const forecast = forecasts[event.date];
    const weather = forecast && forecastWeather(forecast, threshold);
    const cloud = forecast?.cloudCover;
    const predicted = weather ? `予報 ${weather}・雲量 ${cloud == null ? '—' : Math.round(cloud) + '%'}` : '';
    const src = weather && forecast ? forecastNote(forecast, ...forecastWeatherFields(forecast)) : '';
    const rate = stats.get(event.date)?.sunnyRate;
    const sunny = `過去10年の晴天率 ${rate != null ? Math.round(rate * 100) + '%' : '—'}`;
    visible.push({ event, sunny, predicted });
    const muted = weather ? weather !== '晴れ' : rate != null && rate < .4;
    const date = dateLabel(event.date).value;
    return `<li${muted ? ' class="quiet-opportunity"' : ''}>
      <button type="button" class="opportunity-row" data-opportunity-day="${i}"><span>${date} <strong>${opportunityTime(event)}</strong></span>
        <strong>${event.title}</strong><span>${event.note}</span><small>${sunny}${predicted ? ` · ${predicted}${src}` : ''}</small></button>
      <button type="button" class="opportunity-add" data-opportunity-export="${i}" aria-label="${date} ${event.title}をカレンダーに追加">カレンダーに追加</button></li>`;
  }).join('');
  element('opportunity-empty').hidden = visible.length > 0;
  const note = element('opportunity-model-source');
  note.textContent = modelFootnote;
  note.hidden = !list.querySelector('.forecast-note');
}

export function openOpportunities(next: Options) {
  options = next;
  selected = 'all';
  element('opportunity-place').textContent = `${options.place.name}・${dateLabel(options.today).value}〜${dateLabel(addDays(options.today, 60)).value}（JST）`;
  filters.innerHTML = [['all', 'すべて'], ...Object.entries(opportunityKinds)].map(([id, label]) =>
    `<button type="button" data-opportunity-kind="${id}" aria-pressed="${id === selected}">${label}</button>`).join('');
  render();
  dialog.showModal();
  dialog.scrollTop = 0;
}

export function refreshOpportunities({ index, lastYear, forecasts, threshold }: Pick<Options, 'index' | 'lastYear' | 'forecasts' | 'threshold'>) {
  if (!dialog.open || (options.index === index && options.lastYear === lastYear && options.forecasts === forecasts && options.threshold === threshold)) return;
  options = { ...options, index, lastYear, forecasts, threshold };
  render();
}

filters.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-opportunity-kind]');
  const kind = button?.dataset.opportunityKind as typeof selected | undefined;
  if (!kind || kind === selected) return;
  selected = kind;
  for (const item of filters.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button));
  render();
});

list.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button');
  if (!button) return;
  const { opportunityDay, opportunityExport } = button.dataset;
  const item = visible[Number(opportunityDay ?? opportunityExport)];
  if (!item) return;
  if (opportunityDay !== undefined) {
    dialog.close();
    options.openDate(item.event.date);
    return;
  }
  const { event: entry, sunny, predicted } = item;
  const { name, latitude, longitude } = options.place;
  const data = calendarEvent({
    uid: `${entry.kind}-${entry.start}-${latitude}-${longitude}@tenki-yoho`,
    title: entry.title, location: name, description: [entry.note, sunny, predicted].filter(Boolean).join('\n'),
    start: entry.start, end: entry.end,
  });
  const href = URL.createObjectURL(new Blob([data], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = `tenki-yoho-${entry.date}-${entry.kind}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
});
