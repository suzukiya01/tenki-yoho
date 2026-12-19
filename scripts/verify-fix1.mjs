import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, webkit } from 'playwright-core';
import { preview } from 'vite';

const temp = path.resolve('.browser-tmp');
await mkdir(temp, { recursive: true });
process.env.TMP = temp;
process.env.TEMP = temp;
const publicUrl = process.env.TENKI_URL;
const origin = publicUrl ?? 'http://127.0.0.1:4177/tenki-yoho/';
const useFixtures = !publicUrl || process.env.TENKI_USE_FIXTURES === '1';
const fixtures = useFixtures ? await Promise.all(['tokyo-weather-30.download', 'fix1-tokyo-forecast.download']
  .map(async (file) => JSON.parse(await readFile(file, 'utf8')))) : [];
const output = process.env.TENKI_SCREENSHOTS;
if (output) await mkdir(output, { recursive: true });
const revisions = new Map();
const workerScript = publicUrl ? '' : await readFile('dist/sw.js', 'utf8');
const server = publicUrl ? null : await preview({
  preview: { host: '127.0.0.1', port: 4177, strictPort: true },
  plugins: [{
    name: 'verify-worker-update',
    configurePreviewServer(previewServer) {
      previewServer.middlewares.use((request, response, next) => {
        const revision = revisions.get(request.headers['user-agent']);
        if (request.url !== '/tenki-yoho/sw.js' || revision === undefined) return next();
        response.setHeader('Content-Type', 'application/javascript');
        response.setHeader('Cache-Control', 'no-store');
        response.end(`${workerScript}\n// Verification revision ${revision}\n`);
      });
    },
  }],
});

async function capture(page, width, mode) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  if (!output) return;
  const filename = path.join(output, `fix1-${width}-${mode}.png`);
  if (mode === 'today') {
    await page.screenshot({ path: filename, animations: 'disabled' });
    return;
  }
  const clip = await page.evaluate(() => {
    const top = Math.floor(document.querySelector('.settings').getBoundingClientRect().top + window.scrollY) - 8;
    const bottom = Math.ceil(document.querySelector('.summary-panel').getBoundingClientRect().bottom + window.scrollY) + 8;
    return { x: 0, y: top, width: window.innerWidth, height: bottom - top };
  });
  await page.screenshot({ path: filename, animations: 'disabled', fullPage: true, clip });
}

