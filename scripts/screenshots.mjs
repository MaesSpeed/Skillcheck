import { chromium } from 'playwright';
import { spawn } from 'child_process';
import { mkdir } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = '/opt/cursor/artifacts/skillcheck-screenshots-v2';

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

const still = 'http://127.0.0.1:4173/Skillcheck/?screenshot=1';
const live = 'http://127.0.0.1:4173/Skillcheck/';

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

async function settle(ms = 420) {
  await page.waitForTimeout(ms);
}

await page.goto(still, { waitUntil: 'networkidle' });
await settle(80);
await page.screenshot({ path: path.join(outDir, '01-spielmodus.png') });

await seedProgress();
await page.goto(still, { waitUntil: 'networkidle' });
await page.click('#card-allgemein');
await page.waitForSelector('[data-screen="auswahl"]');
await settle(100);
await page.screenshot({ path: path.join(outDir, '02-auswahl.png') });

await page.click('[data-level-chip="grundrechnen"]');
await page.waitForSelector('[data-testid="level-modal"]');
await settle(450);
await page.screenshot({ path: path.join(outDir, '03-level-liste.png') });

await page.evaluate(() => {
  const api = window.__skillcheck;
  if (!api) return;
  api.state.modal = null;
  api.state.game = {
    type: 'signal',
    level: 3,
    cfg: { rounds: 7, pauseMin: 800, pauseMax: 2000, maxFalse: 1, maxAvgMs: 550 },
    round: 3,
    times: [310, 287, 301],
    falseStarts: 0,
    penalties: 0,
    phase: 'active',
    timerPct: 62,
    _roundMiss: [false, false, false],
    _started: true,
    _listenersBound: true,
  };
  api.state.route = 'signal';
  api.render();
});
await page.waitForSelector('[data-screen="signal"]');
await settle(120);
await page.screenshot({ path: path.join(outDir, '04-signal.png') });

await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = {
    type: 'grundrechnen',
    level: 4,
    cfg: { tasks: 9, minCorrect: 8, ops: ['+', '-', '×', '÷'], digits: 2 },
    correct: 4,
    wrong: 0,
    taskIndex: 4,
    input: '7',
    feedback: null,
    showingWrong: false,
    currentTask: { text: '36 + 48', answer: 84, answerStr: '84' },
  };
  api.state.route = 'grundrechnen';
  api.render();
});
await page.waitForSelector('[data-screen="grundrechnen"]');
await settle(100);
await page.screenshot({ path: path.join(outDir, '05-grundrechnen.png') });

await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game.showingWrong = true;
  api.state.game.feedback = 'bad';
  api.state.game.input = '72';
  api.state.game._lastWrongLine = '36 + 48 = 84 ✗';
  api.render();
});
await settle(100);
await page.screenshot({ path: path.join(outDir, '06-grundrechnen-falsch.png') });

await page.goto(live, { waitUntil: 'networkidle' });
await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.game = null;
  api.state.result = {
    gameId: 'signal',
    level: 3,
    passed: true,
    avgMs: 294,
    hits: 7,
    falsch: 1,
    penalties: 1,
  };
  api.navigate('ergebnis');
});
await page.waitForSelector('[data-screen="ergebnis"]');
await settle(1400);
await page.screenshot({ path: path.join(outDir, '07-ergebnis-geschafft.png') });

await page.evaluate(() => {
  const api = window.__skillcheck;
  api.state.result = {
    gameId: 'grundrechnen',
    level: 4,
    passed: false,
    correct: 8,
    wrong: 1,
  };
  api.navigate('ergebnis');
});
await page.waitForSelector('[data-screen="ergebnis"]');
await settle(1400);
await page.screenshot({ path: path.join(outDir, '08-ergebnis-nicht-geschafft.png') });

await browser.close();
preview.kill();
console.log('Screenshots:', outDir);