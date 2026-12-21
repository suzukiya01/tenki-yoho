import assert from 'node:assert/strict';
import test from 'node:test';
import { bearingLabel, dailyAstronomy, fullMoonOn, jstMidnight, moonDetails, observerSky, tokyoTime } from '../src/astronomy.ts';
import { calendarEvent } from '../src/icalendar.ts';
import { findPhotoOpportunities } from '../src/photo-opportunities.ts';

const tokyo = { latitude: 35.6581, longitude: 139.7414 };
const jst = (date, time) => Date.parse(`${date}T${time}:00+09:00`);

test('東京の日と月の出入りと薄明を国立天文台の2026年12月の値に照合する', () => {
  // https://eco.mtk.nao.ac.jp/koyomi/dni/2026/s1312.html
  // https://eco.mtk.nao.ac.jp/koyomi/dni/2026/m1312.html
  // https://eco.mtk.nao.ac.jp/cgi-bin/koyomi/sunmoon.cgi?twil=4
  for (const [date, times] of [
    ['2026-12-21', ['06:46', '16:31', '13:36', '03:19']],
    ['2026-12-24', ['06:48', '16:33', '16:34', '06:56']],
  ]) {
    const actual = dailyAstronomy(date, tokyo);
    for (const [i, label] of ['日の出', '日の入り', '月の出', '月の入り'].entries()) {
      const crossing = actual.directions.find((entry) => entry.label === label);
      assert.ok(Math.abs(crossing.time - jst(date, times[i])) <= 120_000, `${date} ${label}: ${tokyoTime(crossing.time)}`);
    }
  }
  const today = '2026-12-21';
  const { twilight } = dailyAstronomy(today, tokyo);
  const expected = [['06:18', '06:46', '16:31', '17:00'], ['05:46', '06:18', '17:00', '17:32'], ['05:15', '05:46', '17:32', '18:03']];
  for (const [i, { morning, evening }] of twilight.entries()) {
    [morning.start, morning.end, evening.start, evening.end].forEach((time, j) =>
      assert.ok(Math.abs(time - jst(today, expected[i][j])) <= 120_000));
  }
  const high = dailyAstronomy('2026-06-21', { latitude: 65, longitude: tokyo.longitude });
  assert.equal(high.noAstronomicalNight, true);
  assert.equal(high.twilight[2].evening, null);
});

test('国立天文台の2026年の望と地心座標に時刻・距離を照合する', () => {
  // https://eco.mtk.nao.ac.jp/koyomi/yoko/2026/rekiyou263.html
  // https://eco.mtk.nao.ac.jp/cgi-bin/koyomi/cande/moon.cgi (中央標準時、距離km)
  for (const [date, time, distance, kind] of [
    ['2026-01-03', '19:03', 362312, null],
    ['2026-05-31', '17:45', 406135, 'マイクロムーン'],
    ['2026-12-24', '10:28', 356738, 'スーパームーン'],
  ]) {
    const full = fullMoonOn(date);
    assert.ok(Math.abs(full.time - jst(date, time)) <= 120_000);
    assert.ok(Math.abs(full.distance - distance) <= 25);
    assert.equal(full.kind, kind);
    assert.ok(moonDetails(full.time).illumination > .99);
  }
  assert.equal(fullMoonOn('2026-12-25'), undefined);
  assert.equal(bearingLabel(112), '東南東 112°');
  assert.equal(bearingLabel(359.9), '北 0°');
  const sky = observerSky(tokyo, 0);
  assert.ok(sky(jstMidnight('2026-12-24')).sun.altitude < -18);
  assert.ok(sky(jst('2026-12-24', '12:00')).sun.altitude > 30);
});

test('写真の機会は地点に応じた窓を今日から60日先まで日付順に返す', () => {
  const events = findPhotoOpportunities('2026-12-19', tokyo, 0);
  assert.deepEqual([...new Set(events.map(({ kind }) => kind))].sort(), ['distance', 'galaxy', 'magic', 'meteor', 'moonless']);
  assert.ok(events.every((event, i) => event.date >= '2026-12-19' && event.date <= '2027-02-17' &&
    event.end > event.start && (!i || events[i - 1].date <= event.date)));
  const ChristmasEve = events.filter(({ date }) => date === '2026-12-24');
  assert.deepEqual(ChristmasEve.map(({ title }) => title), ['明け方、沈む満月', 'スーパームーン', '夕方、昇る満月']);
  assert.match(ChristmasEve[2].note, /北東 \d+°/);
  for (const dark of events.filter(({ kind }) => kind === 'moonless')) assert.ok(dark.end - dark.start >= 3 * 3600_000);
  for (const galaxy of events.filter(({ kind }) => kind === 'galaxy')) {
    assert.ok(events.some((dark) => dark.kind === 'moonless' && dark.date === galaxy.date && dark.start <= galaxy.start && dark.end >= galaxy.end));
  }
  assert.notDeepEqual(events, findPhotoOpportunities('2026-12-19', { latitude: 26.2, longitude: 127.68 }, 0));
});

test('iCalendarはUTC・CRLF・UTF-8で75オクテット以内に折り返し、メモをエスケープする', () => {
  const long = '写真の機会、方位は北東56°。'.repeat(10);
  const file = calendarEvent({
    uid: 'magic-20261224@tenki-yoho', title: '夕方、昇る満月', location: '東京駅;丸の内',
    description: `北東 56°\n天気,晴れ\\目安\n${long}`,
    start: jst('2026-12-24', '16:19'), end: jst('2026-12-24', '16:49'),
  }, jst('2026-12-21', '12:00'));
  assert.ok(file.split('\r\n').every((line) => Buffer.byteLength(line, 'utf8') <= 75));
  assert.ok(file.includes('\r\n '));
  const unfolded = file.replace(/\r\n /g, '');
  assert.match(unfolded, /DTSTART:20261224T071900Z\r\nDTEND:20261224T074900Z/);
  assert.match(unfolded, /DTSTAMP:20261221T030000Z/);
  assert.ok(unfolded.includes('LOCATION:東京駅\\;丸の内\r\n'));
  assert.ok(unfolded.includes(`DESCRIPTION:北東 56°\\n天気\\,晴れ\\\\目安\\n${long}\r\n`));
  assert.ok(file.endsWith('END:VCALENDAR\r\n'));
});
