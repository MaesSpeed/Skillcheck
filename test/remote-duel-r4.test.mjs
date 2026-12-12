import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { chromium, devices } from 'playwright';
import { groupMyDuels, formatRemoteMenuCounts, normalizeMyCounts } from '../src/lib/remoteDuelGroups.js';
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

record('groupMyDuels sortiert Abschnitte', () => {
  const g = groupMyDuels([
    { duel_id: '1', status: 'done', i_played: true },
    { duel_id: '2', status: 'active', i_played: false },
    { duel_id: '3', status: 'active', i_played: true },
    { duel_id: '4', status: 'open', i_played: false },
  ]);
  return g.dran.length === 1 && g.waiting.length === 2 && g.done.length === 1;
});

record('formatRemoteMenuCounts kompakt', formatRemoteMenuCounts({ dran: 1, neu: 1 }) === '1 dran · 1 neu');
record('normalizeMyCounts Einzelzeile', normalizeMyCounts({ dran: 2, neu: 0 }).dran === 2);
record('rpcListRows ein Duell', rpcListRows({ duel_id: 'x' }).length === 1);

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

async function hubButtonsReachable(page) {
  return page.evaluate(() => {
    const footer = document.querySelector('[data-testid="remote-duell-hub-footer"]');
    if (!footer) return false;
    for (const btn of footer.querySelectorAll('button')) {
      const r = btn.getBoundingClientRect();
      if (r.height <= 0) continue;
      if (r.bottom > window.innerHeight + 1 || r.top < 0) return false;
    }
    return true;
  });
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
  await page.waitForTimeout(500);
  record(`Gruppierung ${w}x${h}`, (await page.locator('[data-testid="remote-hub-section-dran"]').count()) === 1);
  record(`Wartet-Abschnitt ${w}x${h}`, (await page.locator('[data-testid="remote-hub-section-waiting"]').count()) === 1);
  record(`NEU-Marker ${w}x${h}`, (await page.locator('[data-testid="remote-duel-neu"]').count()) === 1);
  record(`Footer erreichbar ${w}x${h}`, await hubButtonsReachable(page));
  await page.close();
}

{
  myDuelsCalls = 0;
  countsMode = 'both';
  myDuelsFail = false;
  const page = await setupPage({ width: 375, height: 667 });
  await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__skillcheck.navigate('spielmodus'));
  await page.waitForTimeout(300);
  const badge = await page.locator('[data-testid="duell-online-badge"]').textContent();
  record('Zähler beides', badge?.includes('dran') && badge?.includes('neu'));

  countsMode = 'object';
  await page.evaluate(() => {
    window.__skillcheck.state.remoteMenuBadgeLabel = '';
    void window.__skillcheck.remoteHub.refreshHubLists();
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__skillcheck.navigate('spielmodus'));
  const badgeSolo = await page.locator('[data-testid="duell-online-badge"]').textContent();
  record('Zähler Einzelzeile', badgeSolo?.trim() === '1 dran');

  myDuels = [];
  await page.evaluate(async () => {
    window.__skillcheck.navigate('remote-duell');
    await window.__skillcheck.remoteHub.refreshHubLists();
  });
  await page.waitForSelector('[data-testid="remote-hub-empty"]', { timeout: 4000 });
  record('Leerzustand', (await page.locator('[data-testid="remote-hub-empty"]').count()) === 1);
  record('Leer: beide Knöpfe', (await page.locator('[data-testid="remote-duell-enter-code"]').count()) === 1 &&
    (await page.locator('[data-testid="remote-duell-new"]').count()) === 1);

  myDuelsFail = true;
  await page.evaluate(() => {
    window.__skillcheck.state.remoteHubListState = 'idle';
    void window.__skillcheck.remoteHub.refreshHubLists();
  });
  await page.waitForTimeout(500);
  record('Fehlerzustand', (await page.locator('[data-testid="remote-hub-list-error"]').count()) === 1);

  myDuelsFail = false;
  myDuels = [{ duel_id: 'd-done', status: 'done', opponent_name: 'Alex', seen: false }];
  markSeenCalls = [];
  await page.click('[data-testid="remote-hub-list-error"]');
  await page.waitForTimeout(500);
  await page.click('[data-testid="remote-duel-done-row"]');
  await page.waitForSelector('[data-screen="remote-duell-ergebnis"]');
  record('mark_seen aufgerufen', markSeenCalls.includes('d-done'));

  const callsBefore = myDuelsCalls;
  await page.evaluate(() => {
    window.__skillcheck.navigate('remote-duell');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(500);
  record('visibilitychange lädt neu', myDuelsCalls > callsBefore);

  await page.close();
}

await browser.close();
server.kill('SIGTERM');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);