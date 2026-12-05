import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import { mkdir } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = '/opt/cursor/artifacts/skillcheck-paket11';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const page = await browser.newPage({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
  deviceScaleFactor: 2,
});

const url = 'http://127.0.0.1:4173/Skillcheck/?screenshot=1';
await mkdir(outDir, { recursive: true });

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(200);

// Signal-Start: leere Leiste, Zähler rechts
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = {
    type: 'signal',
    level: 4,
    cfg: {
      windowSec: 30,
      pauseMin: 1200,
      pauseMax: 2600,
      minHits: 7,
      maxAvgMs: 470,
      penaltyMs: 700,
    },
    phase: 'wait',
    times: [],
    falseStarts: 0,
    segments: [],
    lastMs: null,
    fingerDown: false,
    showPenaltyPill: false,
    ripple: false,
    timerPct: 100,
    timerSec: 30,
    windowEndsAt: performance.now() + 30000,
    overtimeUntil: 0,
    _windowStarted: true,
  };
  api.state.route = 'signal';
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.render();
});
await page.waitForTimeout(100);
await page.screenshot({ path: path.join(outDir, 'mini-signal-start-leer.png') });

// Zeitbalken (30 s, dezentes Blau)
await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  g.timerPct = 58;
  g.timerSec = 17;
  window.__skillcheck.render();
});
await page.waitForTimeout(80);
await page.screenshot({ path: path.join(outDir, 'mini-zeitbalken.png') });

// GO-Moment (iPhone 8, Animation ohne no-anim)
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.startSignalActive = true;
  api.state.startSignalDone = false;
  document.documentElement.classList.remove('no-anim');
  api.render();
});
await page.waitForTimeout(420);
await page.screenshot({ path: path.join(outDir, 'mini-startsignal-go.png') });
await page.evaluate(() => document.documentElement.classList.add('no-anim'));

// Signal mit Kugel B + Leiste
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = {
    type: 'signal',
    level: 4,
    cfg: {
      windowSec: 30,
      pauseMin: 1200,
      pauseMax: 2600,
      minHits: 7,
      maxAvgMs: 470,
      penaltyMs: 700,
    },
    phase: 'active',
    times: [281, 294],
    falseStarts: 0,
    segments: ['ok', 'ok'],
    lastMs: null,
    fingerDown: false,
    showPenaltyPill: false,
    ripple: false,
    timerPct: 72,
    timerSec: 22,
    windowEndsAt: performance.now() + 22000,
    overtimeUntil: 0,
    _windowStarted: true,
  };
  api.state.route = 'signal';
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.render();
});
await page.waitForTimeout(120);
await page.screenshot({ path: path.join(outDir, 'signal-kugel-leiste.png') });

// Grundrechnen mit Leiste + rotem Segment
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = {
    type: 'grundrechnen',
    level: 4,
    cfg: { tasks: 9, minCorrect: 8, ops: ['×'], digits: 2 },
    correct: 2,
    wrong: 1,
    segments: ['ok', 'bad', 'ok'],
    taskIndex: 3,
    input: '',
    feedback: null,
    showingWrong: false,
    currentTask: { text: '63 − 27', answer: 36, answerStr: '36' },
  };
  api.state.route = 'grundrechnen';
  api.render();
});
await page.waitForTimeout(100);
await page.screenshot({ path: path.join(outDir, 'grundrechnen-leiste-rot.png') });

// Startsignal-Moment (live animation frame — kurz nach Start)
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.startSignalActive = true;
  api.state.startSignalDone = false;
  api.state.game = {
    type: 'signal',
    level: 4,
    cfg: { windowSec: 30, pauseMin: 1200, pauseMax: 2600, minHits: 7, maxAvgMs: 470, penaltyMs: 700 },
    phase: 'wait',
    times: [],
    falseStarts: 0,
    segments: [],
    timerSec: 30,
    timerPct: 100,
    _windowStarted: false,
  };
  api.state.route = 'signal';
  document.documentElement.classList.remove('no-anim');
  api.render();
});
await page.waitForTimeout(550);
await page.screenshot({ path: path.join(outDir, 'startsignal-a1.png') });

// Ergebnis
await page.evaluate(() => {
  document.documentElement.classList.add('no-anim');
  const api = window.__skillcheck;
  api.state.game = null;
  api.state.startSignalActive = false;
  api.state.result = {
    gameId: 'signal',
    level: 4,
    passed: true,
    avgMs: 317,
    hits: 14,
    falsch: 1,
  };
  api.navigate('ergebnis');
});
await page.waitForSelector('[data-screen="ergebnis"]');
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'ergebnis-signal.png') });

await browser.close();
preview.kill();
console.log('Screenshots:', outDir);