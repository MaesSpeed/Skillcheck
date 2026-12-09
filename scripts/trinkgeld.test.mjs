import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  generateTrinkgeldTask,
  validateTrinkgeldTask,
  buildTask,
  isValidTip,
} from '../src/games/trinkgeldGen.js';
import { TRINKGELD_LEVELS } from '../src/config/levels.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4174/Skillcheck/';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4174'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

// NOTES-Beispiele (Cent, richtige Zahlung, alle drei Optionen)
const NOTES_CASES = [
  [460, 5, [5, 6, 7]],
  [640, 7, [8, 7, 9]],
  [830, 9, [10, 11, 9]],
  [1090, 12, [11, 12, 13]],
  [1270, 14, [13, 14, 15]],
  [1470, 16, [17, 15, 16]],
  [1620, 18, [18, 17, 19]],
  [1830, 20, [19, 20, 21]],
  [1990, 22, [23, 21, 22]],
  [2280, 25, [24, 25, 26]],
];

for (const [bill, correct, opts] of NOTES_CASES) {
  const wrong = opts.filter((o) => o !== correct).slice(0, 2);
  const task = buildTask(bill, correct, wrong);
  const valid = validateTrinkgeldTask(task) && task.options.every((o) => o === correct || !isValidTip(bill, o));
  record(`NOTES ${bill / 100} → ${correct}`, valid, task.options.join('/'));
}

for (const cfg of TRINKGELD_LEVELS) {
  let fails = 0;
  for (let i = 0; i < 120; i++) {
    const task = generateTrinkgeldTask(cfg);
    if (!validateTrinkgeldTask(task)) fails += 1;
  }
  record(`Generator Level ${cfg.level}`, fails === 0, fails ? `${fails} invalid` : '120 ok');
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

  async function setupTrinkgeld(overrides = {}) {
    await page.evaluate(
      ({ o }) => {
        const api = window.__skillcheck;
        api.startGame('trinkgeld', 1);
        api.state.startSignalActive = false;
        api.state.startSignalDone = true;
        const g = api.state.game;
        Object.assign(g, {
          correct: 0,
          wrong: 0,
          segments: [],
          feedback: null,
          showingWrong: false,
          selectedEuro: null,
          _lastFeedback: '',
          _feedbackBusy: false,
          task: {
            billCents: 460,
            billLabel: '4,60 €',
            options: [5, 6, 7],
            correctEuro: 5,
            correctIndex: 0,
          },
          _levelStarted: true,
          levelEndsAt: performance.now() + 60000,
          timerPct: 100,
          timerSec: 45,
          ...o,
        });
        if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
        if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
        api.render();
      },
      { o: overrides }
    );
  }

  // Richtige Wahl
  await setupTrinkgeld();
  const cap5 = page.locator('[data-pay-euro="5"]');
  const box5 = await cap5.boundingBox();
  await touch(box5.x + box5.width / 2, box5.y + box5.height / 2, 35);
  await page.waitForTimeout(600);
  const afterOk = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { correct: g?.correct, seg: g?.segments, route: window.__skillcheck.state.route };
  });
  record(
    `${name}: richtig zählt`,
    afterOk.route === 'trinkgeld' && afterOk.correct === 1 && afterOk.seg?.includes('ok'),
    JSON.stringify(afterOk)
  );

  // Falsche Wahl markiert richtige Kapsel
  await setupTrinkgeld({ _feedbackBusy: false });
  const cap6 = page.locator('[data-pay-euro="6"]');
  const box6 = await cap6.boundingBox();
  await touch(box6.x + box6.width / 2, box6.y + box6.height / 2, 35);
  await page.waitForTimeout(120);
  const reveal = await page.locator('.trinkgeld-capsule--reveal').count();
  const bad = await page.locator('.trinkgeld-capsule--bad').count();
  record(`${name}: falsch zeigt Lösung`, reveal === 1 && bad === 1, `reveal=${reveal} bad=${bad}`);

  // Zeit abgelaufen → Ergebnis
  await setupTrinkgeld({ correct: 6, cfg: { minCorrect: 6 } });
  await page.evaluate(() => window.__skillcheck.finishTrinkgeld());
  await page.waitForTimeout(200);
  const timed = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
  }));
  record(`${name}: Zeit-Ende geschafft`, timed.route === 'ergebnis' && timed.passed === true);

  const storageGone = await page.evaluate(() => {
    const note = document.querySelector('.storage-note');
    const text = document.body.innerText;
    return !note && !text.includes('gespeichert');
  });
  record(`${name}: kein Speicher-Hinweis`, storageGone);

  // Kapseln untereinander, Touch-Ziele, kein Overflow
  await setupTrinkgeld();
  const layout = await page.evaluate(() => {
    const screen = document.querySelector('.trinkgeld-screen');
    const caps = [...document.querySelectorAll('.trinkgeld-capsule')];
    const rects = caps.map((c) => c.getBoundingClientRect());
    const stacked =
      rects.length === 3 &&
      rects[0].top < rects[1].top &&
      rects[1].top < rects[2].top &&
      rects.every((r) => r.height >= 44);
    const overflow = screen
      ? screen.scrollHeight > screen.clientHeight + 2 || screen.getBoundingClientRect().bottom > window.innerHeight + 1
      : true;
    const fullWidth = rects.every((r) => r.width >= window.innerWidth * 0.78);
    return { stacked, overflow, fullWidth, heights: rects.map((r) => Math.round(r.height)) };
  });
  record(
    `${name}: Kapseln Layout 375`,
    layout.stacked && !layout.overflow && layout.fullWidth,
    JSON.stringify(layout)
  );

  // Auswahl zeigt Trinkgeld frei
  await page.evaluate(() => {
    window.__skillcheck.navigate('auswahl');
    window.__skillcheck.render();
  });
  const row = await page.locator('[data-testid="row-trinkgeld"]').count();
  record(`${name}: Auswahl freigeschaltet`, row === 1, `rows=${row}`);

  await browser.close();
}

await runViewport('375×667', { width: 375, height: 667 });
await runViewport('412×915', { width: 412, height: 915 });

const rechenketten = spawn('node', ['scripts/rechenketten.test.mjs'], { cwd: root, stdio: 'inherit' });
const regCode = await new Promise((resolve) => {
  rechenketten.on('exit', (code) => resolve(code ?? 1));
});

record('Spiele-Regression (rechenketten+paket11)', regCode === 0, `exit=${regCode}`);

preview.kill();

const failed = results.filter((r) => !r.ok);
console.log('\nSummary:', `${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);