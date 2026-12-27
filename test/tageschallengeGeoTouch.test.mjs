import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4174/Skillcheck/';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4174'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const context = await browser.newContext({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);

async function touch(x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(String(e)));

await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__skillcheck?.tageschallengeRun);

await page.evaluate(() => {
  window.__skillcheck._testGeoLoader = async () => ({
    createGeoGlobe: () => ({
      getSize: () => ({ width: 375, height: 500, center: [187, 250], baseScale: 120 }),
      setUserPin: () => {},
      setTargetPin: () => {},
      setGuessPins: () => {},
      setLabels: () => {},
      setLabelOpacity: () => {},
      setInteractive: () => {},
      setLayout: () => {},
      setView: () => {},
      resize: () => {},
      destroy: () => {},
      cancelAnimation: () => {},
    }),
    worldData: {},
  });
  document.documentElement.classList.add('no-anim');
});

const places = [
  { id: 'p1', name: 'Lissabon', country: 'Portugal', tier: 2, coord: [-9.14, 38.72] },
  { id: 'p2', name: 'Oslo', country: 'Norwegen', tier: 5, coord: [10.75, 59.91] },
  { id: 'p3', name: 'Tokio', country: 'Japan', tier: 8, coord: [139.69, 35.68] },
];

await page.evaluate((p) => {
  const api = window.__skillcheck;
  const run = {
    dateKey: '2026-12-27',
    config: { geo: { places: p }, math: { taskDifficultyMeta: [] }, signal: {} },
    phase: 'play',
    stationIdx: 3,
    countdownLabel: null,
    raw: { geoTotalKm: 0 },
    station: { type: 'geo' },
  };
  api.tageschallengeRun.restore(run);
  api.tageschallengeRun.getGeo().start(p);
  api.navigate('tageschallenge-play');
  api.render();
  api.tageschallengeRun.bind(document.getElementById('app'));
}, places);

await page.waitForSelector('[data-testid="tc-geo-confirm"]', { timeout: 8000 });
const confirm = await page.$('[data-testid="tc-geo-confirm"]');
assert.ok(confirm, 'Festlegen sichtbar');
assert.ok(await confirm.isDisabled(), 'Festlegen ohne Pin disabled');

await page.evaluate(() => {
  const g = window.__skillcheck.tageschallengeRun.getGeo();
  g.onTap([12, 48]);
});
await page.waitForTimeout(60);
const confirmBox = await page.locator('[data-testid="tc-geo-confirm"]').boundingBox();
assert.ok(confirmBox && !(await page.locator('[data-testid="tc-geo-confirm"]').isDisabled()));
await touch(confirmBox.x + confirmBox.width / 2, confirmBox.y + confirmBox.height / 2);
await page.waitForTimeout(1400);

let meta = await page.textContent('#tc-geo-meta');
assert.ok(meta?.includes('2/3'), `Ort 2 nach Tipp+Festlegen (${meta})`);

await page.evaluate(() => {
  const g = window.__skillcheck.tageschallengeRun.getGeo();
  g.onTimeout();
});
await page.waitForTimeout(1400);

meta = await page.textContent('#tc-geo-meta');
assert.ok(meta?.includes('3/3'), 'Ort 3 nach Zeitablauf');

await page.evaluate(() => {
  const g = window.__skillcheck.tageschallengeRun.getGeo();
  g.onTap([100, 35]);
});
await page.waitForTimeout(60);
const box3 = await page.locator('[data-testid="tc-geo-confirm"]').boundingBox();
await touch(box3.x + box3.width / 2, box3.y + box3.height / 2);
await page.waitForTimeout(1400);

await page.waitForFunction(
  () => window.__skillcheck?.state?.route === 'tageschallenge-end',
  { timeout: 6000 },
);

assert.equal(consoleErrors.length, 0, `keine JS-Fehler: ${consoleErrors.join('; ')}`);

await browser.close();
preview.kill();
console.log('tageschallengeGeoTouch tests passed');