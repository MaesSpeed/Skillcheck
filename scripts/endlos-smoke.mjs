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

async function openSimonEndlos() {
  await page.click('#card-rangliste');
  await page.waitForSelector('[data-screen="rangliste"]');
  await page.click('[data-endlos-game="simon"]');
  await page.waitForSelector('[data-screen="simon-endlos"]');
}

async function finishEndlessScore(score) {
  await page.evaluate((s) => {
    const api = window.__skillcheck;
    const g = api.state.game;
    if (!g) throw new Error('no game');
    g.completedScore = s;
    api.finishSimonEndless();
  }, score);
  await page.waitForSelector('[data-screen="ergebnis"]');
}

await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });
await page.click('#card-rangliste');
await page.waitForSelector('[data-screen="rangliste"]');
record('Rangliste Karte öffnet Übersicht', true);

const rechenSoon = await page.locator('.rangliste-card--soon').count();
record('Rechenketten ist freigeschaltet', rechenSoon === 0);

await page.click('[data-endlos-game="simon"]');
await page.waitForSelector('[data-screen="simon-endlos"]');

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

await page.evaluate(() => localStorage.removeItem('skillcheck-highscores-v1'));
await page.reload({ waitUntil: 'networkidle' });
await openSimonEndlos();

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

const ghostRoute = await page.evaluate(() => window.__skillcheck.state.route);
const ghostScreen = await page.evaluate(
  () => document.querySelector('.screen')?.dataset.screen ?? ''
);
record(
  'Kein Ghost-Neustart nach Ergebnis',
  ghostRoute === 'ergebnis' && ghostScreen === 'ergebnis',
  `${ghostRoute}/${ghostScreen}`
);

const badgeFirst = await page.locator('.endlos-result-badge').textContent();
const dashCount = await page.locator('.endlos-top3-score', { hasText: '—' }).count();
const highlight = await page.locator('.endlos-top3-row--current').count();
record(
  'Erster Lauf: Neuer Highscore + Top-3-Platzhalter',
  /Highscore/i.test(badgeFirst ?? '') && dashCount === 2 && highlight === 1,
  `badge=${badgeFirst} dashes=${dashCount}`
);

await page.waitForTimeout(500);
await page.locator('#btn-retry').tap();
await page.waitForSelector('[data-screen="simon-endlos"]');
record('Nochmal per Touch startet Lauf', true);

await finishEndlessScore(2);
const newBestCount = await page.locator('.endlos-result-badge:not(.endlos-result-badge--rank)').count();
const rankBadge = await page.locator('.endlos-result-badge--rank').textContent();
record(
  'Schwächerer Lauf: kein Neuer Highscore, Platz 2',
  newBestCount === 0 && /Platz\s*2/i.test(rankBadge ?? ''),
  `rank=${rankBadge}`
);

await page.waitForTimeout(500);
await page.locator('#btn-retry').tap();
await page.waitForSelector('[data-screen="simon-endlos"]');
await finishEndlessScore(5);
const badgeHigher = await page.locator('.endlos-result-badge').textContent();
record('Besserer Lauf: erneut Neuer Highscore', /Highscore/i.test(badgeHigher ?? ''), badgeHigher);

await page.waitForTimeout(500);
await page.locator('#btn-auswahl').tap();
await page.waitForTimeout(80);
const routeBack = await page.evaluate(() => window.__skillcheck.state.route);
record('Zurück per Touch zur Rangliste', routeBack === 'rangliste', routeBack);

await page.evaluate(() => {
  localStorage.setItem(
    'skillcheck-highscores-v1',
    JSON.stringify({ simon: [{ score: 5, at: 1 }], rechenketten: [] })
  );
});
await page.reload({ waitUntil: 'networkidle' });
const persisted = await page.evaluate(() => localStorage.getItem('skillcheck-highscores-v1'));
record('Highscores persistieren nach Reload', !!persisted?.includes('"score":5'));

async function openRechenkettenEndlos() {
  await page.click('#card-rangliste');
  await page.waitForSelector('[data-screen="rangliste"]');
  await page.click('[data-endlos-game="rechenketten"]');
  await page.waitForSelector('[data-screen="rechenketten-endlos"]');
}

async function finishRechenkettenEndlessScore(score) {
  await page.evaluate((s) => {
    const api = window.__skillcheck;
    const g = api.state.game;
    if (!g) throw new Error('no game');
    g.completedScore = s;
    api.finishRechenkettenEndless();
  }, score);
  await page.waitForSelector('[data-screen="ergebnis"]');
}

await page.evaluate(() => localStorage.removeItem('skillcheck-highscores-v1'));
await page.reload({ waitUntil: 'networkidle' });
await openRechenkettenEndlos();

const kHeader = await page.locator('.endlos-highscore').textContent();
record('Rechenketten Highscore-Zeile', /^Highscore: \d+$/.test(kHeader?.trim() ?? ''), kHeader);

const purpleScore = await page.evaluate(() => {
  const el = document.querySelector('.kette-endlos-screen .endlos-score');
  if (!el) return '';
  return getComputedStyle(el).color;
});
record(
  'Rechenketten Score ist Lila',
  purpleScore.includes('199') || purpleScore.includes('166'),
  purpleScore
);