async function exercise(browser, width, height) {
  const mobile = width === 390;
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: mobile, hasTouch: mobile, colorScheme: 'light',
    deviceScaleFactor: 1, reducedMotion: 'no-preference', timezoneId: 'Asia/Tokyo',
  });
  try {
    const page = await context.newPage();
    const errors = [];
    const warnings = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (entry) => {
      if (entry.type() === 'warning' || entry.type() === 'error') warnings.push(entry.text());
    });
    const agent = await page.evaluate(() => navigator.userAgent);
    if (server) revisions.set(agent, 1);
    if (useFixtures) {
      await page.clock.setFixedTime(new Date(`${fixtures[1].daily.time[0]}T12:00:00+09:00`));
      await context.route('https://archive-api.open-meteo.com/**', (route) => route.fulfill({ json: fixtures[0], headers: { 'access-control-allow-origin': '*' } }));
      await context.route('https://api.open-meteo.com/**', (route) => route.fulfill({ json: fixtures[1], headers: { 'access-control-allow-origin': '*' } }));
    }
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), undefined, { timeout: 8_000 }).catch(() => undefined);
    const worker = await page.evaluate(async () => ({
      controller: navigator.serviceWorker?.controller?.scriptURL ?? null,
      registrations: (await navigator.serviceWorker?.getRegistrations() ?? []).map((reg) => ({ scope: reg.scope, state: reg.active?.state })),
    }));
    console.log(JSON.stringify({ width, worker, warnings, useFixtures }));
    if (worker.controller || !publicUrl || !mobile || process.env.TENKI_STRICT_WORKER === '1') assert.equal(worker.controller, new URL('sw.js', origin).href);
    await page.waitForFunction(() => document.querySelector('.today-temperatures strong')?.textContent?.endsWith('℃'), undefined, { timeout: 30_000 });
    await page.waitForFunction(() => document.querySelector('.today-historical strong')?.textContent?.endsWith('%'), undefined, { timeout: 65_000 });
    const today = page.locator('#today-card');
    const heroCondition = (await page.locator('#character-weather').textContent()).split('・').at(-1);
    assert.equal(await today.locator('.today-condition').textContent(), heroCondition);
    assert.equal(await today.locator('.today-temperatures strong').first().evaluate((node) => getComputedStyle(node).fontSize), '28px');
    assert.ok((await today.locator('.today-temperatures').boundingBox()).y < height);
    assert.equal(await today.locator('.today-next-item').count(), 2);
    assert.match(await today.locator('.today-night').textContent(), /星空向き|いまひとつ|望み薄/);
    assert.match(await today.locator('.today-measures').textContent(), /平均湿度\d+%/);
    await capture(page, width, 'today');

    const tap = (selector) => mobile ? page.locator(selector).tap() : page.locator(selector).click();
    const heading = page.locator('#month-title');
    const month = (await heading.textContent()).split('・')[0];
    const leading = page.locator('.summary-metrics div').first();
    await tap('#tab-temp');
    assert.equal(await heading.textContent(), `${month}・気温`);
    assert.match(await page.locator('.main-value').first().textContent(), /℃$/);
    assert.equal(await leading.locator('dt').textContent(), '平均最高');
    assert.equal(await leading.locator('dd').evaluate((node) => getComputedStyle(node).fontSize), '28px');
    await capture(page, width, 'temp');
    await tap('#tab-cloud');
    assert.equal(await heading.textContent(), `${month}・雲量`);
    assert.equal(await leading.locator('dt').textContent(), '平均雲量');
    assert.match(await leading.locator('dd').textContent(), /\d+%/);
    await capture(page, width, 'cloud');
    await tap('#tab-rain');
    assert.equal(await heading.textContent(), `${month}・降水率`);
    assert.equal(await page.locator('#chart-title').textContent(), '月別の降水率');
    await page.locator('#period').selectOption('5');
    const years = (await page.locator('.summary-note').textContent()).match(/^(\d{4})〜(\d{4})年/);
    assert.equal(Number(years[2]) - Number(years[1]), 4);
    await tap('.smooth .switch-track');
    assert.match(await page.locator('.summary-note').textContent(), /平滑化なし/);
    const slider = page.locator('#threshold');
    const sliderBox = await slider.boundingBox();
    if (mobile) await slider.tap({ position: { x: Math.floor(sliderBox.width * .72), y: Math.floor(sliderBox.height / 2) } });
    else await slider.press('ArrowRight');
    assert.notEqual(await slider.inputValue(), '40');
    assert.match(await page.locator('.summary-note').textContent(), new RegExp(`日照率${await slider.inputValue()}%以上`));
    await tap('#prev-month');
    assert.notEqual(await heading.textContent(), `${month}・降水率`);
    await tap('#next-month');
    assert.equal(await heading.textContent(), `${month}・降水率`);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await tap('#tab-temp');
    assert.equal(await page.locator('.previous-reading').count(), 0);
    assert.deepEqual(errors, []);
    if (server) {
      let reloads = 0;
      page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) reloads += 1; });
      const reload = page.waitForEvent('load');
      revisions.set(agent, 2);
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        await registration.update();
      }).catch((error) => {
        if (!/Execution context was destroyed/.test(error.message)) throw error;
      });
      await reload;
      await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
      assert.equal(reloads, 1);
      console.log(JSON.stringify({ width, workerUpdate: 'OK', reloads }));
    }
    console.log(JSON.stringify({ width, status: 'OK', condition: heroCondition, warnings }));
  } finally {
    await context.close();
  }
}

async function checkDataStatus(browser) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    const archive = page.route('https://archive-api.open-meteo.com/**', async (route) => {
      await page.getByText('データを読み込んでいます', { exact: true }).waitFor();
      await page.locator('#tab-temp').click();
      assert.match(await page.locator('#month-title').textContent(), /・気温$/);
      await route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' } });
    });
    await archive;
    await page.route('https://api.open-meteo.com/**', (route) => route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' } }));
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.getByText('データを取得できませんでした。再読み込みしてください', { exact: true }).waitFor();
    console.log(JSON.stringify({ dataStatus: 'loading and error OK' }));
  } finally {
    await context.close();
  }
}

try {
  const results = await Promise.allSettled([
    [webkit, {}, 390, 844],
    [chromium, { executablePath: process.env.TENKI_CHROMIUM ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' }, 1280, 960],
  ].map(async ([engine, launch, width, height]) => {
    const browser = await engine.launch(launch);
    try {
      await exercise(browser, width, height);
      if (server && width === 390) await checkDataStatus(browser);
    }
    finally { await browser.close(); }
  }));
  const failures = results.filter((entry) => entry.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map((entry) => entry.reason));
} finally {
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
}
