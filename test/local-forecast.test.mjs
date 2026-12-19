import assert from 'node:assert/strict';
import test from 'node:test';
import { bestLocation, comparisonDates } from '../src/forecast-overview.ts';
import { fogOnDay, fogRating, glowNear, glowRating, rainNotice } from '../src/local-forecast.ts';
import { activeWarnings, warningArea } from '../src/place-notices.ts';

test('朝焼け・夕焼けの上下限と、時刻に近い雲層だけを使う判定', () => {
  assert.equal(glowRating(30, 30, 70), '焼けそう');
  assert.equal(glowRating(70, 50, 50), '焼けにくい');
  assert.equal(glowRating(5, 5, 9), '焼けにくい');
  assert.equal(glowRating(31, 30, 60), 'ふつう');
  const hours = ['06:00', '07:00', '12:00'].map((time, i) => ({
    time: `2026-12-19T${time}`, values: { cloud_cover_low: i === 2 ? 100 : 20, cloud_cover_mid: 60, cloud_cover_high: 40 },
    fallback: i === 1 ? ['cloud_cover_high'] : [],
  }));
  assert.deepEqual(glowNear(hours, Date.parse('2026-12-19T06:45+09:00')), { label: '焼けそう', fallback: true });
  assert.equal(glowNear(hours, Date.parse('2026-12-19T12:00+09:00')), null);
});

test('霧は同じ時刻の条件で判定し、前日雨と朝の晴れで一段上げる', () => {
  assert.equal(fogRating([{ humidity: 95, temperature: 5, dewPoint: 4, wind: 2 }], 0, false), '出やすい');
  const near = [{ humidity: 91, temperature: 5, dewPoint: 3.5, wind: 3 }];
  assert.equal(fogRating(near, 1, false), 'ややあり');
  assert.equal(fogRating(near, 1, true), '出やすい');
  assert.equal(fogRating([{ ...near[0], wind: 4 }], 0, true), '出にくい');
  const humidity = { relative_humidity_2m: 96, temperature_2m: 3, dew_point_2m: 2.2, wind_speed_10m: 1 };
  assert.deepEqual(fogOnDay({ elevation: 600, gridElevation: 450, previousRain: {}, hours: [
    { time: '2026-12-19T05:00', values: humidity, fallback: [] },
  ] }, '2026-12-19'), { kind: '雲海', label: '出やすい', fallback: false });
});

test('15分降水の1時間合計で接近を知らせ、降水中は最初の乾いた区間を使う', () => {
  const now = Date.parse('2026-12-19T12:00+09:00');
  const points = (values) => values.map((value, i) => ({ time: now + i * 900_000, value, fallback: i === 2 }));
  assert.deepEqual(rainNotice(points([0, 0, .2, .3, 0]), now), { kind: 'start', minutes: 15, fallback: true });
  assert.equal(rainNotice(points([0, 0, .2, 0, 0, 2]), now), null);
  assert.deepEqual(rainNotice(points([.4, .2, 0]), now), { kind: 'end', time: now + 900_000, fallback: true });
  assert.equal(rainNotice(points([.4, .2, .1]), now), null);
});

test('警報は対象の市区町村か政令市を引き、別の地域と解除済みの発表を除く', () => {
  const areas = { class20s: { '1310100': { name: '千代田区', parent: '130011' }, '0110000': { name: '札幌市', parent: '016011' } },
    class15s: { '130011': { parent: '130010' }, '016011': { parent: '016010' } },
    class10s: { '130010': { parent: '130000' }, '016010': { parent: '016000' } } };
  assert.deepEqual(warningArea(areas, '13101'), { office: '130000', codes: ['1310100'], name: '千代田区' });
  assert.deepEqual(warningArea(areas, '01101'), { office: '016000', codes: ['0110000'], name: '札幌市' });
  assert.equal(warningArea(areas, '99999'), null);
  const report = (dataTypeCode, time, code, status, areaCode = '1310100') => ({
    dataTypeCode, reportDatetime: `2026-12-19T${time}+09:00`, warning: { class20Items: [{ areaCode, kinds: [{ code, status }] }] },
  });
  assert.deepEqual(activeWarnings([
    report('VPWW55', '10:00', '03', '発表'), report('VPWW55', '11:00', '03', '解除'),
    report('VPWW59', '10:00', '14', '継続'), report('VPWW61', '11:00', '02', '発表', '0110000'),
  ], ['1310100']), [{ level: 2, label: '雷注意報' }]);
});

test('比較は晴れと降水確率を優先し、予報がない列では晴天率を使う', () => {
  assert.deepEqual(comparisonDates('2026-12-19'), ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-26', '2026-12-27']);
  const clear = { sunshine: 30_000, daylight: 36_000, snowfallWater: 0, precipitation: 0, precipitationProbability: 30 };
  assert.equal(bestLocation([
    { forecast: { ...clear, precipitation: 5, precipitationProbability: 10 }, rate: .95 },
    { forecast: clear, rate: .4 },
    { forecast: { ...clear, precipitationProbability: 10 }, rate: .2 },
  ], .4), 2);
  assert.equal(bestLocation([{ rate: .8 }, { rate: .2 }, {}], .4), 0);
  assert.equal(bestLocation([{}, {}], .4), -1);
});
