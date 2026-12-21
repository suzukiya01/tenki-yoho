import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { characterCondition, characterState, noonMoon } from '../src/character/character.ts';
import { lines } from '../src/character/lines.ts';
import { fetchForecastDays, fetchTodayForecast, forecastWeather } from '../src/weather-data.ts';
import { skyOutlook } from '../src/sky-outlook.ts';

test('日別湿度の非対応時は時間別の24件を平均し、今夜の雲は翌日にまたがって保持する', async () => {
  const date = '2026-12-18';
  const next = '2026-12-19';
  let calls = 0;
  const result = await fetchForecastDays({ latitude: 35.68, longitude: 139.77 }, date, async (url) => {
    const query = new URL(url).searchParams;
    if (query.get('models') === 'best_match') return Response.json({ daily: { time: [] } });
    assert.equal(query.get('models'), 'jma_seamless');
    assert.match(query.get('hourly'), /cloud_cover/);
    assert.match(query.get('hourly'), /relative_humidity_2m/);
    if (++calls === 1) {
      assert.match(query.get('daily'), /relative_humidity_2m_mean/);
      return Response.json({ reason: 'Unsupported: relative_humidity_2m_mean' }, { status: 400 });
    }
    assert.doesNotMatch(query.get('daily'), /relative_humidity_2m_mean/);
    return Response.json({
      daily: { time: [date, next], precipitation_sum: [2, 0], snowfall_water_equivalent_sum: [0, 0],
        sunshine_duration: [60, 80], daylight_duration: [100, 100], precipitation_probability_max: [70, 10], wind_speed_10m_max: [9, 5] },
      hourly: { time: [...Array.from({ length: 24 }, (_, hour) => `${date}T${String(hour).padStart(2, '0')}:00`), `${next}T00:00`],
        relative_humidity_2m: [...Array(12).fill(60), ...Array(12).fill(80), 100], cloud_cover: Array(25).fill(15) },
    });
  }, 2);
  assert.equal(result[date].humidity, 70);
  assert.ok(!result[date].fallback.includes('humidity'));
  assert.equal(result[date].precipitationProbability, 70);
  assert.equal(result[date].windSpeed, 9);
  assert.equal(result[date].cloudCover, 15);
  assert.equal(result[next].humidity, null);
  assert.equal(result[date].nightCloud.at(-1).time, `${next}T00:00`);
});

test('気象庁の有効日だけを採用し、おまかせ設定は欠けた項目のみ補う', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/feature-1-weather.json', import.meta.url), 'utf8'));
  const requested = [];
  const records = await fetchForecastDays({ latitude: 35.6812, longitude: 139.7671 }, '2026-12-19', async (url) => {
    const params = new URL(url).searchParams;
    requested.push(params);
    return Response.json(params.get('models') === 'jma_seamless' ? fixture.forecast : fixture.forecastSupplement);
  }, 11);
  assert.deepEqual(requested.map((query) => query.get('models')), ['jma_seamless', 'best_match']);
  assert.deepEqual(requested[1].get('daily').split(',').sort(), ['precipitation_probability_max', 'sunshine_duration']);
  assert.equal(Object.keys(records).at(-1), '2026-12-29');
  assert.equal(records['2026-12-30'], undefined);
  assert.deepEqual(records['2026-12-19'].fallback, ['precipitationProbability']);
  assert.equal(records['2026-12-19'].precipitationProbability, 6);
  assert.equal(records['2026-12-19'].high, 12);
  assert.equal(records['2026-12-19'].weatherCode, 2);
  assert.equal(records['2026-12-19'].snowfall, 0);
  assert.deepEqual(records['2026-12-22'].fallback.sort(), ['precipitationProbability', 'sunshine']);
  assert.equal(records['2026-12-22'].high, 12);
  assert.equal(records['2026-12-22'].sunshine, fixture.forecastSupplement.daily.sunshine_duration[3]);
  assert.ok(Number.isFinite(records['2026-12-19'].fetchedAt));
});

test('補完の問い合わせに失敗しても気象庁の日別値を使い、日照だけ欠ける日は天気コードを使える', async () => {
  const date = '2026-12-19';
  const records = await fetchForecastDays({ latitude: 35.6812, longitude: 139.7671 }, date, async (url) => {
    if (new URL(url).searchParams.get('models') === 'best_match') return new Response(null, { status: 503 });
    return Response.json({ daily: { time: [date], weather_code: [2], precipitation_sum: [0], temperature_2m_max: [12], daylight_duration: [36_000] } });
  }, 11);
  assert.equal(records[date].high, 12);
  assert.equal(records[date].sunshine, null);
  assert.deepEqual(records[date].fallback, []);
  assert.equal(forecastWeather(records[date], .4), 'くもり');
});

