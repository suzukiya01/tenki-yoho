import type { DailyWeather, HourlyWeather } from './open-meteo.ts';
import type { TimeWindow } from './astronomy.ts';
import { classifyWeather, DEFAULT_SUNSHINE_THRESHOLD } from './statistics.ts';

const minute = 60_000;
const hour = 60 * minute;

export function historicalNightCloud(date: string, windows: TimeWindow[], samples: string[], hours: ReadonlyMap<string, HourlyWeather>) {
  const base = localTime(`${date}T00:00`);
  const offsets = windows.map(({ start, end }) => ({ start: start - base, end: end - base }));
  let total = 0;
  let count = 0;
  for (const sample of samples) {
    const midnight = localTime(`${sample}T00:00`);
    let weighted = 0;
    let duration = 0;
    let missing = false;
    for (const offset of offsets) {
      const start = midnight + offset.start;
      const end = midnight + offset.end;
      for (let at = Math.floor(start / hour) * hour; at < end; at += hour) {
        const key = new Date(at + 9 * hour).toISOString().slice(0, 16);
        const cloud = hours.get(key)?.cloudCover;
        if (cloud == null) { missing = true; break; }
        const span = Math.min(end, at + hour) - Math.max(start, at);
        weighted += span * cloud;
        duration += span;
      }
      if (missing) break;
    }
    if (!missing && duration) { total += weighted / duration; count += 1; }
  }
  return { mean: count ? total / count : null, count };
}

function localTime(time: string): number {
  return Date.parse(`${time}+09:00`);
}

export function summarizeDayparts(
  days: Pick<DailyWeather, 'date' | 'sunrise' | 'sunset'>[],
  records: ReadonlyMap<string, HourlyWeather>,
  threshold = DEFAULT_SUNSHINE_THRESHOLD,
) {
  const parts = [
    { name: '朝', from: '00:00', to: '10:00' },
    { name: '昼', from: '10:00', to: '15:00' },
    { name: '夕方', from: '15:00', to: '24:00' },
  ];
  return parts.map(({ name, from, to }) => {
    let sampleCount = 0;
    let sunnyCount = 0;
    let rainCount = 0;
    for (const { date, sunrise, sunset } of days) {
      if (!sunrise || !sunset) continue;
      const start = Math.max(localTime(sunrise), localTime(`${date}T${from}`));
      const end = Math.min(localTime(sunset), localTime(`${date}T${to}`));
      if (!(start < end)) continue;

      let sunshine = 0;
      let precipitation = 0;
      let observed = 0;
      for (let hourEnd = (Math.floor(start / hour) + 1) * hour; hourEnd - hour < end; hourEnd += hour) {
        const key = new Date(hourEnd + 9 * hour).toISOString().slice(0, 16);
        const record = records.get(key);
        if (!record || record.precipitation === null || record.sunshine === null) break;
        const overlap = Math.min(end, hourEnd) - Math.max(start, hourEnd - hour);
        // Both values describe the preceding hour. During twilight hours sunshine can only fall within daylight.
        precipitation += record.precipitation * overlap / hour;
        sunshine += Math.min(record.sunshine, overlap / 1000);
        observed += overlap;
      }
      if (observed !== end - start) continue;
      const weather = classifyWeather(precipitation, sunshine / (observed / 1000), threshold);
      sampleCount += 1;
      if (weather === '晴れ') sunnyCount += 1;
      if (weather === '雨') rainCount += 1;
    }
    return {
      name, sampleCount,
      sunnyRate: sampleCount ? sunnyCount / sampleCount : null,
      rainRate: sampleCount ? rainCount / sampleCount : null,
    };
  });
}
