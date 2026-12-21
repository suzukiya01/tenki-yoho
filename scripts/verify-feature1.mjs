import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, webkit } from 'playwright-core';
import { preview } from 'vite';
import { addDays } from '../src/dates.ts';
import { sharedLink } from '../src/share.ts';

const fixtures = JSON.parse(await readFile('test/fixtures/feature-1-weather.json', 'utf8'));
const localFixtures = JSON.parse(await readFile('test/fixtures/feature-2-weather.json', 'utf8'));
const local = !process.env.TENKI_URL;
const root = process.env.TENKI_URL ?? 'http://127.0.0.1:4179/tenki-yoho/';
const screenshots = process.env.TENKI_SCREENSHOTS;
const fix5Screenshot = process.env.TENKI_FIX5_SCREENSHOT;
const fix6Screenshots = process.env.TENKI_FIX6_SCREENSHOTS;
const feature3Screenshots = process.env.TENKI_FEATURE3_SCREENSHOTS;
const fix7Screenshot = process.env.TENKI_FIX7_SCREENSHOT;
const feature4Screenshots = process.env.TENKI_FEATURE4_SCREENSHOTS;
const feature5Screenshots = process.env.TENKI_FEATURE5_SCREENSHOTS;
const modelFootnote = '＊ 気象庁モデルにない値を別のモデルで補っています';
const failures = path.resolve('browser-failures');
if (screenshots) await mkdir(screenshots, { recursive: true });
if (process.platform === 'win32') {
  const temp = path.resolve('.browser-tmp');
  await mkdir(temp, { recursive: true });
  process.env.TMP = temp;
  process.env.TEMP = temp;
}
const server = local ? await preview({ preview: { host: '127.0.0.1', port: 4179, strictPort: true } }) : null;
const place = { latitude: 35.6812, longitude: 139.7671, name: '東京駅' };
const baseDate = '2026-12-19';

async function screenshot(page, selector, name, prefix = 'feature1') {
  if (screenshots && (prefix === 'feature2' || !process.env.TENKI_FEATURE2_ONLY)) {
    await page.locator(selector).screenshot({ path: path.join(screenshots, `${prefix}-${name}.png`), animations: 'disabled' });
  }
}

async function scenario(browser, width, date = baseDate, rainy = false, approach = false) {
  const touch = width === 390;
  const context = await browser.newContext({ viewport: { width, height: touch ? 844 : 800 }, hasTouch: touch, isMobile: touch,
    colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(`${date}T12:00:00+09:00`));
  const forecast = date === baseDate && !rainy ? fixtures.forecast : { daily: { ...fixtures.forecast.daily,
    time: fixtures.forecast.daily.time.map((_, index) => addDays(date, index)),
    precipitation_sum: [rainy ? 4 : 0], sunshine_duration: [rainy ? 0 : 32_000], snowfall_water_equivalent_sum: [0] } };
  const calls = { air: 0, ensemble: 0, archiveActual: 0, recentActual: 0, local: 0, rain: 0, warnings: 0 };
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(root).origin) return route.continue();
    const respond = (json) => route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
    if (url.hostname === 'api.open-meteo.com') {
      if (url.searchParams.has('minutely_15')) {
        calls.rain++;
        assert.equal(url.searchParams.get('models'), 'jma_seamless');
        return respond({ minutely_15: { ...localFixtures.rain, precipitation: approach ? localFixtures.rain.precipitation : Array(10).fill(0) } });
      }
      if (url.searchParams.get('elevation') === 'nan') return respond(localFixtures.grid);
      if (url.searchParams.get('hourly')?.includes('cloud_cover_low')) {
        calls.local++;
        return respond(localFixtures.local);
      }
      const model = url.searchParams.get('models');
      if (model === 'best_match') {
        const lower = Number(url.searchParams.get('longitude')) < 138;
        const daily = { ...fixtures.forecastSupplement.daily, precipitation_probability_max:
          fixtures.forecastSupplement.daily.precipitation_probability_max.map((value, i) => approach && i === 0 ? 95 : lower && i === 1 ? 20 : value) };
        return respond({ daily });
      }
      assert.equal(model, 'jma_seamless');
      if (url.searchParams.has('past_days')) { calls.recentActual++; return respond(fixtures.recent); }
      assert.equal(url.searchParams.get('forecast_days'), '11');
      if (Number(url.searchParams.get('longitude')) < 138) {
        const daily = { ...forecast.daily, precipitation_sum: forecast.daily.precipitation_sum.map((value, i) => i === 1 ? 0 : value),
          sunshine_duration: forecast.daily.sunshine_duration.map((value, i) => i === 1 ? 29_000 : value) };
        return respond({ ...forecast, daily });
      }
      return respond(forecast);
    }
    if (url.hostname === 'archive-api.open-meteo.com') {
      if (url.searchParams.has('hourly')) return respond({ hourly: { time: [] } });
      if (url.searchParams.get('daily')?.includes('weather_code')) { calls.archiveActual++; return respond(fixtures.actual); }
      return respond(fixtures.archive);
    }
    if (url.hostname === 'air-quality-api.open-meteo.com') { calls.air++; return respond(fixtures.air); }
    if (url.hostname === 'ensemble-api.open-meteo.com') { calls.ensemble++; return respond(fixtures.ensemble); }
    if (url.hostname === 'msearch.gsi.go.jp') return respond([{ geometry: { coordinates: [135.7727, 34.9966] }, properties: { title: '京都市東山区' } }]);
    if (url.hostname === 'mreversegeocoder.gsi.go.jp') return respond({ results: { muniCd: Number(url.searchParams.get('lon')) < 138 ? '26105' : '13101' } });
    if (url.hostname === 'www.jma.go.jp') {
      if (url.pathname.endsWith('/area.json')) return respond(localFixtures.areas);
      if (url.pathname.includes('/warning/data/r8/')) {
        calls.warnings++;
        return respond(url.pathname.endsWith('/130000.json') ? localFixtures.warnings : []);
      }
    }
    return route.abort();
  });
  return { context, page, calls };
}

