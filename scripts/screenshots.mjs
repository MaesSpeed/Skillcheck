import { chromium } from 'playwright';
import { spawn } from 'child_process';
import { mkdir } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = '/opt/cursor/artifacts/skillcheck-screenshots';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 375, height: 667 },
  deviceScaleFactor: 2,
});

const base = 'http://127.0.0.1:4173/Skillcheck/';

await mkdir(outDir, { recursive: true });

async function seedProgress() {
  await page.evaluate(() => {
    localStorage.setItem(
      'skillcheck-progress-v1',
      JSON.stringify({
        signal: { passed: [1, 2], current: 3 },
        grundrechnen: { passed: [1, 2, 3], current: 4 },
      })
    );
  });
}

await page.goto(base);
await page.screenshot({ path: path.join(outDir, '01-spielmodus.png') });

await seedProgress();
await page.goto(base);
await page.click('#card-allgemein');
await page.waitForSelector('[data-screen="auswahl"]');
await page.screenshot({ path: path.join(outDir, '02-auswahl.png') });

await page.evaluate(() => {
  const { state, render, startGame } = window.__skillcheck;
  state.modal = 'grundrechnen';
  render();
});
await page.waitForSelector('[data-testid="level-modal"]');
await page.screenshot({ path: path.join(outDir, '03-level-liste.png') });

await page.evaluate(() => {
  const { state, render, createGrundrechnenGame } = window.__skillcheck;
  state.modal = null;
  state.game = {
    type: 'grundrechnen',
    level: 4,
    cfg: { tasks: 9, minCorrect: 8, ops: ['+', '-', '×', '÷'], digits: 2 },
    correct: 4,
    wrong: 0,
    taskIndex: 4,
    input: '',
    feedback: null,
    showingWrong: false,
    currentTask: { text: '36 + 48', answer: 84, answerStr: '84' },
  };
  state.route = 'grundrechnen';
  render();
});
await page.waitForSelector('[data-screen="grundrechnen"]');
await page.screenshot({ path: path.join(outDir, '05-grundrechnen.png') });

await page.evaluate(() => {
  const { state, render, SIGNAL_LEVELS } = window.__skillcheck;
  state.game = {
    type: 'signal',
    level: 3,
    cfg: { rounds: 7 },
    round: 3,
    times: [310, 287, 301],
    falseStarts: 0,
    penalties: 0,
    phase: 'active',
    _roundMiss: [false, false, false],
    _started: true,
    _listenersBound: true,
  };
  state.route = 'signal';
  render();
});
await page.waitForSelector('[data-screen="signal"]');
await page.screenshot({ path: path.join(outDir, '04-signal.png') });

await page.evaluate(() => {
  const { state, navigate } = window.__skillcheck;
  state.game = null;
  state.result = {
    gameId: 'signal',
    level: 3,
    passed: true,
    avgMs: 294,
    hits: 7,
    falsch: 1,
    penalties: 1,
  };
  navigate('ergebnis');
});
await page.waitForSelector('[data-screen="ergebnis"]');
await page.screenshot({ path: path.join(outDir, '06-ergebnis.png') });

await browser.close();
preview.kill();
console.log('Screenshots:', outDir);