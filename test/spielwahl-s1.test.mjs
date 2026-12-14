import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { chromium, devices } from 'playwright';
import {
  createRemoteDuellRun,
  waitsForDuelSeed,
} from '../src/games/remoteDuellRun.js';
import { normalizeStufe, signalPauseRange } from '../src/games/remoteGames.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on('error', reject);
  });
}

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function waitsInRange(waits, stufe) {
  const { pauseMin, pauseMax } = signalPauseRange(stufe);
  return waits.every((w) => w >= pauseMin && w <= pauseMax);
}

{
  const seed = 12345678;
  const a = waitsForDuelSeed(seed, 'leicht');
  const b = waitsForDuelSeed(seed, 'leicht');
  record('Gleicher Seed + Stufe → gleiche Wartezeiten', a.every((v, i) => v === b[i]));
  record('Leicht Pausenbereich', waitsInRange(a, 'leicht'));
  record('Mittel Pausenbereich', waitsInRange(waitsForDuelSeed(seed, 'mittel'), 'mittel'));
  record('Schwer Pausenbereich', waitsInRange(waitsForDuelSeed(seed, 'schwer'), 'schwer'));
  const run = createRemoteDuellRun({ playerName: 'T', seed, duelId: 'x', code: 'ABCD', stufe: 'schwer' });
  record('Run nutzt Stufe', run.stufe === 'schwer' && run.waits.length === 5);
  record('normalizeStufe fehlend → mittel', normalizeStufe(undefined) === 'mittel' && normalizeStufe('bogus') === 'mittel');
}

