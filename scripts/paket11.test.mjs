import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4173/Skillcheck/';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const iPhone = devices['iPhone SE'];
const browser = await chromium.launch();
const context = await browser.newContext({
  ...iPhone,
  viewport: { width: 375, height: 667 },
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);

async function touch(x, y, holdMs = 40) {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
  });
  await page.waitForTimeout(holdMs);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function gotoApp() {
  await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });
}

async function skipStartSignal() {
  await page.evaluate(() => {
    const s = window.__skillcheck.state;
    s.startSignalActive = false;
    s.startSignalDone = true;
    s._startSignalScheduled = false;
    if (s._startSignalTimer) clearTimeout(s._startSignalTimer);
  });
}

async function tapDigit(d) {
  const btn = page.locator(`#numpad button[data-digit="${d}"]`);
  const box = await btn.boundingBox();
  if (!box) throw new Error(`digit ${d} missing`);
  await touch(box.x + box.width / 2, box.y + box.height / 2, 35);
}

const results = [];

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

await gotoApp();

// Grundrechnen: zweistellige Eingabe (keine Doppelziffer)
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = {
    type: 'grundrechnen',
    level: 1,
    cfg: { tasks: 6, minCorrect: 5, ops: ['+'], digits: 1 },
    correct: 1,
    wrong: 0,
    segments: ['ok'],
    taskIndex: 1,
    input: '',
    feedback: null,
    showingWrong: false,
    currentTask: { text: '5 + 5', answer: 10, answerStr: '10' },
  };
  api.state.route = 'grundrechnen';
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.render();
});
await skipStartSignal();
await tapDigit('1');
await tapDigit('0');
const inputVal = await page.evaluate(() => window.__skillcheck.state.game.input);
record('Grundrechnen zweistellig 10', inputVal === '10', `input=${inputVal}`);

// Falsche Antwort beendet Level nicht
await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  g.correct = 2;
  g.wrong = 0;
  g.segments = ['ok', 'ok'];
  g.taskIndex = 2;
  g.input = '';
  g.feedback = null;
  g.showingWrong = false;
  g.currentTask = { text: '8 × 7', answer: 56, answerStr: '56' };
  window.__skillcheck.render();
});
await tapDigit('5');
await tapDigit('4');
await page.waitForTimeout(900);
const stillPlaying = await page.evaluate(() => window.__skillcheck.state.route);
const wrongSeg = await page.evaluate(() =>
  window.__skillcheck.state.game.segments.includes('bad')
);
record(
  'Grundrechnen falsch läuft weiter',
  stillPlaying === 'grundrechnen' && wrongSeg,
  `route=${stillPlaying}`
);

// Signal setup with shortened window
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = {
    type: 'signal',
    level: 1,
    cfg: {
      windowSec: 5,
      pauseMin: 250,
      pauseMax: 350,
      minHits: 2,
      maxAvgMs: 650,
      penaltyMs: 700,
    },
    phase: 'idle',
    times: [],
    falseStarts: 0,
    segments: [],
    lastMs: null,
    fingerDown: false,
    showPenaltyPill: false,
    ripple: false,
    timerPct: 100,
    timerSec: 5,
    windowEndsAt: 0,
    overtimeUntil: 0,
    _windowStarted: false,
  };
  api.state.route = 'signal';
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.render();
  api.state.game._windowStarted = true;
  const g = api.state.game;
  const duration = g.cfg.windowSec * 1000;
  g.windowEndsAt = performance.now() + duration;
  g.phase = 'wait';
  g._timeout = setTimeout(() => {
    g.phase = 'active';
    g._activatedAt = performance.now();
    api.render();
  }, 300);
});
await page.waitForTimeout(320);
const tapX = 187;
const tapY = 320;
const t0 = await page.evaluate(() => performance.now());
await touch(tapX, tapY, 35);
await page.waitForTimeout(80);
const hit = await page.evaluate(() => window.__skillcheck.state.game.times[0]);
const reaction = hit != null ? hit : -1;
record(
  'Signal pointerdown ohne Haltedauer',
  reaction >= 0 && reaction < 120,
  `ms=${reaction}`
);

