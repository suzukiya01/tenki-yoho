import assert from 'node:assert/strict';
import test from 'node:test';
import { characterCondition, characterState, noonMoon } from '../src/character/character.ts';
import { lines } from '../src/character/lines.ts';
import { fetchTodayForecast, forecastWeather } from '../src/weather-data.ts';

test('今日の予報を日本時間の1日分だけ取り、降水と降雪水量をmmで比較する', async () => {
  const forecast = await fetchTodayForecast({ latitude: 35.6812, longitude: 139.7671 }, '2026-12-18', async (url) => {
    const query = new URL(url).searchParams;
    assert.equal(query.get('forecast_days'), '1');
    assert.equal(query.get('timezone'), 'Asia/Tokyo');
    assert.match(query.get('daily'), /snowfall_water_equivalent_sum/);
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
