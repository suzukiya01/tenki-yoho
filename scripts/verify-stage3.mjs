import assert from 'node:assert/strict';
import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const shotDir = 'docs/screenshots';
const skipScreenshots = process.env.TENKI_SKIP_SCREENSHOTS === '1';
const tmp = path.resolve('.browser-tmp');
await mkdir(tmp, { recursive: true });
await mkdir(shotDir, { recursive: true });
process.env.TMP = tmp;
process.env.TEMP = tmp;

const candidates = [process.env.TENKI_CHROMIUM, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean);
const executablePath = (await Promise.all(candidates.map(async (file) => access(file).then(() => file, () => null)))).find(Boolean);
assert.ok(executablePath, 'TENKI_CHROMIUM でブラウザを指定してください。');

const simulatedDaily = { time: [], precipitation_sum: [], snowfall_sum: [], sunshine_duration: [], daylight_duration: [],
  temperature_2m_max: [], temperature_2m_min: [], cloud_cover_mean: [], wind_speed_10m_max: [],
  relative_humidity_2m_mean: [], sunrise: [], sunset: [] };
for (let value = Date.UTC(1995, 11, 29); value <= Date.UTC(2026, 0, 3); value += 86400_000) {
  const day = new Date(value);
  const date = day.toISOString().slice(0, 10);
  const period = (day.getUTCDate() + day.getUTCFullYear()) % 11;
  const weather = [date, period < 4 ? 2 : 0, day.getUTCMonth() === 0 && period < 2 ? 2 : 0, period < 6 ? 10000 : 24000,
    38000, 18 + day.getUTCMonth(), 12 + day.getUTCMonth(), 39, 13, 64, `${date}T05:00`, `${date}T19:00`];
  Object.values(simulatedDaily).forEach((column, i) => column.push(weather[i]));
}

const fromArchive = process.env.TENKI_ARCHIVE_JSON;
const archive = fromArchive ? JSON.parse(await readFile(fromArchive, 'utf8')) : { elevation: 10, daily: simulatedDaily };
const fromForecast = process.env.TENKI_FORECAST_JSON;
const forecast = fromForecast ? JSON.parse(await readFile(fromForecast, 'utf8')) : { daily: {
  time: Array.from({ length: 15 }, (_, i) => new Date(Date.UTC(2026, 11, 18 + i)).toISOString().slice(0, 10)),
  precipitation_sum: Array(15).fill(0), snowfall_water_equivalent_sum: Array(15).fill(0), sunshine_duration: Array(15).fill(24000),
  daylight_duration: Array(15).fill(35000), temperature_2m_max: Array(15).fill(13), temperature_2m_min: Array(15).fill(6),
} };
const comparePath = process.env.TENKI_COMPARE_JSON;
const alternate = comparePath ? JSON.parse(await readFile(comparePath, 'utf8')) : { ...archive, elevation: 54, daily: { ...archive.daily,
  temperature_2m_max: archive.daily.temperature_2m_max.map((value) => value == null ? null : value - 2),
  precipitation_sum: archive.daily.precipitation_sum.map((value, index) => index % 9 === 0 ? 2 : value),
} };
const tileCache = new Map();
const failures = [];
const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'retry-after' };
const server = await preview({ preview: { host: '127.0.0.1', strictPort: true, port: 4175 } });
let browser;

function hourly(params) {
  const time = [];
  const sunshine_duration = [];
  const precipitation = [];
  const cloud_cover = [];
  const start = Date.parse(`${params.get('start_date')}T00:00:00Z`);
  const end = Date.parse(`${params.get('end_date')}T23:00:00Z`);
  for (let t = start; t <= end; t += 3600_000) {
    const instant = new Date(t);
    const hour = instant.getUTCHours();
    const day = instant.getUTCDate();
    time.push(instant.toISOString().slice(0, 16));
    sunshine_duration.push(hour > 5 && hour < 19 ? (day % 4 ? 2300 : 1100) : 0);
    precipitation.push(hour === 15 && day % 4 === 0 ? 2 : 0);
    cloud_cover.push(25 + day % 10);
  }
  return { hourly: { time, sunshine_duration, precipitation, cloud_cover } };
}

