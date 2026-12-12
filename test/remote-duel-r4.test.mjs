import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { chromium, devices } from 'playwright';
import { groupMyDuels, formatRemoteMenuCounts, normalizeMyCounts, duelsListKey } from '../src/lib/remoteDuelGroups.js';
import { rpcListRows } from '../src/lib/rpcList.js';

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
  const g = groupMyDuels([
    { duel_id: '1', status: 'done', i_played: true },
    { duel_id: '2', status: 'active', i_played: false },
    { duel_id: '3', status: 'active', i_played: true },
    { duel_id: '4', status: 'open', i_played: false },
  ]);
  record('groupMyDuels sortiert Abschnitte', g.dran.length === 1 && g.waiting.length === 2 && g.done.length === 1);
}
record('formatRemoteMenuCounts kompakt', formatRemoteMenuCounts({ dran: 1, neu: 1 }) === '1 dran · 1 neu');
record('normalizeMyCounts Einzelzeile', normalizeMyCounts({ dran: 2, neu: 0 }).dran === 2);
record('rpcListRows ein Duell', rpcListRows({ duel_id: 'x' }).length === 1);
record('duelsListKey stabil', duelsListKey([{ duel_id: 'a', status: 'done', i_played: true, seen: true }]).includes('a'));

function makeHubDuels(n) {
  return Array.from({ length: n }, (_, i) => {
    if (i % 3 === 0) {
      return {
        duel_id: `d-${i}`,
        status: 'active',
        opponent_name: `Gegner${i}`,
        i_played: false,
        seen: true,
      };
    }
    if (i % 3 === 1) {
      return {
        duel_id: `d-${i}`,
        status: 'active',
        opponent_name: `Gegner${i}`,
        i_played: true,
        seen: true,
      };
    }
    return {
      duel_id: `d-${i}`,
      status: 'done',
      opponent_name: `Gegner${i}`,
      i_played: true,
      seen: true,
      finished_at: new Date().toISOString(),
    };
  });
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
let myDuelsCalls = 0;
let countsMode = 'both';
let myDuelsFail = false;
let myDuels = [];
let markSeenCalls = [];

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
    if (u.includes('/rpc/my_duels')) {
      myDuelsCalls += 1;
      if (myDuelsFail) {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'err' }),
        });
      }
      const body =
        Array.isArray(myDuels) && myDuels.length === 1 ? JSON.stringify(myDuels[0]) : JSON.stringify(myDuels);
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    if (u.includes('/rpc/my_counts')) {
      if (countsMode === 'object') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ dran: 1, neu: 0 }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ dran: 1, neu: 1 }]),
      });
    }
    if (u.includes('/rpc/mark_seen')) {
      markSeenCalls.push(post.p_duel_id);
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (u.includes('/rpc/last_opponents')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (u.includes('/rpc/join_by_code')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { id: 'd-join', seed: '42424242', creator_id: 'c-1', status: 'active' },
        ]),
      });
    }
    if (u.includes('/rpc/upsert_player')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (u.includes('/rest/v1/duel_results')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { player_id: 'uid-mock', avg_ms: 210 },
          { player_id: 'opp-1', avg_ms: 240 },
        ]),
      });
    }
    if (u.includes('/rest/v1/duels')) {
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
    window.__skillcheck.state._pauseRemoteRefresh = false;
  }, mockToken);
  return page;
}

async function hubFooterInViewport(page) {
  return page.evaluate(() => {
    const footer = document.querySelector('[data-testid="remote-duell-hub-footer"]');
    if (!footer) return false;
    const r = footer.getBoundingClientRect();
    return r.top > 0 && r.bottom <= window.innerHeight + 1;
  });
}

async function hubScrollMetrics(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="remote-hub-scroll"]');
    if (!el) return { canScroll: false, overflowY: '' };
    const style = getComputedStyle(el);
    return {
      canScroll: el.scrollHeight > el.clientHeight + 2,
      overflowY: style.overflowY,
    };
  });
}

for (const [w, h] of [
  [320, 568],
  [375, 553],
  [375, 667],
  [412, 915],
]) {
  for (const count of [5, 12]) {
    myDuels = makeHubDuels(count);
    myDuelsFail = false;
    const page = await setupPage({ width: w, height: h });
    await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
    await page.waitForSelector('[data-testid="remote-hub-section-dran"]', { timeout: 5000 });
    const footerOk = await hubFooterInViewport(page);
    const scroll = await hubScrollMetrics(page);
    record(
      `H1 Footer ${count}D ${w}x${h}`,
      footerOk && scroll.overflowY === 'auto' && (count < 12 || scroll.canScroll)
    );
    await page.close();
  }
}

