import assert from 'node:assert/strict';
import test from 'node:test';
import { nextSkyChances, skyHours, summarizeNightWind, windLevel } from '../src/night-forecast.ts';
import { fetchForecastDays } from '../src/weather-data.ts';
import { formatWindSpeed, windInMetersPerSecond } from '../src/wind.ts';

test('各画面の風速は km/h を換算し、欠測とゼロを区別して小数1桁で表示する', () => {
  assert.equal(formatWindSpeed(windInMetersPerSecond(6.9)), '1.9 m/s');
  assert.equal(formatWindSpeed(windInMetersPerSecond(36)), '10.0 m/s');
  assert.equal(formatWindSpeed(windInMetersPerSecond(3.6), false), '1.0');
  assert.equal(formatWindSpeed(0), '0.0 m/s');
  assert.equal(formatWindSpeed(null), '—');
  assert.equal(formatWindSpeed(undefined), '—');
});

test('夜間の風は平均3・6 m/sと最大瞬間10 m/sで区切る', () => {
  for (const [average, gust, level] of [
    [2.99, 9.99, '弱い'], [3, 9.99, 'やや強い'], [5.99, null, 'やや強い'], [6, null, '強い'], [1, 10, '強い'],
  ]) assert.equal(windLevel(average, gust), level);
  const date = '2026-12-31';
  const calls = { wind_speed_10m: [], wind_gusts_10m: [] };
  const wind = summarizeNightWind(date, (field, time) => {
    calls[field].push(time);
    return field === 'wind_speed_10m' ? 10.8 : time.endsWith('T06:00') ? 36 : null;
  });
  assert.deepEqual(wind, { level: '強い', average: 3, gust: 10, gustComplete: false });
  assert.equal(calls.wind_speed_10m[0], '2026-12-31T18:00');
  assert.equal(calls.wind_speed_10m.at(-1), '2027-01-01T05:00');
  assert.equal(calls.wind_gusts_10m[0], '2026-12-31T19:00');
  assert.equal(calls.wind_gusts_10m.at(-1), '2027-01-01T06:00');
  assert.deepEqual(summarizeNightWind(date, (field) => field === 'wind_speed_10m' ? 21.6 : null),
    { level: '強い', average: 6, gust: null, gustComplete: false });
  assert.equal(summarizeNightWind(date, (_, time) => time.endsWith('T05:00') ? null : 9), null);
});

test('星空チャンスは雲・降水・月・風で絞り、雲量と月明かりで最大2夜に並べる', () => {
  const night = (cloud, dry = true, level = '弱い', fallback = false) =>
    ({ sky: { cloud, dry, fallback }, wind: { level } });
  const nights = {
    '2026-12-01': night(30),
    '2026-12-02': night(10),
    '2026-12-03': night(10, true, 'やや強い', true),
    '2026-12-04': night(30.01),
    '2026-12-05': night(0, false),
    '2026-12-06': night(0, true, '強い'),
    '2026-12-07': night(0),
    '2026-12-08': { wind: { level: '弱い' }, sky: null },
  };
  const moon = {
    '2026-12-01': { downFraction: 0, illuminatedFraction: .3 },
    '2026-12-02': { downFraction: .51, illuminatedFraction: .9 },
    '2026-12-03': { downFraction: 1, illuminatedFraction: .9 },
    '2026-12-07': { downFraction: .5, illuminatedFraction: .301 },
  };
  const result = nextSkyChances(nights, (date) => moon[date]);
  assert.deepEqual(result.candidates.map((night) => [night.date, night.fallback]),
    [['2026-12-03', true], ['2026-12-02', false]]);
  assert.equal(result.through, '2026-12-07');
  assert.equal(nextSkyChances({ a: night(30) }, () => moon['2026-12-01']).candidates.length, 1);
  assert.deepEqual(nextSkyChances({ a: night(20) }, () => moon['2026-12-07']), { through: 'a', candidates: [] });
  assert.deepEqual(nextSkyChances({}, () => { throw new Error('予報期間外'); }), { through: undefined, candidates: [] });
});

test('JMAの夜間予報は日をまたいで集計し、足りない雲量と降水だけを補う', async () => {
  const date = '2026-12-06';
  const next = '2026-12-07';
  const time = [date, next].flatMap((day) => Array.from({ length: 24 }, (_, hour) => `${day}T${String(hour).padStart(2, '0')}:00`));
  const cloudMissing = `${date}T20:00`;
  const rainMissing = `${next}T03:00`;
  assert.equal(skyHours(date, 'cloud_cover').at(-1), `${next}T02:00`);
  assert.equal(skyHours(date, 'precipitation')[0], `${date}T21:00`);
  const queries = [];
  const rows = await fetchForecastDays({ latitude: 35.68, longitude: 139.77 }, date, async (url) => {
    const query = new URL(url).searchParams;
    queries.push(query);
    if (query.get('models') === 'best_match') {
      return Response.json({ hourly: { time: [cloudMissing, rainMissing], cloud_cover: [8, 100], precipitation: [100, 0] } });
    }
    return Response.json({
      daily: { time: [date, next], precipitation_sum: [0, 0], wind_speed_10m_max: [12, 12] },
      hourly: { time, wind_speed_10m: time.map(() => 7.2), wind_gusts_10m: time.map(() => null),
        cloud_cover: time.map((hour) => hour === cloudMissing ? null : 8),
        precipitation: time.map((hour) => hour === rainMissing ? null : hour === cloudMissing ? 3 : 0) },
    });
  }, 2);
  assert.match(queries[0].get('hourly'), /wind_gusts_10m/);
  assert.equal(queries[1].get('hourly'), 'cloud_cover,precipitation');
  assert.equal(rows[date].windSpeed, 12);
  assert.deepEqual(rows[date].nightWeather, {
    wind: { level: '弱い', average: 2, gust: null, gustComplete: false },
    sky: { cloud: 8, dry: true, fallback: true },
  });
  assert.equal(rows[next].nightWeather, undefined);
});
