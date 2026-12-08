import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = path.join(root, 'scripts', 'screenshots-simon');
const base = 'http://127.0.0.1:4173/Skillcheck/';

fs.mkdirSync(outDir, { recursive: true });

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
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
await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });

await page.evaluate(() => window.__skillcheck.navigate('auswahl'));
await page.evaluate(() => window.__skillcheck.render());
await page.screenshot({ path: path.join(outDir, '01-auswahl.png') });

await page.evaluate(() => {
  const api = window.__skillcheck;
  api.startGame('simon', 2);
  api.state.startSignalActive = false;
  const g = api.state.game;
  g.seed = 99;
  g.fullSequence = api.buildSimonSequence(g.cfg.goalLength, 99);
  g.cfg = { ...g.cfg, litMs: 9999, gapMs: 200 };
  g._levelStarted = true;
  api.render();
  api.simonBeginPlayback(g);
});
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(outDir, '02-wiedergabe.png') });

await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  g.phase = 'input';
  g.inputIndex = 0;
  document.querySelectorAll('[data-simon-cell]').forEach((el) => el.classList.remove('is-lit', 'is-tap', 'is-wrong', 'is-expected'));
  document.getElementById('simon-frame')?.classList.add('is-turn');
});
await page.screenshot({ path: path.join(outDir, '03-eingabe.png') });

await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  const expected = g.fullSequence[0];
  document.querySelectorAll('[data-simon-cell]').forEach((el) => el.classList.remove('is-lit', 'is-tap', 'is-wrong', 'is-expected'));
  document.getElementById('simon-frame')?.classList.remove('is-turn');
  document.getElementById('simon-frame')?.classList.add('is-error');
  const wrong = (expected + 1) % 9;
  document.querySelector(`[data-simon-cell="${wrong}"]`)?.classList.add('is-wrong');
  document.querySelector(`[data-simon-cell="${expected}"]`)?.classList.add('is-expected');
  g.attemptsUsed = 1;
  document.getElementById('simon-attempts').innerHTML =
    '<span class="kette-attempt kette-attempt--used"></span><span class="kette-attempt"></span>';
});
await page.screenshot({ path: path.join(outDir, '04-fehler.png') });

await page.evaluate(() => {
  window.__skillcheck.finishSimon(true);
});
await page.screenshot({ path: path.join(outDir, '05-ergebnis-geschafft.png') });

await page.evaluate(() => {
  window.__skillcheck.state.result = {
    gameId: 'simon',
    level: 2,
    passed: false,
    longest: 4,
    goal: 5,
    sequencesCompleted: 1,
    sequencesNeeded: 3,
    attemptsUsed: 2,
  };
  window.__skillcheck.navigate('ergebnis', { result: window.__skillcheck.state.result });
});
await page.screenshot({ path: path.join(outDir, '06-ergebnis-nicht-geschafft.png') });

await browser.close();
preview.kill();
console.log('Screenshots:', outDir);