async function ready(page) {
  await page.waitForFunction(() => document.querySelector('#calendar-days')?.dataset.loading === 'false' &&
    document.querySelector('.main-value')?.textContent !== '—');
}

const calendarMoon = (day) => `[data-date="2026-12-${day}"] .moon-phase`;

async function checkMoonColors(page) {
  const samples = await page.evaluate(async () => {
    const getPixel = async (day) => {
      const svg = document.querySelector(`[data-date="2026-12-${day}"] .moon-phase`);
      const copy = svg.cloneNode(true);
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      for (const [index, shape] of [...svg.children].entries()) {
        const style = getComputedStyle(shape);
        copy.children[index].setAttribute('fill', style.fill);
        copy.children[index].setAttribute('stroke', style.stroke);
      }
      const image = new Image();
      image.src = 'data:image/svg+xml,' + encodeURIComponent(copy.outerHTML);
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0, 64, 64);
      return [12, 28, 52, 57].map((x) => context.getImageData(x, 32, 1, 1).data[0]);
    };
    return Promise.all(['09', '12', '17', '22', '24', '31'].map(getPixel));
  });
  assert.deepEqual(samples, [[0, 0, 0, 0], [0, 0, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 0, 0]]);
}

async function checkMoonViews(page, width) {
  const today = page.locator('#today-card .moon-phase');
  assert.equal(await today.isVisible(), true);
  const calendarToday = page.locator(calendarMoon('19'));
  assert.equal(await today.innerHTML(), await calendarToday.innerHTML());
  if (width === 1280) assert.equal(await page.locator('#hero-moon .moon-phase').innerHTML(), await today.innerHTML());
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await checkMoonColors(page);
    if (fix6Screenshots && width === 390) {
      await page.locator('.calendar-panel').screenshot({ path: path.join(fix6Screenshots, `fix6-moon-${scheme}-390.png`), animations: 'disabled' });
    }
  }
  await page.emulateMedia({ colorScheme: 'light', media: 'print' });
  assert.equal(await page.locator(calendarMoon('09')).isVisible(), true);
  assert.equal(await page.locator(calendarMoon('24')).isVisible(), true);
  await checkMoonColors(page);
  await page.emulateMedia({ media: null });
}

