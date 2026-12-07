import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIX = join(ROOT, 'tests/fixtures');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path.endsWith('/')) path += 'index.html';
  try {
    const body = await readFile(join(ROOT, path));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

function fixtureFor(egoUrl) {
  const u = new URL(egoUrl);
  if (u.pathname === '/api/arrivals') return 'arrivals';
  const fnc = u.searchParams.get('FNC');
  return {
    Otobusler: 'otobusler', Otobus: 'otobusler', Durak: 'durak', Duraklar: 'duraklar', YakinDuraklar: 'yakin',
    DuraktanGecenHatlar: 'gecenhatlar', Hatlar: 'hatlar', HatBilgileri: 'hatbilgi', HatAra: 'hatara',
    DuraktanGecisSaatleri: 'gecis2', Duyurular: 'duyurular',
  }[fnc];
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

// Serve EGO answers from fixtures and keep the map hermetic.
async function wire(page) {
  await page.route('https://r.jina.ai/**', async (route) => {
    const egoUrl = route.request().url().slice('https://r.jina.ai/'.length);
    const name = fixtureFor(egoUrl);
    if (!name) return route.fulfill({ status: 404, body: 'no fixture' });
    route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers: { 'access-control-allow-origin': '*' }, body: await readFile(join(FIX, `${name}.json`), 'utf8') });
  });

  // Keep the map hermetic: serve MapLibre from node_modules when it is installed
  // (CI or sandboxes often cannot reach unpkg) and replace the vector style with
  // an empty one so no tiles are fetched.
  let maplibreDir = null;
  try { maplibreDir = join(require.resolve('maplibre-gl/package.json'), '..', 'dist'); } catch {}
  if (maplibreDir) {
    await page.route(/https:\/\/unpkg\.com\/maplibre-gl@[^/]+\/dist\/(.+)$/, async (route) => {
      const file = route.request().url().match(/\/dist\/([^?#]+)/)[1];
      try {
        route.fulfill({ status: 200, contentType: TYPES[extname(file)] || 'text/css', body: await readFile(join(maplibreDir, file)) });
      } catch {
        route.fulfill({ status: 404 });
      }
    });
  }
  await page.route('https://tiles.openfreemap.org/**', (route) => {
    if (!route.request().url().includes('/styles/')) return route.fulfill({ status: 404 });
    route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eee' } }] }),
    });
  });
}
await wire(page);

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(`ok   ${name}`);
  } catch (err) {
    results.push(`FAIL ${name}: ${err.message.split('\n')[0]}`);
  }
}

await check('stop board lists live buses with plates and countdowns', async () => {
  await page.goto(`${base}#/durak/51008`);
  await page.waitForSelector('.arrival', { timeout: 10000 });
  assert.equal(await page.textContent('h1'), 'Kemal Sonunur Parkı');
  const rows = await page.$$('.arrival');
  assert.ok(rows.length >= 3, `rows: ${rows.length}`);
  assert.ok(await page.$('.arrival .plate'));
  assert.match(await page.textContent('.arrival .eta-value'), /^\d+$|Geliyor/);
  assert.ok(await page.$('.status-late, .status-ontime'), 'delay status from /api/arrivals');
  assert.ok((await page.$$('.bus-marker')).length >= 1, 'bus markers on map');
});

await check('stop page has no commute shortcut', async () => {
  assert.equal(await page.$('[data-action="commute"]'), null);
  assert.doesNotMatch(await page.textContent('.page-head'), /Yolculu/);
});

await check('line filter and row details', async () => {
  await page.click('.chip[data-line="580"]');
  const codes = await page.$$eval('.arrival .plate', (els) => els.map((e) => e.textContent));
  assert.ok(codes.length && codes.every((c) => c === '580'), codes.join(','));
  assert.match(page.url(), /hat=580/);
  await page.click('.arrival-main');
  await page.waitForSelector('.arrival-detail');
  assert.match(await page.textContent('.arrival-detail'), /Plaka/);
  // opening a bus brings it into view on the map
  await page.waitForSelector('.bus-marker.is-highlight', { timeout: 3000 });
});

await check('favorite a stop and see it on home', async () => {
  await page.click('[data-action="favorite"]');
  await page.goto(`${base}#/`);
  await page.waitForSelector('.fav', { timeout: 10000 });
  assert.match(await page.textContent('.fav'), /Kemal Sonunur Parkı/);
  await page.waitForSelector('.mini-arrivals li', { timeout: 10000 });
});

