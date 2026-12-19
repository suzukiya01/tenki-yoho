import assert from 'node:assert/strict';
import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const screenshots = 'docs/screenshots';
const skipScreenshots = process.env.TENKI_SKIP_SCREENSHOTS === '1';
const temp = path.resolve('.browser-tmp');
await mkdir(temp, { recursive: true });
await mkdir(screenshots, { recursive: true });
process.env.TMP = temp;
process.env.TEMP = temp;

const browserCandidates = [process.env.TENKI_CHROMIUM, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean);
const executablePath = (await Promise.all(browserCandidates.map(async (file) => access(file).then(() => file, () => null)))).find(Boolean);
assert.ok(executablePath, 'TENKI_CHROMIUM で Chromium 系ブラウザの実行ファイルを指定してください。');

function sampleArchive() {
  const daily = Object.fromEntries(['time', 'precipitation_sum', 'snowfall_sum', 'sunshine_duration', 'daylight_duration',
    'temperature_2m_max', 'temperature_2m_min', 'cloud_cover_mean', 'wind_speed_10m_max', 'relative_humidity_2m_mean', 'sunrise', 'sunset']
    .map((field) => [field, []]));
  for (let t = Date.UTC(1995, 11, 29); t <= Date.UTC(2026, 0, 3); t += 86400_000) {
    const time = new Date(t).toISOString().slice(0, 10);
    const day = Number(time.slice(8));
    const month = Number(time.slice(5, 7));
    const year = Number(time.slice(0, 4));
    const high = 20 + Math.round(12 * Math.sin((month - 4) * Math.PI / 6));
    const wet = (day * 3 + year) % 10 < 4;
    const values = [time, wet ? 4 : 0, 0, (day * year % 18 + 6) * 1500, 36000, high, high - 7, 40, 14, 60, `${time}T06:00`, `${time}T18:00`];
    Object.values(daily).forEach((column, index) => column.push(values[index]));
  }
  return { daily, elevation: 10 };
}

const archivePath = process.env.TENKI_ARCHIVE_JSON;
const archive = archivePath ? JSON.parse(await readFile(archivePath, 'utf8')) : sampleArchive();
const server = await preview({ preview: { host: '127.0.0.1', port: 4174, strictPort: true } });
const errors = [];
const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Retry-After' };
let browser;

function todayForecast(date, type) {
  const weather = {
    sunny: [0, 0, 32006.13], darkMoon: [0, 0, 32006.13], cloudy: [0, 0, 10000],
    rainy: [5, 0, 0], snowy: [5, 3, 0],
  }[type];
  return { daily: {
    time: [date], precipitation_sum: [weather[0]], snowfall_water_equivalent_sum: [weather[1]],
    sunshine_duration: [weather[2]], daylight_duration: [35080.23],
  } };
}

async function scenario(width, { date = '2026-12-18', type = 'sunny', rateLimit = false, reducedMotion = 'no-preference', colorScheme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width, height: width < 768 ? 850 : 960 }, colorScheme, reducedMotion });
  const page = await context.newPage();
  const calls = { archive: 0, forecast: 0 };
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date(`${date}T12:00:00+09:00`));
  await context.route('https://archive-api.open-meteo.com/**', async (route) => {
    calls.archive += 1;
    if (rateLimit && calls.archive === 1) return route.fulfill({ status: 429, headers: { ...cors, 'retry-after': '1' }, json: { reason: 'API rate limit' } });
    return route.fulfill({ headers: cors, json: archive });
  });
  await context.route('https://api.open-meteo.com/**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has('minutely_15') || query.has('elevation') || query.get('hourly')?.includes('cloud_cover_low')) return route.abort();
    if (query.get('models') === 'jma_seamless') calls.forecast += 1;
    if (type === 'unknown') return route.fulfill({ status: 503, headers: cors });
    return route.fulfill({ headers: cors, json: todayForecast(date, type) });
  });
  await page.goto('http://127.0.0.1:4174/tenki-yoho/');
  return { context, page, calls };
}