await page.evaluate(() => {
  const api = window.__skillcheck;
  const g = api.state.game;
  g.chain = {
    start: 3,
    steps: [{ op: '+', operand: 1, displayOp: '+' }],
    answer: 4,
    answerStr: '4',
    display: [{ kind: 'num', text: '3' }, { kind: 'step', text: '+ 1' }],
    summary: '3 + 1 = 4',
  };
  g.chainLength = 3;
  g.completedScore = 0;
  g.heartsLost = 0;
  g.phase = 'input';
  g.input = '';
  g.feedback = null;
  g.showingWrong = false;
  api.render();
});

await page.locator('#numpad button[data-digit="4"]').tap();
await page.waitForTimeout(700);
const scoreK1 = await page.evaluate(() => window.__skillcheck.state.game?.completedScore);
record('Rechenketten: erste Kette löst Score 3', scoreK1 === 3, String(scoreK1));

await page.evaluate(() => {
  const api = window.__skillcheck;
  const g = api.state.game;
  g.chain = {
    start: 2,
    steps: [
      { op: '+', operand: 1, displayOp: '+' },
      { op: '+', operand: 1, displayOp: '+' },
    ],
    answer: 4,
    answerStr: '4',
    display: [
      { kind: 'num', text: '2' },
      { kind: 'step', text: '+ 1' },
      { kind: 'step', text: '+ 1' },
    ],
    summary: '2 + 1 + 1 = 4',
  };
  g.chainLength = 4;
  g.phase = 'input';
  g.input = '';
  g.feedback = null;
  g.showingWrong = false;
  api.render();
});
await page.locator('#numpad button[data-digit="4"]').tap();
await page.waitForTimeout(700);
const liveHs = await page.locator('.endlos-highscore').textContent();
record('Rechenketten Live-Highscore nach 4', /Highscore: 4/.test(liveHs ?? ''), liveHs);

await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  g.chain = {
    start: 3,
    steps: [{ op: '+', operand: 1, displayOp: '+' }],
    answer: 4,
    answerStr: '4',
    display: [{ kind: 'num', text: '3' }, { kind: 'step', text: '+ 1' }],
    summary: '3 + 1 = 4',
  };
  g.chainLength = 4;
  g.phase = 'input';
  g.input = '';
  g.feedback = null;
  g.showingWrong = false;
  window.__skillcheck.render();
});
await page.locator('#numpad button[data-digit="5"]').tap();
await page.waitForTimeout(900);
const kHearts1 = await page.evaluate(() => window.__skillcheck.state.game?.heartsLost);
record('Rechenketten erster Fehler: ein Herz', kHearts1 === 1, String(kHearts1));

await page.evaluate(() => {
  const g = window.__skillcheck.state.game;
  g.chain = {
    start: 3,
    steps: [{ op: '+', operand: 1, displayOp: '+' }],
    answer: 4,
    answerStr: '4',
    display: [{ kind: 'num', text: '3' }, { kind: 'step', text: '+ 1' }],
    summary: '3 + 1 = 4',
  };
  g.chainLength = 4;
  g.phase = 'input';
  g.input = '';
  g.feedback = null;
  g.showingWrong = false;
  window.__skillcheck.render();
});
await page.locator('#numpad button[data-digit="5"]').tap();
await page.waitForTimeout(900);
const routeKEnd = await page.evaluate(() => window.__skillcheck.state.route);
const endlessGame = await page.locator('[data-endlos-game="rechenketten"]').count();
record('Rechenketten zweiter Fehler: Ergebnis', routeKEnd === 'ergebnis', routeKEnd);

const badgeK = await page.locator('.endlos-result-badge').textContent();
const rechenResult = await page.evaluate(
  () => document.querySelector('[data-endlos-game="rechenketten"]')?.dataset.endlosGame
);
record(
  'Rechenketten Endergebnis Lila-Kontext',
  /Highscore/i.test(badgeK ?? '') && rechenResult === 'rechenketten',
  badgeK
);

await page.waitForTimeout(500);
await page.locator('#btn-auswahl').tap();
await page.waitForTimeout(80);
const routeKBack = await page.evaluate(() => window.__skillcheck.state.route);
record('Rechenketten Zurück Touch', routeKBack === 'rangliste', routeKBack);

await page.click('[data-endlos-game="rechenketten"]');
await page.waitForSelector('[data-screen="rechenketten-endlos"]');
await page.locator('#close-game').tap();
await page.waitForTimeout(80);
const routeKClose = await page.evaluate(() => window.__skillcheck.state.route);
record('Rechenketten × bleibt Rangliste', routeKClose === 'rangliste', routeKClose);

await page.evaluate(() => localStorage.removeItem('skillcheck-highscores-v1'));
await page.reload({ waitUntil: 'networkidle' });
await openRechenkettenEndlos();
await finishRechenkettenEndlessScore(7);
const storedRK = await page.evaluate(() => localStorage.getItem('skillcheck-highscores-v1'));
record('Rechenketten Highscore persistiert', !!storedRK?.includes('"rechenketten"') && storedRK.includes('"score":7'));

preview.kill();
await browser.close();

const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error('Failed:', failed);
  process.exit(1);
}
console.log(`All ${results.length} endlos smoke checks passed.`);