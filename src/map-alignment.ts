import { jstMidnight, moonIllumination, observerSky } from './astronomy.ts';
import type { Coordinates } from './open-meteo.ts';

const radians = Math.PI / 180;
const earthRadius = 6_371_000;
const minute = 60_000;
const day = 1440 * minute;
export type Heights = { origin: number; target: number };

export function targetGeometry(origin: Coordinates, target: Coordinates, heights?: Heights) {
  const first = origin.latitude * radians;
  const second = target.latitude * radians;
  const longitude = (target.longitude - origin.longitude) * radians;
  const halfSquare = Math.sin((second - first) / 2) ** 2 + Math.cos(first) * Math.cos(second) * Math.sin(longitude / 2) ** 2;
  const distance = 2 * earthRadius * Math.asin(Math.sqrt(Math.min(1, halfSquare)));
  const bearing = (Math.atan2(Math.sin(longitude) * Math.cos(second),
    Math.cos(first) * Math.sin(second) - Math.sin(first) * Math.cos(second) * Math.cos(longitude)) / radians + 360) % 360;
  const delta = heights ? heights.target - heights.origin : null;
  // Effective Earth radius for a terrestrial refraction coefficient of 0.13.
  const effectiveRadius = earthRadius / (1 - .13);
  const angle = distance / effectiveRadius;
  const targetRadius = effectiveRadius + (heights?.target ?? 0);
  const altitude = delta === null || distance < 1 ? null : Math.atan2(
    delta - 2 * targetRadius * Math.sin(angle / 2) ** 2, targetRadius * Math.sin(angle)) / radians;
  return { distance: distance / 1000, bearing, delta, altitude };
}

type Body = 'sun' | 'moon';
export type Alignment = {
  date: string; time: number; body: Body; bearing: number; altitude: number;
  motion: '昇る' | '沈む' | '南中付近'; illumination: number | null;
};
export type AlignmentQuery = { from: string; point: Coordinates; elevation: number; bearing: number; altitude: number; daysAhead?: number };
export type AlignmentMessage = { progress: number } | { results: Alignment[] } | { error: true };

export const bearingDifference = (a: number, b: number) => Math.abs((a - b + 540) % 360 - 180);

export function findAlignments(query: AlignmentQuery, progress = (_percent: number) => {}) {
  const { from, point, elevation, bearing, altitude, daysAhead = 365 } = query;
  const start = jstMidnight(from);
  const end = start + (daysAhead + 1) * day;
  const observe = observerSky(point, elevation, 'normal');
  const results: Alignment[] = [];
  type Match = { time: number; bearing: number; altitude: number; score: number };
  const best: Record<Body, Match | undefined> = { sun: undefined, moon: undefined };
  const finish = (body: Body) => {
    const match = best[body];
    if (!match) return;
    const { time, bearing, altitude } = match;
    const change = observe(time + minute)[body].altitude - observe(time - minute)[body].altitude;
    const date = new Date(time + 9 * 3600_000).toISOString().slice(0, 10);
    results.push({ date, time, body, bearing, altitude, motion: Math.abs(change) < .05 ? '南中付近' : change > 0 ? '昇る' : '沈む',
      illumination: body === 'moon' ? moonIllumination(time) : null });
    best[body] = undefined;
  };
  let lastProgress = 0;
  for (let time = start; time < end; time += minute) {
    const sky = observe(time);
    for (const body of ['sun', 'moon'] as const) {
      const direction = bearingDifference(sky[body].azimuth, bearing);
      const height = Math.abs(sky[body].altitude - altitude);
      if (direction > .5 || height > .5) { finish(body); continue; }
      const score = direction ** 2 + height ** 2;
      if (!best[body] || score < best[body].score) {
        best[body] = { time, bearing: sky[body].azimuth, altitude: sky[body].altitude, score };
      }
    }
    const percent = Math.floor(100 * (time - start) / (end - start));
    if (percent > lastProgress) { progress(percent); lastProgress = percent; }
  }
  finish('sun');
  finish('moon');
  return results.sort((a, b) => a.time - b.time);
}
