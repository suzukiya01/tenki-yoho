import { GeoMoon, SearchMoonPhase, SearchSunLongitude } from 'astronomy-engine';
import { addDays } from '../dates.ts';
import { peakShowers } from '../data/meteor-showers.ts';
import type { eventLines } from './lines.ts';

// National Astronomical Observatory of Japan, 暦Wiki「名月必ずしも満月ならず」.
// https://eco.mtk.nao.ac.jp/koyomi/wiki/C3E6BDA9A4CECCBEB7EEA4C8A4CF2FCCBEB7EEC9ACA4BAA4B7A4E2CBFEB7EEA4CAA4E9A4BA.html
const harvest = ['09-25', '09-15', '10-03', '09-22', '09-12', '10-01', '09-19', '09-08', '09-27', '09-16',
  '10-04', '09-24', '09-13', '10-02', '09-21', '09-10', '09-28', '09-17', '10-04', '09-22', '09-12', '10-01', '09-20', '09-08', '09-27'];
type Event = keyof typeof eventLines;
const byYear = new Map<number, { full: Set<string>; supermoon?: string; setsubun?: string }>();
const day = 86400_000;
const jst = (time: number) => new Date(time + 9 * 3600_000).toISOString().slice(0, 10);

function lunarEvents(year: number) {
  const cached = byYear.get(year);
  if (cached) return cached;
  const full = new Set<string>();
  let supermoon: string | undefined;
  let distance = Infinity;
  const first = Date.parse(`${year}-01-01T00:00:00+09:00`);
  const last = Date.parse(`${year + 1}-01-01T00:00:00+09:00`);
  for (let cursor = first; cursor < last;) {
    const result = SearchMoonPhase(180, new Date(cursor), 32);
    if (!result || +result.date >= last) break;
    const date = jst(+result.date);
    full.add(date);
    const current = GeoMoon(result).Length();
    if (current < distance) { distance = current; supermoon = date; }
    cursor = +result.date + day;
  }
  const spring = SearchSunLongitude(315, new Date(`${year}-02-01T00:00:00+09:00`), 7);
  const data = { full, supermoon, setsubun: spring ? addDays(jst(+spring.date), -1) : undefined };
  byYear.set(year, data);
  return data;
}

export function characterEvent(date: string): Event | undefined {
  const monthDay = date.slice(5);
  const year = Number(date.slice(0, 4));
  if (monthDay === '12-24' || monthDay === '12-25') return 'christmas';
  if (monthDay === '12-31') return 'yearEnd';
  if (monthDay >= '01-01' && monthDay <= '01-03') return 'newYear';
  if (monthDay === '07-07') return 'tanabata';
  if (monthDay === harvest[year - 2026]) return 'harvestMoon';
  if (peakShowers(date).length) return 'meteor';
  const moon = lunarEvents(year);
  if (date === moon.setsubun) return 'setsubun';
  if (date === moon.supermoon) return 'supermoon';
  if (moon.full.has(date)) return 'fullMoon';
}
