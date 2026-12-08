import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import { mkdir } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = '/opt/cursor/artifacts/skillcheck-levelziel-l5';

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

async function shot(name, setup) {
  await page.evaluate(setup);
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(outDir, name) });
}

await shot('grundrechnen-l5.png', () => {
  const api = window.__skillcheck;
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.state.game = {
    type: 'grundrechnen',
    level: 5,
    cfg: { tasks: 9, minCorrect: 8, ops: ['+', '-', '×', '÷'], digits: 2 },
    correct: 4,
    wrong: 1,
    segments: ['ok', 'ok', 'bad', 'ok', 'ok'],
    taskIndex: 5,
    input: '',
    feedback: null,
    showingWrong: false,
    currentTask: { text: '52 + 96', answerStr: '148' },
  };
  api.state.route = 'grundrechnen';
  api.render();
});

await shot('signal-l5.png', () => {
  const api = window.__skillcheck;
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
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
    times: [397, 397, 397, 397],
    falseStarts: 0,
    segments: ['ok', 'ok', 'ok', 'ok'],
    lastMs: 397,
    fingerDown: false,
    showPenaltyPill: false,
    ripple: false,
    timerPct: 72,
    timerSec: 22,
    windowEndsAt: performance.now() + 22000,
    overtimeUntil: 0,
  };
  api.state.route = 'signal';
  api.render();
});

await shot('trinkgeld-l5.png', () => {
  const api = window.__skillcheck;
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.state.game = {
    type: 'trinkgeld',
    level: 5,
    cfg: { minCorrect: 9, billMin: 10, billMax: 16.99 },
    correct: 6,
    wrong: 1,
    segments: ['ok', 'ok', 'ok', 'bad', 'ok', 'ok', 'ok'],
    task: {
      billLabel: '12,40 €',
      correctEuro: 14,
      options: [13, 14, 15, 16],
    },
    feedback: null,
    showingWrong: false,
    selectedEuro: null,
    timerPct: 55,
    timerSec: 25,
  };
  api.state.route = 'trinkgeld';
  api.render();
});

await shot('signalwahl-l5.png', () => {
  const api = window.__skillcheck;
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.state.game = {
    type: 'signalwahl',
    level: 5,
    cfg: {
      windowSec: 30,
      pauseMin: 1200,
      pauseMax: 2400,
      reactionMs: 1500,
      distractMs: 750,
      distractShare: 0.32,
      minHits: 7,
      maxAvgMs: 510,
      penaltyMs: 700,
      feedbackHitMs: 600,
      feedbackErrMs: 750,
    },
    phase: 'wait',
    times: [420, 440, 430, 410],
    falseStarts: 0,
    segments: ['ok', 'ok', 'ok', 'ok'],
    lastMs: 410,
    hintVisible: false,
    hintFade: true,
    showPenaltyPill: false,
    ripple: false,
    timerPct: 80,
    timerSec: 24,
    windowEndsAt: performance.now() + 24000,
    overtimeUntil: 0,
  };
  api.state.route = 'signalwahl';
  api.render();
});

await shot('rechenketten-l5.png', () => {
  const api = window.__skillcheck;
  api.state.startSignalDone = true;
  api.state.startSignalActive = false;
  api.state.game = {
    type: 'rechenketten',
    level: 5,
    cfg: {
      goalLength: 6,
      ops: ['+', '-', '×'],
      startMin: 2,
      startMax: 12,
      stepMin: 1,
      stepMax: 14,
      mulMin: 2,
      mulMax: 5,
      maxIntermediate: 48,
    },
    chainLength: 5,
    achievedLengths: [3, 4],
    correctCount: 2,
    attempts: [{ ok: true }, { ok: false }],
    input: '7',
    feedback: null,
    showingWrong: false,
    chain: [3, 5, 8, 13, 21],
    currentOp: '+',
    currentValue: 7,
  };
  api.state.route = 'rechenketten';
  api.render();
});

console.log('Screenshots:', outDir);
await browser.close();
preview.kill();