async function settled(page, condition = 'sunny') {
  await page.getByText('標高 約10m（データ格子）', { exact: true }).waitFor({ timeout: 8000 }).catch(async (error) => {
    throw new Error(`地点の表示: ${await page.locator('#place-elevation').textContent()}、通信状態: ${await page.locator('#data-status').textContent()}、画面エラー: ${errors.join(', ')}`, { cause: error });
  });
  await page.locator(`#character[data-condition="${condition}"]`).waitFor();
  await page.locator('#character-body').evaluate((img) => img.decode());
  await page.locator('#character-tail').evaluate((img) => img.decode());
}

async function checkWidth(page, width) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  const tabs = page.locator('.metric-tabs');
  if (width === 375) assert.equal(await tabs.evaluate((tab) => tab.scrollWidth > tab.clientWidth), true);
}

async function showMay2027(page) {
  for (let i = 0; i < 5; i += 1) await page.getByRole('button', { name: '翌月' }).click();
  assert.equal(await page.locator('#month-title').textContent(), '2027年5月・晴天率');
  assert.equal(await page.locator('.cell[data-date="2027-05-05"] .holiday-full').textContent(), 'こどもの日');
  assert.equal(await page.locator('.cell[data-date="2027-05-05"] .date-part').evaluate((node) => node.classList.contains('sunday')), true);
}

