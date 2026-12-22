import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { attachSwipeDismiss } from '../src/ui/attachSwipeDismiss.js';
import { parseHTML } from 'linkedom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

function record(name, ok) {
  assert.ok(ok, name);
  console.log(`PASS ${name}`);
}

{
  const { document } = parseHTML(
    `<!doctype html><html><body>
      <div class="scrim"></div>
      <div class="modal-sheet"><div class="sheet-grab"></div><div class="body"></div></div>
    </body></html>`,
  );
  const sheet = document.querySelector('.modal-sheet');
  const scrim = document.querySelector('.scrim');
  attachSwipeDismiss(sheet, () => {}, { scrimEl: scrim, scrollSelector: '.body' });
  record('helper bindet ohne throw', sheet.dataset.swipeDismissSheet === '1');
  sheet._swipeDismissCleanup?.();
}

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: 'inherit' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
  });
}

await run('npm', ['run', 'build'], root);

async function swipeSheetDown(page, locator) {
  const box = await locator.boundingBox();
  assert.ok(box);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy + 240, { steps: 15 });
  await page.mouse.up();
}

async function flickSheetDown(page, locator, deltaPx = 72) {
  const box = await locator.boundingBox();
  assert.ok(box);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy + deltaPx, { steps: 3 });
  await page.mouse.up();
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on('error', reject);
  });
}

const port = await getFreePort();
const server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 2000));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  await page.goto(`http://127.0.0.1:${port}/Skillcheck/?screenshot=1`, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    window.__skillcheck.navigate('auswahl');
    window.__skillcheck.state.modal = 'signal';
    window.__skillcheck.render();
  });
  await page.waitForSelector('[data-testid="level-modal"]');
  await swipeSheetDown(page, page.locator('#level-modal .sheet-grab'));
  await page.waitForTimeout(450);
  record(
    '375x812 Level-Sheet per Swipe geschlossen',
    await page.evaluate(() => !document.querySelector('[data-testid="level-modal"]')),
  );

  await page.evaluate(() => {
    window.__skillcheck.state.modal = 'signal';
    window.__skillcheck.render();
  });
  await page.waitForSelector('[data-testid="level-modal"]');
  const h = await page.evaluate(
    () => document.querySelector('#level-modal .modal-sheet')?.offsetHeight || 600,
  );
  const flickPx = Math.max(40, Math.round(h * 0.12));
  await flickSheetDown(page, page.locator('#level-modal .sheet-grab'), flickPx);
  await page.waitForTimeout(450);
  record(
    '375x812 Level-Sheet per kurzem Flick geschlossen',
    await page.evaluate(() => !document.querySelector('[data-testid="level-modal"]')),
  );

  await page.evaluate(() => {
    window.__skillcheck.openNameSheet({
      target: 'live',
      title: 'Dein Name',
      subtitle: 'Für Live-Duelle.',
      defaultName: '',
    });
  });
  await page.waitForSelector('[data-testid="name-sheet"]');
  const losDisabled = await page.evaluate(
    () => document.querySelector('[data-testid="name-sheet-go"]')?.disabled === true,
  );
  await flickSheetDown(page, page.locator('[data-testid="name-sheet"] .sheet-grab'), 120);
  await page.waitForTimeout(450);
  record(
    'Namens-Sheet leer per Wisch schließbar',
    await page.evaluate(() => !document.querySelector('[data-testid="name-sheet"]')),
  );
  if (losDisabled) {
    record('Hinweis: Los war disabled — Wisch trotzdem erlaubt', true);
  }
} finally {
  await browser.close();
  server.kill();
}

console.log('sheetSwipeDismiss tests passed');