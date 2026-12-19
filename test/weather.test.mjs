import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calendarMonth, classifyWeather, compareSunshinePeriods, dateKey, historyRange, indexDailyWeather,
  monthlySummaries, rateWeatherDay, sampleDateKeys, summarizeDayparts, sunshineRatio, todayInTokyo, wilsonInterval,
} from '../src/index.ts';

function day(date, values = {}) {
  return {
    date, sunshine: 4000, daylight: 10000, precipitation: 0, snowfall: 0, high: 22.8, low: 16.4,
    windSpeed: 12, cloudCover: 50, humidity: 60, sunrise: null, sunset: null, ...values,
  };
}

test('日降水量が優先され、しきい値ちょうどは晴れになる', () => {
  assert.equal(classifyWeather(1, null), '雨');
  assert.equal(classifyWeather(0.99, sunshineRatio(4000, 10000)), '晴れ');
  assert.equal(classifyWeather(0, 0.3999), 'くもり');
  assert.equal(classifyWeather(0, 0.39, 0.35), '晴れ');
  assert.equal(classifyWeather(null, 0.8), null);
  assert.equal(classifyWeather(0, sunshineRatio(0, 0)), null);
});

test('参考表示に使うWilson 90%区間と月平均との差の境界を確認する', () => {
  const interval = wilsonInterval(5, 10);
  assert.ok(Math.abs(interval.lower - 0.269261) < 0.00001);
  assert.ok(Math.abs(interval.upper - 0.730739) < 0.00001);
  assert.equal(wilsonInterval(0, 10).lower, 0);
  assert.equal(wilsonInterval(10, 10).upper, 1);
  assert.equal(wilsonInterval(0, 0), null);
  assert.throws(() => wilsonInterval(11, 10), RangeError);
  assert.equal(rateWeatherDay(0.64, 0.60), '晴れやすい');
  assert.equal(rateWeatherDay(0.56, 0.60), '崩れやすい');
  assert.equal(rateWeatherDay(0.6399, 0.60), 'ふつう');
  assert.equal(rateWeatherDay(0.5601, 0.60), 'ふつう');
  assert.equal(rateWeatherDay(null, 0.60), null);
});

test('東京の日付で完了した年を選び、年またぎ用の3日を取得範囲に含める', () => {
  const now = new Date('2026-12-31T15:00:00Z');
  assert.equal(todayInTokyo(now), '2027-01-01');
  assert.deepEqual(historyRange(10, now), {
    firstYear: 2017, lastYear: 2026, startDate: '2016-12-29', endDate: '2026-12-31',
  });
  assert.equal(historyRange(10, new Date('2027-01-18T00:00:00Z')).endDate, '2027-01-03');
  assert.deepEqual(sampleDateKeys({ firstYear: 2024, lastYear: 2024 }, 1, 1), [
    '2023-12-29', '2023-12-30', '2023-12-31', '2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04',
  ]);
});

test('平滑化は各年7日を使い、月サマリーは対象月の各日を一度だけ使う', () => {
  const years = { firstYear: 2016, lastYear: 2025 };
  const records = sampleDateKeys(years, 6, 1).map((date) => day(date, { precipitation: date.includes('-05-') ? 1 : 0 }));
  const index = indexDailyWeather(records);
  const smoothed = calendarMonth(index, years, 2027, 6);
  const raw = calendarMonth(index, years, 2027, 6, { smoothing: false });
  assert.equal(smoothed.days[0].sampleCount, 70);
  assert.equal(smoothed.days[0].rainRate, 30 / 70);
  assert.equal(raw.days[0].sampleCount, 10);
  assert.equal(raw.days[0].rainRate, 0);
  assert.equal(smoothed.summary.sampleCount, 40);
  assert.equal(smoothed.summary.sunnyRate, 1);
  assert.deepEqual(smoothed.summary, raw.summary);
  assert.equal(monthlySummaries(index, years)[5].sunnyRate, 1);
  assert.equal(smoothed.days[29].sampleCount, 0);
  assert.deepEqual(smoothed.sunnyTop, []);
});

