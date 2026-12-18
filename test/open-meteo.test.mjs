import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchHistoricalWeather, fetchHourlyWeather, fiveYearChunks } from '../src/index.ts';

const point = { latitude: 35.6812, longitude: 139.7671 };
const now = new Date('2026-12-18T12:00:00+09:00');
const params = (url) => new URL(url).searchParams;
const daily = {
  time: ['2025-06-01'], precipitation_sum: [0], snowfall_sum: [0], sunshine_duration: [21605],
  daylight_duration: [34506], temperature_2m_max: [26], temperature_2m_min: [18], cloud_cover_mean: [40],
  wind_speed_10m_max: [13], relative_humidity_2m_mean: [62], sunrise: ['2025-06-01T04:30'], sunset: ['2025-06-01T19:00'],
};

test('日別変数と日本時間を指定し、格子標高と日別配列を返す', async () => {
  let calls = 0;
  const signal = new AbortController().signal;
  const result = await fetchHistoricalWeather(point, 10, { now, signal, fetcher: async (url, options) => {
    calls += 1;
    assert.equal(options.signal, signal);
    assert.equal(new URL(url).origin, 'https://archive-api.open-meteo.com');
    assert.equal(params(url).get('timezone'), 'Asia/Tokyo');
    assert.equal(params(url).get('start_date'), '2015-12-29');
    assert.equal(params(url).get('end_date'), '2026-01-03');
    assert.deepEqual(params(url).get('daily').split(',').sort(), Object.keys(daily).filter((field) => field !== 'time').sort());
    assert.equal(params(url).get('apikey'), null);
    return Response.json({ elevation: 10, daily });
  } });
  assert.equal(calls, 1);
  assert.equal(result.elevation, 10);
  assert.deepEqual(result.records[0], {
    date: '2025-06-01', precipitation: 0, snowfall: 0, sunshine: 21605, daylight: 34506, high: 26, low: 18,
    cloudCover: 40, windSpeed: 13, humidity: 62, sunrise: '2025-06-01T04:30', sunset: '2025-06-01T19:00',
  });
});

test('未提供の日別変数だけを時間別24時間の平均で補う', async () => {
  const hours = Array.from({ length: 24 }, (_, index) => `2025-06-01T${String(index).padStart(2, '0')}:00`);
  const requests = [];
  const result = await fetchHistoricalWeather(point, 5, { now, fetcher: async (url) => {
    const query = params(url);
    requests.push(query);
    const fields = query.get('daily')?.split(',');
    if (fields?.includes('cloud_cover_mean')) {
      return Response.json({ reason: 'Cannot initialize DailyVariable from cloud_cover_mean' }, { status: 400 });
    }
    if (fields) {
      const { cloud_cover_mean, relative_humidity_2m_mean, ...other } = daily;
      return Response.json({ elevation: 10, daily: other });
    }
    assert.equal(query.get('hourly'), 'cloud_cover,relative_humidity_2m');
    const inRange = query.get('start_date') <= '2025-06-01' && query.get('end_date') >= '2025-06-01';
    return Response.json({ hourly: {
      time: inRange ? hours : [], cloud_cover: hours.map((_, index) => index * 2),
      relative_humidity_2m: hours.map((_, index) => index === 23 ? null : 50),
    } });
  } });
  assert.equal(requests.length, 4);
  assert.equal(result.records[0].cloudCover, 23);
  assert.equal(result.records[0].humidity, null);
});

test('レート制限を日別変数の非対応として再試行しない', async () => {
  let calls = 0;
  const pending = fetchHistoricalWeather(point, 5, { now, fetcher: async () => {
    calls += 1;
    return Response.json({ reason: 'Rate limit exceeded' }, { status: 429 });
  } });
  await assert.rejects(pending, /HTTP 429/);
  assert.equal(calls, 1);
});

test('時間別取得は5年ごとに分けてつなぎ、うるう日始まりも連続する', async () => {
  assert.deepEqual([...fiveYearChunks({ startDate: '2020-02-29', endDate: '2025-03-01' })], [
    { startDate: '2020-02-29', endDate: '2025-02-27' }, { startDate: '2025-02-28', endDate: '2025-03-01' },
  ]);
  const records = await fetchHourlyWeather(point, { startDate: '2016-01-01', endDate: '2026-01-01' }, {
    fetcher: async (url) => {
      const query = params(url);
      assert.equal(query.get('hourly'), 'sunshine_duration,precipitation,cloud_cover');
      return Response.json({ hourly: { time: [`${query.get('start_date')}T00:00`], sunshine_duration: [0] } });
    },
  });
  assert.deepEqual(records.map(({ time }) => time), ['2016-01-01T00:00', '2021-01-01T00:00', '2026-01-01T00:00']);
  assert.equal(records[0].cloudCover, null);
});
