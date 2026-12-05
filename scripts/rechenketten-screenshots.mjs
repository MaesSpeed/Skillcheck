import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4173/Skillcheck/';
const outDir = path.join(root, 'artifacts', 'rechenketten');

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

async function setKette(partial) {
  await page.evaluate((o) => {
    const api = window.__skillcheck;
    api.startGame('rechenketten', 3);
    api.state.startSignalActive = false;
    api.state.startSignalDone = true;
    const g = api.state.game;
    Object.assign(g, {
      chainLength: 3,
      achievedLengths: [],
      correctCount: 0,
      attemptsUsed: 0,
      phase: 'steps',
      stepIndex: 1,
      stepPct: 62,
      chain: {
        display: [
          { kind: 'num', text: '8' },
          { kind: 'step', text: '− 3' },
          { kind: 'step', text: '× 4' },
        ],
        answerStr: '20',
        summary: '8 − 3 × 4 = 20',
      },
      _levelStarted: true,
      levelEndsAt: performance.now() + 45000,
      timerPct: 72,
      timerSec: 32,
      ...o,
    });
    api.render();
  }, partial);
}

await setKette({ phase: 'steps', stepIndex: 0, stepPct: 55 });
await page.screenshot({ path: path.join(outDir, '01-schritt.png') });

await setKette({
  phase: 'input',
  input: '20',
  feedback: 'ok',
  correctCount: 1,
  achievedLengths: [3],
  _feedbackSummary: '8 − 3 × 4 = 20',
});
await page.screenshot({ path: path.join(outDir, '02-eingabe-richtig.png') });

await setKette({
  phase: 'feedback',
  chainLength: 4,
  input: '26',
  feedback: 'bad',
  showingWrong: true,
  attemptsUsed: 1,
  achievedLengths: [3],
  correctCount: 1,
  _feedbackSummary: '7 + 5 × 3 − 8 = 28',
  chain: {
    answerStr: '28',
    summary: '7 + 5 × 3 − 8 = 28',
    display: [],
  },
});
await page.screenshot({ path: path.join(outDir, '03-falsch-versuch.png') });

await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = null;
  api.state.result = {
    gameId: 'rechenketten',
    level: 3,
    passed: true,
    longest: 5,
    goal: 5,
    correctCount: 3,
    attemptsUsed: 1,
  };
  api.state.route = 'ergebnis';
  api.render();
});
await page.screenshot({ path: path.join(outDir, '04-ergebnis.png') });

await browser.close();
preview.kill();
console.log('Screenshots:', outDir);