import assert from 'node:assert/strict';
import test from 'node:test';
import { bearingEndpoint, dailyAstronomy, moonAngle, moonlessNight, tokyoTime } from '../src/astronomy.ts';
import { historicalNightCloud } from '../src/hourly.ts';

test('東京の出入り・方位と薄明の順序が暦計算と合う', () => {
  // 国立天文台の「日の出入り＠東京」と同じ地点。
  const point = { latitude: 35.6581, longitude: 139.7414 };
  const { directions, golden, blue } = dailyAstronomy('2027-06-05', point);
  assert.equal(directions.length, 4);
  for (const [label, time, azimuth] of [['日の出', '04:26', 61.2], ['日の入り', '18:54', 298.8]]) {
    const event = directions.find((direction) => direction.label === label);
    assert.ok(Math.abs(event.time - Date.parse(`2027-06-05T${time}:00+09:00`)) < 60_000);
    assert.ok(Math.abs(event.bearing - azimuth) < .2);
  }
  assert.equal(blue[0].end, golden[0].start);
  assert.equal(blue[1].start, golden[1].end);
  assert.ok(golden[0].start < directions[0].time && directions[0].time < golden[0].end);
  assert.ok(Math.abs(dailyAstronomy('2027-06-19', point).fullMoon - Date.parse('2027-06-19T09:44:00+09:00')) < 120_000);
  assert.ok(moonAngle('2027-06-05') < 5);
});

test('新月の夜は日またぎの月なし時間を求め、満月では除外する', () => {
  const point = { latitude: 35.6812, longitude: 139.7671 };
  const [window] = moonlessNight('2027-06-05', point);
  assert.ok(window.end - window.start > 7200_000);
  assert.match(tokyoTime(window.end, '2027-06-05'), /^翌02:/);
  assert.deepEqual(moonlessNight('2027-06-19', point), []);
  assert.ok(bearingEndpoint(point, 0, 2)[0] > point.latitude);
  assert.ok(bearingEndpoint(point, 90, 2)[1] > point.longitude);
});

test('夜間の過去平均雲量は日またぎの時間で重み付けし、欠測日を除く', () => {
  const windows = [{ start: Date.parse('2027-06-05T23:30+09:00'), end: Date.parse('2027-06-06T01:30+09:00') }];
  const source = new Map([
    ['2024-06-05T23:00', { cloudCover: 20 }], ['2024-06-06T00:00', { cloudCover: 30 }], ['2024-06-06T01:00', { cloudCover: 60 }],
    ['2025-06-05T23:00', { cloudCover: 100 }],
  ]);
  assert.deepEqual(historicalNightCloud('2027-06-05', windows, ['2024-06-05', '2025-06-05'], source), { mean: 35, count: 1 });
});