for (const [w, h] of [
  [320, 568],
  [375, 553],
  [375, 667],
  [412, 915],
]) {
  myDuels = [
    { duel_id: 'd-dran', status: 'active', opponent_name: 'Robin', i_played: false, seen: true },
    { duel_id: 'd-wait', status: 'active', opponent_name: 'Sam', i_played: true, seen: true },
    {
      duel_id: 'd-done',
      status: 'done',
      opponent_name: 'Alex',
      i_played: true,
      seen: false,
      finished_at: new Date().toISOString(),
    },
  ];
  myDuelsFail = false;
  countsMode = 'both';
  const page = await setupPage({ width: w, height: h });
  await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
  await page.waitForSelector('[data-testid="remote-hub-section-dran"]', { timeout: 5000 });
  record(`Gruppierung ${w}x${h}`, (await page.locator('[data-testid="remote-hub-section-dran"]').count()) === 1);
  record(`NEU-Marker ${w}x${h}`, (await page.locator('[data-testid="remote-duel-neu"]').count()) === 1);
  await page.close();
}

{
  myDuelsCalls = 0;
  countsMode = 'both';
  myDuelsFail = false;
  const page = await setupPage({ width: 375, height: 667 });
  myDuels = makeHubDuels(6);
  await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
  await page.waitForSelector('[data-testid="remote-hub-section-dran"]', { timeout: 5000 });
  await page.evaluate(async () => {
    await window.__skillcheck.remoteHub.refreshHubLists();
  });
  const rowsBefore = await page.locator('[data-testid="remote-turn-row"]').count();

  myDuelsFail = true;
  await page.evaluate(async () => {
    await window.__skillcheck.remoteHub.refreshHubLists();
  });
  await page.waitForSelector('[data-testid="remote-hub-stale-hint"]', { timeout: 4000 });
  record('M2 Stale-Hinweis', (await page.locator('[data-testid="remote-hub-stale-hint"]').count()) === 1);
  record('M2 Liste behalten', (await page.locator('[data-testid="remote-turn-row"]').count()) === rowsBefore);

  myDuelsFail = false;
  await page.evaluate(async () => {
    await window.__skillcheck.remoteHub.refreshHubLists();
  });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(400);
  record('H2 kein Loading-Ersatz', (await page.locator('[data-testid="remote-hub-list-loading"]').count()) === 0);
  record('H2 Liste bleibt sichtbar', (await page.locator('[data-testid="remote-turn-row"]').count()) === rowsBefore);

  myDuelsFail = false;
  await page.evaluate(() => {
    window.__skillcheck.ensureRemoteDuelSession({
      duelId: 'd-pend',
      seed: '99',
      roundMs: [200, 200, 200, 200, 200],
      submitPending: true,
    });
    window.__skillcheck.navigate('remote-duell');
    window.__skillcheck.render();
  });
  record('M1 Dran gesperrt', await page.locator('[data-testid="remote-turn-row"]').first().isDisabled());
  record('M1 Beendet tippbar', !(await page.locator('[data-testid="remote-duel-done-row"]').first().isDisabled()));
  await page.locator('[data-testid="remote-duel-done-row"]').first().tap();
  await page.waitForSelector('[data-screen="remote-duell-ergebnis"]', { timeout: 4000 });
  record(
    'M1 Ergebnis bei Pending',
    (await page.locator('[data-screen="remote-duell-ergebnis"]').count()) === 1
  );
  await page.locator('#remote-result-back').tap();
  await page.waitForSelector('[data-screen="remote-duell"]');
  record(
    'M1 Pending-Banner nach Ergebnis',
    (await page.locator('[data-testid="remote-hub-pending"]').count()) === 1
  );
  record('M1 Dran nach Ergebnis gesperrt', await page.locator('[data-testid="remote-turn-row"]').first().isDisabled());

  await page.evaluate(() => window.__skillcheck.navigate('spielmodus'));
  await page.waitForTimeout(300);
  const badge = await page.locator('[data-testid="duell-online-badge"]').textContent();
  record('Zähler beides', badge?.includes('dran') && badge?.includes('neu'));

  myDuels = [];
  myDuelsFail = false;
  await page.evaluate(async () => {
    localStorage.removeItem('skillcheck-remote-duel-pending-v1');
    window.__skillcheck.state.remoteDuel = null;
    window.__skillcheck.state.remoteHubStale = false;
    window.__skillcheck.navigate('remote-duell');
    await new Promise((r) => setTimeout(r, 700));
    await window.__skillcheck.remoteHub.refreshHubLists();
  });
  await page.waitForSelector('[data-testid="remote-hub-empty"]', { timeout: 6000 });
  record('Leerzustand', (await page.locator('[data-testid="remote-hub-empty"]').count()) === 1);

  myDuelsFail = true;
  await page.evaluate(async () => {
    window.__skillcheck.state.remoteHubLoadedOnce = false;
    window.__skillcheck.state.remoteDuelGroups = { dran: [], waiting: [], done: [] };
    window.__skillcheck.state.remoteHubListKey = '';
    await window.__skillcheck.remoteHub.refreshHubLists();
  });
  await page.waitForSelector('[data-testid="remote-hub-list-error"]', { timeout: 4000 });
  record('Erstladen Fehler', (await page.locator('[data-testid="remote-hub-list-error"]').count()) === 1);

  myDuelsFail = false;
  myDuels = [{ duel_id: 'd-done', status: 'done', opponent_name: 'Alex', seen: false }];
  markSeenCalls = [];
  await page.click('[data-testid="remote-hub-list-error"]');
  await page.waitForSelector('[data-testid="remote-duel-done-row"]');
  await page.click('[data-testid="remote-duel-done-row"]');
  await page.waitForSelector('[data-screen="remote-duell-ergebnis"]');
  record('mark_seen aufgerufen', markSeenCalls.includes('d-done'));

  await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
  await page.evaluate(() => {
    window.__skillcheck.render();
    window.__skillcheck.showAppToast('Nochmal tippen zum Verwerfen');
  });
  await page.waitForTimeout(100);
  const toastBottom = await page.evaluate(() =>
    document.getElementById('app-toast')?.classList.contains('app-toast--bottom')
  );
  record('N2 Toast unten im Hub', toastBottom);

  await page.close();
}

