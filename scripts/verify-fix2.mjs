import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, webkit } from 'playwright-core';
import { preview } from 'vite';
import { sharedLink } from '../src/share.ts';

const temp = path.resolve('.browser-tmp');
await mkdir(temp, { recursive: true });
process.env.TMP = temp;
process.env.TEMP = temp;
const publicUrl = process.env.TENKI_URL;
const root = publicUrl ?? 'http://127.0.0.1:4178/tenki-yoho/';
const screenDir = process.env.TENKI_SCREENSHOTS;
if (screenDir) await mkdir(screenDir, { recursive: true });
const server = publicUrl ? null : await preview({ preview: { host: '127.0.0.1', port: 4178, strictPort: true } });
const archive = await readFile(process.env.TENKI_ARCHIVE_JSON ?? 'tokyo-weather-30.download', 'utf8');
const cors = { 'access-control-allow-origin': '*' };
const conditions = {
  sunny: [0, 0, 32000, '2026-12-19'],
  darkMoon: [0, 0, 32000, '2027-06-05'],
  cloudy: [0, 0, 10000, '2026-12-19'],
  rainy: [5, 0, 0, '2026-12-19'],
  snowy: [5, 3, 0, '2026-12-19'],
};

async function setup(browser, width, condition, errors, serviceWorkers = 'allow') {
  const mobile = width === 390;
  const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 960 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2, colorScheme: 'light', serviceWorkers });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const [precipitation, snow, sunshine, date] = conditions[condition];
  await page.clock.setFixedTime(new Date(`${date}T12:00:00+09:00`));
  await context.route('https://archive-api.open-meteo.com/**', (route) => new URL(route.request().url()).searchParams.has('hourly')
    ? route.fulfill({ json: { hourly: { time: [] } }, headers: cors })
    : route.fulfill({ body: archive, contentType: 'application/json', headers: cors }));
  await context.route('https://api.open-meteo.com/**', (route) => route.fulfill({ headers: cors, json: { daily: {
    time: [date], precipitation_sum: [precipitation], snowfall_water_equivalent_sum: [snow],
    sunshine_duration: [sunshine], daylight_duration: [36000], temperature_2m_max: [13], temperature_2m_min: [7],
  } } }));
  return { context, page };
}

async function save(locator, name) {
  if (screenDir) await locator.screenshot({ path: path.join(screenDir, `fix2-${name}.png`), animations: 'disabled' });
}

async function checkHeader(page, width, condition) {
  await page.goto(root);
  await page.locator(`#character[data-condition="${condition}"]`).waitFor();
  const body = page.locator('#character-body');
  const tail = page.locator('#character-tail');
  await body.evaluate((img) => img.decode());
  await tail.evaluate((img) => img.decode());
  assert.equal((await body.boundingBox()).height, width === 390 ? 120 : 170);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  if (condition === 'darkMoon') {
    await page.locator('#character').click();
    const poses = await tail.evaluate((node) => {
      const animation = node.getAnimations()[0];
      animation.pause();
      return [100, 300].map((time) => {
        animation.currentTime = time;
        const matrix = new DOMMatrix(getComputedStyle(node).transform);
        return [matrix.b, matrix.e, matrix.f];
      });
    });
    assert.ok(poses[0][0] > 0 && poses[1][0] < 0);
    assert.deepEqual(poses[0].slice(1), poses[1].slice(1), '回転時も付け根の位置を保持');
    await tail.evaluate((node) => node.classList.remove('wag'));
  }
  await page.mouse.move(width - 2, 800);
  await save(page.locator('.hero'), `header-${width}-${condition}`);
}

async function checkGraph(page, width) {
  const tap = (selector) => width === 390 ? page.locator(selector).tap() : page.locator(selector).click();
  await page.waitForFunction(() => document.querySelector('.main-value')?.textContent !== '—');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  assert.equal(await page.evaluate(() => navigator.serviceWorker.controller.scriptURL), new URL('sw.js', root).href);
  const ratings = await page.locator('.rating').evaluateAll((nodes) => [...new Set(nodes.map((node) => node.title))].sort());
  assert.deepEqual(ratings, ['ふつう', '崩れやすい', '晴れやすい']);
  await save(page.locator('.calendar-panel'), `calendar-${width}`);
  await tap('#tab-rain');
  assert.equal(await page.locator('#chart-range').textContent(), '2026年12月〜2027年11月');
  assert.equal(await page.locator('.chart-bar').count(), 12);
  assert.equal(await page.locator('.chart-bar[aria-current="true"]').getAttribute('data-month'), '2026-12-01');
  assert.match(await page.locator('.chart-bar').first().locator('.bar-value').textContent(), /^22%54mm$/);
  assert.deepEqual(await page.locator('.chart-year').allTextContents(), ['2026', '2027', ...Array(10).fill('')]);
  await save(page.locator('.chart-panel'), `chart-current-${width}`);
  await tap('#chart-next');
  assert.equal(await page.locator('#chart-range').textContent(), '2027年12月〜2028年11月');
  assert.equal(await page.locator('.chart-bar[aria-current="true"]').count(), 0);
  await tap('.chart-bar[data-month="2028-01-01"]');
  assert.equal(await page.locator('#month-title').textContent(), '2028年1月・降水率');
  assert.equal(await page.locator('.chart-bar[aria-current="true"]').getAttribute('data-month'), '2028-01-01');
  await save(page.locator('.chart-panel'), `chart-next-${width}`);
  await tap('#chart-prev');
  assert.equal(await page.locator('#chart-range').textContent(), '2026年12月〜2027年11月');
  await tap('#chart-prev');
  assert.equal(await page.locator('#chart-range').textContent(), '2025年12月〜2026年11月');
  await tap('#chart-reset');
  assert.equal(await page.locator('#chart-range').textContent(), '2026年12月〜2027年11月');
  const wet = page.locator('.cell').filter({ has: page.locator('.rating[title="崩れやすい"]') }).first();
  await wet.click();
  assert.match(await page.locator('#day-content').textContent(), /サンプル数70・誤差の目安±[\d.]+ポイント/);
}