async function checkCalendar(page, calls, width) {
  const action = (selector) => width === 390 ? page.locator(selector).tap() : page.locator(selector).click();
  await page.goto(root);
  await ready(page);
  await page.locator('.today-condition svg').waitFor();
  if (width === 390) assert.deepEqual([calls.air, calls.local], [0, 0]);
  assert.deepEqual(await page.locator('.today-temperatures strong').allTextContents(),
    [fixtures.forecast.daily.temperature_2m_max[0], fixtures.forecast.daily.temperature_2m_min[0]].map((temp) => `${Math.round(temp)}℃`));
  assert.match(await page.locator('#today-card .forecast-source').textContent(), /気象庁 MSM・GSM（Open-Meteo経由）.*取得/);
  assert.equal(await page.locator('.today-measures > div').filter({ hasText: '最大風速' }).locator('dd').textContent(), '1.9 m/s');
  const todayProbability = page.locator('.today-measures > div').first();
  assert.equal(await todayProbability.locator('dt').textContent(), '最大降水確率＊');
  assert.equal(await todayProbability.locator('dd .forecast-note').count(), 0);
  assert.deepEqual(await page.locator('#today-card .model-footnote:visible').allTextContents(), [modelFootnote]);
  assert.equal(await page.locator('#today-content > :last-child').textContent(), modelFootnote);
  assert.equal(await page.locator('[data-date="2026-12-29"] .cell-forecast').count(), 1);
  assert.equal(await page.locator('[data-date="2026-12-30"] .cell-forecast').count(), 0);
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('#weekly-forecast').isVisible(), false);
  assert.equal(await page.locator('#today-card').isVisible(), false);
  assert.equal(await page.locator('[data-date="2026-12-29"] .cell-forecast .forecast-note:visible').textContent(), '＊');
  assert.deepEqual(await page.locator('#calendar-legend .model-footnote:visible').allTextContents(), [modelFootnote]);
  await page.emulateMedia({ media: null });
  const temperatures = page.locator('.today-temperatures strong').first();
  assert.equal(await temperatures.evaluate((node) => getComputedStyle(node).fontSize), '28px');
  assert.ok((await temperatures.boundingBox()).y < (width === 390 ? 844 : 800));
  for (const id of ['character-body', 'character-tail']) {
    assert.ok(await page.locator(`#${id}`).evaluate(async (image) => { await image.decode(); return image.naturalWidth > 0; }));
  }
  const labels = { sunny: '晴天率', rain: '降水率', temp: '気温', cloud: '雲量', wind: '風速', humidity: '湿度', snow: '降雪率' };
  let previous;
  for (const [metric, label] of Object.entries(labels)) {
    await action(`#tab-${metric}`);
    assert.equal(await page.locator('#month-title').textContent(), `2026年12月・${label}`);
    const cells = await page.locator('.main-value').allTextContents();
    assert.equal(cells.length, 31);
    assert.ok(cells.some((value) => /\d/.test(value)));
    if (metric === 'wind') {
      assert.ok(cells.every((value) => value === '—' || /^\d+\.\d$/.test(value)));
      assert.match(await page.locator('#calendar-legend .legend-scale').textContent(), /0\.0 m\/s\s*11\.1 m\/s/);
      assert.match(await page.locator('#month-summary .active dd').textContent(), /^\d+\.\d m\/s$/);
      assert.equal(await page.locator('#monthly-chart .graph-key').textContent().then((value) => value.trim()), 'm/s');
      assert.match(await page.locator('#monthly-chart .chart-bar').first().getAttribute('aria-label'), /\d+\.\d m\/s/);
      await page.emulateMedia({ media: 'print' });
      assert.match(await page.locator('#print-context:visible').textContent(), /風速（m\/s）/);
      assert.match(await page.locator('#month-summary .active dd:visible').textContent(), /^\d+\.\d m\/s$/);
      await page.emulateMedia({ media: null });
    }
    assert.notDeepEqual(cells, previous);
    previous = cells;
  }
  await action('#prev-month');
  assert.equal(await page.locator('#month-title').textContent(), '2026年11月・降雪率');
  await action('#next-month');
  assert.equal(await page.locator('#month-title').textContent(), '2026年12月・降雪率');
  await action('#tab-sunny');
  await action('.cell[data-date="2026-12-19"]');
  await page.locator('#day-dialog[open]').waitFor();
  const detailMoon = page.locator('#day-dialog .moon-phase');
  assert.equal(await detailMoon.isVisible(), true);
  assert.equal(await detailMoon.innerHTML(), await page.locator(calendarMoon('19')).innerHTML());
  assert.equal(await page.locator('#sky-time').inputValue(), '720');
  await action('#day-close');
  assert.equal(await page.locator('#day-dialog').isVisible(), false);
  await page.setViewportSize({ width: 375, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
}

async function checkShooting(page, calls, width) {
  const shooting = page.locator('.shooting-today');
  const weekly = page.locator('#weekly-forecast');
  await weekly.locator('.weekly-day').first().locator('.weekly-agreement').waitFor();
  assert.equal(await weekly.locator('.weekly-day').count(), 7);
  assert.equal(await weekly.locator('.weekly-day').first().getAttribute('data-weekly-date'), '2026-12-20');
  assert.equal(await weekly.locator('.gsm-start').getAttribute('data-weekly-date'), '2026-12-24');
  const weeklyMoon = weekly.locator('[data-weekly-date="2026-12-24"] .moon-phase');
  assert.equal(await weekly.locator('.moon-phase:visible').count(), 7);
  assert.equal(await weeklyMoon.innerHTML(), await page.locator(calendarMoon('24')).innerHTML());
  assert.equal(await weekly.locator('.weekly-agreement').first().textContent(), '雨の確からしさ 高い（90%）');
  assert.equal(await weekly.locator('#weekly-rain-heading').textContent(), '降水確率＊');
  assert.equal(await weekly.locator('.overview-rain .forecast-note').count(), 0);
  assert.equal(await weekly.locator('[data-weekly-date="2026-12-20"] .overview-weather .forecast-note').count(), 0);
  assert.equal(await weekly.locator('[data-weekly-date="2026-12-22"] .overview-weather .forecast-note').textContent(), '＊');
  assert.deepEqual(await weekly.locator('.forecast-note').allTextContents(),
    Array(await weekly.locator('.forecast-note').count()).fill('＊'));
  assert.deepEqual(await weekly.locator('.model-footnote:visible').allTextContents(), [modelFootnote]);
  assert.equal(await weekly.locator(':scope > :last-child').textContent(), modelFootnote);
  if (fix5Screenshot && width === 390) await weekly.screenshot({ path: fix5Screenshot, animations: 'disabled' });
  await page.locator('#today-warnings .warning-band').waitFor();
  assert.match(await page.locator('#today-warnings .warning-band').textContent(), /大雨警報/);
  assert.match(await page.locator('#today-warnings .advisory-band').textContent(), /雷注意報/);
  if (screenshots) {
    const original = page.viewportSize();
    await page.setViewportSize({ width, height: width === 390 ? 1900 : 1400 });
    const clip = await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo(0, 0);
      const top = Math.floor(document.querySelector('#today-card').getBoundingClientRect().top) - 4;
      const end = Math.ceil(document.querySelector('#weekly-forecast').getBoundingClientRect().bottom) + 4;
      return { x: 0, y: top, width: window.innerWidth, height: end - top };
    });
    assert.ok(clip.y + clip.height <= (width === 390 ? 1900 : 1400));
    await page.screenshot({ path: path.join(screenshots, `feature2-today-week-${width}.png`), clip, animations: 'disabled' });
    await page.setViewportSize(original);
  }
  if (width === 390) {
    assert.equal(await shooting.getAttribute('open'), null);
    await shooting.locator('summary').tap();
  }
  await shooting.locator('.distant-view').waitFor();
  await shooting.locator('.glow-rating').waitFor();
  assert.match(await shooting.locator('.glow-rating').textContent(), /朝焼け：焼けそう.*夕焼け：ふつう/s);
  assert.match(await shooting.locator('.fog-rating').textContent(), /霧：出やすい/);
  assert.match(await shooting.locator('.distant-view').textContent(), /遠景のすっきり度：/);
  assert.equal(calls.air, 1);
  assert.equal(calls.ensemble, 1);
  assert.equal(calls.local, 1);
  await screenshot(page, '#today-card', `shooting-${width}`, 'feature2');
  await weekly.locator('.weekly-day').first().click();
  assert.equal(await page.locator('#day-title').textContent(), '2026年12月20日');
  await page.locator('#day-dialog .distant-view').waitFor();
  await page.locator('#day-dialog .forecast-confidence').waitFor();
  assert.equal(await page.locator('#day-dialog .forecast-confidence span').textContent(), '雨の確からしさ：高い（メンバーの90%が雨）');
  assert.equal(await page.locator('#day-dialog .forecast-confidence small').textContent(), '確からしさ：米国GFSアンサンブルによる目安');
  const detail = page.locator('#day-content');
  assert.match(await detail.locator('.detail-forecast').textContent(), /雨.*最大降水確率＊ 100%/s);
  assert.deepEqual(await detail.locator('.model-footnote:visible').allTextContents(), [modelFootnote]);
  assert.equal(await detail.locator(':scope > :last-child').textContent(), modelFootnote);
  assert.equal(calls.air, 1);
  assert.equal(calls.ensemble, 1);
  assert.equal(calls.local, 1);
  await page.locator('#day-close').click();
}

