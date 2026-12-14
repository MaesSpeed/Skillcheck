import assert from 'node:assert/strict';
import net from 'node:net';
import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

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

await new Promise((resolve, reject) => {
  const build = spawn('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
  build.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build ${code}`))));
});

const port = await getFreePort();
const server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 2200));

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const browser = await chromium.launch();
const page = await browser.newPage({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
});
const base = `http://127.0.0.1:${port}/Skillcheck/?screenshot=1`;
await page.goto(base, { waitUntil: 'networkidle' });

async function prepSignalwahl(overrides = {}) {
  await page.evaluate(
    ({ overrides }) => {
      const api = window.__skillcheck;
      api.startGame('signalwahl', 6);
      api.state.startSignalActive = false;
      api.state.startSignalDone = true;
      api.state._startSignalScheduled = false;
      const g = api.state.game;
      Object.assign(g, {
        phase: 'wait',
        times: [],
        falseStarts: 0,
        segments: [],
        windowEndsAt: performance.now() + 60000,
        overtimeUntil: 0,
        timerSec: 30,
        _windowStarted: true,
        genState: { lastTargets: [] },
        inputLocked: false,
        ...overrides,
      });
      g.cfg = { ...g.cfg, feedbackHitMs: 30, feedbackErrMs: 30, pauseMin: 40, pauseMax: 40 };
      if (g._timeout) clearTimeout(g._timeout);
      if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
      if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
      api.render();
    },
    { overrides }
  );
}

async function signalwahlHit(side, reactionMs) {
  await page.evaluate(
    ({ side, reactionMs }) => {
      const api = window.__skillcheck;
      const g = api.state.game;
      g.phase = 'active';
      g.currentSignal = { kind: side, color: '#FF8A3D' };
      g._activatedAt = performance.now() - reactionMs;
      g.inputLocked = false;
      api.onSignalwahlFieldPointerDown(side, { target: { closest: () => null } });
    },
    { side, reactionMs }
  );
  await page.waitForTimeout(45);
}

{
  await prepSignalwahl();
  const t0 = Date.now();
  for (let i = 0; i < 8; i += 1) await signalwahlHit('left', 200);
  const snap = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    hits: window.__skillcheck.state.result?.hits,
    timerSec: window.__skillcheck.state.game?.timerSec,
  }));
  record(
    'Signalwahl 8 Treffer guter Schnitt',
    snap.route === 'ergebnis' && snap.passed === true && snap.hits === 8,
    JSON.stringify({ ...snap, elapsedMs: Date.now() - t0 })
  );
  record('Signalwahl endet vor Fensterende', (Date.now() - t0) < 8000, `ms=${Date.now() - t0}`);
}

{
  await prepSignalwahl();
  for (let i = 0; i < 8; i += 1) await signalwahlHit('left', 520);
  const snap = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    avgMs: window.__skillcheck.state.result?.avgMs,
  }));
  record(
    'Signalwahl 8 Treffer schlechter Schnitt',
    snap.route === 'ergebnis' && snap.passed === false && snap.avgMs > 400,
    JSON.stringify(snap)
  );
}

async function prepSignal(overrides = {}) {
  await page.evaluate(
    ({ overrides }) => {
      const api = window.__skillcheck;
      api.startGame('signal', 5);
      api.state.startSignalActive = false;
      api.state.startSignalDone = true;
      const g = api.state.game;
      Object.assign(g, {
        phase: 'wait',
        times: [],
        falseStarts: 0,
        segments: [],
        windowEndsAt: performance.now() + 60000,
        overtimeUntil: 0,
        timerSec: 30,
        _windowStarted: true,
        fingerDown: false,
        ...overrides,
      });
      if (g._timeout) clearTimeout(g._timeout);
      if (g._shownTimeout) clearTimeout(g._shownTimeout);
      if (g._earlyTimeout) clearTimeout(g._earlyTimeout);
      if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
      api.render();
    },
    { overrides }
  );
}

async function signalHit(reactionMs) {
  await page.evaluate((reactionMs) => {
    const api = window.__skillcheck;
    const g = api.state.game;
    g.phase = 'active';
    g._activatedAt = performance.now() - reactionMs;
    api.onSignalPointerDown({ target: { closest: () => null } });
  }, reactionMs);
  await page.waitForTimeout(380);
}

{
  await prepSignal();
  await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    g.phase = 'wait';
    window.__skillcheck.onSignalPointerDown({ target: { closest: () => null } });
  });
  await page.waitForTimeout(800);
  await signalHit(210);
  for (let i = 0; i < 7; i += 1) await signalHit(210);
  const snap = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    hits: window.__skillcheck.state.result?.hits,
    falsch: window.__skillcheck.state.result?.falsch,
  }));
  record(
    'Signal 8 Treffer nach Frühstart',
    snap.route === 'ergebnis' && snap.passed === true && snap.hits === 8 && snap.falsch === 1,
    JSON.stringify(snap)
  );
}

