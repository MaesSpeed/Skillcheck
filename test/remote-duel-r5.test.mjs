import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { chromium, devices } from 'playwright';
import {
  adjudicateRemoteRound,
  summarizeRemoteDuel,
} from '../src/games/remoteDuellRun.js';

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

{
  record(
    'Frühstart Gegner gewinnt',
    adjudicateRemoteRound(210, -1).winner === 'me'
  );
  record(
    'Gleichstand neutral',
    adjudicateRemoteRound(200, 205).kind === 'tie' && adjudicateRemoteRound(200, 205).winner === null
  );
  const win = summarizeRemoteDuel([200, 200, 200, 200, 200], [300, 300, 300, 300, 300]);
  record('Sieg Titel', win.title === 'Gewonnen' && win.myPts === 5 && win.oppPts === 0);
  const loss = summarizeRemoteDuel([400, 400, 400, 400, 400], [200, 200, 200, 200, 200]);
  record('Niederlage Titel', loss.title === 'Verloren' && loss.titleTone === 'lose');
  const tie = summarizeRemoteDuel([200, 210, 220, 230, 240], [205, 215, 225, 235, 245]);
  record('Unentschieden Punkte', tie.myPts === 0 && tie.oppPts === 0 && tie.title === 'Unentschieden');
  const mix = summarizeRemoteDuel([200, -1, 200, 200, 200], [210, 200, -1, 190, 300]);
  record('Frühstart in Summe', mix.myPts === 3 && mix.oppPts === 2);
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
let duelResultsBody = [];
let challengeCalls = 0;
let challengeFail = false;

const mockToken =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1aWQtbW9jayJ9.x';

async function setupPage(viewport) {
  const page = await browser.newPage({
    ...devices['iPhone SE'],
    viewport,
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
    if (u.includes('/rpc/challenge_player')) {
      challengeCalls += 1;
      if (challengeFail) {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'fail' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'd-rev', seed: '77777777', creator_id: 'uid-mock' }),
      });
    }
    if (u.includes('/rest/v1/duels') && u.includes('select=seed')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ seed: '77777777' }]),
      });
    }
    if (u.includes('/rest/v1/duel_results')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(duelResultsBody),
      });
    }
    if (u.includes('/rpc/mark_seen') || u.includes('/rpc/my_duels') || u.includes('/rpc/my_counts')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (u.includes('/rpc/last_opponents')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    return route.fulfill({ status: 404, body: 'not mocked' });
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
    localStorage.setItem('skillcheck-remote-player-v1', JSON.stringify({ name: 'Tester' }));
  }, mockToken);
  return page;
}

function resultPayload(myMs, oppMs) {
  return {
    duelId: 'd-r5',
    opponentId: 'opp-1',
    opponentName: 'Alex',
    myName: 'Tester',
    myRoundMs: myMs,
    oppRoundMs: oppMs,
    waiting: false,
    loading: false,
    error: '',
    roundsOpen: false,
  };
}

async function openResult(page, payload) {
  await page.evaluate((view) => {
    window.__skillcheck.state.remoteResultView = view;
    window.__skillcheck.navigate('remote-duell-ergebnis');
  }, payload);
  await page.waitForSelector('[data-screen="remote-duell-ergebnis"]');
}

async function btnReachable(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el || el.disabled) return false;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    return r.width > 0 && r.height > 0 && cx >= 4 && cx <= vw - 4 && cy >= 4 && cy <= vh - 4;
  }, selector);
}