async function checkSaved(page, width) {
  await page.goto(root);
  const save = async () => {
    await page.locator('#save-place').click();
    await page.getByRole('button', { name: 'この名前で保存' }).click();
    await page.getByText('地点を保存しました。', { exact: true }).waitFor();
  };
  await page.getByRole('heading', { name: '東京駅', exact: true }).waitFor();
  await save();
  await page.locator('#place-search').fill('京都市東山区');
  await page.locator('#search-submit').click();
  await page.getByRole('heading', { name: '京都市東山区', exact: true }).waitFor();
  await save();
  await page.locator('#saved-comparison-open').click();
  const table = page.locator('#saved-comparison-table');
  await table.locator('tbody tr').nth(1).locator('td').nth(1).locator('.best-location-label').waitFor();
  assert.equal(await table.locator('tbody tr').count(), 2);
  assert.equal(await table.locator('thead th').count(), 6);
  assert.equal(await table.locator('tbody th').first().evaluate((node) => getComputedStyle(node).position), 'sticky');
  if (width === 390) {
    assert.equal(await page.locator('.saved-comparison-scroll').evaluate((node) => node.scrollWidth > node.clientWidth), true);
  }
  await screenshot(page, '#saved-comparison-dialog', `comparison-${width}`, 'feature2');
  await table.getByRole('button', { name: '東京駅', exact: true }).click();
  await page.getByRole('heading', { name: '東京駅', exact: true }).waitFor();
  assert.equal(await page.locator('#saved-comparison-dialog').isVisible(), false);
  await page.locator('#compare-settings summary').click();
  await page.locator('#compare-first').selectOption({ label: '東京駅' });
  await page.locator('#compare-second').selectOption({ label: '京都市東山区' });
  await page.locator('#compare-start').click();
  await page.locator('#compare-key').waitFor();
  await page.locator('#tab-wind').click();
  assert.match(await page.locator('#compare-key').textContent(), /（m\/s）/);
  assert.match(await page.locator('.paired-values > span').first().textContent(), /^\d+\.\d$/);
}

