import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4173/Skillcheck/';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  cwd: root,
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const page = await browser.newPage({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 812 },
  hasTouch: true,
  isMobile: true,
});

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });
await page.click('#card-rangliste');
await page.waitForSelector('[data-screen="rangliste"]');
record('Rangliste Karte öffnet Übersicht', true);

const rechenSoon = await page.locator('.rangliste-card--soon').count();
record('Rechenketten ist Bald', rechenSoon === 1);

await page.click('[data-endlos-game="simon"]');
await page.waitForSelector('[data-screen="simon-endlos"]');
record('Simon Endlos startet', true);

await page.locator('#close-game').tap();
await page.waitForTimeout(80);
const screenAfterClose = await page.evaluate(() => {
  return document.querySelector('.screen')?.dataset.screen ?? '';
});
const routeAfterClose = await page.evaluate(() => window.__skillcheck.state.route);
record(
  'Touch × bleibt auf Rangliste',
  screenAfterClose === 'rangliste' && routeAfterClose === 'rangliste',
  `${screenAfterClose} / ${routeAfterClose}`
);

await page.click('[data-endlos-game="simon"]');
await page.waitForSelector('[data-screen="simon-endlos"]');

const header = await page.locator('.endlos-highscore').textContent();
record('Highscore-Zeile', /^Highscore: \d+$/.test(header?.trim() ?? ''), header);

await page.evaluate(() => {
  const api = window.__skillcheck;
  const g = api.state.game;
  g.fullSequence = [0, 1, 2, 0, 1, 2, 0, 1, 2];
  g.currentLength = 3;
  g.completedScore = 0;
  g.heartsLost = 0;
  g.phase = 'input';
  g.inputIndex = 0;
  api.cleanupSimon();
  document.getElementById('simon-frame')?.classList.add('is-turn');
});

await page.locator('[data-simon-cell="0"]').tap();
await page.locator('[data-simon-cell="1"]').tap();
await page.locator('[data-simon-cell="2"]').tap();
await page.waitForTimeout(200);
const scoreAfter3 = await page.evaluate(() => window.__skillcheck.state.game?.completedScore);
record('Nach Folge 3: Score 3', scoreAfter3 === 3, String(scoreAfter3));

await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  if (!g) return;
  g.phase = 'input';
  g.inputIndex = 0;
  document.getElementById('simon-frame')?.classList.add('is-turn');
});
await page.evaluate(() => window.__skillcheck.onSimonEndlessCellTap(8));
await page.waitForTimeout(1300);
const hearts1 = await page.evaluate(() => window.__skillcheck.state.game?.heartsLost);
record('Erster Fehler: ein Herz weg', hearts1 === 1, String(hearts1));

await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  g.phase = 'input';
  g.inputIndex = 0;
});
await page.evaluate(() => window.__skillcheck.onSimonEndlessCellTap(8));
await page.waitForTimeout(1500);
const routeEnd = await page.evaluate(() => window.__skillcheck.state.route);
record('Zweiter Fehler: Ergebnis', routeEnd === 'ergebnis', routeEnd);

await page.evaluate(() => {
  localStorage.setItem(
    'skillcheck-highscores-v1',
    JSON.stringify({ simon: [{ score: 5, at: 1 }], rechenketten: [] })
  );
});
await page.reload({ waitUntil: 'networkidle' });
const persisted = await page.evaluate(() => localStorage.getItem('skillcheck-highscores-v1'));
record('Highscores persistieren nach Reload', !!persisted?.includes('"score":5'));

preview.kill();
await browser.close();

const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error('Failed:', failed);
  process.exit(1);
}
console.log(`All ${results.length} endlos smoke checks passed.`);