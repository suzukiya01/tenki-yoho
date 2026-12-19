// IMO Meteor Shower Calendar, annual visual list and main maxima:
// https://www.imo.net/files/meteor-shower/cal2026.pdf
// https://www.imo.net/files/data/calendar/cal2027.pdf
// The IMO calendar only publishes through 2027 as of 2026-12-19.
// For 2028–2030 the static UTC times below are estimates rounded to the hour:
// crossings of the IMO J2000 solar longitudes (283.15°, 32.32°, 45.5°,
// 140.05°, 208°, 235.27°, 262.2°), calculated with Astronomy Engine.
// Dates without a published hour use the same longitude calculation.
const standard = [
  { name: 'しぶんぎ座流星群', start: '12-28', end: '01-12', ra: 230, dec: 49, zhr: '80' },
  { name: '4月こと座流星群', start: '04-14', end: '04-30', ra: 271, dec: 34, zhr: '18' },
  { name: 'みずがめ座η流星群', start: '04-19', end: '05-28', ra: 338, dec: -1, zhr: '50' },
  { name: 'ペルセウス座流星群', start: '07-17', end: '08-24', ra: 48, dec: 58, zhr: '110以上' },
  { name: 'オリオン座流星群', start: '10-02', end: '11-07', ra: 95, dec: 16, zhr: '20' },
  { name: 'しし座流星群', start: '11-06', end: '11-30', ra: 152, dec: 22, zhr: '15' },
  { name: 'ふたご座流星群', start: '12-04', end: '12-20', ra: 112, dec: 33, zhr: '150' },
] as const;

const maxima = {
  2026: ['01-03T21:00', '04-22T19:40', '05-06T09:00', '08-13T03:00', '10-21T18:00', '11-17T23:45', '12-14T14:00'],
  2027: ['01-04T03:25', '04-23T01:40', '05-06T09:00', '08-13T09:00', '10-22T01:00', '11-18T06:00', '12-14T20:00'],
  2028: ['01-04T10:00', '04-22T08:00', '05-05T22:00', '08-12T16:00', '10-21T07:00', '11-17T12:00', '12-14T02:00'],
  2029: ['01-03T16:00', '04-22T14:00', '05-06T04:00', '08-12T22:00', '10-21T13:00', '11-17T18:00', '12-14T08:00'],
  2030: ['01-03T22:00', '04-22T20:00', '05-06T10:00', '08-13T04:00', '10-21T19:00', '11-18T01:00', '12-14T15:00'],
};

export const meteorShowers = Object.entries(maxima).flatMap(([year, peaks]) => peaks.map((peak, index) => {
  const base = standard[index];
  const time = Date.parse(`${year}-${peak}Z`);
  const date = new Date(time + 9 * 3600_000).toISOString().slice(0, 10);
  return { ...base, date, time, year: Number(year), estimated: Number(year) >= 2028 || index === 4,
    zhr: index === 3 && year === '2026' ? '100' : base.zhr };
}));

export function activeShowers(date: string) {
  return meteorShowers.filter((entry) => {
    const { start, end, year } = entry;
    return date >= `${start > end ? year - 1 : year}-${start}` && date <= `${year}-${end}`;
  });
}

export function peakShowers(date: string) { return activeShowers(date).filter((entry) => entry.date === date); }
