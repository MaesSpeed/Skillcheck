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
  const low = await page.evaluate(() => ({
    cls: document.getElementById('grundrechnen-timer-bar')?.classList.contains('timer-bar--low'),
    anim: getComputedStyle(document.querySelector('#grundrechnen-timer-bar .timer-bar__fill')).animationName,
  }));
  record(`${name}: Leiste rot ≤5s`, low.cls === true, JSON.stringify(low));
  record(`${name}: kein Fill-Animation`, low.anim === 'none' || !low.anim, low.anim);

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
  const penaltyPills = await page.locator('.signal-pill--penalty').count();
  record(`${name}: Ergebnis rot bei Ablauf`, penaltyPills === 2, `pills=${penaltyPills}`);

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