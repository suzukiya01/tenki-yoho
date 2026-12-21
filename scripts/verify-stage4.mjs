import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { readSharedView, sharedLink } from '../src/share.ts';

const output = 'docs/screenshots';
const skipScreenshots = process.env.TENKI_SKIP_SCREENSHOTS === '1';
const temp = path.resolve('.browser-tmp');
await mkdir(temp, { recursive: true });
await mkdir(output, { recursive: true });
process.env.TMP = temp;
process.env.TEMP = temp;
const candidates = [process.env.TENKI_CHROMIUM, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean);
const executablePath = (await Promise.all(candidates.map(async (file) => access(file).then(() => file, () => null)))).find(Boolean);
assert.ok(executablePath, 'TENKI_CHROMIUM でブラウザを指定してください。');

const data = async (file) => JSON.parse(await readFile(file, 'utf8'));
const tokyo = await data(process.env.TENKI_ARCHIVE_JSON ?? 'tokyo-weather-30.download');
const kyoto = await data(process.env.TENKI_COMPARE_JSON ?? 'stage3-kyoto.download');
const forecast = await data(process.env.TENKI_FORECAST_JSON ?? 'stage3-forecast.download');
const hourlyDir = process.env.TENKI_HOURLY_DIR ?? 'stage4-hourly.download';
const hourly = new Map(await Promise.all(Array.from({ length: 10 }, async (_, i) => [2016 + i, await data(path.join(hourlyDir, `${2016 + i}.json`))])));
const origin = 'http://127.0.0.1:4176';
const appPath = '/tenki-yoho/';
const place = { latitude: 35.6812, longitude: 139.7671, name: '東京駅' };
const comparison = { latitude: 34.9966, longitude: 135.7727, name: '京都市東山区' };
const view = { place, comparison, year: 2027, month: 6, metric: 'sunny', period: 10, smoothing: true, threshold: 40 };
const url = sharedLink(`${origin}${appPath}`, view);
const manifest = await data('dist/manifest.webmanifest');
assert.equal(manifest.name, '天気図を見ない天気予報');
assert.equal(manifest.short_name, '天気図なし予報');
assert.equal(manifest.start_url, appPath);
assert.equal(manifest.scope, appPath);
assert.ok(manifest.icons.some(({ src, purpose }) => src === `${appPath}pwa-192.png` && purpose === 'any'));
assert.ok(manifest.icons.some(({ src, purpose }) => src === `${appPath}pwa-maskable-512.png` && purpose === 'maskable'));
assert.match(await readFile('dist/_headers', 'utf8'), /X-Robots-Tag: noindex, nofollow/);

const tiles = new Map();
const errors = [];
const cors = { 'access-control-allow-origin': '*' };
const server = await preview({ preview: { host: '127.0.0.1', strictPort: true, port: 4176 } });
let browser;

