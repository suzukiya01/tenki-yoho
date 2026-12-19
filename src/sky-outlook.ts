import type { TimeWindow } from './astronomy.ts';
import type { HourlyCloud } from './weather-data.ts';

export function skyOutlook(window: TimeWindow, moonless: TimeWindow[], illuminatedFraction: number, clouds: HourlyCloud[]) {
  const hour = 3600_000;
  const byTime = new Map(clouds.map(({ time, cloudCover }) => [Date.parse(`${time}+09:00`), cloudCover]));
  let duration = 0;
  let sum = 0;
  for (let instant = Math.floor(window.start / hour) * hour; instant < window.end; instant += hour) {
    const cloud = byTime.get(instant);
    if (cloud == null) continue;
    const span = Math.min(window.end, instant + hour) - Math.max(window.start, instant);
    sum += cloud * span;
    duration += span;
  }
  const length = window.end - window.start;
  if (length <= 0 || duration < length * .75) return null;
  const cloud = sum / duration;
  const moonDown = moonless.reduce((total, period) => total + period.end - period.start, 0);
  const moonlight = illuminatedFraction * Math.max(0, 1 - moonDown / length);
  const label = cloud <= 40 && moonlight <= .35 ? '星空向き' : cloud <= 70 && moonlight <= .7 ? 'いまひとつ' : '望み薄';
  return { label, cloud, moonlight };
}