async function capturePage(page, width) {
  await checkWidth(page, width);
  if (skipScreenshots) return;
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${screenshots}/stage2-${width}.png`, fullPage: true, animations: 'disabled' });
}

try {
  browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-gpu', '--disable-background-networking'] });
  const desktop = await scenario(1280, { rateLimit: true });
  const { page, calls, context } = desktop;
  await page.getByText('データ取得の上限に達したため少し待っています', { exact: true }).waitFor();
  await settled(page);
  assert.deepEqual(calls, { archive: 2, forecast: 1 });
  assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex, nofollow');
  assert.match(await readFile('dist/_headers', 'utf8'), /X-Robots-Tag: noindex, nofollow/);

  const firstLine = await page.locator('#character-line').textContent();
  await page.getByRole('button', { name: 'チワワのひとことを切り替える' }).click();
  assert.notEqual(await page.locator('#character-line').textContent(), firstLine);
  await page.reload();
  await settled(page);
  assert.equal(await page.locator('#character-line').textContent(), firstLine);
  assert.deepEqual(calls, { archive: 2, forecast: 1 });

  await showMay2027(page);
  await capturePage(page, 1280);
  assert.equal(await page.getByRole('tab', { name: '雲量' }).isEnabled(), true);
  await page.getByRole('tab', { name: '降水率' }).click();
  assert.equal(await page.locator('#chart-title').textContent(), '月別の降水率');
  await page.getByRole('tab', { name: '降水率' }).press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: '気温' }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#chart-title').textContent(), '月別の平均最高・最低気温');
  await page.getByRole('button', { name: /^6月 最高/ }).click();
  assert.equal(await page.locator('#month-title').textContent(), '2027年6月・気温');
  if (archivePath) assert.match(await page.locator('#month-summary').textContent(), /晴天率49\.3%降水率47\.3%/);
  await page.locator('#period').selectOption('5');
  assert.match(await page.locator('.summary-note').textContent(), /2021〜2025年/);
  await page.getByRole('switch').click();
  assert.match(await page.locator('.summary-note').textContent(), /平滑化なし/);
  await page.getByRole('slider').press('ArrowRight');
  assert.equal(await page.locator('#threshold-value').textContent(), '41%');
  assert.deepEqual(calls, { archive: 2, forecast: 1 });

  await context.route('https://msearch.gsi.go.jp/**', (route) => route.fulfill({ json:
    new URL(route.request().url()).searchParams.get('q') === '東山区'
      ? [{ geometry: { coordinates: [135.7727, 34.9966] }, properties: { title: '京都市東山区' } }] : [],
  }));
  let nominatimCalls = 0;
  await context.route('https://nominatim.openstreetmap.org/**', (route) => {
    nominatimCalls += 1;
    return route.fulfill({ headers: cors, json: [{ lat: '35.0394', lon: '135.7292', display_name: '金閣寺' }] });
  });
  await context.route('https://mreversegeocoder.gsi.go.jp/**', (route) => route.fulfill({ json: { results: { muniCd: '26105', lv01Nm: '本町' } } }));
  await context.route('https://maps.gsi.go.jp/js/muni.js', (route) => route.fulfill({
    contentType: 'application/javascript', body: `GSI.MUNI_ARRAY["26105"] = '26,京都府,26105,京都市　東山区';`,
  }));
  await context.route('https://cyberjapandata.gsi.go.jp/**', (route) => route.fulfill({ status: 404 }));
  await page.getByRole('button', { name: '現在地', exact: true }).click();
  await page.getByText(/現在地へのアクセスが拒否/).waitFor();
  await page.getByRole('searchbox', { name: '住所・地名' }).fill('東山区');
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await page.getByRole('heading', { name: '京都市東山区', exact: true }).waitFor();
  assert.equal(await page.locator('#location-error').isHidden(), true);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: '保存地点の名前' }).inputValue(), '東山区');
  await page.getByRole('button', { name: 'この名前で保存' }).click();
  await page.getByText('地点を保存しました。', { exact: true }).waitFor();
  await page.reload();
  await settled(page);
  assert.equal(await page.locator('#place-title').textContent(), '京都市東山区');
  await page.getByRole('button', { name: '東山区', exact: true }).click();
  await page.getByRole('heading', { name: '東山区', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: '東山区', exact: true }).waitFor();
  await page.getByRole('button', { name: '地図でピン' }).click();
  await page.locator('#map-canvas').click({ position: { x: 180, y: 140 } });
  await page.getByText('京都府京都市東山区本町', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'この地点で表示' }).click();
  await page.getByRole('heading', { name: '京都府京都市東山区本町' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: '京都府京都市東山区本町' }).waitFor();
  await page.getByRole('button', { name: '東山区を削除' }).click();
  await page.getByText('保存地点を削除しました。', { exact: true }).waitFor();
  await page.getByRole('searchbox', { name: '住所・地名' }).fill('金閣寺');
  assert.equal(nominatimCalls, 0);
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await page.getByRole('heading', { name: '金閣寺', exact: true }).waitFor();
  assert.equal(nominatimCalls, 1);
  await context.close();

  const mobile = await scenario(375);
  await settled(mobile.page);
  await showMay2027(mobile.page);
  await capturePage(mobile.page, 375);
  await mobile.context.close();

  for (const type of ['sunny', 'darkMoon', 'cloudy', 'rainy', 'snowy']) {
    const date = type === 'darkMoon' ? '2027-06-05' : '2026-12-18';
    const fixture = await scenario(1280, { date, type });
    await settled(fixture.page, type);
    const header = fixture.page.locator('.hero');
    if (type === 'darkMoon') {
      const tail = fixture.page.locator('#character-tail');
      assert.match(await tail.getAttribute('class'), /wag/);
      await fixture.page.getByRole('button', { name: 'チワワのひとことを切り替える' }).click();
      assert.equal(await tail.evaluate((node) => getComputedStyle(node).animationDuration), '0.4s');
      await fixture.page.waitForFunction(() => !document.querySelector('#character-tail').classList.contains('wag'));
    }
    await fixture.page.mouse.move(0, 0);
    if (!skipScreenshots) await header.screenshot({ path: `${screenshots}/header-${type}.png`, animations: 'disabled' });
    await fixture.context.close();
  }
  const reduced = await scenario(375, { date: '2027-06-05', type: 'darkMoon', reducedMotion: 'reduce', colorScheme: 'dark' });
  await settled(reduced.page, 'darkMoon');
  await checkWidth(reduced.page, 375);
  assert.doesNotMatch(await reduced.page.locator('#character-tail').getAttribute('class'), /wag/);
  await reduced.context.close();
  const missing = await scenario(375, { type: 'unknown' });
  await missing.page.getByText('今日 東京駅・予報なし', { exact: true }).waitFor();
  await settled(missing.page, 'unknown');
  assert.equal(await missing.page.locator('#character-line').textContent(), '空のご機嫌がわからない。…まあ、どうでもいい');
  await missing.context.close();
  assert.deepEqual(errors, []);
  console.log(`画面検証に合格しました${skipScreenshots ? '' : '。スクリーンショット7枚を保存しました'}（過去データ：${archivePath ? '取得済みAPI応答' : '模擬応答'}）。`);
} finally {
  await browser?.close();
  await server.close();
}
