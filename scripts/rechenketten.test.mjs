import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { generateChain, validateChain } from '../src/games/chainGen.js';
import { RECHENKETTEN_LEVELS } from '../src/config/levels.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4173/Skillcheck/';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

// Generator: viele Zufallsläufe je Stufe
for (const cfg of RECHENKETTEN_LEVELS) {
  let fails = 0;
  for (let i = 0; i < 80; i++) {
    const len = 3 + (i % (cfg.goalLength - 2));
    const chain = generateChain(cfg, len);
    if (!validateChain(chain, cfg)) fails += 1;
  }
  record(`Generator Level ${cfg.level}`, fails === 0, fails ? `${fails} invalid` : '80 ok');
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

  async function tapDigit(d) {
    const btn = page.locator(`#numpad button[data-digit="${d}"]`);
    const box = await btn.boundingBox();
    if (!box) throw new Error(`digit ${d} missing`);
    await touch(box.x + box.width / 2, box.y + box.height / 2, 35);
  }

  await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });

  async function setupKette(overrides = {}) {
    await page.evaluate(
      ({ o }) => {
        const api = window.__skillcheck;
        const cfg = api.state.progress;
        api.startGame('rechenketten', 3);
        api.state.startSignalActive = false;
        api.state.startSignalDone = true;
        const g = api.state.game;
        Object.assign(g, {
          chainLength: 3,
          achievedLengths: [],
          correctCount: 0,
          attemptsUsed: 0,
          phase: 'input',
          stepIndex: 0,
          input: '',
          feedback: null,
          showingWrong: false,
          chain: {
            start: 8,
            steps: [
              { op: '-', operand: 3, displayOp: '−' },
              { op: '×', operand: 4, displayOp: '×' },
            ],
            answer: 20,
            answerStr: '20',
            display: [
              { kind: 'num', text: '8' },
              { kind: 'step', text: '− 3' },
              { kind: 'step', text: '× 4' },
            ],
            summary: '8 − 3 × 4 = 20',
          },
          _levelStarted: true,
          levelEndsAt: performance.now() + 60000,
          ...o,
        });
        if (g._stepTimeout) clearTimeout(g._stepTimeout);
        if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
        api.render();
      },
      { o: overrides }
    );
  }

  // Richtig -> Länge +1
  await setupKette({ chainLength: 3, cfg: { goalLength: 5 } });
  await tapDigit('2');
  await tapDigit('0');
  await page.waitForTimeout(700);
  const afterOk = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return {
      len: g?.chainLength,
      achieved: g?.achievedLengths,
      route: window.__skillcheck.state.route,
    };
  });
  record(
    `${name}: richtig Länge +1`,
    afterOk.route === 'rechenketten' && afterOk.len === 4 && afterOk.achieved?.includes(3),
    JSON.stringify(afterOk)
  );

  // Falsch -> Versuch weg, Länge bleibt
  await setupKette({ chainLength: 4, achievedLengths: [3] });
  await tapDigit('2');
  await tapDigit('6');
  await page.waitForTimeout(900);
  const afterBad = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { len: g?.chainLength, attempts: g?.attemptsUsed, achieved: g?.achievedLengths };
  });
  record(
    `${name}: falsch Versuch`,
    afterBad.len === 4 && afterBad.attempts === 1 && !afterBad.achieved?.includes(4),
    JSON.stringify(afterBad)
  );

  // 3 Fehler -> Fehlschlag
  await page.evaluate(() => {
    const api = window.__skillcheck;
    api.startGame('rechenketten', 1);
    api.state.startSignalActive = false;
    const g = api.state.game;
    g.phase = 'input';
    g.attemptsUsed = 2;
    g.chainLength = 3;
    g.chain = {
      answer: 10,
      answerStr: '10',
      summary: '1 + 2 + 3 = 10',
      display: [],
    };
    g.input = '99';
    g._levelStarted = true;
    g.levelEndsAt = performance.now() + 60000;
    api.render();
    api.checkKetteAnswer();
  });
  await page.waitForTimeout(900);
  const fail3 = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
  }));
  record(`${name}: 3. Fehler Fehlschlag`, fail3.route === 'ergebnis' && fail3.passed === false);

  // Ziel erreicht -> geschafft
  await page.evaluate(() => {
    const api = window.__skillcheck;
    api.startGame('rechenketten', 1);
    api.state.startSignalActive = false;
    api.state.progress = { signal: { passed: [], current: 1 }, grundrechnen: { passed: [], current: 1 }, rechenketten: { passed: [], current: 1 } };
    const g = api.state.game;
    g.phase = 'input';
    g.chainLength = g.cfg.goalLength;
    g.achievedLengths = [3];
    g.chain = {
      answer: 7,
      answerStr: '7',
      summary: '2 + 2 + 3 = 7',
      display: [],
    };
    g.input = '7';
    g._levelStarted = true;
    g.levelEndsAt = performance.now() + 60000;
    api.checkKetteAnswer();
  });
  await page.waitForTimeout(700);
  const win = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    cur: window.__skillcheck.state.progress.rechenketten.current,
  }));
  record(
    `${name}: Ziel geschafft`,
    win.route === 'ergebnis' && win.passed === true && win.cur === 2,
    JSON.stringify(win)
  );

  // Zweistellig ohne Doppelziffer (ein Tipp pro Ziffer)
  await setupKette();
  await tapDigit('2');
  const mid = await page.evaluate(() => window.__skillcheck.state.game.input);
  await tapDigit('0');
  const end = await page.evaluate(() => window.__skillcheck.state.game.input);
  record(`${name}: zweistellig 20`, mid === '2' && end === '20', `mid=${mid} end=${end}`);

  await browser.close();
}

await runViewport('375×667', { width: 375, height: 667 });
await runViewport('412×915', { width: 412, height: 915 });

// Bestehende paket11 Tests
const paket = spawn('node', ['scripts/paket11.test.mjs'], { cwd: root, stdio: 'inherit' });
const paketCode = await new Promise((resolve) => {
  paket.on('exit', (code) => resolve(code ?? 1));
});

record('paket11 Regression', paketCode === 0, `exit=${paketCode}`);

preview.kill();

const failed = results.filter((r) => !r.ok);
console.log('\nSummary:', `${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);