async function checkPhotoOpportunities(page, width) {
  const capture = async (selector, label) => {
    if (feature4Screenshots && width === 390) {
      await page.locator(selector).screenshot({ path: path.join(feature4Screenshots, `feature4-${label}-390.png`), animations: 'disabled' });
    }
  };
  const today = page.locator('#today-card');
  const twilight = today.locator('.today-twilight');
  await twilight.locator('summary').click();
  assert.match(await twilight.textContent(), /市民薄明.*航海薄明.*天文薄明/s);
  assert.match(await today.locator('.moon-details').textContent(), /輝面比 \d+%距離 \d+\.\d万km/);
  await capture('#today-card', 'twilight-moon');
  await twilight.locator('summary').click();
  assert.match(await page.locator('[data-date="2026-12-24"]').getAttribute('aria-label'), /スーパームーン/);
  assert.equal(await page.locator('[data-date="2026-12-24"] .supermoon-mark').isVisible(), true);
  await today.getByRole('button', { name: '写真の機会' }).click();
  const dialog = page.locator('#opportunities-dialog');
  assert.match(await dialog.locator('#opportunity-place').textContent(), /東京駅.*2\/17/);
  const items = dialog.locator('#opportunity-list > li');
  const count = await items.count();
  assert.ok(count > 20);
  assert.match(await items.first().textContent(), /過去10年の晴天率 \d+%.*予報 .*雲量 \d+%/s);
  await capture('#opportunities-dialog', 'opportunities-all');
  await dialog.getByRole('button', { name: '満月とマジックアワー' }).click();
  assert.ok(await items.count() < count);
  const rise = items.filter({ hasText: '夕方、昇る満月' }).first();
  assert.match(await rise.textContent(), /北東 \d+°/);
  await capture('#opportunities-dialog', 'opportunities-magic');
  const downloading = page.waitForEvent('download');
  await rise.getByRole('button', { name: /カレンダーに追加/ }).click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), 'tenki-yoho-2026-12-24-magic.ics');
  const ics = await readFile(await download.path(), 'utf8');
  assert.match(ics, /DTSTART:20261224T\d{6}Z\r\nDTEND:20261224T\d{6}Z/);
  assert.match(ics, /SUMMARY:夕方、昇る満月\r\nLOCATION:東京駅\r\nDESCRIPTION:東?北東 \d+°/);
  if (feature4Screenshots && width === 390) console.log(ics);
  await rise.locator('.opportunity-row').click();
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await page.locator('#day-title').textContent(), '2026年12月24日');
  assert.match(await page.locator('#day-dialog .moon-details').textContent(), /輝面比 100%距離 35\.7万km/);
  assert.equal(await page.locator('#day-dialog .twilight-table tbody tr').count(), 3);
  const graph = page.locator('.sky-motion');
  const slider = graph.locator('#sky-time');
  const start = await slider.inputValue();
  assert.ok(Number(start) >= 990 && Number(start) <= 997);
  const firstReading = await graph.locator('[data-reading="sun"]').textContent();
  await slider.fill('720');
  assert.equal(await slider.getAttribute('aria-valuetext'), '12:00');
  assert.notEqual(await graph.locator('[data-reading="sun"]').textContent(), firstReading);
  assert.match(await graph.locator('[data-reading="moon"]').textContent(), /高度 -?\d+\.\d°/);
  assert.equal(await graph.locator('polyline').count(), 2);
  assert.equal(await graph.locator('.sky-track.moon').evaluate((node) => getComputedStyle(node).strokeDasharray), '4px, 3px');
  await slider.fill(start);
  await slider.blur();
  await capture('.sky-motion', 'sky-motion-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await capture('.sky-motion', 'sky-motion-dark');
  await page.emulateMedia({ colorScheme: 'light', media: 'print' });
  assert.equal(await graph.isVisible(), false);
  await page.emulateMedia({ media: null });
  await page.locator('#day-close').click();
}