async function capture(page, width, mode, fullPage = true) {
  await page.mouse.move(0, 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  if (skipScreenshots) return;
  await page.screenshot({ path: `${output}/stage4-${width}-${mode}.png`, fullPage, animations: 'disabled' });
}

function poppler(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

async function createPrintPreview(page, width) {
  const filename = path.join(temp, `stage4-${width}-print.pdf`);
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('#print-context').isVisible(), true);
  assert.match(await page.locator('#print-context').textContent(), /東京駅／京都市東山区.*日照率40%/);
  for (const selector of ['.location', '.settings', '.month-controls', '.chart-panel', '#map-dialog']) assert.equal(await page.locator(selector).isVisible(), false);
  assert.ok(await page.locator('.rating-sign:visible').count());
  await page.pdf({ path: filename, preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false });
  await page.emulateMedia({ media: null });
  const pdf = poppler('pdfinfo', [filename]);
  assert.match(pdf, /Pages:\s+1\b/);
  const size = pdf.match(/Page size:\s+([\d.]+) x ([\d.]+) pts/);
  assert.ok(size && Math.abs(Number(size[1]) - 841.89) < 2 && Math.abs(Number(size[2]) - 595.28) < 2, pdf);
  if (!skipScreenshots) poppler('pdftoppm', ['-gray', '-png', '-r', '128', '-singlefile', filename, `${output}/stage4-${width}-print`]);
}

try {
  browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-gpu', '--disable-background-networking'] });
  for (const width of [375, 1280]) {
    const height = width === 375 ? 850 : 960;
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark', reducedMotion: 'reduce' });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-18T12:00:00+09:00'));
    page.on('pageerror', (error) => errors.push(error.message));
    const calls = { archive: 0, hourly: 0, forecast: 0 };
    await context.route('https://archive-api.open-meteo.com/**', (route) => {
      const request = new URL(route.request().url());
      if (request.searchParams.has('hourly')) {
        calls.hourly += 1;
        const year = Number(request.searchParams.get('end_date').slice(0, 4));
        assert.ok(hourly.has(year));
        return route.fulfill({ headers: cors, json: hourly.get(year) });
      }
      calls.archive += 1;
      return route.fulfill({ headers: cors, json: Number(request.searchParams.get('longitude')) < 138 ? kyoto : tokyo });
    });
    await context.route('https://api.open-meteo.com/**', (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.has('minutely_15') || query.has('elevation') || query.get('hourly')?.includes('cloud_cover_low')) return route.abort();
      calls.forecast += 1;
      return route.fulfill({ headers: cors, json: forecast });
    });
    await context.route('https://calendar.google.com/**', (route) => route.fulfill({ body: '予定作成リンクの検証' }));
    await context.route('https://cyberjapandata.gsi.go.jp/**', async (route) => {
      const tileUrl = route.request().url();
      assert.match(tileUrl, /\/xyz\/pale\//);
      if (!tiles.has(tileUrl)) tiles.set(tileUrl, route.fetch({ timeout: 12_000 }).then((response) => response.ok() && response.body()).catch(() => null));
      const body = await tiles.get(tileUrl);
      return body ? route.fulfill({ contentType: 'image/png', body }) : route.fulfill({ status: 404 });
    });

    await page.goto(url);
    await page.locator('.paired-summary').waitFor();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    assert.equal(await page.locator('#month-title').textContent(), '2027年6月・晴天率');
    assert.equal(await page.locator('#compare-first option:checked').textContent(), '東京駅');
    assert.equal(await page.locator('#compare-second option:checked').textContent(), '京都市東山区');
    assert.match(await page.locator('.paired-summary section').nth(0).textContent(), /晴天率49\.3%降水率47\.3%/);
    assert.match(await page.locator('.paired-summary section').nth(1).textContent(), /晴天率48\.7%降水率46\.7%/);
    await page.getByRole('button', { name: '前月' }).click();
    const mayHoliday = page.locator('[data-date="2027-05-03"] .date-number');
    assert.equal(await mayHoliday.evaluate((node) => getComputedStyle(node).color), 'rgb(242, 139, 130)');
    assert.equal(await page.locator('[data-date="2027-05-01"] .date-number').evaluate((node) => getComputedStyle(node).color), 'rgb(138, 180, 248)');
    await capture(page, width, 'dark');
    await createPrintPreview(page, width);
    await page.getByRole('button', { name: '翌月' }).click();

    await page.locator('[data-date="2027-06-05"]').click();
    await page.locator('#dayparts[aria-busy="false"]').waitFor();
    assert.deepEqual(await page.locator('#dayparts strong').allTextContents(), ['64%', '76%', '60%']);
    assert.deepEqual(await page.locator('#dayparts small').allTextContents(), ['70件', '70件', '70件']);
    assert.equal(await page.locator('.weather-table tbody tr:first-child td:last-child').textContent(), '22.0／16.2');
    assert.equal(calls.hourly, 10);
    const google = page.getByRole('link', { name: 'Googleカレンダーに追加' });
    const googleUrl = new URL(await google.getAttribute('href'));
    assert.equal(await google.getAttribute('target'), '_blank');
    assert.equal(googleUrl.searchParams.get('dates'), '20270605/20270606');
    const memo = googleUrl.searchParams.get('details');
    for (const item of ['晴天率57%', '降水率36%', '3段階評価', '月齢 0.3 新月', '日の出', '日の入り', 'ゴールデンアワー', '共有リンク']) assert.ok(memo.includes(item), item);
    const popupEvent = page.waitForEvent('popup');
    await google.click();
    const popup = await popupEvent;
    await popup.waitForURL('https://calendar.google.com/**');
    await popup.close();
    await page.getByRole('button', { name: '方角を地図で見る' }).click();
    await page.locator('.leaflet-tile-loaded').first().waitFor({ timeout: 18000 });
    const labels = page.locator('.direction-label');
    assert.equal(await labels.count(), 4);
    assert.ok((await labels.allTextContents()).some((text) => /^日の出 \d{2}:\d{2} 61°$/.test(text)));
    assert.equal(await page.locator('.leaflet-control-attribution').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(34, 42, 55)');
    await capture(page, width, 'map', false);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.locator('[data-date="2027-06-05"]').click();
    await page.locator('#dayparts[aria-busy="false"]').waitFor();
    assert.equal(calls.hourly, 10);
    await page.keyboard.press('Escape');

    await page.emulateMedia({ colorScheme: 'light' });
    await capture(page, width, 'shared');
    await page.getByRole('tab', { name: '湿度' }).click();
    await page.locator('#period').selectOption('20');
    await page.getByRole('switch').click();
    await page.getByRole('slider').press('ArrowRight');
    await page.getByRole('button', { name: 'リンクをコピー' }).click();
    await page.getByText('リンクをコピーしました', { exact: true }).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(new URL(copied).pathname, appPath);
    assert.deepEqual(readSharedView(new URL(copied).search), { ...view, metric: 'humidity', period: 20, smoothing: false, threshold: 41 });
    await page.goto(copied);
    await page.locator('.paired-summary').waitFor();
    assert.equal(await page.getByRole('tab', { name: '湿度' }).getAttribute('aria-selected'), 'true');
    assert.equal(await page.getByRole('switch').isChecked(), false);
    assert.equal(await page.locator('#threshold-value').textContent(), '41%');
    assert.equal(await page.locator('#period').inputValue(), '20');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByRole('button', { name: 'この名前で保存' }).click();
    await page.getByText('地点を保存しました。', { exact: true }).waitFor();

    const prior = { ...calls };
    await context.setOffline(true);
    await page.goto(url);
    await page.getByText('オフラインです。保存済みのデータを表示しています', { exact: true }).waitFor();
    await page.locator('.paired-summary').waitFor();
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true);
    assert.equal(await page.getByRole('button', { name: '東京駅', exact: true }).isVisible(), true);
    await page.locator('[data-date="2027-06-05"]').click();
    await page.locator('#dayparts[aria-busy="false"]').waitFor();
    assert.deepEqual(await page.locator('#dayparts strong').allTextContents(), ['64%', '76%', '60%']);
    await page.keyboard.press('Escape');
    await capture(page, width, 'offline');
    await page.goto(`${origin}${appPath}`);
    await page.getByRole('heading', { name: '東京駅', exact: true }).waitFor();
    await page.getByRole('button', { name: '東京駅', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#calendar-days')?.dataset.loading === 'false');
    assert.notEqual(await page.locator('.main-value').first().textContent(), '—');
    assert.deepEqual(calls, prior);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('段階4の画面検証に合格。実データの時間帯別晴天率 朝64%・昼76%・夕方60%、各70件。A4横1枚を両幅で確認。');
} finally {
  await browser?.close();
  await server.close();
}
