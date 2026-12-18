import assert from 'node:assert/strict';
import { calendarMonth, fetchHistoricalWeather, indexDailyWeather } from '../src/index.ts';

const archive = await fetchHistoricalWeather({ latitude: 35.6812, longitude: 139.7671 }, 10, {
  now: new Date('2026-12-18T12:00:00+09:00'),
  signal: AbortSignal.timeout(60_000),
});
const { summary, days } = calendarMonth(indexDailyWeather(archive.records), archive, 2027, 6, {
  smoothing: true,
  sunshineThreshold: 0.4,
});
const percent = (rate) => `${(rate * 100).toFixed(1)}%`;
assert.equal(summary.sampleCount, 300);
assert.ok(days.every(({ sampleCount }) => sampleCount === 70));
assert.ok(summary.sunnyRate !== null && Math.abs(summary.sunnyRate - 0.49) <= 0.04);
assert.ok(summary.rainRate !== null && Math.abs(summary.rainRate - 0.47) <= 0.04);
assert.ok(summary.cloudCover !== null && summary.humidity !== null);
console.log(`東京駅・2027年6月（${archive.firstYear}〜${archive.lastYear}年・日照率40%・平滑化オン）`);
console.log(`晴天率 ${percent(summary.sunnyRate)}、降水率 ${percent(summary.rainRate)}、格子標高 ${archive.elevation}m`);
console.log(`月のサンプル数 ${summary.sampleCount}、各日のサンプル数 ${days[0].sampleCount}`);
