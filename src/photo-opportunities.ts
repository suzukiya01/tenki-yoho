import { bearingLabel, dailyAstronomy, fullMoonOn, milkyWayWindows, moonIllumination, nightAstronomy, tokyoTime } from './astronomy.ts';
import type { TimeWindow } from './astronomy.ts';
import { peakShowers } from './data/meteor-showers.ts';
import { addDays } from './dates.ts';
import type { Coordinates } from './open-meteo.ts';

export const opportunityKinds = {
  magic: '満月とマジックアワー', moonless: '闇夜', distance: 'スーパー／マイクロムーン',
  galaxy: '天の川の中心', meteor: '流星群の極大',
} as const;
type Kind = keyof typeof opportunityKinds;
export type PhotoOpportunity = TimeWindow & { date: string; kind: Kind; title: string; note: string; instant?: number };
const minute = 60_000;

export function opportunityTime(event: PhotoOpportunity) {
  return event.instant !== undefined ? tokyoTime(event.instant, event.date)
    : `${tokyoTime(event.start, event.date)}〜${tokyoTime(event.end, event.date)}`;
}

export function findPhotoOpportunities(today: string, point: Coordinates, elevation: number, daysAhead = 60) {
  const events: PhotoOpportunity[] = [];
  for (let offset = 0; offset <= daysAhead; offset++) {
    const date = addDays(today, offset);
    const pointEvent = (kind: Kind, title: string, note: string, instant: number, minutes = 15) =>
      events.push({ date, kind, title, note, instant, start: instant - minutes * minute, end: instant + minutes * minute });
    const { directions } = dailyAstronomy(date, point, elevation);
    for (const [sunLabel, moonLabel, title] of [
      ['日の入り', '月の出', '夕方、昇る満月'], ['日の出', '月の入り', '明け方、沈む満月'],
    ]) {
      const sun = directions.find(({ label }) => label === sunLabel);
      const moon = directions.find(({ label }) => label === moonLabel);
      if (sun && moon && Math.abs(sun.time - moon.time) <= 30 * minute && moonIllumination(moon.time) >= .95) {
        pointEvent('magic', title, `${bearingLabel(moon.bearing)}・${sunLabel} ${tokyoTime(sun.time)}`, moon.time);
      }
    }
    const full = fullMoonOn(date);
    if (full?.kind) pointEvent('distance', full.kind, `満月の地心距離 ${(full.distance / 10_000).toFixed(1)}万km`, full.time);
    const { moonless } = nightAstronomy(date, point, elevation);
    for (const window of moonless) {
      if (window.end - window.start < 180 * minute) continue;
      events.push({ date, kind: 'moonless', title: '月のない暗い時間', note: '空が暗く月が地平線下', ...window });
      for (const visible of milkyWayWindows(window, point, elevation)) {
        events.push({ date, kind: 'galaxy', title: opportunityKinds.galaxy, note: 'いて座方向・月のない暗い時間に高度10°以上', ...visible });
      }
    }
    for (const shower of peakShowers(date)) {
      pointEvent('meteor', `${shower.name}の極大`, `放射点の目安 赤経${shower.ra}°・赤緯${shower.dec}°${shower.estimated ? '（極大時刻は推算）' : ''}`, shower.time, 30);
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || (a.instant ?? a.start) - (b.instant ?? b.start));
}