test('2/29はうるう年だけを対象にし、前後3日もその年から取る', () => {
  const years = { firstYear: 2020, lastYear: 2025 };
  const smoothed = sampleDateKeys(years, 2, 29);
  assert.equal(smoothed.length, 14);
  assert.deepEqual(smoothed.slice(0, 7), [
    '2020-02-26', '2020-02-27', '2020-02-28', '2020-02-29', '2020-03-01', '2020-03-02', '2020-03-03',
  ]);
  assert.deepEqual(sampleDateKeys(years, 2, 29, false), ['2020-02-29', '2024-02-29']);
  const index = indexDailyWeather(smoothed.map((date) => day(date)));
  assert.equal(calendarMonth(index, years, 2028, 2).days[28].sampleCount, 14);
  assert.equal(calendarMonth(index, years, 2027, 2).days.length, 28);
});

test('欠測は0にせず、降雪量1cm以上を数え、気温を丸める', () => {
  const index = indexDailyWeather([
    day('2024-01-01', { snowfall: 1, high: 21.2, humidity: null }),
    day('2025-01-01', { precipitation: null, snowfall: null, high: null, cloudCover: 30, humidity: 30 }),
  ]);
  const { days: [first] } = calendarMonth(index, { firstYear: 2024, lastYear: 2025 }, 2027, 1);
  assert.deepEqual(
    [first.sampleCount, first.snowfallRate, first.snowfallSampleCount, first.high, first.low, first.cloudCover, first.humidity],
    [1, 1, 1, 21, 16, 40, 30],
  );
});

test('TOP3は晴天率と降水率それぞれの月平均との差から作る', () => {
  const records = [];
  for (let year = 2016; year <= 2025; year += 1) {
    for (let number = 1; number <= 30; number += 1) {
      records.push(day(dateKey(year, 6, number), { precipitation: number < 5 || (number > 8 && year % 2) ? 1 : 0 }));
    }
  }
  const { sunnyTop, rainTop, days } = calendarMonth(indexDailyWeather(records), {
    firstYear: 2016, lastYear: 2025,
  }, 2027, 6, { smoothing: false });
  assert.deepEqual(sunnyTop.map(({ day }) => day), [5, 6, 7]);
  assert.deepEqual(rainTop.map(({ day }) => day), [1, 2, 3]);
  assert.equal(days[8].rating, 'ふつう');
});

test('月平均降水量はうるう年を含む完全な月の合計を年ごとに平均する', () => {
  const february = (year, days, precipitation) =>
    Array.from({ length: days }, (_, i) => day(dateKey(year, 2, i + 1), { precipitation }));
  const records = [...february(2023, 28, 1), ...february(2024, 29, 2), ...february(2025, 27, 100)];
  const monthly = monthlySummaries(indexDailyWeather(records), { firstYear: 2023, lastYear: 2025 });
  assert.equal(monthly[1].monthlyPrecipitation, (28 + 58) / 2);
  assert.equal(monthly[0].monthlyPrecipitation, null);
});

test('30年に内包される10年の変化を両方向で判定する', () => {
  const dates = sampleDateKeys({ firstYear: 1996, lastYear: 2025 }, 6, 10);
  const compare = (rainy) => compareSunshinePeriods(indexDailyWeather(dates.map((date) =>
    day(date, { precipitation: rainy(Number(date.slice(0, 4))) ? 1 : 0 }))), 2025, 6, 10);
  assert.deepEqual(compare((year) => year <= 2015), { tenYearRate: 1, thirtyYearRate: 1 / 3, trend: '↑' });
  assert.deepEqual(compare((year) => year > 2015), { tenYearRate: 0, thirtyYearRate: 2 / 3, trend: '↓' });
  assert.equal(compare((year) => year % 2).trend, null);
});

test('時間帯は直前1時間の値を使い、日の出・日の入りで区切る', () => {
  const date = '2024-06-01';
  const records = new Map(Array.from({ length: 11 }, (_, index) => {
    const hour = index + 6;
    const time = `${date}T${String(hour).padStart(2, '0')}:00`;
    return [time, { time, precipitation: hour === 11 ? 1 : hour === 16 ? 1.5 : 0, sunshine: hour < 16 ? 3600 : 0 }];
  }));
  const days = [{ date, sunrise: `${date}T05:30`, sunset: `${date}T15:30` }];
  assert.deepEqual(summarizeDayparts(days, records), [
    { name: '朝', sampleCount: 1, sunnyRate: 1, rainRate: 0 },
    { name: '昼', sampleCount: 1, sunnyRate: 0, rainRate: 1 },
    { name: '夕方', sampleCount: 1, sunnyRate: 0, rainRate: 0 },
  ]);
  records.delete(`${date}T10:00`);
  assert.equal(summarizeDayparts(days, records)[0].sunnyRate, null);
});
