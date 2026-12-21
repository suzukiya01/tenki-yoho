import { bearingLabel, jstMidnight, moonDetails, moonIllumination, observerSky, tokyoTime } from './astronomy.ts';
import type { dailyAstronomy, TimeWindow } from './astronomy.ts';
import type { Coordinates } from './open-meteo.ts';

type Astronomy = ReturnType<typeof dailyAstronomy>;
const minute = 60_000;

export function twilightTable(astronomy: Astronomy) {
  const interval = (window: TimeWindow | null) => window ? `${tokyoTime(window.start)}〜${tokyoTime(window.end)}` : '—';
  return `<table class="twilight-table" aria-label="薄明の時刻（日本時間）"><thead><tr><th scope="col">薄明</th><th scope="col">朝</th><th scope="col">夕</th></tr></thead><tbody>
    ${astronomy.twilight.map(({ name, morning, evening }) => `<tr><th scope="row">${name}</th>${name === '天文薄明' && astronomy.noAstronomicalNight
      ? '<td colspan="2">一晩中終わらない</td>' : `<td>${interval(morning)}</td><td>${interval(evening)}</td>`}</tr>`).join('')}
    </tbody></table>`;
}

export function noonMoonDetails(date: string) {
  const { illumination, distance } = moonDetails(jstMidnight(date) + 720 * minute);
  return `<small class="moon-details">輝面比 ${Math.round(illumination * 100)}%<br>距離 ${(distance / 10_000).toFixed(1)}万km</small>`;
}

const bands = [
  ['day', '昼'], ['golden', 'ゴールデンアワー'], ['blue', 'ブルーアワー'],
  ['civil', '市民薄明'], ['nautical', '航海薄明'], ['astro', '天文薄明'], ['night', '夜'],
] as const;
const plot = { left: 34, top: 20, width: 292, height: 130 };
const x = (minutes: number) => plot.left + minutes * plot.width / 1440;
const y = (altitude: number) => plot.top + (90 - altitude) * plot.height / 110;

function solarBand(altitude: number) {
  if (altitude >= -.833) return 'day';
  if (altitude >= -6) return 'civil';
  if (altitude >= -12) return 'nautical';
  return altitude >= -18 ? 'astro' : 'night';
}

function svgBands(samples: { minute: number; sun: number }[], astronomy: Astronomy, start: number) {
  const segments: { type: string; start: number; end: number }[] = [];
  samples.slice(1).forEach((sample, i) => {
    const previous = samples[i];
    const type = solarBand((sample.sun + previous.sun) / 2);
    const last = segments.at(-1);
    if (last?.type === type) last.end = sample.minute;
    else segments.push({ type, start: previous.minute, end: sample.minute });
  });
  const background = segments.map(({ type, start, end }) =>
    `<rect class="solar-band ${type}" x="${x(start)}" y="${plot.top}" width="${x(end) - x(start)}" height="${plot.height}"/>`);
  const magic = ([['golden', astronomy.golden], ['blue', astronomy.blue]] as const).flatMap(([name, windows]) =>
    windows.flatMap((window) => {
      if (!window) return [];
      const left = x((window.start - start) / minute);
      const right = x((window.end - start) / minute);
      return [`<rect class="solar-band ${name}" x="${left}" y="${plot.top}" width="${right - left}" height="8"/>`];
    }));
  return background.concat(magic).join('');
}

export function mountSkyChart(slot: HTMLElement, date: string, point: Coordinates, elevation: number, astronomy: Astronomy, now = Date.now()) {
  const start = jstMidnight(date);
  const observe = observerSky(point, elevation);
  const minuteOf = (instant: number) => Math.max(0, Math.min(1440, Math.floor((instant - start) / minute)));
  const sunset = astronomy.directions.find(({ label }) => label === '日の入り')?.time;
  const initial = now >= start && now < start + 1440 * minute ? minuteOf(now)
    : sunset === undefined ? 720 : Math.round((sunset - start) / minute);
  const samples = Array.from({ length: 145 }, (_, i) => {
    const { sun, moon } = observe(start + 10 * i * minute);
    return { minute: 10 * i, sun: sun.altitude, moon: moon.altitude };
  });
  const times = [0, 6, 12, 18, 24].map((hour) => `<text x="${x(hour * 60)}" y="169" text-anchor="middle">${hour}時</text>`).join('');
  const heights = [-20, 0, 30, 60, 90].map((height) => `<line class="altitude-guide" x1="${plot.left}" x2="${x(1440)}" y1="${y(height)}" y2="${y(height)}"/><text x="29" y="${y(height) + 4}" text-anchor="end">${height}°</text>`).join('');
  const paths = (['sun', 'moon'] as const).map((body) => `<polyline class="sky-track ${body}" points="${samples.map((sample) => `${x(sample.minute).toFixed(2)},${y(sample[body]).toFixed(2)}`).join(' ')}"/>`).join('');
  slot.innerHTML = `<svg class="sky-graph" viewBox="0 0 348 176" role="img" aria-label="0〜24時の太陽と月の高度。太陽は実線、月は破線。横軸は日本時間。">
    <defs><clipPath id="sky-chart-clip"><rect x="${plot.left}" y="${plot.top}" width="${plot.width}" height="${plot.height}"/></clipPath></defs>
    ${svgBands(samples, astronomy, start)}${heights}${times}
    <g clip-path="url(#sky-chart-clip)">${paths}<line class="sky-cursor" y1="${plot.top}" y2="${y(-20)}"/></g>
  </svg><div class="sky-legend"><span class="legend-sun">太陽（実線）</span><span class="legend-moon">月（破線）</span>
    ${bands.map(([key, label]) => `<span><i class="solar-band ${key}"></i>${label}</span>`).join('')}</div>
    <label class="sky-slider-label" for="sky-time">時刻（JST） <output for="sky-time"></output></label>
    <input id="sky-time" type="range" min="0" max="1440" step="1" value="${initial}">
    <dl class="sky-readings"><div><dt>太陽</dt><dd data-reading="sun"></dd></div><div><dt>月</dt><dd data-reading="moon"></dd></div>
    <div><dt>月の輝面比</dt><dd data-reading="light"></dd></div></dl>`;
  const input = slot.querySelector<HTMLInputElement>('input')!;
  const time = slot.querySelector('output')!;
  const cursor = slot.querySelector('.sky-cursor')!;
  const readings = slot.querySelectorAll<HTMLElement>('[data-reading]');
  const render = () => {
    const minutes = input.valueAsNumber;
    const instant = start + minutes * minute;
    const { sun, moon } = observe(instant);
    const label = minutes === 1440 ? '24:00' : tokyoTime(instant);
    time.value = label;
    input.setAttribute('aria-valuetext', label);
    cursor.setAttribute('x1', String(x(minutes)));
    cursor.setAttribute('x2', String(x(minutes)));
    [sun, moon].forEach(({ azimuth, altitude }, i) => {
      readings[i].textContent = `${bearingLabel(azimuth)}・高度 ${altitude.toFixed(1)}°`;
    });
    readings[2].textContent = `${Math.round(moonIllumination(instant) * 100)}%`;
  };
  input.addEventListener('input', render);
  render();
}
