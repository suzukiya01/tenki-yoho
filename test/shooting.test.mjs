import assert from 'node:assert/strict';
import test from 'node:test';
import { aboveAltitude, milkyWayWindows, nightAstronomy } from '../src/astronomy.ts';
import { characterEvent } from '../src/character/events.ts';
import { characterState } from '../src/character/character.ts';
import { eventLines } from '../src/character/lines.ts';
import { activeShowers, meteorShowers, peakShowers } from '../src/data/meteor-showers.ts';
import { forecastConfidence, summarizeAir, summarizeEnsemble } from '../src/shooting-weather.ts';
import { parsePhotoBackup } from '../src/photo-records.ts';

const tokyo = { latitude: 35.6812, longitude: 139.7671, name: '東京駅' };
const times = Array.from({ length: 24 }, (_, hour) => `2026-12-19T${String(hour).padStart(2, '0')}:00`);

test('2026〜2030年の流星群、JSTの極大日、年またぎの活動期間を確認する', () => {
  assert.equal(meteorShowers.length, 35);
  assert.ok(meteorShowers.filter(({ year }) => year >= 2028).every(({ estimated }) => estimated));
  assert.equal(peakShowers('2027-08-13')[0].time, Date.parse('2027-08-13T18:00:00+09:00'));
  assert.equal(peakShowers('2027-08-12').length, 0);
  assert.equal(activeShowers('2026-12-30').find(({ name }) => name.startsWith('しぶんぎ座')).year, 2027);
});

test('天の川の時間を薄明と高度で切り、冬の東京では中心を表示しない', () => {
  const base = Date.parse('2027-08-13T18:00:00+09:00');
  const interval = aboveAltitude({ start: base, end: base + 1200_000 }, (at) => 10 - Math.abs(at - base - 600_000) / 100_000, 7)[0];
  assert.ok(Math.abs(interval.start - base - 300_000) <= 1000);
  assert.ok(Math.abs(interval.end - base - 900_000) <= 1000);
  const summer = nightAstronomy('2027-08-13', tokyo).window;
  const windows = milkyWayWindows(summer, tokyo, 0);
  assert.ok(windows.length > 0 && windows[0].start >= summer.start && windows.at(-1).end <= summer.end);
  assert.deepEqual(milkyWayWindows(nightAstronomy('2026-12-19', tokyo).window, tokyo, 0), []);
});

test('遠景は昼間のAODを優先し、黄砂の目安と欠測を扱う', () => {
  for (const [aod, label] of [[.09, 'すっきり'], [.1, 'ややかすむ'], [.3, 'かすむ']]) {
    const data = summarizeAir({ time: times, aerosol_optical_depth: times.map((_, i) => i >= 8 && i < 18 ? aod : 1),
      dust: times.map(() => 30), pm2_5: times.map(() => 17) })['2026-12-19'];
    assert.equal(data.label, label);
    assert.equal(data.pm25, 17);
    assert.equal(data.dusty, true);
  }
  assert.deepEqual(summarizeAir({ time: times }), {});
});

test('完全な24時間のメンバーで決定論予報と同じ天気の割合を計算する', () => {
  const hourly = { time: times,
    sunshine_duration: times.map(() => 1500), precipitation: times.map(() => 0),
    sunshine_duration_member01: times.map(() => 2000), precipitation_member01: times.map((_, i) => i === 0 ? 1 : 0),
    sunshine_duration_member02: times.map(() => null), precipitation_member02: times.map(() => 0) };
  const members = summarizeEnsemble(hourly)['2026-12-19'];
  assert.equal(members.length, 2);
  assert.deepEqual(forecastConfidence(members, '晴れ', 50_000, .4), { label: '揺れている', percent: 50 });
  assert.deepEqual(forecastConfidence(members, 'くもり', 50_000, .4), { label: '揺れている', percent: 0 });
  assert.equal(forecastConfidence([members[0]], '晴れ', 50_000, .4), null);
  assert.deepEqual(forecastConfidence([members[0], members[0]], '晴れ', 50_000, .4), { label: '高い', percent: 100 });
});

test('雨予報で晴れメンバーが0%なら、雨の割合を使い60%と80%を境界にする', () => {
  const rain = { sunshine: 36_000, precipitation: 1 };
  const cloud = { sunshine: 10_000, precipitation: 0 };
  const members = [rain, rain, rain, rain, cloud];
  assert.equal(forecastConfidence(members, '晴れ', 50_000, .4).percent, 0);
  assert.deepEqual(forecastConfidence(members, '雨', 50_000, .4), { label: '高い', percent: 80 });
  assert.deepEqual(forecastConfidence([rain, rain, rain, cloud, cloud], '雨', 50_000, .4), { label: 'ふつう', percent: 60 });
  assert.deepEqual(forecastConfidence([rain, rain, cloud, cloud, cloud], 'くもり', 50_000, .4), { label: 'ふつう', percent: 60 });
  assert.deepEqual(forecastConfidence([cloud, cloud], '雨', 50_000, .4), { label: '揺れている', percent: 0 });
});

test('特別日の優先、雨雪向けの台詞、節分と最も近い満月を確認する', () => {
  assert.equal(characterEvent('2027-02-03'), 'setsubun');
  assert.equal(characterEvent('2027-09-15'), 'harvestMoon');
  assert.equal(characterEvent('2027-08-13'), 'meteor');
  assert.equal(characterEvent('2027-07-07'), 'tanabata');
  const count = {};
  for (let date = new Date('2027-01-01'); date.getUTCFullYear() === 2027; date.setUTCDate(date.getUTCDate() + 1)) {
    const event = characterEvent(date.toISOString().slice(0, 10));
    count[event] = (count[event] ?? 0) + 1;
  }
  assert.equal(count.supermoon, 1);
  assert.ok(count.fullMoon >= 9);
  for (const variants of Object.values(eventLines)) {
    for (const options of variants) assert.ok(options.length >= 3 && options.every((line) => Array.from(line).length <= 30));
  }
  for (const weather of ['雨', '雪']) assert.ok(eventLines.tanabata[1].includes(characterState('2027-07-07', weather, 6).line));
});

test('撮影記録の交換形式は地点・日付・メモ長を検証する', () => {
  const valid = { place: tokyo, date: '2027-06-01', went: true, rating: '◎', memo: '朝の光', updatedAt: 100 };
  const parse = (row) => parsePhotoBackup(JSON.stringify({ version: 1, records: [row] }));
  assert.deepEqual(parse(valid), [valid]);
  assert.throws(() => parse({ ...valid, date: '2027-02-29' }));
  assert.throws(() => parse({ ...valid, memo: '写'.repeat(201) }));
  assert.throws(() => parse({ ...valid, place: { ...tokyo, longitude: 181 } }));
});
