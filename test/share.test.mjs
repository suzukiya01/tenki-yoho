import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { googleCalendarLink, readSharedView, sharedLink } from '../src/share.ts';

const view = {
  place: { latitude: 35.6812, longitude: 139.7671, name: '東京駅 & 夜景' },
  comparison: { latitude: 34.9966, longitude: 135.7727, name: '京都市東山区' },
  year: 2027, month: 6, metric: 'humidity', period: 20, smoothing: false, threshold: 0,
};

test('共有URLで日本語・2地点・すべての集計設定を復元する', () => {
  const url = new URL(sharedLink('https://example.com/tenki-yoho/?old=yes#fragment', view));
  assert.equal(url.pathname, '/tenki-yoho/');
  assert.equal(url.hash, '');
  assert.equal(url.searchParams.has('old'), false);
  assert.deepEqual(readSharedView(url.search), view);
});

test('共有URLの範囲外・空のパラメータを表示設定に使わない', () => {
  for (const [key, value] of [['lat', '91'], ['lon', 'hello'], ['month', '13'], ['year', '200'], ['tab', 'unknown'], ['period', '25'], ['smooth', 'yes'], ['threshold', ''], ['threshold', '101']]) {
    const url = new URL(sharedLink('https://example.com/tenki-yoho/', view));
    url.searchParams.set(key, value);
    assert.equal(readSharedView(url.search), undefined, `${key}=${value}`);
  }
});

test('Googleカレンダー用URLは日本時間の終日予定とメモを作る', () => {
  const link = sharedLink('https://example.com/tenki-yoho/', view);
  const url = new URL(googleCalendarLink('2028-02-29', view.place.name, ['晴天率60%・降水率20%'], link));
  assert.equal(url.origin, 'https://calendar.google.com');
  assert.equal(url.searchParams.get('dates'), '20280229/20280301');
  assert.equal(url.searchParams.get('action'), 'TEMPLATE');
  assert.equal(url.searchParams.get('text'), '撮影候補：東京駅 & 夜景');
  assert.equal(url.searchParams.get('ctz'), 'Asia/Tokyo');
  assert.equal(url.searchParams.get('details'), `晴天率60%・降水率20%\n\n共有リンク ${link}`);
});

test('旧形式の404は同一サイトのトップへクエリを保持して戻す', () => {
  const html = readFileSync(new URL('../public/404.html', import.meta.url), 'utf8');
  const code = html.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  assert.ok(code);
  const redirect = (href) => {
    const destinations = [];
    runInNewContext(code, { URL, window: { location: { href, replace: (url) => destinations.push(url) } } });
    return destinations;
  };
  const url = 'https://example.com/tenki-yoho/';
  assert.deepEqual(redirect(`${url}view?name=%E6%9D%B1%E4%BA%AC#moon`), [`${url}?name=%E6%9D%B1%E4%BA%AC#moon`]);
  assert.deepEqual(redirect(`${url}view/?year=2027`), [`${url}?year=2027`]);
  assert.deepEqual(redirect(`${url}missing?year=2027`), []);
});
