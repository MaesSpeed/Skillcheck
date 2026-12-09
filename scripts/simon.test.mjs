import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildSimonSequence,
  validateSimonSequence,
  checkPrefixProperty,
  mulberry32,
  simonInputReadyDelayMs,
} from '../src/games/simonGen.js';
import { SIMON_LEVELS, SIMON_START_LENGTH, GAMES } from '../src/config/levels.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4173/Skillcheck/';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const results = [];
const SIMON_AFTER_OK = 600;

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

// Generator
let genFails = 0;
for (let seed = 1; seed <= 120; seed++) {
  for (const cfg of SIMON_LEVELS) {
    const seq = buildSimonSequence(cfg.goalLength, seed);
    if (!validateSimonSequence(seq) || !checkPrefixProperty(cfg.goalLength, seed)) genFails += 1;
  }
}
record('Generator viele Seeds × alle Level', genFails === 0, genFails ? `${genFails} fails` : 'ok');

const s42a = buildSimonSequence(8, 42);
const s42b = buildSimonSequence(8, 42);
record('Seed deterministisch', JSON.stringify(s42a) === JSON.stringify(s42b));

const rng = mulberry32(99);
rng();
const seqRand = buildSimonSequence(5);
record('Felder 0–8', validateSimonSequence(seqRand));

for (const cfg of SIMON_LEVELS) {
  const okGoal = cfg.goalLength >= 4 && cfg.goalLength <= 12;
  const prev = SIMON_LEVELS[cfg.level - 2];
  const litOk = !prev || cfg.litMs <= prev.litMs;
  record(`SIMON_LEVELS L${cfg.level}`, okGoal && litOk && cfg.litMs >= 340, `goal=${cfg.goalLength} lit=${cfg.litMs}`);
}
record('SIMON_START_LENGTH', SIMON_START_LENGTH === 3);
record('Subtitle Auswahl', GAMES.simon.subtitle === 'Felder nachtippen');

record(
  'Rahmen-Timing Formel (ohne letzte Pause)',
  simonInputReadyDelayMs(3, 650, 250) === 350 + 3 * (650 + 250) - 250 + 150
);