async function checkRecords(page, calls, width) {
  async function save(date, memo) {
    await page.locator(`.cell[data-date="${date}"]`).click();
    const record = page.locator('.photo-record');
    await record.locator('[name="went"]').check();
    await record.locator('[name="rating"]').selectOption('◎');
    await record.locator('[name="memo"]').fill(memo);
    await record.getByRole('button', { name: '記録を保存' }).click();
    await record.locator('.photo-weather').waitFor();
    assert.match(await record.locator('.photo-weather').textContent(), /当日の天気/);
    await page.locator('#day-close').click();
    await page.locator(`.cell[data-date="${date}"] .photo-mark`).waitFor();
  }
  await save('2026-12-01', '朝の光がよかった');
  await save('2026-12-18', '夕方に撮影');
  assert.equal(calls.archiveActual, 1);
  assert.equal(calls.recentActual, 1);
  await page.reload();
  await ready(page);
  await page.locator('.cell[data-date="2026-12-01"] .photo-mark').waitFor();
  await page.locator('.cell[data-date="2026-12-01"]').click();
  await page.locator('.photo-weather').waitFor();
  assert.equal(await page.locator('.photo-record textarea').inputValue(), '朝の光がよかった');
  await page.locator('#day-close').click();
  await screenshot(page, '.calendar-panel', `record-calendar-${width}`);
  await page.locator('.record-menu summary').click();
  const downloaded = page.waitForEvent('download');
  await page.locator('#photo-export').click();
  const backup = JSON.parse(await readFile(await (await downloaded).path(), 'utf8'));
  assert.equal(backup.records.length, 2);
  assert.ok(backup.records.every((row) => row.weather));
  const imported = { ...backup.records[0], date: '2026-12-02', memo: '読み込みテスト' };
  await page.locator('#photo-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 1, records: [imported] })) });
  await page.locator('.cell[data-date="2026-12-02"] .photo-mark').waitFor();
}

async function checkMeteor(page, width) {
  await page.goto(sharedLink(root, { place, year: 2027, month: 8, metric: 'sunny', period: 10, smoothing: true, threshold: 40 }));
  await ready(page);
  const perseids = page.locator('.cell[data-date="2027-08-13"]');
  assert.match(await perseids.getAttribute('aria-label'), /ペルセウス座流星群の極大/);
  assert.equal(await perseids.locator('.meteor-mark').count(), 1);
  assert.equal(await page.locator('.photo-mark').count(), 0);
  await perseids.click();
  const shooting = page.locator('#day-dialog .shooting-detail');
  assert.match(await shooting.textContent(), /ペルセウス座流星群.*8月13日 18:00.*ZHR/s);
  assert.match(await shooting.textContent(), /天の川の見ごろ/);
  assert.equal(await shooting.locator('.distant-view').isVisible(), false);
  assert.equal(await shooting.locator('.forecast-confidence').isVisible(), false);
  await screenshot(page, '#day-dialog', `perseids-${width}`);
  await page.locator('#day-close').click();
}

async function checkNightForecasts({ context, page }, width, date) {
  const add = (offset) => addDays(date, offset);
  const days = Array.from({ length: 11 }, (_, index) => add(index));
  const time = days.flatMap((day) => Array.from({ length: 24 }, (_, hour) => `${day}T${String(hour).padStart(2, '0')}:00`));
  const supplementHour = `${add(5)}T22:00`;
  const nightDate = (hour, until) => Number(hour.slice(11, 13)) < until ? addDays(hour.slice(0, 10), -1) : hour.slice(0, 10);
  const daily = { ...fixtures.forecast.daily, time: days };
  await context.route('https://www.jma.go.jp/bosai/warning/data/r8/**', (route) =>
    route.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } }));
  await context.route('https://api.open-meteo.com/v1/forecast?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('forecast_days') !== '11' || params.has('past_days')) return route.fallback();
    const isTokyo = Number(params.get('longitude')) > 138;
    const response = (json) => route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
    if (params.get('models') === 'best_match') {
      if (isTokyo) assert.equal(params.get('hourly'), 'cloud_cover');
      else assert.equal(params.has('hourly'), false);
      return response({ daily: { ...fixtures.forecastSupplement.daily, time: days },
        hourly: { time: [supplementHour], cloud_cover: [14] } });
    }
    if (!params.get('hourly')?.includes('wind_gusts_10m')) return route.fallback();
    const clearClouds = { [add(1)]: 10, [add(2)]: 5, [add(5)]: 14 };
    return response({ daily, hourly: { time,
      wind_speed_10m: time.map((hour) => nightDate(hour, 6) === add(3) ? 14.4 : 7.2),
      wind_gusts_10m: time.map((hour) => hour === `${add(3)}T06:00` ? 39.6 : 18),
      cloud_cover: time.map((hour) => !isTokyo ? 80 : hour === supplementHour ? null : clearClouds[nightDate(hour, 3)] ?? 80),
      precipitation: time.map((hour) => hour.endsWith('T12:00') ? daily.precipitation_sum[days.indexOf(hour.slice(0, 10))] ?? 0 : 0),
    } });
  });
  const capture = async (selector, name) => {
    if (feature3Screenshots && width === 390) {
      await page.locator(selector).screenshot({ path: path.join(feature3Screenshots, `feature3-${name}-390.png`), animations: 'disabled' });
    }
  };
  await page.goto(root);
  await ready(page);
  const sky = page.locator('.sky-chances');
  const choices = sky.locator('[data-sky-date]');
  await choices.first().waitFor();
  assert.deepEqual(await choices.evaluateAll((buttons) => buttons.map((button) => button.dataset.skyDate)), [add(1), add(5)]);
  assert.match(await choices.first().textContent(), /雲量10%・月明かりなし・風 弱い/);
  assert.match(await choices.last().textContent(), /＊.*粗い予報/s);
  assert.equal(await page.locator('#today-card .model-footnote:visible').textContent(), modelFootnote);
  const shooting = page.locator('.shooting-today');
  if (await shooting.getAttribute('open') === null) await shooting.locator('summary').click();
  assert.match(await shooting.locator('.night-wind-summary').textContent(), /夜間の風（18時〜翌6時） 弱い/);
  await capture('#today-card', 'sky-chances');
  if (fix7Screenshot && width === 390) {
    await page.locator('#today-card').screenshot({ path: fix7Screenshot, animations: 'disabled' });
  }
  const weekly = page.locator('#weekly-forecast');
  assert.equal(await weekly.locator('#weekly-wind-heading').isVisible(), true);
  assert.equal(await weekly.locator('.weekly-wind').count(), 7);
  for (const [offset, level, tone] of [[1, '弱い', 'quiet'], [2, '強い', 'danger'], [3, 'やや強い', 'medium']]) {
    const wind = weekly.locator(`[data-weekly-date="${add(offset)}"] .night-wind-level`);
    assert.equal(await wind.textContent(), level);
    assert.equal(await wind.getAttribute('data-tone'), tone);
  }
  await capture('#weekly-forecast', 'weekly-wind');
  await choices.first().click();
  assert.equal(await page.locator('#day-title').textContent(), '2026年12月7日');
  assert.equal(await page.locator('.detail-place').textContent(), '東京駅');
  await page.locator('#day-close').click();
  await weekly.locator(`[data-weekly-date="${add(2)}"]`).click();
  const detailedWind = page.locator('#day-dialog .night-wind-summary');
  assert.match(await detailedWind.textContent(), /強い.*平均 2.0 m\/s・最大瞬間 11.0 m\/s/s);
  await capture('#day-dialog', 'detail-wind');
  await page.locator('#day-close').click();
  await page.locator('[data-date="2026-12-01"]').click();
  assert.equal(await detailedWind.count(), 0);
  await page.locator('#day-close').click();
  await page.locator('#place-search').fill('京都市東山区');
  await page.locator('#search-submit').click();
  await page.locator('.today-place').filter({ hasText: '京都市東山区' }).waitFor();
  await page.locator('.sky-chances-empty').waitFor();
  assert.equal(await sky.textContent(), '予報の範囲（〜12/15）に星空チャンスはなさそう');
  assert.equal(await choices.count(), 0);
  if (await shooting.getAttribute('open') !== null) await shooting.locator('summary').click();
  await capture('#today-card', 'no-sky-chance');
  await page.emulateMedia({ media: 'print' });
  assert.equal(await sky.isVisible(), false);
  assert.equal(await weekly.isVisible(), false);
}

