import assert from 'node:assert/strict';
import test from 'node:test';
import { bearingLabel, tokyoTime } from '../src/astronomy.ts';
import { bearingDifference, findAlignments, targetGeometry } from '../src/map-alignment.ts';

const takao = { latitude: 35.62512, longitude: 139.24362 };
const fuji = { latitude: 35.360625, longitude: 138.727363 };
const heights = { origin: 598.1, target: 3774.8 };

test('距離と北基準の方位を求め、同一点・日付変更線・標高欠測を扱う', () => {
  const origin = { latitude: 0, longitude: 0 };
  const east = targetGeometry(origin, { latitude: 0, longitude: 1 });
  assert.equal(east.bearing, 90);
  assert.ok(Math.abs(east.distance - 111.195) < .002);
  assert.equal(east.altitude, null);
  assert.equal(targetGeometry(origin, { latitude: 1, longitude: 0 }).bearing, 0);
  const crossing = targetGeometry({ latitude: 0, longitude: 179.5 }, { latitude: 0, longitude: -179.5 });
  assert.equal(crossing.bearing, 90);
  assert.ok(Math.abs(crossing.distance - east.distance) < .001);
  assert.equal(targetGeometry(origin, origin, { origin: 0, target: 200 }).altitude, null);
  assert.equal(bearingDifference(359.9, .1).toFixed(1), '0.2');
});

test('仰角に地球の曲率と屈折0.13を反映する', () => {
  const view = targetGeometry(takao, fuji, heights);
  assert.equal(view.distance.toFixed(1), '55.2');
  assert.equal(bearingLabel(view.bearing), '西南西 238°');
  assert.equal(view.delta.toFixed(1), '3176.7');
  assert.equal(view.altitude.toFixed(2), '3.08');
  const origin = { latitude: 0, longitude: 0 };
  const level = targetGeometry(origin, { latitude: 0, longitude: 1 }, { origin: 0, target: 0 });
  assert.ok(Math.abs(level.altitude - (-.435)) < 1e-8);
});

test('高尾山からのダイヤモンド富士を公開例の前後1日・2分以内で検出する', () => {
  // https://fujisantotomoni.jp/calendar/202612 (12/22 16:12)
  // https://www.takaotozan.co.jp/diamond/ (12/17–27, 16:00–16:15)
  const aim = targetGeometry(takao, fuji, heights);
  const options = { from: '2026-12-21', point: takao, elevation: heights.origin, bearing: aim.bearing, altitude: aim.altitude, daysAhead: 2 };
  const events = findAlignments(options);
  const published = Date.parse('2026-12-22T16:12:00+09:00');
  const match = events.find((entry) => entry.body === 'sun' && entry.date === '2026-12-22');
  assert.ok(match && Math.abs(match.time - published) <= 120_000);
  assert.equal(tokyoTime(match.time), '16:12');
  assert.equal(match.motion, '沈む');
  assert.ok(events.every((entry, i) => entry.time % 60_000 === 0 &&
    bearingDifference(entry.bearing, aim.bearing) <= .5 && Math.abs(entry.altitude - aim.altitude) <= .5 &&
    (!i || events[i - 1].time <= entry.time)));
  assert.deepEqual(findAlignments({ ...options, altitude: 89, daysAhead: 0 }), []);
  const moon = findAlignments({ ...options, from: '2027-01-03', daysAhead: 0 }).find((entry) => entry.body === 'moon');
  assert.ok(moon && moon.illumination > 0 && moon.illumination < 1);
});
