import { AstroTime, Body, Equator, EquatorFromVector, Horizon, Illumination, KM_PER_AU, MoonPhase, Observer, RotateVector, Rotation_EQJ_EQD, SearchAltitude, SearchHourAngle, SearchMoonPhase, SearchRiseSet, Spherical, VectorFromSphere } from 'astronomy-engine';
import { addDays } from './dates.ts';
import type { Coordinates } from './open-meteo.ts';

export type TimeWindow = { start: number; end: number };
export type Direction = { label: string; time: number; bearing: number; color: string };
const hour = 3600_000;
// NAOJ's apparent horizon for the lunar center includes 35′08″ of refraction.
const lunarHorizon = -(35 + 8 / 60) / 60;
export const jstMidnight = (date: string) => Date.parse(`${date}T00:00:00+09:00`);
export const twilightNames = ['市民薄明', '航海薄明', '天文薄明'] as const;
const phases = new Map<string, number>();
type FullMoon = { time: number; distance: number; kind: 'スーパームーン' | 'マイクロムーン' | null };
const fullMoons = new Map<number, Map<string, FullMoon>>();

export function moonAngle(date: string) {
  let phase = phases.get(date);
  if (phase === undefined) {
    phase = MoonPhase(new Date(`${date}T12:00:00+09:00`));
    phases.set(date, phase);
  }
  return phase;
}

export function moonSvg(date: string) {
  const phase = moonAngle(date);
  const distanceFromNew = Math.min(phase, 360 - phase);
  // Within one degree of new or full, the sliver is too small for the icon.
  const isFull = distanceFromNew >= 179;
  const waxing = phase <= 180;
  const outer = waxing ? 1 : 0;
  const cosine = Math.cos(phase * Math.PI / 180);
  const terminator = cosine >= 0 ? 1 - outer : outer;
  const radius = (Math.abs(cosine) * 28).toFixed(3);
  const light = distanceFromNew > 1 && !isFull
    ? `<path fill="#fff" d="M32 4 A28 28 0 0 ${outer} 32 60 A${radius} 28 0 0 ${terminator} 32 4Z"/>`
    : '';
  const disc = 'cx="32" cy="32" r="28"';
  return `<svg class="moon-phase" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle ${disc} fill="${isFull ? '#fff' : '#000'}"/>${light}<circle ${disc} fill="none" stroke="#7c7c7c" stroke-width="3"/></svg>`;
}

export function tokyoTime(instant: number, date?: string) {
  const iso = new Date(instant + 9 * hour + 30_000).toISOString();
  const time = iso.slice(11, 16);
  return date && iso.slice(0, 10) > date ? `翌${time}` : time;
}

function horizontal(body: Body, instant: number, observer: Observer, refraction: 'normal' | '' = 'normal') {
  const at = new Date(instant);
  const { ra, dec } = Equator(body, at, observer, true, true);
  return Horizon(at, observer, ra, dec, refraction || undefined);
}

const compass = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
export function bearingLabel(degrees: number) {
  return `${compass[Math.round(degrees / 22.5) % 16]} ${Math.round(degrees) % 360}°`;
}

export function observerSky(point: Coordinates, elevation: number, refraction: 'normal' | '' = '') {
  const observer = new Observer(point.latitude, point.longitude, elevation);
  return (instant: number) => ({
    sun: horizontal(Body.Sun, instant, observer, refraction),
    moon: horizontal(Body.Moon, instant, observer, refraction),
  });
}

function joined(start: number | undefined, end: number | undefined): TimeWindow | null {
  return start !== undefined && end !== undefined && end > start ? { start, end } : null;
}

export function dailyAstronomy(date: string, point: Coordinates, elevation = 0) {
  const day = new Date(jstMidnight(date));
  const observer = new Observer(point.latitude, point.longitude, elevation);
  const directions: Direction[] = [];
  const bodies = [[Body.Sun, '日の出', '日の入り', '#d88511', '#a93d25'], [Body.Moon, '月の出', '月の入り', '#3274c2', '#7160a5']] as const;
  for (const [body, rise, set, riseColor, setColor] of bodies) {
    for (const [direction, label, color] of [[1, rise, riseColor], [-1, set, setColor]] as const) {
      const crossing = body === Body.Moon ? SearchAltitude(body, observer, direction, day, 1, lunarHorizon)
        : SearchRiseSet(body, observer, direction, day, 1);
      if (!crossing) continue;
      const time = +crossing.date;
      directions.push({ label, color, time, bearing: horizontal(body, time, observer).azimuth });
    }
  }
  const altitude = (angle: number, direction: 1 | -1) => SearchAltitude(Body.Sun, observer, direction, day, 1, angle)?.date.getTime();
  const morningMinus4 = altitude(-4, 1);
  const eveningMinus4 = altitude(-4, -1);
  const morning = [-6, -12, -18].map((angle) => altitude(angle, 1));
  const evening = [-6, -12, -18].map((angle) => altitude(angle, -1));
  const sunrise = directions.find(({ label }) => label === '日の出')?.time;
  const sunset = directions.find(({ label }) => label === '日の入り')?.time;
  const belowTwilight = evening[2] === undefined
    ? horizontal(Body.Sun, +SearchHourAngle(Body.Sun, observer, 12, new Date(+day + 12 * hour)).time.date, observer, '').altitude < -18
    : true;
  return {
    directions,
    golden: [joined(morningMinus4, altitude(6, 1)), joined(altitude(6, -1), eveningMinus4)],
    blue: [joined(morning[0], morningMinus4), joined(eveningMinus4, evening[0])],
    twilight: twilightNames.map((name, i) => ({
      name, morning: joined(morning[i], i === 0 ? sunrise : morning[i - 1]),
      evening: joined(i === 0 ? sunset : evening[i - 1], evening[i]),
    })),
    noAstronomicalNight: !belowTwilight,
    fullMoon: fullMoonOn(date)?.time,
  };
}