// Frühstart in Wartephase
await page.evaluate(() => {
  const api = window.__skillcheck;
  const g = api.state.game;
  g.phase = 'wait';
  g.falseStarts = 0;
  g.segments = [];
  g.times = [];
  g.windowEndsAt = performance.now() + 4000;
  g.overtimeUntil = 0;
  api.render();
});
await touch(tapX, tapY, 300);
await page.waitForTimeout(100);
const early = await page.evaluate(() => ({
  fs: window.__skillcheck.state.game.falseStarts,
  phase: window.__skillcheck.state.game.phase,
  bad: window.__skillcheck.state.game.segments.includes('bad'),
}));
record(
  'Signal Frühstart bestraft',
  early.fs === 1 && early.bad && (early.phase === 'early' || early.phase === 'wait'),
  JSON.stringify(early)
);

// Schließen in Wartephase
await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  g.phase = 'wait';
  window.__skillcheck.render();
});
await page.locator('#close-game').dispatchEvent('pointerdown');
await page.waitForTimeout(80);
const closed = await page.evaluate(() => window.__skillcheck.state.route);
record('Signal × in Wartephase', closed === 'auswahl', `route=${closed}`);

// 30-s-Fenster Wertung (verkürzt auf 3 s)
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.startGame('signal', 1);
  api.state.startSignalActive = false;
  api.state.startSignalDone = true;
  const g = api.state.game;
  g.cfg.windowSec = 2;
  g.cfg.minHits = 1;
  g.cfg.maxAvgMs = 900;
  g.times = [48];
  g.falseStarts = 1;
  g.segments = ['ok', 'bad'];
  g.phase = 'wait';
  g.windowEndsAt = performance.now() - 50;
  g.overtimeUntil = 0;
  api.finishSignal();
});
const endState = await page.evaluate(() => ({
  route: window.__skillcheck.state.route,
  result: window.__skillcheck.state.result,
}));
const expectedAvg = Math.round((48 + 700) / 2);
const scoredOk =
  endState.route === 'ergebnis' &&
  endState.result?.hits === 1 &&
  endState.result?.avgMs === expectedAvg;
record(
  'Signal Fenster-Ende mit Wertung',
  scoredOk,
  JSON.stringify({ ...endState.result, expectedAvg })
);

// Ø-Pille im Spiel: gewerteter Schnitt inkl. Strafzeit (wie Bestehensprüfung)
const pillScored = await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = {
    type: 'signal',
    level: 5,
    cfg: {
      windowSec: 30,
      pauseMin: 1200,
      pauseMax: 2400,
      minHits: 8,
      maxAvgMs: 430,
      penaltyMs: 700,
    },
    phase: 'wait',
    times: [400, 400, 400, 400, 400, 400, 400, 400],
    falseStarts: 1,
    segments: ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'bad'],
    lastMs: 400,
    fingerDown: false,
    showPenaltyPill: false,
    ripple: false,
    timerPct: 50,
    timerSec: 15,
    windowEndsAt: performance.now() + 15000,
    overtimeUntil: 0,
  };
  api.state.route = 'signal';
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.render();
  const num = document.querySelector('.signal-pill .num');
  return num ? parseInt(num.textContent, 10) : null;
});
const expectedPillAvg = Math.round((8 * 400 + 700) / 9);
record(
  'Signal Ø-Pille gewerteter Schnitt',
  pillScored === expectedPillAvg,
  `pill=${pillScored} expected=${expectedPillAvg}`
);

const failed = results.filter((r) => !r.ok);
console.log('\nSummary:', `${results.length - failed.length}/${results.length} passed`);
await browser.close();
preview.kill();
process.exit(failed.length ? 1 : 0);