{
  myDuels = [
    {
      duel_id: 'd-join',
      status: 'active',
      opponent_name: 'Creator',
      i_played: false,
    },
  ];
  const page = await setupPage({ width: 375, height: 667 });
  await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
  await page.locator('[data-testid="remote-duell-enter-code"]').tap();
  await page.waitForSelector('#remote-code-input');
  await page.fill('#remote-code-input', 'AB7K');
  await page.waitForSelector('[data-testid="remote-accept-go"]');
  await page.locator('[data-testid="remote-accept-go"]').tap();
  await page.waitForSelector('[data-screen="remote-duell-spiel"]');
  await page.evaluate(() => {
    const run = window.__skillcheck.state.remoteDuel?.run;
    if (!run) return;
    run._testFast = true;
    run.phase = 'wait';
    run.exitArmed = false;
    window.__skillcheck.render();
  });
  const close = page.locator('#close-game');
  await close.tap();
  await page.waitForFunction(() =>
    document.getElementById('app-toast')?.textContent?.includes('abbrechen')
  );
  await page.waitForTimeout(120);
  await close.tap();
  await page.waitForSelector('[data-screen="remote-duell"]', { timeout: 5000 });
  const routeAfter = await page.evaluate(() => window.__skillcheck.state.route);
  record('N5 Abort per Touch im Hub', routeAfter === 'remote-duell');
  record('N5 nicht Spielmodus', (await page.locator('[data-screen="spielmodus"]').count()) === 0);
  await page.waitForTimeout(150);
  await page.locator('#remote-duell-enter-code').tap();
  await page.waitForSelector('[data-testid="remote-code-sheet"]', { timeout: 2500 });
  record('N5 Hub-Knopf nach Abbruch', true);
  await page.locator('#remote-code-cancel').tap();
  await page.close();
}

{
  myDuels = [
    { duel_id: 'd-n3', status: 'active', opponent_name: 'Robin', i_played: false, seen: true },
  ];
  const page = await setupPage({ width: 320, height: 568 });
  await page.evaluate(() => {
    window.__skillcheck.rememberDuelSeed('d-n3', 42424242, 'Robin');
    window.__skillcheck.navigate('remote-duell');
  });
  await page.waitForSelector('[data-testid="remote-turn-row"]', { timeout: 5000 });
  const n3ok = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="remote-turn-row"]');
    if (!row) return false;
    const game = row.querySelector('.remote-duel-sub__game');
    const main = row.querySelector('.remote-duel-sub__main');
    if (!game || !main) return false;
    return getComputedStyle(game).display === 'none' && main.textContent?.trim() === 'Dein Zug';
  });
  record('N3 Untertitel 320 ohne Signal-Zusatz', n3ok);
  await page.close();
}

await browser.close();
server.kill('SIGTERM');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);