test('星空の見込みは時間比の雲量と月明かりで3段階を分け、欠測時は判定しない', () => {
  const start = Date.parse('2026-12-18T23:30+09:00');
  const end = Date.parse('2026-12-19T01:30+09:00');
  const times = ['2026-12-18T23:00', '2026-12-19T00:00', '2026-12-19T01:00'];
  const cloud = (values) => times.flatMap((time, i) => values[i] == null ? [] : [{ time, cloudCover: values[i] }]);
  const night = { start, end };
  assert.deepEqual(skyOutlook(night, [night], 1, cloud([0, 20, 80])), { label: '星空向き', cloud: 30, moonlight: 0 });
  assert.equal(skyOutlook(night, [], .5, cloud([30, 30, 30])).label, 'いまひとつ');
  assert.equal(skyOutlook(night, [], 1, cloud([10, 10, 10])).label, '望み薄');
  assert.equal(skyOutlook(night, [night], 1, cloud([100, 100, 100])).label, '望み薄');
  assert.equal(skyOutlook(night, [], 0, cloud([null, 0, null])), null);
});

test('今日の予報を日本時間の1日分だけ取り、降水と降雪水量をmmで比較する', async () => {
  const forecast = await fetchTodayForecast({ latitude: 35.6812, longitude: 139.7671 }, '2026-12-18', async (url) => {
    const query = new URL(url).searchParams;
    assert.equal(query.get('forecast_days'), '1');
    assert.equal(query.get('timezone'), 'Asia/Tokyo');
    if (query.get('models') === 'jma_seamless') assert.match(query.get('daily'), /snowfall_water_equivalent_sum/);
    return Response.json({ daily: { time: ['2026-12-18'], precipitation_sum: [1],
      snowfall_water_equivalent_sum: [0.5], sunshine_duration: [60], daylight_duration: [100] } });
  });
  assert.equal(forecastWeather(forecast, 0.4), '雪');
  assert.equal(forecastWeather({ ...forecast, snowfallWater: 0.49 }, 0.4), '雨');
  assert.equal(forecastWeather({ ...forecast, precipitation: 0.99 }, 0.6), '晴れ');
  assert.equal(forecastWeather({ ...forecast, precipitation: 0.99 }, 0.61), 'くもり');
});

test('日付の異なる予報や欠測を今日の天気に使わない', async () => {
  const point = { latitude: 35.6812, longitude: 139.7671 };
  for (const [date, snow] of [['2026-12-19', 0], ['2026-12-18', null]]) {
    await assert.rejects(fetchTodayForecast(point, '2026-12-18', async () => Response.json({ daily: {
      time: [date], precipitation_sum: [0], snowfall_water_equivalent_sum: [snow], sunshine_duration: [60], daylight_duration: [100],
    } })), /予報データがそろっていません/);
  }
});

test('国立天文台の2027年6月の朔を基準に、正午月齢と表情を確認する', () => {
  // https://eco.mtk.nao.ac.jp/koyomi/yoko/2027/rekiyou273.html
  assert.deepEqual(noonMoon('2027-06-05'), { age: 0.3, name: '新月', reading: 'しんげつ' });
  assert.deepEqual(noonMoon('2027-06-19'), { age: 14.3, name: '満月', reading: 'まんげつ' });
  for (const age of [0, 2, 27.5, 29.5]) assert.equal(characterCondition('晴れ', age), 'darkMoon');
  for (const age of [2.1, 27.4]) assert.equal(characterCondition('晴れ', age), 'sunny');
  assert.equal(characterCondition('雨', 0), 'rainy');
});

test('ひとことは各条件10本以上、30字以内で、同じ日と条件なら同じセリフになる', () => {
  for (const options of Object.values(lines)) {
    assert.ok(options.length >= 10);
    assert.equal(new Set(options).size, options.length);
    assert.ok(options.every((line) => Array.from(line).length <= 30));
  }
  const initial = characterState('2027-06-05', '晴れ', 0.3);
  assert.equal(initial.stand, 'smirk');
  assert.equal(initial.tail, 'up');
  assert.deepEqual(characterState('2027-06-05', '晴れ', 0.3), initial);
  assert.notEqual(characterState('2027-06-05', '晴れ', 0.3, 1).line, initial.line);
  assert.equal(characterState('2027-06-05', null, 0.3).line, '空のご機嫌がわからない。…まあ、どうでもいい');
});