async function runViewport(name, viewport, touchMode = false) {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    ...devices['iPhone SE'],
    viewport,
    hasTouch: touchMode,
    isMobile: touchMode,
  });
  const page = await context.newPage();
  await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });

  async function setupSimon(overrides = {}) {
    await page.evaluate(
      ({ o }) => {
        const api = window.__skillcheck;
        api.startGame('simon', o.level ?? 1);
        api.state.startSignalActive = false;
        api.state.startSignalDone = true;
        const g = api.state.game;
        Object.assign(g, {
          currentLength: 3,
          achievedLengths: [],
          sequencesCompleted: 0,
          attemptsUsed: 0,
          phase: 'idle',
          inputIndex: 0,
          _levelStarted: false,
          ...o,
        });
        if (o.seed != null) {
          const cfg = g.cfg;
          g.seed = o.seed;
          g.fullSequence = api.buildSimonSequence(cfg.goalLength, o.seed);
        }
        api.cleanupSimon();
        api.render();
      },
      { o: overrides }
    );
  }

  async function beginPlayback() {
    await page.evaluate(() => {
      const g = window.__skillcheck.state.game;
      g._levelStarted = true;
      window.__skillcheck.simonBeginPlayback(g);
    });
  }

  async function waitTurn(ms = 10000) {
    await page.waitForFunction(
      () => document.getElementById('simon-frame')?.classList.contains('is-turn'),
      null,
      { timeout: ms }
    );
  }

  async function tapCell(index) {
    const cell = page.locator(`[data-simon-cell="${index}"]`);
    if (touchMode) await cell.tap({ force: true });
    else await cell.click({ force: true });
  }

  // Tipps während Wiedergabe ignorieren
  await setupSimon({ seed: 7, level: 1 });
  await beginPlayback();
  await page.waitForTimeout(80);
  await tapCell(0);
  const duringPlay = await page.evaluate(() => window.__skillcheck.state.game.inputIndex);
  record(`${name}: Wiedergabe ignoriert Tipps`, duringPlay === 0);

  // Richtige Folge → nächste Länge
  await setupSimon({ seed: 11, level: 1, cfg: { goalLength: 5, litMs: 400, gapMs: 100 } });
  await beginPlayback();
  await waitTurn();
  const hasTurn = await page.evaluate(() => document.getElementById('simon-frame')?.classList.contains('is-turn'));
  record(`${name}: is-turn im Eingabemodus`, hasTurn);

  // Rahmen ~150 ms nach Ende des letzten Felds (nicht nach extra gapMs)
  await setupSimon({ seed: 3, level: 1, cfg: { goalLength: 4, litMs: 80, gapMs: 400 } });
  const litMs = 80;
  const gapMs = 400;
  const expectedTurnMs = simonInputReadyDelayMs(3, litMs, gapMs);
  const buggyTurnMs = expectedTurnMs + gapMs;
  const turnMs = await page
    .evaluate(
      ({ litMs, gapMs }) => {
        const api = window.__skillcheck;
        const g = api.state.game;
        g.cfg = { ...g.cfg, litMs, gapMs };
        g._levelStarted = true;
        return new Promise((resolve, reject) => {
          const t0 = performance.now();
          api.simonBeginPlayback(g);
          const poll = () => {
            if (document.getElementById('simon-frame')?.classList.contains('is-turn')) {
              resolve(performance.now() - t0);
              return;
            }
            if (performance.now() - t0 > 12000) reject(new Error('timeout'));
            else requestAnimationFrame(poll);
          };
          requestAnimationFrame(poll);
        });
      },
      { litMs, gapMs }
    )
    .catch(() => -1);
  record(
    `${name}: Rahmen-Timing ohne letzte Pause`,
    turnMs > 0 && Math.abs(turnMs - expectedTurnMs) < 100 && Math.abs(turnMs - buggyTurnMs) > 200,
    `got=${Math.round(turnMs)} exp=${expectedTurnMs} buggy=${buggyTurnMs}`
  );

  const seq3 = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return g.fullSequence.slice(0, 3);
  });
  for (const c of seq3) await tapCell(c);
  await page.waitForTimeout(SIMON_AFTER_OK + 200);
  const afterOk = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { len: g?.currentLength, achieved: g?.achievedLengths };
  });
  record(
    `${name}: richtige Folge Länge +1`,
    afterOk.len === 4 && afterOk.achieved?.includes(3),
    JSON.stringify(afterOk)
  );

  // Erster Fehler
  await setupSimon({ seed: 13, level: 1, cfg: { goalLength: 5, litMs: 400, gapMs: 100 } });
  await beginPlayback();
  await waitTurn();
  const seq = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return g.fullSequence.slice(0, 3);
  });
  const wrong = (seq[0] + 1) % 9;
  await tapCell(wrong);
  await page.waitForTimeout(1300);
  const afterErr1 = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { attempts: g?.attemptsUsed, len: g?.currentLength, phase: g?.phase };
  });
  record(
    `${name}: erster Fehler`,
    afterErr1.attempts === 1 && afterErr1.len === 3 && afterErr1.phase === 'playback',
    JSON.stringify(afterErr1)
  );

  // Zweiter Fehler → nicht bestanden
  await setupSimon({ seed: 17, level: 1, attemptsUsed: 1, cfg: { goalLength: 5, litMs: 350, gapMs: 80 } });
  await beginPlayback();
  await waitTurn();
  const seq2 = await page.evaluate(() => window.__skillcheck.state.game.fullSequence.slice(0, 3));
  await tapCell((seq2[0] + 2) % 9);
  await page.waitForTimeout(1400);
  const failEnd = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
  }));
  record(`${name}: zweiter Fehler Ergebnis`, failEnd.route === 'ergebnis' && failEnd.passed === false);

  // Ziel erreicht
  await page.evaluate(() => {
    const api = window.__skillcheck;
    api.state.progress.simon = { passed: [], current: 2 };
    api.startGame('simon', 2);
    api.state.startSignalActive = false;
    const g = api.state.game;
    g.seed = 5;
    g.fullSequence = api.buildSimonSequence(g.cfg.goalLength, 5);
    g.currentLength = g.cfg.goalLength;
    g.achievedLengths = [3, 4];
    g.sequencesCompleted = 2;
    g.phase = 'input';
    g.inputIndex = 0;
    g._levelStarted = true;
    api.render();
    document.getElementById('simon-frame')?.classList.add('is-turn');
  });
  const finalSeq = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return g.fullSequence.slice(0, g.currentLength);
  });
  for (const c of finalSeq) await tapCell(c);
  await page.waitForTimeout(300);
  const win = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    cur: window.__skillcheck.state.progress.simon.current,
  }));
  record(`${name}: Ziel bestanden`, win.route === 'ergebnis' && win.passed && win.cur === 3, JSON.stringify(win));

  const badText = await page.evaluate(() => {
    const body = document.body.innerText;
    return ['Du bist dran', 'Zuschauen', 'Versuch'].some((t) => body.includes(t));
  });
  record(`${name}: keine verbotenen Texte`, !badText);

  const noStorage = await page.evaluate(() => {
    const t = document.body.innerText;
    return !document.querySelector('.storage-note') && !t.includes('gespeichert');
  });
  record(`${name}: kein Speicher-Hinweis Ergebnis`, noStorage);

  if (viewport.width <= 320) {
    await setupSimon({ level: 9, seed: 4 });
    const barLayout = await page.evaluate(() => {
      const row = document.querySelector('.simon-screen .game-progress-row');
      const bar = document.getElementById('simon-length-bar');
      const stats = document.querySelector('.simon-screen .game-stats--kette');
      const barRect = bar.getBoundingClientRect();
      const statsRect = stats.getBoundingClientRect();
      const labels = [...document.querySelectorAll('.kette-seg-label')].map((el) => el.textContent);
      return {
        clip: barRect.right > statsRect.left - 1,
        overflow: row.scrollWidth > row.clientWidth + 2,
        labels,
        statsVisible: statsRect.right <= window.innerWidth && statsRect.left > barRect.left,
      };
    });
    record(
      `${name}: Level-9-Leiste 320 px`,
      !barLayout.clip && !barLayout.overflow && barLayout.labels.at(-1) === '12' && barLayout.statsVisible,
      JSON.stringify(barLayout)
    );
  }

  if (touchMode) {
    await page.evaluate(() => {
      const api = window.__skillcheck;
      api.startGame('simon', 2);
      api.state.startSignalActive = false;
      const g = api.state.game;
      g.seed = 21;
      g.fullSequence = api.buildSimonSequence(g.cfg.goalLength, 21);
      g.cfg = { ...g.cfg, litMs: 280, gapMs: 60 };
      g.currentLength = 3;
      g.achievedLengths = [];
      g.sequencesCompleted = 0;
      g.attemptsUsed = 0;
      g._levelStarted = false;
      api.cleanupSimon();
      api.render();
      g._levelStarted = true;
      api.simonBeginPlayback(g);
    });

    const playRound = async (length, wrongOnceAt = -1) => {
      await waitTurn(12000);
      const seq = await page.evaluate((len) => {
        const g = window.__skillcheck.state.game;
        return g.fullSequence.slice(0, len);
      }, length);
      for (let i = 0; i < seq.length; i++) {
        if (i === wrongOnceAt) await tapCell((seq[i] + 1) % 9);
        else await tapCell(seq[i]);
        await page.waitForTimeout(280);
      }
      if (wrongOnceAt >= 0) await page.waitForTimeout(1500);
      else await page.waitForTimeout(SIMON_AFTER_OK + 400);
    };

    await playRound(3);
    await playRound(4, 0);
    await playRound(4);
    await playRound(5);

    const touchEnd = await page.evaluate(() => ({
      route: window.__skillcheck.state.route,
      passed: window.__skillcheck.state.result?.passed,
    }));
    const overflow = await page.evaluate(() => {
      const app = document.getElementById('app');
      return app.scrollHeight > window.innerHeight + 2;
    });
    record(`${name}: Level 2 Touch-Durchlauf`, touchEnd.route === 'ergebnis' && touchEnd.passed === true);
    record(`${name}: kein Overflow`, !overflow);
  }

  await browser.close();
}

await runViewport('desktop', { width: 390, height: 844 });
await runViewport('se320', { width: 320, height: 568 }, true);
await runViewport('iphone8', { width: 375, height: 667 }, true);
await runViewport('pixel', { width: 412, height: 915 }, true);

preview.kill();
const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error('\nFailed:', failed);
  process.exit(1);
}
console.log(`\nAll ${results.length} tests passed.`);