await check('favourite stops stay on the map on other pages', async () => {
  await page.goto(`${base}#/yakin`);
  await page.waitForSelector('.fav-stop-marker', { timeout: 10000 });
});

await check('your location is shown on the map', async () => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 39.9208, longitude: 32.8541 });
  await page.goto(`${base}#/hat/413`);
  await page.reload();
  await page.waitForSelector('.user-marker', { timeout: 10000 });
  await context.clearPermissions();
});

await check('choosing a point on the map searches there', async () => {
  await page.goto(`${base}#/yakin`);
  await page.click('[data-action="pick"]');
  await page.waitForSelector('.pick-pin');
  await page.click('[data-pick="ok"]');
  await page.waitForFunction(() => /lat=.*lng=/.test(location.hash));
  assert.equal(await page.$('.pick'), null);
  await page.waitForSelector('[data-list] .row', { timeout: 10000 });
});

await check('line page draws the route and timetable', async () => {
  await page.goto(`${base}#/hat/413`);
  await page.waitForSelector('.route-stop', { timeout: 10000 });
  assert.equal((await page.$$('.route-stop')).length, 75);
  assert.ok(await page.$('.maplibregl-canvas'), 'map canvas');
  await page.click('[data-tab="tarife"]');
  await page.waitForSelector('.tt-time');
  assert.ok((await page.$$('.tt-time')).length > 5);
  assert.match(await page.textContent('.tt-time .tt-clock'), /^\d{2}:\d{2}$/);
});

await check('timetable opens on today and follows the date', async () => {
  // EGO's cached line response says PAZAR; the tab must follow the real date.
  // A fake clock applies to the whole context, so this test gets its own.
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  const p2 = await ctx2.newPage();
  await wire(p2);
  await p2.clock.install({ time: new Date('2026-12-05T10:00:00+03:00') }); // Saturday
  await p2.goto(`${base}#/hat/413/tarife`);
  await p2.waitForSelector('.tt-time', { timeout: 10000 });
  const selected = () => p2.$eval('[data-tt] [aria-selected="true"]', (e) => e.dataset.day);
  assert.equal(await selected(), 'CUMARTESİ');
  await p2.click('[data-day="PAZAR"]');
  assert.equal(await selected(), 'PAZAR');
  // the app is left open over the weekend: on Monday it shows Hafta içi again
  await p2.clock.setSystemTime(new Date('2026-12-07T08:00:00+03:00'));
  await p2.clock.runFor(31000);
  assert.equal(await selected(), 'HAFTA İÇİ');
  await ctx2.close();
});

await check('search palette finds lines and stops', async () => {
  await page.keyboard.press('Control+k');
  await page.waitForSelector('#palette[open]');
  await page.keyboard.type('kızılay');
  await page.waitForSelector('.palette-item', { timeout: 10000 });
  await page.waitForFunction(() => [...document.querySelectorAll('.palette-group')].some((g) => g.textContent === 'Duraklar'), null, { timeout: 10000 });
  const groups = await page.$$eval('.palette-group', (els) => els.map((e) => e.textContent));
  assert.ok(groups.includes('Hatlar'), `lines matched by name: ${groups.join(',')}`);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.hash.startsWith('#/durak/') || location.hash.startsWith('#/hat/'));
});

await check('lines list filters by text', async () => {
  await page.goto(`${base}#/hatlar`);
  await page.waitForSelector('.list .row');
  await page.fill('#line-filter', '101');
  await page.waitForFunction(() => {
    const plates = [...document.querySelectorAll('.list .plate')].map((e) => e.textContent);
    return plates.length > 0 && plates.every((t) => t.startsWith('101'));
  }, null, { timeout: 5000 }).catch(() => {});
  const titles = await page.$$eval('.list .plate', (els) => els.map((e) => e.textContent));
  assert.ok(titles.length && titles.every((t) => t.startsWith('101')), titles.join(','));
});

await check('announcements render', async () => {
  await page.goto(`${base}#/duyurular`);
  await page.waitForSelector('.news-list .row');
  assert.ok((await page.$$('.news-list .row')).length > 3);
});

await check('planner explains the proxy requirement on the shared proxy', async () => {
  await page.goto(`${base}#/planla`);
  await page.waitForSelector('.setup-note');
});

await check('no runtime errors', async () => {
  const real = errors.filter((e) => !/Failed to load resource|ERR_FAILED|net::/.test(e));
  if (real.length) console.log(real.join("\n"));
  assert.deepEqual(real, []);
});

await browser.close();
server.close();
console.log(results.join('\n'));
if (results.some((r) => r.startsWith('FAIL'))) process.exit(1);