async function checkMapAlignment({ context, page }, width) {
  const takao = { latitude: 35.62512, longitude: 139.24362, name: '高尾山山頂' };
  const fuji = { latitude: 35.360625, longitude: 138.727363 };
  let failElevation = false;
  await context.route('https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php?**', (route) => {
    const { searchParams } = new URL(route.request().url());
    const height = Number(searchParams.get('lon')) < 139 ? 3774.8 : 598.1;
    return route.fulfill({ json: { elevation: failElevation ? '-----' : height }, headers: { 'access-control-allow-origin': '*' } });
  });
  if (feature5Screenshots) await context.route('https://cyberjapandata.gsi.go.jp/xyz/pale/**', (route) => route.continue());
  const capture = async (name) => {
    if (feature5Screenshots && width === 390) {
      await mapDialog.screenshot({ path: path.join(feature5Screenshots, `feature5-${name}-390.png`), animations: 'disabled' });
    }
  };
  await page.goto(sharedLink(root, { place: takao, year: 2026, month: 12, metric: 'sunny', period: 10, smoothing: false, threshold: 40 }));
  await ready(page);
  await page.locator('[data-date="2026-12-22"]').click();
  await page.locator('#day-close').click();
  await page.locator('#pick-map').click();
  const mapDialog = page.locator('#map-dialog');
  const canvas = mapDialog.locator('#map-canvas');
  const legend = mapDialog.locator('#map-directions');
  await canvas.waitFor();
  assert.equal(await page.locator('#map-date').getAttribute('datetime'), '2026-12-22');
  assert.equal(await canvas.locator('.daily-bearing.rises').count(), 2);
  assert.equal(await canvas.locator('.daily-bearing.sets[stroke-dasharray]').count(), 2);
  assert.match(await canvas.locator('.direction-label').allTextContents().then((entries) => entries.join(' ')), /日の入り \d{2}:\d{2} \d+°/);
  const firstLegend = await legend.textContent();
  await page.locator('#map-next-day').click();
  assert.equal(await page.locator('#map-date').getAttribute('datetime'), '2026-12-23');
  assert.notEqual(await legend.textContent(), firstLegend);
  await page.locator('#map-prev-day').click();
  await page.locator('#map-show-directions').uncheck();
  assert.equal(await canvas.locator('.daily-bearing').count(), 0);
  await page.locator('#map-show-directions').check();
  if (feature5Screenshots && width === 390) await canvas.locator('.leaflet-tile-loaded').first().waitFor({ timeout: 15000 });
  await capture('direction-lines');

  for (let zoom = 12; zoom >= 8; zoom--) {
    await canvas.locator('.leaflet-control-zoom-out').click();
    await canvas.locator(`img[src*="/pale/${zoom}/"]`).first().waitFor({ state: 'attached' });
  }
  const projected = ({ latitude, longitude }) => {
    const lat = latitude * Math.PI / 180;
    const scale = 256 * (2 ** 8);
    return [scale * (longitude + 180) / 360, scale * (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2];
  };
  const origin = projected(takao);
  const target = projected(fuji);
  const marker = await canvas.locator('.pin-icon').boundingBox();
  const bounds = await canvas.boundingBox();
  const point = { x: marker.x + 14 + target[0] - origin[0], y: marker.y + 30 + target[1] - origin[1] };
  const aim = async (at) => {
    if (width === 390) {
      const init = { clientX: at.x, clientY: at.y, pointerType: 'touch', pointerId: 42, isPrimary: true, bubbles: true };
      await canvas.dispatchEvent('pointerdown', init);
      await page.locator('#map-target').waitFor();
      await canvas.dispatchEvent('pointerup', init);
    } else {
      const box = await canvas.boundingBox();
      await canvas.click({ position: { x: at.x - box.x, y: at.y - box.y }, button: 'right' });
    }
  };
  assert.ok(point.x > bounds.x && point.x < bounds.x + bounds.width && point.y > bounds.y && point.y < bounds.y + bounds.height);
  await aim(point);
  const findButton = page.locator('#search-alignments');
  await page.waitForFunction(() => !document.getElementById('search-alignments').disabled);
  const geometry = await page.locator('#target-info').textContent();
  assert.ok(Math.abs(Number(geometry.match(/距離(\d+\.\d) km/)?.[1]) - 55.2) < 1);
  assert.match(geometry, /西南西 23[789]°.*598\.1 m.*3774\.8 m.*3176\.7 m.*3\.\d{2}°/s);
  assert.equal(await canvas.locator('.aim-point').count(), 1);
  if (feature5Screenshots && width === 390) await canvas.locator('.leaflet-tile-loaded').first().waitFor({ timeout: 15000 });
  await mapDialog.evaluate((node) => { node.scrollTop = 0; });
  await capture('target-geometry');

  await findButton.click();
  await page.locator('#stop-alignments').click();
  assert.match(await page.locator('#alignment-status').textContent(), /中止/);
  await findButton.click();
  const results = page.locator('#alignment-results > li');
  const solstice = results.filter({ hasText: /2026\/12\/22.*太陽・沈む/s });
  await solstice.waitFor({ timeout: 85000 });
  assert.match(await solstice.textContent(), /16:1[0-4].*過去10年の晴天率 \d+%.*予報/s);
  assert.ok(await results.filter({ hasText: /月・.*輝面比/ }).count());
  await mapDialog.evaluate((node) => { node.scrollTop = document.getElementById('alignment-heading').offsetTop - 12; });
  await capture('alignment-results');

  const downloading = page.waitForEvent('download');
  await solstice.getByRole('button', { name: /カレンダーに追加/ }).click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), 'tenki-yoho-2026-12-22-sun.ics');
  const ics = await readFile(await download.path(), 'utf8');
  assert.match(ics, /SUMMARY:太陽がねらう場所に重なる\r\nLOCATION:高尾山山頂/);
  await solstice.locator('.opportunity-row').click();
  await page.locator('#day-dialog').waitFor();
  assert.equal(await page.locator('#day-title').textContent(), '2026年12月22日');
  await page.locator('#view-directions').click();
  await page.locator('#day-dialog').waitFor({ state: 'hidden' });
  assert.equal(await canvas.locator('.alignment-bearing').count(), 1);
  assert.match(await legend.locator('.map-alignment-line').textContent(), /太陽（重なり） 16:1[0-4] 238°/);
  await page.locator('#clear-map-target').click();
  assert.equal(await canvas.locator('.aim-point').count(), 0);
  failElevation = true;
  await canvas.scrollIntoViewIfNeeded();
  const fresh = await canvas.boundingBox();
  await aim({ x: fresh.x + fresh.width * .65, y: fresh.y + fresh.height * .56 });
  await page.locator('#target-notice').filter({ hasText: '標高を取得できなかった' }).waitFor();
  assert.equal(await page.locator('#target-info > div').count(), 2);
  assert.equal(await findButton.isDisabled(), true);
  assert.equal(await canvas.locator('.aim-point').count(), 1);
  await page.locator('#close-map').click();
}