export function nightAstronomy(date: string, point: Coordinates, elevation = 0): { window: TimeWindow | null; moonless: TimeWindow[] } {
  const observer = new Observer(point.latitude, point.longitude, elevation);
  const evening = new Date(`${date}T12:00:00+09:00`);
  const tomorrow = new Date(`${addDays(date, 1)}T00:00:00+09:00`);
  const dusk = SearchAltitude(Body.Sun, observer, -1, evening, .5, -18)?.date.getTime();
  const dawn = SearchAltitude(Body.Sun, observer, 1, tomorrow, .5, -18)?.date.getTime();
  if (!dusk || !dawn || dawn <= dusk) return { window: null, moonless: [] };
  const window = { start: dusk, end: dawn };
  return { window, moonless: moonlessInWindow(window, observer) };
}

export function moonlessPeriods(window: TimeWindow, point: Coordinates, elevation: number) {
  return moonlessInWindow(window, new Observer(point.latitude, point.longitude, elevation));
}

function moonlessInWindow(window: TimeWindow, observer: Observer): TimeWindow[] {
  const { start, end } = window;
  const events = [start, end];
  for (const direction of [-1, 1]) {
    const event = SearchAltitude(Body.Moon, observer, direction, new Date(start), (end - start) / (24 * hour), lunarHorizon);
    if (event && +event.date > start && +event.date < end) events.push(+event.date);
  }
  events.sort((a, b) => a - b);
  return events.slice(1).flatMap((end, i) => {
    const start = events[i];
    return horizontal(Body.Moon, (start + end) / 2, observer, '').altitude < lunarHorizon ? [{ start, end }] : [];
  });
}

export function moonlessNight(date: string, point: Coordinates, elevation = 0): TimeWindow[] {
  return nightAstronomy(date, point, elevation).moonless;
}

export function moonIllumination(instant: number) {
  return Illumination(Body.Moon, new Date(instant)).phase_fraction;
}

export function moonDetails(instant: number) {
  const { phase_fraction, geo_dist } = Illumination(Body.Moon, new Date(instant));
  return { illumination: phase_fraction, distance: geo_dist * KM_PER_AU };
}

export function fullMoonOn(date: string) {
  const year = Number(date.slice(0, 4));
  let events = fullMoons.get(year);
  if (!events) {
    events = new Map();
    const end = jstMidnight(`${year + 1}-01-01`);
    for (let start = jstMidnight(`${year}-01-01`); start < end;) {
      const full = SearchMoonPhase(180, new Date(start), 32);
      if (!full || +full.date >= end) break;
      const time = +full.date;
      const { distance } = moonDetails(time);
      const kind = distance <= 360_000 ? 'スーパームーン' : distance >= 405_000 ? 'マイクロムーン' : null;
      events.set(new Date(time + 9 * hour).toISOString().slice(0, 10), { time, distance, kind });
      start = time + 24 * hour;
    }
    fullMoons.set(year, events);
  }
  return events.get(date);
}

export function aboveAltitude(window: TimeWindow, altitude: (instant: number) => number, minimum: number): TimeWindow[] {
  const intervals: TimeWindow[] = [];
  let previous = window.start;
  let above = altitude(previous) >= minimum;
  let start = above ? previous : null;
  while (previous < window.end) {
    const next = Math.min(previous + 5 * 60_000, window.end);
    const nextAbove = altitude(next) >= minimum;
    if (above !== nextAbove) {
      let low = previous;
      let high = next;
      while (high - low > 1000) {
        const middle = (high + low) / 2;
        if ((altitude(middle) >= minimum) === above) low = middle;
        else high = middle;
      }
      if (start !== null) { intervals.push({ start, end: high }); start = null; }
      else start = high;
    }
    previous = next;
    above = nextAbove;
  }
  if (start !== null && start < window.end) intervals.push({ start, end: window.end });
  return intervals;
}

export function equatorialAltitude(point: Coordinates, elevation: number, raDegrees: number, dec: number) {
  const observer = new Observer(point.latitude, point.longitude, elevation);
  return (instant: number) => {
    const time = new AstroTime(new Date(instant));
    const fixed = VectorFromSphere(new Spherical(dec, raDegrees, 1), time);
    const apparent = EquatorFromVector(RotateVector(Rotation_EQJ_EQD(time), fixed));
    return Horizon(time, observer, apparent.ra, apparent.dec).altitude;
  };
}

export function milkyWayWindows(window: TimeWindow | null, point: Coordinates, elevation: number) {
  return window ? aboveAltitude(window, equatorialAltitude(point, elevation, (17 + 45 / 60) * 15, -29), 10) : [];
}

export function bearingEndpoint(point: Coordinates, bearing: number, kilometers: number): [number, number] {
  const radians = Math.PI / 180;
  const lat = point.latitude * radians;
  const lon = point.longitude * radians;
  const angle = bearing * radians;
  const distance = kilometers / 6371;
  const endLat = Math.asin(Math.sin(lat) * Math.cos(distance) + Math.cos(lat) * Math.sin(distance) * Math.cos(angle));
  const endLon = lon + Math.atan2(Math.sin(angle) * Math.sin(distance) * Math.cos(lat), Math.cos(distance) - Math.sin(lat) * Math.sin(endLat));
  return [endLat / radians, endLon / radians];
}