await new Promise((resolve, reject) => {
  const build = spawn('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
  build.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build ${code}`))));
});

const port = await getFreePort();
const server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 2200));

const browser = await chromium.launch();
let createDuels = 0;
let lastCreateBody = null;
let challengeBodies = [];
let myDuels = [];
let joinRow = {
  id: 'd-join',
  seed: '99999999',
  creator_id: 'creator-1',
  game: 'signal',
  stufe: 'schwer',
};

const mockToken =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1aWQtbW9jayJ9.x';

async function setupPage() {
  const page = await browser.newPage({
    ...devices['iPhone SE'],
    viewport: { width: 375, height: 667 },
    hasTouch: true,
  });
  await page.route('**/*supabase.co/**', async (route) => {
    const u = route.request().url();
    const post = route.request().postDataJSON?.() ?? {};
    if (u.includes('/auth/v1/signup') || u.includes('/auth/v1/token')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: mockToken,
          refresh_token: 'mock-refresh',
          expires_in: 3600,
        }),
      });
    }
    if (u.includes('/rpc/create_duel')) {
      createDuels += 1;
      lastCreateBody = post;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'd-new',
          code: 'AB7K',
          seed: '42424242',
          game: post.p_game || 'signal',
          stufe: post.p_stufe || 'mittel',
        }),
      });
    }
    if (u.includes('/rpc/challenge_player')) {
      challengeBodies.push(post);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'd-rev',
          seed: '77777777',
          game: post.p_game || 'signal',
          stufe: post.p_stufe || 'mittel',
        }),
      });
    }
    if (u.includes('/rpc/join_by_code')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(joinRow),
      });
    }
    if (u.includes('/rpc/my_duels')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(myDuels),
      });
    }
    if (u.includes('/rpc/submit_result')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (u.includes('/rest/v1/duels')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ code: 'AB7K', seed: '42424242' }]),
      });
    }
  return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  const url = `http://127.0.0.1:${port}/Skillcheck/?screenshot=1`;
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__skillcheck?.navigate);
  await page.evaluate((token) => {
    localStorage.setItem(
      'skillcheck-supabase-session-v1',
      JSON.stringify({
        access_token: token,
        refresh_token: 'mock-refresh',
        expires_at: Date.now() + 3600000,
      })
    );
    localStorage.setItem('skillcheck-remote-player-v1', JSON.stringify({ name: 'Du' }));
  }, mockToken);
  return page;
}

{
  createDuels = 0;
  const page = await setupPage();
  await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
  await page.locator('[data-testid="remote-duell-new"]').tap();
  await page.waitForSelector('[data-testid="remote-game-sheet"]');
  const hubVisible = await page.locator('[data-testid="remote-duell-hub-footer"]').isVisible();
  const signalOn = await page.locator('[data-testid="remote-pick-game-signal"]').evaluate((el) =>
    el.classList.contains('on')
  );
  const mittelOn = await page.locator('[data-testid="remote-pick-stufe-mittel"]').evaluate((el) =>
    el.classList.contains('on')
  );
  const dice = await page.locator('[data-testid="remote-game-sheet"] [class*="wuerfel"], [data-testid="remote-dice"]').count();
  record('Neues Duell öffnet Sheet über Hub', hubVisible && signalOn && mittelOn, `dice=${dice}`);
  record('Kein Würfel', dice === 0);
  const offCount = await page.locator('.mk-li--off').count();
  record('Fünf Spiele gedämpft (Bald)', offCount === 5);
  await page.locator('[data-testid="remote-pick-stufe-leicht"]').tap();
  const info = await page.locator('[data-testid="remote-game-info"]').textContent();
  record('Stufe ändert Info-Zeile', info?.includes('1,4') && info?.includes('2,8'));
  await page.locator('[data-testid="remote-pick-game-grundrechnen"]').tap({ force: true });
  const stillSignal = await page.locator('[data-testid="remote-pick-game-signal"]').evaluate((el) =>
    el.classList.contains('on')
  );
  record('Nicht wählbares Spiel ändert nichts', stillSignal);
  await page.locator('[data-testid="remote-game-sheet-go"]').tap();
  await page.waitForSelector('[data-screen="remote-duell-spiel"]');
  record(
    'create_duel mit Spiel und Stufe',
    lastCreateBody?.p_game === 'signal' && lastCreateBody?.p_stufe === 'leicht' && createDuels === 1
  );
  await page.close();
}

{
  createDuels = 0;
  const page = await setupPage();
  await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
  await page.locator('[data-testid="remote-duell-new"]').tap();
  await page.waitForSelector('[data-testid="remote-game-sheet"]');
  await page.locator('.remote-sheet-overlay').click({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(200);
  const closed = (await page.locator('[data-testid="remote-game-sheet"]').count()) === 0;
  record('Sheet schließen legt kein Duell an', closed && createDuels === 0);
  await page.close();
}

{
  joinRow = { id: 'd-join', seed: '99999999', creator_id: 'creator-1', game: 'signal', stufe: 'schwer' };
  const page = await setupPage();
  await page.evaluate(() => {
    window.__skillcheck.navigate('remote-duell');
    window.__skillcheck.state.remoteJoinSheet = {
      phase: 'accept',
      creatorName: 'Dominik',
      acceptName: 'Du',
      duel: {
        id: 'd-join',
        seed: '99999999',
        game: 'signal',
        stufe: 'schwer',
      },
      busy: false,
    };
    window.__skillcheck.render();
  });
  const card = await page.locator('[data-testid="remote-accept-game-card"]').textContent();
  const btn = await page.locator('[data-testid="remote-accept-go"]').textContent();
  record('Annehmen-Sheet Spielkarte + Stufe', card?.includes('SCHWER') && card?.includes('Signal'));
  record('Annehmen-Knopf', btn?.trim() === 'Annehmen');
  await page.close();
}

{
  joinRow = { id: 'd-join', seed: '99999999', creator_id: 'creator-1', game: 'signal', stufe: 'schwer' };
  const page = await setupPage();
  await page.evaluate(() => {
    localStorage.removeItem('skillcheck-remote-player-v1');
    window.__skillcheck.navigate('remote-duell');
    window.__skillcheck.state.remoteJoinSheet = {
      phase: 'accept',
      creatorName: 'Dominik',
      acceptName: '',
      duel: { id: 'd-join', seed: '99999999', game: 'signal', stufe: 'mittel' },
      busy: false,
    };
    window.__skillcheck.render();
  });
  const nameField = await page.locator('[data-testid="remote-accept-name"]').count();
  record('Namensfeld beim Erstkontakt', nameField === 1);
  await page.close();
}

{
  myDuels = [
    {
      duel_id: 'd-turn',
      status: 'active',
      opponent_name: 'Julia',
      opponent_id: 'opp-1',
      i_played: false,
      seen: true,
      game: 'signal',
      stufe: 'leicht',
    },
  ];
  const page = await setupPage();
  await page.evaluate(async () => {
    window.__skillcheck.navigate('remote-duell');
    await window.__skillcheck.remoteHub.refreshHubLists();
  });
  await page.waitForSelector('[data-testid="remote-turn-row"]');
  await page.locator('[data-testid="remote-turn-row"]').tap();
  await page.waitForSelector('[data-screen="remote-duell-spiel"]');
  const stufe = await page.evaluate(() => window.__skillcheck.state.remoteDuel?.stufe);
  record('Dein Zug mit Stufe aus my_duels', stufe === 'leicht');
  await page.close();
}

{
  myDuels = [];
  const page = await setupPage();
  await page.evaluate(() => {
    window.__skillcheck.state.remoteResultView = {
      duelId: 'd-old',
      opponentId: 'opp-1',
      opponentName: 'Dominik',
      myName: 'Du',
      myRoundMs: [200, 200, 200, 200, 200],
      oppRoundMs: [300, 300, 300, 300, 300],
      waiting: false,
      loading: false,
      game: 'signal',
      stufe: undefined,
    };
    window.__skillcheck.navigate('remote-duell-ergebnis');
  });
  const tag = await page.locator('.remote-result-tag').textContent();
  record('Fehlende Stufe → Mittel im Ergebnis', tag?.includes('Mittel'));
  await page.close();
}

{
  const page = await setupPage();
  await page.evaluate(() => {
    window.__skillcheck.state.remoteDuel = {
      duelId: 'd-inv',
      code: 'XY12',
      seed: 1,
      roundMs: [200, 200, 200, 200, 200],
      submitOk: true,
      stufe: 'schwer',
      game: 'signal',
      role: 'creator',
    };
    window.__skillcheck.navigate('remote-duell-einladen');
  });
  const sub = await page.locator('[data-testid="remote-draft-card"] .remote-run-card__sub').textContent();
  record('Einladen zeigt Signal · Stufe', sub?.includes('Schwer'));
  await page.close();
}

{
  challengeBodies = [];
  const page = await setupPage();
  await page.evaluate(() => {
    window.__skillcheck.state.remoteResultView = {
      duelId: 'd-res',
      opponentId: 'opp-rev',
      opponentName: 'Dominik',
      myName: 'Du',
      myRoundMs: [200, 200, 200, 200, 200],
      oppRoundMs: [300, 300, 300, 300, 300],
      waiting: false,
      loading: false,
      game: 'signal',
      stufe: 'schwer',
    };
    window.__skillcheck.navigate('remote-duell-ergebnis');
  });
  await page.locator('[data-testid="remote-result-revanche"]').tap();
  await page.waitForSelector('[data-screen="remote-duell-spiel"]', { timeout: 5000 });
  const last = challengeBodies[challengeBodies.length - 1];
  record(
    'Revanche mit Spiel und Stufe',
    last?.p_game === 'signal' && last?.p_stufe === 'schwer' && last?.p_opponent_id === 'opp-rev'
  );
  await page.close();
}

{
  challengeBodies = [];
  const page = await setupPage();
  await page.evaluate(() => {
    window.__skillcheck.state.remoteResultView = {
      duelId: 'd-res2',
      opponentId: 'opp-rev',
      opponentName: 'Dominik',
      myName: 'Du',
      myRoundMs: [200, 200, 200, 200, 200],
      oppRoundMs: [300, 300, 300, 300, 300],
      waiting: false,
      loading: false,
      game: 'signal',
      stufe: 'mittel',
    };
    window.__skillcheck.navigate('remote-duell-ergebnis');
  });
  await page.locator('[data-testid="remote-result-other-game"]').tap();
  await page.waitForSelector('[data-testid="remote-game-sheet"]');
  const title = await page.locator('#remote-game-sheet-title').textContent();
  await page.locator('[data-testid="remote-pick-stufe-schwer"]').tap();
  await page.locator('[data-testid="remote-game-sheet-go"]').tap();
  await page.waitForSelector('[data-screen="remote-duell-spiel"]', { timeout: 5000 });
  const last = challengeBodies[challengeBodies.length - 1];
  record('Anderes Spiel wählen → Sheet vorbelegt', title?.includes('Revanche gegen Dominik'));
  record('Revanche starten mit gewählter Stufe', last?.p_stufe === 'schwer');
  await page.close();
}

server.kill();
await browser.close();

const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error('\nFailed:', failed);
  process.exit(1);
}
console.log(`\nAll ${results.length} spielwahl-s1 checks passed.`);