async function run(engine, width, options) {
  const browser = await engine.launch(options);
  let active;
  const pageErrors = [];
  try {
    active = await scenario(browser, width);
    const { page, calls } = active;
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await checkCalendar(page, calls, width);
    await checkMoonViews(page, width);
    await checkShooting(page, calls, width);
    await checkPhotoOpportunities(page, width);
    await checkRecords(page, calls, width);
    await checkMeteor(page, width);
    await checkSaved(page, width);
    assert.deepEqual(pageErrors, []);
    await active.context.close();
    for (const [event, date, rainy] of [['tanabata', '2027-07-07', true], ['christmas', '2026-12-24', false]]) {
      active = await scenario(browser, width, date, rainy);
      active.page.on('pageerror', (error) => pageErrors.push(error.message));
      await active.page.goto(root);
      await active.page.locator(`#character[data-event="${event}"][data-condition="${rainy ? 'rainy' : 'sunny'}"]`).waitFor();
      for (const id of ['character-body', 'character-tail']) await active.page.locator(`#${id}`).evaluate((image) => image.decode());
      await screenshot(active.page, '.hero', `${event}-${width}`);
      assert.deepEqual(pageErrors, []);
      await active.context.close();
    }
    active = await scenario(browser, width, baseDate, true, true);
    await active.context.route('https://www.jma.go.jp/bosai/warning/data/r8/**', (route) => route.abort());
    await active.page.goto(root);
    await active.page.getByRole('link', { name: '警報・注意報を気象庁で見る' }).waitFor();
    assert.match(await active.page.getByRole('link', { name: '警報・注意報を気象庁で見る' }).getAttribute('href'), /class20s&area_code=1310100$/);
    await active.page.locator('#today-rain').waitFor();
    assert.match(await active.page.locator('#today-rain').textContent(), /15分後ごろから雨の可能性/);
    await active.page.locator('.today-condition svg').waitFor();
    await screenshot(active.page, '#today-card', `rain-${width}`, 'feature2');
    await active.context.close();
    const skyDate = '2026-12-06';
    active = await scenario(browser, width, skyDate);
    active.page.on('pageerror', (error) => pageErrors.push(error.message));
    await checkNightForecasts(active, width, skyDate);
    assert.deepEqual(pageErrors, []);
    await active.context.close();
    active = await scenario(browser, width);
    active.page.on('pageerror', (error) => pageErrors.push(error.message));
    await checkMapAlignment(active, width);
    assert.deepEqual(pageErrors, []);
    await active.context.close();
    console.log(`${engine.name()} ${width}px: existing UI, photo planning, maps, alignment worker and print OK`);
  } catch (error) {
    await mkdir(failures, { recursive: true });
    if (active && !active.page.isClosed()) {
      await active.page.screenshot({ path: path.join(failures, `${engine.name()}-${width}.png`), fullPage: true, timeout: 5000 }).catch(() => undefined);
    }
    throw error;
  } finally {
    await browser.close();
  }
}

try {
  const executablePath = process.env.TENKI_CHROMIUM ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const results = await Promise.allSettled([run(webkit, 390, {}), run(chromium, 1280, { executablePath })]);
  const errors = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
  if (errors.length) throw new AggregateError(errors, 'ブラウザ検証に失敗しました。');
} finally {
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
}