{
  await prepSignal();
  for (let i = 0; i < 8; i += 1) await signalHit(500);
  const snap = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
  }));
  record('Signal 8 Treffer schlechter Schnitt', snap.route === 'ergebnis' && snap.passed === false, JSON.stringify(snap));
}

async function prepTrinkgeld() {
  await page.evaluate(() => {
    const api = window.__skillcheck;
    api.startGame('trinkgeld', 1);
    api.state.startSignalActive = false;
    api.state.startSignalDone = true;
    const g = api.state.game;
    g.correct = 0;
    g.wrong = 0;
    g.segments = [];
    g._feedbackBusy = false;
    g.levelEndsAt = performance.now() + 60000;
    g.timerSec = 45;
    g._levelStarted = true;
    g.task = {
      billCents: 460,
      billLabel: '4,60 €',
      options: [5, 6, 7],
      correctEuro: 5,
      correctIndex: 0,
    };
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
    api.render();
  });
}

{
  await prepTrinkgeld();
  const t0 = Date.now();
  for (let i = 0; i < 6; i += 1) {
    await page.evaluate(() => {
      const g = window.__skillcheck.state.game;
      g.task = {
        billCents: 460,
        billLabel: '4,60 €',
        options: [5, 6, 7],
        correctEuro: 5,
        correctIndex: 0,
      };
      window.__skillcheck.handleTrinkgeldChoice(5);
    });
    await page.waitForTimeout(550);
  }
  const snap = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    correct: window.__skillcheck.state.result?.correct,
    timerLeft: window.__skillcheck.state.game?.timerSec,
  }));
  record(
    'Trinkgeld Mindestzahl sofort geschafft',
    snap.route === 'ergebnis' && snap.passed === true && snap.correct === 6,
    JSON.stringify({ ...snap, elapsedMs: Date.now() - t0 })
  );
  record('Trinkgeld vor 45-s-Ende', (Date.now() - t0) < 20000, `ms=${Date.now() - t0}`);
}

{
  await prepSignalwahl({ times: [200, 200, 200], segments: ['ok', 'ok', 'ok'] });
  await page.evaluate(() => {
    const api = window.__skillcheck;
    const g = api.state.game;
    g.cfg.windowSec = 2;
    g.cfg.pauseMin = 60000;
    g.cfg.pauseMax = 60000;
    if (g._timeout) clearTimeout(g._timeout);
    if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
    api.beginSignalwahlWindow();
  });
  await page.waitForTimeout(2800);
  const snap = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    hits: window.__skillcheck.state.result?.hits,
  }));
  record(
    'Signalwahl Ziel verfehlt endet nach Fenster',
    snap.route === 'ergebnis' && snap.passed === false && snap.hits === 3,
    JSON.stringify(snap)
  );
}

{
  await prepSignal({ times: [180, 180], segments: ['ok', 'ok'] });
  await page.evaluate(() => {
    const api = window.__skillcheck;
    const g = api.state.game;
    g.cfg.windowSec = 2;
    g.cfg.pauseMin = 60000;
    g.cfg.pauseMax = 60000;
    g.phase = 'wait';
    if (g._timeout) clearTimeout(g._timeout);
    if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
    api.beginSignalWindow();
  });
  await page.waitForTimeout(2800);
  const snap = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    hits: window.__skillcheck.state.result?.hits,
  }));
  record(
    'Signal Ziel verfehlt endet nach Fenster',
    snap.route === 'ergebnis' && snap.passed === false && snap.hits === 2,
    JSON.stringify(snap)
  );
}

{
  await prepTrinkgeld();
  await page.evaluate(() => {
    const api = window.__skillcheck;
    const g = api.state.game;
    g.correct = 2;
    g.segments = ['ok', 'ok'];
    g.levelEndsAt = performance.now() + 2000;
    g._feedbackBusy = false;
    if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
    const duration = 45000;
    const tick = () => {
      if (!api.state.game || api.state.game !== g || g.type !== 'trinkgeld') return;
      const left = g.levelEndsAt - performance.now();
      g.timerSec = Math.max(0, Math.ceil(left / 1000));
      if (left <= 0) {
        api.finishTrinkgeld();
        return;
      }
      g._timerRaf = requestAnimationFrame(tick);
    };
    g._timerRaf = requestAnimationFrame(tick);
  });
  await page.waitForTimeout(2600);
  const snap = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    correct: window.__skillcheck.state.result?.correct,
  }));
  record(
    'Trinkgeld Ziel verfehlt endet nach Zeit',
    snap.route === 'ergebnis' && snap.passed === false && snap.correct === 2,
    JSON.stringify(snap)
  );
}

await browser.close();
server.kill('SIGTERM');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);