async function capture(page, width, type, view = 'page') {
  await page.mouse.move(0, 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  if (!skipScreenshots) await page.screenshot({ path: `${shotDir}/stage3-${width}-${type}.png`, animations: 'disabled', fullPage: view === 'page' });
}

async function ready(page, name) {
  await page.getByRole('heading', { name, exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#calendar-days')?.dataset.loading === 'false');
}

async function save(page, name) {
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('textbox', { name: '保存地点の名前' }).fill(name);
  await page.getByRole('button', { name: 'この名前で保存' }).click();
  await page.getByText('地点を保存しました。', { exact: true }).waitFor();
}

function histogram(page) {
  return page.locator('.cell .rating-label').evaluateAll((nodes) => nodes.reduce((counts, node) => {
    counts[node.textContent] = (counts[node.textContent] ?? 0) + 1;
    return counts;
  }, {}));
}

try {
  browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-gpu', '--disable-background-networking'] });
  for (const width of [375, 1280]) {
    const height = width === 375 ? 850 : 960;
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'light', reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', (error) => failures.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-18T12:00:00+09:00'));
    let hourlyCalls = 0;
    await context.route('https://archive-api.open-meteo.com/**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (!params.has('hourly')) return route.fulfill({ headers: cors, json: Number(params.get('longitude')) < 138 ? alternate : archive });
      hourlyCalls += 1;
      if (hourlyCalls === 1) return route.fulfill({ status: 429, headers: { ...cors, 'retry-after': '1' }, json: { reason: 'limit' } });
      return route.fulfill({ headers: cors, json: hourly(params) });
    });
    await context.route('https://api.open-meteo.com/**', (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.has('minutely_15') || query.has('elevation') || query.get('hourly')?.includes('cloud_cover_low')) return route.abort();
      assert.equal(query.get('forecast_days'), '11');
      return route.fulfill({ headers: cors, json: forecast });
    });
    await context.route('https://msearch.gsi.go.jp/**', (route) => route.fulfill({ headers: cors, json: [
      { geometry: { coordinates: [135.7727, 34.9966] }, properties: { title: '京都市東山区' } },
    ] }));
    await context.route('https://cyberjapandata.gsi.go.jp/**', async (route) => {
      const url = route.request().url();
      let image = tileCache.get(url);
      if (!image) {
        image = route.fetch({ timeout: 8000 }).then(async (response) => response.ok() ? response.body() : null).catch(() => null);
        tileCache.set(url, image);
      }
      const body = await image;
      return body ? route.fulfill({ contentType: 'image/png', body }) : route.fulfill({ status: 404 });
    });
    await page.goto('http://127.0.0.1:4175/tenki-yoho/');
    await ready(page, '東京駅');
    await page.locator('[data-date="2026-12-18"] .cell-forecast').waitFor();
    assert.equal(hourlyCalls, 0);
    assert.equal(await page.locator('#hero-moon .moon-phase').isVisible(), width === 1280);
    assert.notEqual(await page.locator('.bar-value').first().textContent(), '');
    await capture(page, width, 'full');

    for (const name of ['雲量', '風速', '湿度', '降雪率']) {
      await page.getByRole('tab', { name }).click();
      assert.equal(await page.locator('#chart-title').textContent(), `月別の${name}`);
    }
    await page.getByRole('tab', { name: '晴天率' }).click();
    assert.equal(await page.locator('[data-date="2026-12-28"] .cell-forecast').count(), 1);
    assert.equal(await page.locator('[data-date="2026-12-29"] .cell-forecast').count(), 0);
    await page.getByRole('button', { name: '翌月' }).click();
    assert.equal(await page.locator('[data-date="2027-01-01"] .cell-forecast').count(), 0);
    for (let i = 0; i < 4; i += 1) await page.getByRole('button', { name: '翌月' }).click();
    if (fromArchive) assert.deepEqual(await histogram(page), { ふつう: 18, 晴れやすい: 8, 崩れやすい: 5 });
    const holiday = page.locator('[data-date="2027-05-03"]');
    assert.equal(await holiday.locator('.holiday-short').textContent(), '憲法記念');
    assert.equal(await holiday.locator('.holiday-short').isVisible(), width === 375);
    await page.getByRole('button', { name: '翌月' }).click();
    if (fromArchive) assert.deepEqual(await histogram(page), { ふつう: 17, 晴れやすい: 6, 崩れやすい: 7 });
    assert.equal(hourlyCalls, 0);

    await page.setViewportSize({ width, height: width === 375 ? 1490 : 1350 });
    await page.locator('[data-date="2027-06-05"]').click();
    await page.getByText('データ取得の上限に達したため少し待っています', { exact: true }).waitFor();
    await page.locator('#dayparts[aria-busy="false"]').waitFor();
    assert.match(await page.locator('.detail-moon').textContent(), /0\.3 新月（しんげつ）/);
    assert.equal(await page.locator('.weather-table tbody tr').count(), 10);
    assert.equal(await page.locator('#dayparts strong').count(), 3);
    await capture(page, width, 'detail', 'viewport');

    await page.setViewportSize({ width, height });
    await page.getByRole('button', { name: '方角を地図で見る' }).click();
    await page.getByRole('heading', { name: '太陽と月の方角', exact: true }).waitFor();
    await page.waitForFunction(() => !!document.querySelector('.leaflet-overlay-pane path'));
    assert.match(await page.locator('#map-directions').textContent(), /日の出 \d+°/);
    await page.waitForFunction(() => [...document.querySelectorAll('.leaflet-tile-loaded')].some((tile) => tile.complete && tile.naturalWidth > 0), undefined, { timeout: 15000 }).catch(() => undefined);
    await capture(page, width, 'map', 'viewport');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#day-dialog').isVisible(), false);

    const prior = hourlyCalls;
    await page.reload();
    await ready(page, '東京駅');
    for (let i = 0; i < 6; i += 1) await page.getByRole('button', { name: '翌月' }).click();
    await page.locator('[data-date="2027-06-05"]').click();
    await page.locator('#dayparts[aria-busy="false"]').waitFor();
    assert.equal(hourlyCalls, prior);
    await page.getByRole('button', { name: '日付の詳細を閉じる' }).click();
    await page.getByRole('button', { name: '星空に向く夜を調べる' }).click();
    await page.waitForFunction(() => /^星空に向く夜 \d+日/.test(document.querySelector('#stargazing-status').textContent));
    assert.equal(hourlyCalls, prior);
    assert.ok(await page.locator('.night-star').count());

    await save(page, '東京駅');
    await page.getByRole('searchbox', { name: '住所・地名' }).fill('京都市東山区');
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await ready(page, '京都市東山区');
    await save(page, '京都市東山区');
    await page.getByText('2地点比較', { exact: true }).click();
    await page.getByRole('button', { name: '比較する' }).click();
    await page.locator('.paired-summary').waitFor();
    const values = await page.locator('[data-date="2027-06-05"] .paired-values span').allTextContents();
    assert.equal(values.length, 2);
    await page.locator('#toast').waitFor({ state: 'hidden' });
    await capture(page, width, 'compare');
    await page.getByText('条件で候補日を抽出', { exact: true }).click();
    await page.getByRole('combobox', { name: '候補日の月' }).selectOption('6');
    for (const name of ['平日', '日曜', '祝日']) await page.getByRole('checkbox', { name, exact: true }).uncheck();
    await page.locator('#filter-rate').fill('40');
    await page.getByRole('button', { name: '候補日を表示' }).click();
    const results = await page.locator('.candidate-day').count();
    assert.ok(results > 0 && results <= 4);
    assert.equal(await page.locator('.candidate-list button').count(), results);
    await capture(page, width, 'filter');
    await context.close();
  }
  assert.deepEqual(failures, []);
  const tiles = (await Promise.all(tileCache.values())).filter(Boolean).length;
  console.log(`段階3のブラウザ検証に合格。${skipScreenshots ? '' : 'スクリーンショット10枚、'}取得できた地図タイル ${tiles}枚。`);
} finally {
  await browser?.close();
  await server.close();
}