async function scrollBtnIntoView(page, selector) {
  await page.evaluate((sel) => {
    document.querySelector(sel)?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, selector);
  await page.waitForTimeout(80);
}

{
  duelResultsBody = [
    { player_id: 'uid-mock', avg_ms: 210, round_ms: [200, 210, 220, 230, 240] },
    { player_id: 'opp-1', avg_ms: 250, round_ms: [300, 290, 280, 270, 260] },
  ];
  const page = await setupPage({ width: 375, height: 667 });
  await openResult(page, resultPayload(duelResultsBody[0].round_ms, duelResultsBody[1].round_ms));
  const title = await page.locator('[data-testid="remote-result-title"]').textContent();
  record('UI Sieg', title?.trim() === 'Gewonnen');
  const myPts = await page.locator('[data-testid="remote-result-my-pts"]').textContent();
  const oppPts = await page.locator('[data-testid="remote-result-opp-pts"]').textContent();
  record('Score 5:0', myPts?.trim() === '5' && oppPts?.trim() === '0');
  record('Pips x5', (await page.locator('[data-testid="remote-result-pips"] i').count()) === 5);
  record('Metriken sichtbar', (await page.locator('[data-testid="remote-result-metrics"]').count()) === 1);
  await page.locator('[data-testid="remote-result-rounds-toggle"]').tap();
  record('Tabelle auf', (await page.locator('[data-testid="remote-result-table-wrap"]').count()) === 1);
  const earlyText = await page.locator('.remote-result-table tbody tr').first().textContent();
  record('Tabelle Zellen', Boolean(earlyText?.includes('ms')));
  await page.locator('[data-testid="remote-result-rounds-toggle"]').tap();
  record('Tabelle zu', await page.locator('.remote-result-table-wrap--hidden').count() === 1);
  await page.close();
}

{
  const page = await setupPage({ width: 375, height: 667 });
  await openResult(
    page,
    resultPayload([400, 400, 400, 400, 400], [200, 200, 200, 200, 200])
  );
  const title = await page.locator('[data-testid="remote-result-title"]').textContent();
  record('UI Niederlage', title?.trim() === 'Verloren');
  const loseCls = await page.locator('[data-testid="remote-result-title"]').evaluate((el) =>
    el.classList.contains('remote-result-title--lose')
  );
  record('Titel gedämpft', loseCls);
  await page.close();
}

{
  const page = await setupPage({ width: 375, height: 667 });
  await openResult(page, {
    ...resultPayload([200, 200, 200, 200, 200], null),
    waiting: true,
    oppRoundMs: null,
  });
  record('Warten Text', (await page.locator('[data-testid="remote-result-wait"]').count()) === 1);
  record('Kein Score', (await page.locator('[data-testid="remote-result-score"]').count()) === 0);
  record('Warten Karte', (await page.locator('[data-testid="remote-result-wait-card"]').count()) === 1);
  await page.close();
}

{
  challengeCalls = 0;
  challengeFail = false;
  const page = await setupPage({ width: 375, height: 667 });
  await openResult(page, resultPayload([200, 200, 200, 200, 200], [300, 300, 300, 300, 300]));
  await page.locator('[data-testid="remote-result-revanche"]').tap();
  await page.waitForSelector('[data-screen="remote-duell-spiel"]', { timeout: 5000 });
  const seed = await page.evaluate(() => window.__skillcheck.state.remoteDuel?.run?.seed ?? null);
  record('Revanche ein RPC', challengeCalls === 1);
  record('Revanche neuer Seed', String(seed) === '77777777');
  await page.close();
}

{
  challengeCalls = 0;
  challengeFail = false;
  const page = await setupPage({ width: 375, height: 667 });
  await openResult(page, resultPayload([200, 200, 200, 200, 200], [300, 300, 300, 300, 300]));
  await page.evaluate(() => {
    const v = window.__skillcheck.state.remoteResultView;
    void window.__skillcheck.challengeRemoteOpponent(v.opponentId, v.opponentName);
    void window.__skillcheck.challengeRemoteOpponent(v.opponentId, v.opponentName);
  });
  await page.waitForTimeout(400);
  record('Doppeltipp Revanche', challengeCalls === 1);
  await page.close();
}

{
  challengeFail = true;
  const page = await setupPage({ width: 375, height: 667 });
  await openResult(page, resultPayload([200, 200, 200, 200, 200], [300, 300, 300, 300, 300]));
  await page.locator('[data-testid="remote-result-revanche"]').tap();
  await page.waitForFunction(() => document.getElementById('app-toast')?.textContent?.length > 0);
  const toastBottom = await page.evaluate(() =>
    document.getElementById('app-toast')?.classList.contains('app-toast--bottom')
  );
  const enabled = await page.locator('[data-testid="remote-result-revanche"]').isEnabled();
  record('Revanche Fehler Toast unten', toastBottom);
  record('Revanche wieder aktiv', enabled);
  await page.close();
}

for (const [w, h] of [
  [320, 568],
  [375, 553],
  [375, 667],
  [412, 915],
]) {
  const page = await setupPage({ width: w, height: h });
  await openResult(page, resultPayload([200, 210, -1, 220, 230], [190, 220, 210, 240, 200]));
  await page.locator('[data-testid="remote-result-rounds-toggle"]').tap();
  const backOk = await btnReachable(page, '#remote-result-back');
  await scrollBtnIntoView(page, '#remote-result-rounds-toggle');
  const toggleOk = await btnReachable(page, '#remote-result-rounds-toggle');
  await scrollBtnIntoView(page, '#remote-result-revanche');
  const revOk = await btnReachable(page, '#remote-result-revanche');
  record(`Erreichbar ${w}x${h}`, backOk && revOk && toggleOk);
  await page.close();
}

{
  const page = await setupPage({ width: 375, height: 667 });
  await openResult(page, resultPayload([200, 200, 200, 200, 200], [300, 300, 300, 300, 300]));
  await page.evaluate(() => {
    window.__skillcheck.ensureRemoteDuelSession({
      duelId: 'd-pend',
      seed: '99',
      roundMs: [200, 200, 200, 200, 200],
      submitPending: true,
    });
    window.__skillcheck.render();
  });
  const blocked = await page.locator('[data-testid="remote-result-revanche"]').isDisabled();
  const dim = await page.locator('.remote-result-revanche--blocked').count();
  record('Pending sperrt Revanche', blocked && dim === 1);
  await page.close();
}

await browser.close();
server.kill('SIGTERM');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);