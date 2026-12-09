import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { GRUNDRECHNEN_LEVELS } from '../src/config/levels.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4175/Skillcheck/';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4175'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

for (const cfg of GRUNDRECHNEN_LEVELS) {
  record(
    `Level ${cfg.level} timeSec gesetzt`,
    typeof cfg.timeSec === 'number' && cfg.timeSec > 0,
    `${cfg.timeSec}s`
  );
}

async function runViewport(name, viewport) {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    ...devices['iPhone SE'],
    viewport,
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

  await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });

  async function setupGrundrechnen(overrides = {}) {
    await page.evaluate(
      ({ o }) => {
        const api = window.__skillcheck;
        api.startGame('grundrechnen', 1);
        api.state.startSignalActive = false;
        api.state.startSignalDone = true;
        const g = api.state.game;
        const cfg = { ...g.cfg, ...o.cfg };
        Object.assign(g, {
          correct: 0,
          wrong: 0,
          segments: [],
          taskIndex: 0,
          input: '',
          feedback: null,
          showingWrong: false,
          currentTask: { text: '3 + 2', answer: 5, answerStr: '5' },
          _levelStarted: true,
          _levelEnded: false,
          _timerLow: false,
          levelEndsAt: performance.now() + cfg.timeSec * 1000,
          levelStartedAt: performance.now(),
          timerPct: 100,
          timerSec: cfg.timeSec,
          timeLimitSec: cfg.timeSec,
          cfg,
          ...o,
        });
        if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
        if (g._taskTimeout) clearTimeout(g._taskTimeout);
        api.render();
      },
      { o: overrides }
    );
  }

  // Timer-Leiste vorhanden
  await setupGrundrechnen();
  const timer = await page.locator('#grundrechnen-timer-bar').count();
  const labelFs = await page.evaluate(() => {
    const el = document.querySelector('.timer-bar--grundrechnen .timer-bar__label');
    return el ? getComputedStyle(el).fontSize : '';
  });
  record(`${name}: Timer-Leiste`, timer === 1, `font=${labelFs}`);
  record(`${name}: Label 0.8rem`, labelFs === '12.8px' || labelFs === '0.8rem', labelFs);

  // Rote Leiste in den letzten 5 s (statisch)
  await setupGrundrechnen({ timerSec: 4, _timerLow: true });
  const low = await page.evaluate(() => {
    const bar = document.getElementById('grundrechnen-timer-bar');
    const fill = bar?.querySelector('.timer-bar__fill');
    const label = bar?.querySelector('.timer-bar__label');
    const fillStyle = fill ? getComputedStyle(fill) : null;
    const labelStyle = label ? getComputedStyle(label) : null;
    return {
      cls: bar?.classList.contains('timer-bar--low'),
      anim: fillStyle?.animationName,
      labelColor: labelStyle?.color,
      glow: fillStyle?.boxShadow,
    };
  });
  record(`${name}: Leiste rot ≤5s`, low.cls === true, JSON.stringify(low));
  record(`${name}: kein Fill-Animation`, low.anim === 'none' || !low.anim, low.anim);
  record(
    `${name}: Sekundenzahl rot ≤5s`,
    low.labelColor === 'rgb(255, 93, 108)',
    low.labelColor
  );

  // Zeitablauf: offene Aufgaben zählen als falsch
  await setupGrundrechnen({
    correct: 4,
    wrong: 0,
    taskIndex: 4,
    segments: ['ok', 'ok', 'ok', 'ok'],
    cfg: { tasks: 6, minCorrect: 5, timeSec: 24 },
  });
  await page.evaluate(() => window.__skillcheck.finishGrundrechnen({ timedOut: true }));
  const timed = await page.evaluate(() => window.__skillcheck.state.result);
  record(
    `${name}: Zeitablauf offen=falsch`,
    timed.wrong === 2 && timed.correct === 4 && timed.passed === false && timed.timedOut === true,
    JSON.stringify({ wrong: timed.wrong, passed: timed.passed })
  );
  await page.waitForTimeout(1900);
  const pillMix = await page.evaluate(() => {
    const pills = [...document.querySelectorAll('.result-zeit-pills .signal-pill')];
    return {
      neutral: document.querySelectorAll('.signal-pill--zeit-neutral').length,
      ok: document.querySelectorAll('.signal-pill--zeit-ok').length,
      penalty: document.querySelectorAll('.signal-pill--penalty').length,
      clocks: document.querySelectorAll('.zeit-pill-clock').length,
      sumOk: pills[0]?.classList.contains('signal-pill--zeit-ok'),
      avgNeutral: pills[1]?.classList.contains('signal-pill--zeit-neutral'),
    };
  });
  record(
    `${name}: Ergebnis Pillen bei Ablauf`,
    pillMix.neutral === 1 &&
      pillMix.ok === 1 &&
      pillMix.penalty === 0 &&
      pillMix.clocks === 2 &&
      pillMix.sumOk &&
      pillMix.avgNeutral,
    JSON.stringify(pillMix)
  );

  // Mindestzahl trotzdem geschafft bei Zeitablauf
  await setupGrundrechnen({
    correct: 5,
    wrong: 0,
    taskIndex: 5,
    segments: Array(5).fill('ok'),
    cfg: { tasks: 6, minCorrect: 5, timeSec: 24 },
  });
  await page.evaluate(() => window.__skillcheck.finishGrundrechnen({ timedOut: true }));
  const timedPass = await page.evaluate(() => window.__skillcheck.state.result?.passed);
  record(`${name}: Zeitablauf Mindestzahl`, timedPass === true, `passed=${timedPass}`);

  // Letzte Aufgabe knapp vor Ablauf: Timer stoppt, kein timedOut
  await setupGrundrechnen({
    taskIndex: 5,
    correct: 5,
    segments: Array(5).fill('ok'),
    cfg: { tasks: 6, minCorrect: 5, timeSec: 24 },
    levelStartedAt: performance.now() - (24 * 1000 - 750),
    levelEndsAt: performance.now() + 750,
  });
  await page.evaluate(() => {
    const api = window.__skillcheck;
    const g = api.state.game;
    g.taskIndex = 5;
    g.correct = 5;
    g._levelEnded = false;
    g._timerFrozen = false;
    g.levelStartedAt = performance.now() - (24 * 1000 - 750);
    g.levelEndsAt = performance.now() + 750;
    g.input = '5';
    api.checkGrundrechnenAnswer();
  });
  await page.waitForTimeout(700);
  const lastBeat = await page.evaluate(() => window.__skillcheck.state.result);
  record(
    `${name}: letzte Aufgabe vor Ablauf`,
    lastBeat?.timedOut === false && lastBeat?.timeUsedSec === 24 && lastBeat?.correct === 6,
    JSON.stringify({ timedOut: lastBeat?.timedOut, used: lastBeat?.timeUsedSec, correct: lastBeat?.correct })
  );

  // Zeitablauf-Overlay kurz sichtbar
  await setupGrundrechnen({
    correct: 2,
    wrong: 0,
    taskIndex: 2,
    cfg: { tasks: 6, minCorrect: 5, timeSec: 24 },
  });
  await page.evaluate(() => window.__skillcheck.finishGrundrechnen({ timedOut: true }));
  const overlayNow = await page.locator('[data-testid="gr-zeit-overlay"]').count();
  const routeNow = await page.evaluate(() => window.__skillcheck.state.route);
  const hintLines = await page.evaluate(() => document.querySelectorAll('.gr-zeit-overlay__hint').length);
  record(`${name}: Overlay bei Ablauf`, overlayNow === 1 && routeNow === 'grundrechnen', `ov=${overlayNow}`);
  record(`${name}: Overlay-Hinweise`, hintLines === 2, `hints=${hintLines}`);
  await page.waitForTimeout(1900);
  const afterOverlay = await page.evaluate(() => window.__skillcheck.state.route);
  record(`${name}: Overlay → Ergebnis`, afterOverlay === 'ergebnis');

  const ceil = await page.evaluate(() => window.__skillcheck.ceilUsedSecFromMs(23250, 24));
  record(`${name}: Rundung ceil`, ceil === 24, `ceil=${ceil}`);

  if (viewport.width <= 320) {
    await page.evaluate(() => {
      const api = window.__skillcheck;
      const result = {
        gameId: 'grundrechnen',
        level: 9,
        passed: false,
        correct: 5,
        wrong: 7,
        timedOut: true,
        timeUsedSec: 72,
        timeLimitSec: 72,
        avgSecPerTask: 6,
      };
      api.state.result = result;
      api.navigate('ergebnis', { result });
    });
    const pillLayout = await page.evaluate(() => {
      const pills = [...document.querySelectorAll('.result-zeit-pills .signal-pill')];
      return pills.map((p) => ({
        nowrap: getComputedStyle(p).whiteSpace === 'nowrap',
        oneLine: p.scrollHeight <= p.clientHeight + 2,
        text: p.textContent.replace(/\s+/g, ' ').trim(),
      }));
    });
    record(
      `${name}: Pillen einzeilig L9 Ablauf`,
      pillLayout.length === 2 &&
        pillLayout.every((p) => p.nowrap && p.oneLine) &&
        pillLayout[0].text.includes('72') &&
        pillLayout[1].text.includes('pro Aufgabe'),
      JSON.stringify(pillLayout)
    );
  }

  // setTimeout nach Level-Ende wirkt nicht
  await setupGrundrechnen();
  await page.evaluate(() => {
    const api = window.__skillcheck;
    const g = api.state.game;
    g.input = '5';
    api.checkGrundrechnenAnswer();
    api.finishGrundrechnen();
  });
  await page.waitForTimeout(900);
  const afterEarly = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    correct: window.__skillcheck.state.result?.correct,
    game: window.__skillcheck.state.game,
  }));
  record(
    `${name}: kein Weiter nach Ende`,
    afterEarly.route === 'ergebnis' && afterEarly.correct === 1 && afterEarly.game === null,
    JSON.stringify(afterEarly)
  );

  // Level-Liste zeigt Aufgaben · Zeit
  await page.evaluate(() => {
    window.__skillcheck.navigate('auswahl');
    window.__skillcheck.state.modal = 'grundrechnen';
    window.__skillcheck.render();
  });
  const meta = await page.locator('.level-info__meta').first().textContent();
  record(`${name}: Level-Meta`, meta?.includes('Aufgaben') && meta?.includes('24 s'), meta);

  // Layout 320px
  if (viewport.width <= 375) {
    await setupGrundrechnen();
    const layout = await page.evaluate(() => {
      const bar = document.getElementById('grundrechnen-timer-bar');
      const screen = document.querySelector('.grundrechnen-screen');
      const br = bar?.getBoundingClientRect();
      const sr = screen?.getBoundingClientRect();
      return {
        barOk: br ? br.right <= window.innerWidth + 1 && br.left >= -1 : false,
        noHScroll: document.documentElement.scrollWidth <= window.innerWidth + 2,
        screenOk: sr ? sr.right <= window.innerWidth + 1 : false,
      };
    });
    record(`${name}: kein Overflow`, layout.barOk && layout.noHScroll && layout.screenOk, JSON.stringify(layout));
  }

  await browser.close();
}

await runViewport('375×667', { width: 375, height: 667 });
await runViewport('320×568', { width: 320, height: 568 });

const failed = results.filter((r) => !r.ok);
console.log('\nSummary:', `${results.length - failed.length}/${results.length} passed`);
preview.kill();
process.exit(failed.length ? 1 : 0);