async function checkLocation(browser, width, errors) {
  const { context, page } = await setup(browser, width, 'sunny', errors, 'block');
  try {
    await context.addInitScript(() => {
      window.geolocationRequests = 0;
      navigator.geolocation.getCurrentPosition = (callback) => {
        window.geolocationRequests++;
        callback({ coords: { latitude: 34.9966, longitude: 135.7727 } });
      };
    });
    const kyoto = '京都府京都市東山区本町';
    const ready = () => page.waitForFunction(() => document.querySelector('#calendar-days')?.dataset.loading === 'false',
      undefined, { timeout: 10_000 }).catch(async (error) => {
      throw new Error(`地点の読み込み: ${await page.locator('#place-title').textContent()}。画面エラー: ${errors.join(', ')}`, { cause: error });
    });
    await context.route('https://mreversegeocoder.gsi.go.jp/**', (route) =>
      route.fulfill({ headers: cors, json: { results: { muniCd: '26105', lv01Nm: '本町' } } }));
    await context.route('https://maps.gsi.go.jp/js/muni.js', (route) =>
      route.fulfill({ headers: cors, body: `GSI.MUNI_ARRAY["26105"] = '26,京都府,26105,京都市　東山区';` }));
    await page.goto(root);
    await page.getByRole('heading', { name: '東京駅', exact: true }).waitFor();
    await ready();
    assert.equal(await page.evaluate(() => window.geolocationRequests), 0);
    await page.locator('#locate').click();
    await page.getByRole('heading', { name: kyoto, exact: true }).waitFor();
    await ready();
    assert.equal(await page.evaluate(() => window.geolocationRequests), 1);
    await page.reload();
    await page.getByRole('heading', { name: kyoto, exact: true }).waitFor();
    await ready();
    assert.equal(await page.evaluate(() => window.geolocationRequests), 0);
    const place = { name: '横浜の共有地点', latitude: 35.46, longitude: 139.62 };
    const comparison = { name: '比較地点', latitude: 36.11, longitude: 137.95 };
    const view = { place, year: 2027, month: 3, metric: 'rain', period: 10, smoothing: true, threshold: 40 };
    for (const variant of [view, { ...view, comparison }]) {
      await page.goto(sharedLink(root, variant));
      await page.getByRole('heading', { name: place.name, exact: true }).waitFor();
      await ready();
      if (variant.comparison) await page.locator('.paired-summary').waitFor({ timeout: 12_000 }).catch(async (error) => {
        throw new Error(`比較地点: ${await page.locator('#compare-message').textContent()}。${await page.locator('#data-status').textContent()}。画面エラー: ${errors.join(', ')}`, { cause: error });
      });
      assert.equal(await page.locator('#remember-place').isVisible(), true);
      await page.goto(root);
      await page.getByRole('heading', { name: kyoto, exact: true }).waitFor();
      await ready();
    }
    await page.goto(sharedLink(root, view));
    await page.locator('#remember-place').click();
    await page.getByText('この地点を記憶しました。', { exact: true }).waitFor();
    await page.goto(root);
    await page.getByRole('heading', { name: place.name, exact: true }).waitFor();
  } finally {
    await context.close();
  }
}

try {
  const result = await Promise.allSettled([
    [webkit, {}, 390],
    [chromium, { executablePath: process.env.TENKI_CHROMIUM ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' }, 1280],
  ].map(async ([engine, options, width]) => {
    const browser = await engine.launch(options);
    const errors = [];
    try {
      for (const condition of Object.keys(conditions)) {
        const { context, page } = await setup(browser, width, condition, errors);
        try {
          await checkHeader(page, width, condition);
          if (condition === 'sunny') await checkGraph(page, width);
        } finally { await context.close(); }
      }
      await checkLocation(browser, width, errors);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ width, headers: 5, graph: 'OK', ratings: 'OK', placeMemory: 'OK', serviceWorker: 'OK' }));
    } finally { await browser.close(); }
  }));
  const failed = result.filter((item) => item.status === 'rejected');
  if (failed.length) throw new AggregateError(failed.map((item) => item.reason));
} finally {
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
}
