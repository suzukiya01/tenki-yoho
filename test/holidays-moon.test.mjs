import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dateKey, japaneseHolidays, moonAgeName } from '../src/index.ts';

const csv = readFileSync(new URL('./fixtures/cabinet-office-2016-2027.csv', import.meta.url), 'utf8');
const officialHolidays = csv.trim().split(/\r?\n/).map((row) => {
  const [day, name] = row.split(',');
  return { date: dateKey(...day.split('/').map(Number)), name };
});

test('2016〜2027年の全祝日・休日が内閣府CSVと一致する', () => {
  const actual = officialHolidaysForRange();
  const byDate = new Map(officialHolidays.map(({ date, name }) => [date, name]));
  assert.deepEqual(actual.map(({ date }) => date), officialHolidays.map(({ date }) => date));
  for (const { date, name, kind } of actual) {
    const official = byDate.get(date);
    if (official === '休日') {
      assert.ok(kind === '振替休日' || kind === '国民の休日', date);
    } else if (official === '休日（祝日扱い）') {
      assert.equal(kind, '祝日', date);
    } else {
      assert.equal(name, official.replace('体育の日（スポーツの日）', '体育の日'), date);
    }
  }
  const holiday = (date) => actual.find((entry) => entry.date === date)?.name;
  assert.equal(holiday('2019-04-30'), '国民の休日');
  assert.equal(holiday('2019-05-01'), '天皇の即位の日');
  assert.equal(holiday('2019-10-22'), '即位礼正殿の儀の行われる日');
  assert.equal(holiday('2021-08-09'), '振替休日');
  assert.equal(holiday('2026-05-06'), '振替休日');
  assert.equal(holiday('2026-09-22'), '国民の休日');
  assert.equal(holiday('2027-03-22'), '振替休日');
});

function officialHolidaysForRange() {
  return Array.from({ length: 12 }, (_, index) => japaneseHolidays(2016 + index)).flat();
}

// 祝日法の日付・例外と国立天文台の「二十四節気・雑節 長期版」に基づく暫定の照合値。
const provisionalDates = {
  2028: ['01-01', '01-10', '02-11', '02-23', '03-20', '04-29', '05-03', '05-04', '05-05',
    '07-17', '08-11', '09-18', '09-22', '10-09', '11-03', '11-23'],
  2029: ['01-01', '01-08', '02-11', '02-12', '02-23', '03-20', '04-29', '04-30', '05-03', '05-04', '05-05',
    '07-16', '08-11', '09-17', '09-23', '09-24', '10-08', '11-03', '11-23'],
  2030: ['01-01', '01-14', '02-11', '02-23', '03-20', '04-29', '05-03', '05-04', '05-05', '05-06',
    '07-15', '08-11', '08-12', '09-16', '09-23', '10-14', '11-03', '11-04', '11-23'],
};

for (const [year, dates] of Object.entries(provisionalDates)) {
  test(`${year}年の祝日予測が祝日法と国立天文台の推算に基づく日付と一致する`, () => {
    assert.deepEqual(japaneseHolidays(Number(year)).map(({ date }) => date), dates.map((date) => `${year}-${date}`));
  });
}

test('月齢17区分の下限・上限と読みを仕様どおり返す', () => {
  const ranges = [
    [0, 0.9, '新月', 'しんげつ'], [1, 1.9, '繊月', 'せんげつ'], [2, 3.9, '三日月', 'みかづき'],
    [4, 6.4, '夕月', 'ゆうづき'], [6.5, 8.4, '上弦の月', 'じょうげんのつき'],
    [8.5, 10.9, '十日夜の月', 'とおかんやのつき'], [11, 12.4, '十三夜', 'じゅうさんや'],
    [12.5, 13.4, '小望月', 'こもちづき'], [13.5, 15.4, '満月', 'まんげつ'],
    [15.5, 16.4, '十六夜', 'いざよい'], [16.5, 17.4, '立待月', 'たちまちづき'],
    [17.5, 18.4, '居待月', 'いまちづき'], [18.5, 19.4, '寝待月', 'ねまちづき'],
    [19.5, 20.9, '更待月', 'ふけまちづき'], [21, 23.4, '下弦の月', 'かげんのつき'],
    [23.5, 27.4, '有明月', 'ありあけづき'], [27.5, 29.5, '晦日月', 'みそかづき'],
  ];
  for (const [min, max, name, reading] of ranges) {
    assert.deepEqual(moonAgeName(min), { age: min, name, reading });
    assert.deepEqual(moonAgeName(max), { age: max, name, reading });
  }
  assert.equal(moonAgeName(13.44)?.name, '小望月');
  assert.equal(moonAgeName(13.46)?.name, '満月');
  assert.equal(moonAgeName(29.7)?.name, '晦日月');
  for (const value of [-1, 30, NaN]) assert.equal(moonAgeName(value), null);
});

test('国立天文台の2027年6月の朔を起点にした正午月齢を分類する', () => {
  // https://eco.mtk.nao.ac.jp/koyomi/yoko/2027/rekiyou273.html
  const newMoon = Date.parse('2027-06-05T04:40:00+09:00');
  const atNoon = (date) => moonAgeName((Date.parse(`${date}T12:00:00+09:00`) - newMoon) / 86_400_000);
  assert.deepEqual(atNoon('2027-06-05'), { age: 0.3, name: '新月', reading: 'しんげつ' });
  assert.deepEqual(atNoon('2027-06-19'), { age: 14.3, name: '満月', reading: 'まんげつ' });
  assert.deepEqual(atNoon('2027-07-04'), { age: 29.3, name: '晦日月', reading: 'みそかづき' });
});
