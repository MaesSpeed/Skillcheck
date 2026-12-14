import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { chromium, devices } from 'playwright';
import { waitsForDuelSeed } from '../src/games/remoteDuellRun.js';
import { parseSeed } from '../src/lib/parseSeed.js';
import { rpcListRows } from '../src/lib/rpcList.js';
import {
  classifyJoinByCodeError,
  normalizeRemoteCodeInput,
} from '../src/games/remoteDuellJoin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const shotDir = path.join(root, 'scripts/remote-duel-r3-screenshots');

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

async function inviteButtonsReachable(page) {
  return page.evaluate(() => {
    const screen = document.querySelector('.remote-duell-invite-screen');
    if (!screen) return false;
    const buttons = [...screen.querySelectorAll('button')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.height > 0 && r.width > 0;
    });
    for (const btn of buttons) {
      const r0 = btn.getBoundingClientRect();
      if (r0.top >= 0 && r0.bottom <= window.innerHeight) continue;
      screen.scrollTop = 0;
      btn.scrollIntoView({ block: 'nearest' });
      const r1 = btn.getBoundingClientRect();
      if (r1.bottom > window.innerHeight + 1 || r1.top < -1) return false;
    }
    return true;
  });
}

function makeOpponents(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `o-${i}`,
    name: `Gegner${i + 1}`,
    last_duel_at: new Date().toISOString(),
  }));
}

record('Code: lowercase → uppercase', normalizeRemoteCodeInput('k7qm') === 'K7QM');
record('Code: Leerzeichen ignorieren', normalizeRemoteCodeInput('K 7 Q M') === 'K7QM');
record('Code: Paste voller Code', normalizeRemoteCodeInput('  ab7k  ') === 'AB7K');
record('Code: ungültige Zeichen weg', normalizeRemoteCodeInput('K0I1') === 'K');
record(
  'classifyJoin rate_limit',
  classifyJoinByCodeError(new Error('Zu viele Fehlversuche, bitte später erneut versuchen')) === 'rate_limit'
);
record(
  'classifyJoin network',
  classifyJoinByCodeError(Object.assign(new Error('x'), { code: 'offline' })) === 'network'
);
record('rpcListRows ein Zeilen-Objekt', rpcListRows({ id: '1', name: 'Alex' }).length === 1);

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
const page = await browser.newPage({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
  hasTouch: true,
});

const url = `http://127.0.0.1:${port}/Skillcheck/?screenshot=1`;
/** @type {'ok'|'null'|'rate'} */
let joinMode = 'ok';
let joinSeed = '91919191';
let submitFails = false;
let opponents = [];
let myDuels = [];
let lastOpponentsAsObject = false;

await page.route('**/*supabase.co/**', async (route) => {
  const u = route.request().url();
  const post = route.request().postDataJSON?.() ?? {};
  if (u.includes('/auth/v1/signup') || u.includes('/auth/v1/token')) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'mock-access',
        refresh_token: 'mock-refresh',
        expires_in: 3600,
      }),
    });
  }
  if (u.includes('/rest/v1/duels')) {
    if (u.includes('status=eq.open')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ seed: '42424242' }]),
    });
  }
  if (u.includes('/rpc/create_duel')) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 'd-create', code: 'ZZZZ', seed: '42424242' }]),
    });
  }
  if (u.includes('/rpc/join_by_code')) {
    if (joinMode === 'rate') {
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Zu viele Fehlversuche, bitte später erneut versuchen' }),
      });
    }
    if (joinMode === 'null') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'd-join',
          seed: joinSeed,
          creator_id: 'c-1',
          status: 'active',
        },
      ]),
    });
  }
  if (u.includes('/rpc/last_opponents')) {
    const body = lastOpponentsAsObject
      ? JSON.stringify({ id: 'opp-1', name: 'SoloGegner', last_duel_at: new Date().toISOString() })
      : JSON.stringify(opponents);
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  }
  if (u.includes('/rpc/my_duels')) {
    const body =
      Array.isArray(myDuels) && myDuels.length === 1
        ? JSON.stringify(myDuels[0])
        : JSON.stringify(myDuels);
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  }
  if (u.includes('/rpc/challenge_player')) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'd-chal', seed: '13131313', opponent_id: post.p_opponent_id, status: 'active' },
      ]),
    });
  }
  if (u.includes('/rpc/submit_result')) {
    if (submitFails) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'err' }) });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ duel_id: post.p_duel_id }),
    });
  }
  if (u.includes('/rpc/my_counts') || u.includes('/rpc/upsert_player')) {
    return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
  }
  return route.fulfill({ status: 404, body: 'not mocked' });
});

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__skillcheck?.navigate);
await page.evaluate(() => {
  localStorage.setItem('skillcheck-supabase-session-v1', JSON.stringify({
    access_token: 'mock-access',
    refresh_token: 'mock-refresh',
    expires_at: Date.now() + 3600000,
  }));
  localStorage.setItem('skillcheck-remote-player-v1', JSON.stringify({ name: 'Tester' }));
  window.__skillcheck.state._pauseRemoteRefresh = true;
  window.__skillcheck.navigate('remote-duell');
});

lastOpponentsAsObject = true;
await page.evaluate(() => {
  const rows = window.__skillcheck.rpcListRows({
    id: 'opp-1',
    name: 'SoloGegner',
    last_duel_at: new Date().toISOString(),
  });
  window.__skillcheck.state.remoteOpponents = rows;
  window.__skillcheck.navigate('remote-duell-einladen');
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-create',
    code: 'ZZZZ',
    seed: '42424242',
    submitOk: true,
  });
  window.__skillcheck.render();
});
record(
  'H1: eine Gegnerzeile bei Einzel-RPC-Objekt',
  (await page.locator('[data-testid="remote-opponents-list"] .remote-run-card__title').first().textContent()) === 'SoloGegner'
);
lastOpponentsAsObject = false;
await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));

await page.click('[data-testid="remote-duell-new"]');
await page.click('[data-testid="remote-game-sheet-go"]');
await page.waitForSelector('[data-screen="remote-duell-spiel"]');
record('Layout: signal-screen', (await page.locator('.signal-screen.remote-duell-play-screen').count()) === 1);
record('Layout: kein dh--top', (await page.locator('.remote-duell-play-screen .dh--top').count()) === 0);
record('Layout: kein dline', (await page.locator('.remote-duell-play-screen .dline').count()) === 0);

await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));

joinMode = 'null';
await page.click('[data-testid="remote-duell-enter-code"]');
await page.waitForSelector('[data-testid="remote-code-sheet"]');
await page.fill('#remote-code-input', 'FAKE');
await page.waitForFunction(() => document.querySelector('[data-testid="remote-code-error"]')?.textContent?.includes('unbekannt'));
record('Join: unbekannter Code', true);

joinMode = 'rate';
await page.fill('#remote-code-input', 'RATE');
await page.waitForFunction(() =>
  document.querySelector('[data-testid="remote-code-error"]')?.textContent?.includes('Fehlversuche')
);
record('Join: Rate-Limit-Text', true);
await page.waitForTimeout(600);
joinMode = 'null';

const ownErr = await page.evaluate(async () => {
  window.__skillcheck._resetRemoteJoinBusy();
  localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
    duelId: 'd-own',
    code: 'K7QM',
    seed: '1',
    roundMs: [200, 200, 200, 200, 200],
  }));
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-own',
    code: 'K7QM',
    seed: '1',
    submitPending: true,
    roundMs: [200, 200, 200, 200, 200],
  });
  window.__skillcheck.state.remoteJoinSheet = { phase: 'code', code: '', error: '', busy: false };
  await window.__skillcheck.tryJoinByCodeInput('K7QM');
  return window.__skillcheck.state.remoteJoinSheet?.error || '';
});
record('Join: eigenes Duell', ownErr.includes('eigenes Duell'), ownErr);

joinMode = 'ok';
joinSeed = '9223372036854775807';
myDuels = [{ duel_id: 'd-join', opponent_name: 'CreatorName', status: 'active', i_played: false }];
await page.evaluate(() => {
  window.__skillcheck._resetRemoteJoinBusy();
  localStorage.removeItem('skillcheck-remote-duel-pending-v1');
  window.__skillcheck.state.remoteDuel = null;
  window.__skillcheck.state.remoteJoinSheet = null;
  window.__skillcheck.navigate('remote-duell');
});
await page.click('[data-testid="remote-duell-enter-code"]');
await page.waitForSelector('#remote-code-input');
await page.fill('#remote-code-input', 'G7QD');
await page.evaluate(async () => {
  window.__skillcheck._resetRemoteJoinBusy();
  await window.__skillcheck.tryJoinByCodeInput('G7QD');
});
await page.waitForSelector('[data-testid="remote-accept-sheet"]');
record('Accept-Sheet sichtbar', (await page.locator('[data-testid="remote-accept-sheet"]').count()) === 1);
record(
  'H1: Erstellername im Annehmen-Sheet',
  (await page.locator('#remote-accept-title').textContent())?.includes('CreatorName')
);
record(
  'Accept ohne Namensfeld',
  (await page.locator('[data-testid="remote-accept-name"]').count()) === 0
);
if (!fs.existsSync(shotDir)) fs.mkdirSync(shotDir, { recursive: true });
await page.screenshot({ path: path.join(shotDir, '375x667-accept.png'), fullPage: true });

const seedCreator = waitsForDuelSeed(joinSeed);
await page.click('[data-testid="remote-accept-go"]');
await page.waitForSelector('[data-screen="remote-duell-spiel"]');
const seedJoiner = await page.evaluate(() => window.__skillcheck.state.remoteDuel.run.waits);
record(
  'Gleicher Seed-Pfad',
  seedCreator.every((v, i) => v === seedJoiner[i])
);

await page.evaluate(async () => {
  const api = window.__skillcheck;
  const run = api.state.remoteDuel.run;
  run._testFast = true;
  for (let i = 0; i < 5; i += 1) {
    run.roundIndex = i + 1;
    run.phase = 'active';
    run.signalAt = performance.now() - (200 + i * 5);
    api.onRemoteDuellPointerDown(run, 1, () => api.render(), () => {});
  }
  await api.finishRemoteRunAndSubmit();
});
await page.waitForSelector('[data-screen="remote-duell-ergebnis"]', { timeout: 8000 });
record(
  'Gegner: Ergebnis nach Lauf',
  (await page.locator('[data-screen="remote-duell-ergebnis"]').count()) === 1
);
record(
  'Toast Ergebnis gesendet',
  (await page.locator('#app-toast').textContent())?.includes('Ergebnis gesendet')
);

submitFails = true;
await page.evaluate(
  (seed) => {
    localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
      duelId: 'd-join',
      code: 'G7QD',
      seed,
      roundMs: [210, 210, 210, 210, 210],
    }));
    window.__skillcheck.ensureRemoteDuelSession({
      duelId: 'd-join',
      seed,
      roundMs: [210, 210, 210, 210, 210],
      submitPending: true,
      postSubmitTarget: 'hub',
    });
  },
  joinSeed
);
await page.evaluate(() => window.__skillcheck.tryFlushPendingSubmit({ silent: true, stayOnHub: true }));
await page.waitForTimeout(400);
record(
  'Pending bei Sendefehler',
  (await page.evaluate(() => window.__skillcheck.loadRemoteDuelPending() != null))
);

await page.evaluate(() => {
  localStorage.removeItem('skillcheck-remote-duel-pending-v1');
  window.__skillcheck.state.remoteDuel = {
    duelId: 'd-pend',
    seed: '99',
    code: null,
    roundMs: [200, 200, 200, 200, 200],
    submitPending: true,
    submitOk: false,
    opponentName: 'GegnerX',
  };
  window.__skillcheck.state.remoteDuelGroups = {
    dran: [{ duel_id: 'd-turn', opponent_name: 'Robin', status: 'active', i_played: false }],
    waiting: [],
    done: [],
  };
  window.__skillcheck.state.remoteHubListState = 'idle';
  window.__skillcheck.state.remoteTurnDuels = [{ duelId: 'd-turn', opponentName: 'Robin', seed: '42424242' }];
  window.__skillcheck.navigate('remote-duell');
  window.__skillcheck.render();
});
record('H3: Pending-Banner ohne Code', (await page.locator('[data-testid="remote-hub-pending"]').count()) === 1);
record('H4: Neues Duell gesperrt', await page.locator('[data-testid="remote-duell-new"]').isDisabled());
record('H4: Du-bist-dran gesperrt', await page.locator('[data-testid="remote-turn-row"]').first().isDisabled());

opponents = [];
await page.evaluate(() => {
  window.__skillcheck.state.remoteOpponents = [];
  window.__skillcheck.render();
  window.__skillcheck.navigate('remote-duell-einladen');
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-create',
    code: 'ZZZZ',
    seed: '42424242',
    roundMs: [200, 200, 200, 200, 200],
    submitOk: true,
  });
  window.__skillcheck.render();
});
record(
  'Gegner leer',
  (await page.locator('[data-testid="remote-opponents-empty"]').count()) === 1
);

opponents = [{ id: 'opp-1', name: 'Alex', last_duel_at: new Date(Date.now() - 86400000).toISOString() }];
await page.evaluate((rows) => {
  localStorage.removeItem('skillcheck-remote-duel-pending-v1');
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-create',
    code: 'ZZZZ',
    seed: '42424242',
    roundMs: [200, 200, 200, 200, 200],
    submitOk: true,
  });
  window.__skillcheck.state.remoteOpponents = rows;
  window.__skillcheck.state.remoteChallengeAsk = null;
  window.__skillcheck.navigate('remote-duell-einladen');
  window.__skillcheck.render();
}, opponents);
record(
  'Gegner Liste',
  (await page.locator('[data-testid="remote-opponents-list"]').count()) === 1
);
{
  const layout = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="remote-opponent-row"] .remote-run-card__row');
    const pill = row?.querySelector('.remote-opponent-pill');
    const text = row?.querySelector('.remote-run-card__text');
    return {
      pillW: pill?.getBoundingClientRect().width ?? 0,
      textW: text?.getBoundingClientRect().width ?? 0,
    };
  });
  record('H1: Pille schmaler als 140px', layout.pillW > 0 && layout.pillW < 140);
  record('M1: Textspalte Einladen >= 125px', layout.textW >= 125);
}
await page.locator('[data-testid="remote-challenge"]').first().click();
await page.waitForSelector('[data-testid="remote-challenge-ask"]');
await page.click('[data-testid="remote-challenge-go"]');
await page.waitForSelector('[data-screen="remote-duell-spiel"]');
record('Herausfordern-Flow', true);

await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
myDuels = [
  {
    duel_id: 'd-turn',
    status: 'active',
    opponent_name: 'Robin',
    i_played: false,
  },
];
await page.evaluate(() => {
  window.__skillcheck.rememberDuelSeed('d-turn', '42424242', 'Robin');
  window.__skillcheck.state.remoteDuelGroups = {
    dran: [{ duel_id: 'd-turn', opponent_name: 'Robin', status: 'active', i_played: false }],
    waiting: [],
    done: [],
  };
  window.__skillcheck.state.remoteHubListState = 'idle';
  window.__skillcheck.state.remoteTurnDuels = [
    { duelId: 'd-turn', opponentName: 'Robin', seed: '42424242' },
  ];
  window.__skillcheck.render();
});
record('Dran-Zeile', (await page.locator('[data-testid="remote-turn-row"]').count()) === 1);

if (!fs.existsSync(shotDir)) fs.mkdirSync(shotDir, { recursive: true });
await page.setViewportSize({ width: 375, height: 667 });
await page.evaluate(() => {
  localStorage.removeItem('skillcheck-remote-duel-pending-v1');
  window.__skillcheck.state.remoteDuel = null;
  window.__skillcheck.state.remoteDuelGroups = {
    dran: [{ duel_id: 'd-turn', opponent_name: 'Robin', status: 'active', i_played: false }],
    waiting: [],
    done: [],
  };
  window.__skillcheck.state.remoteHubListState = 'idle';
  window.__skillcheck.state.remoteTurnDuels = [
    { duelId: 'd-turn', opponentName: 'Robin', seed: '42424242' },
  ];
  window.__skillcheck.navigate('remote-duell');
});
await page.screenshot({ path: path.join(shotDir, '375x667-hub.png'), fullPage: true });
await page.click('[data-testid="remote-duell-enter-code"]');
await page.waitForSelector('[data-testid="remote-code-sheet"]');
await page.screenshot({ path: path.join(shotDir, '375x667-code-sheet.png'), fullPage: true });

opponents = [
  { id: 'o1', name: 'Alex', last_duel_at: new Date().toISOString() },
  { id: 'o2', name: 'Bea', last_duel_at: new Date().toISOString() },
  { id: 'o3', name: 'Chris', last_duel_at: new Date().toISOString() },
];
await page.setViewportSize({ width: 375, height: 553 });
await page.evaluate((rows) => {
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-create',
    code: 'ZZZZ',
    seed: '42424242',
    submitOk: true,
  });
  window.__skillcheck.state.remoteOpponents = rows;
  window.__skillcheck.state.remoteChallengeAsk = null;
  window.__skillcheck.navigate('remote-duell-einladen');
  window.__skillcheck.render();
}, opponents);
record(
  'H2: drei Gegnerzeilen',
  (await page.locator('[data-testid="remote-opponent-row"]').count()) === 3
);
const h2Base = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="remote-duell-share"]');
  const screen = document.querySelector('.remote-duell-invite-screen');
  const noScroll = screen ? screen.scrollHeight <= screen.clientHeight + 1 : false;
  if (!el) return { visible: false, noScroll };
  const r = el.getBoundingClientRect();
  return {
    visible: r.top >= 0 && r.bottom <= window.innerHeight,
    noScroll,
  };
});
record('M2: Code senden bei 375x553 sichtbar', h2Base.visible);
record('M2: Einladen ohne Scroll', h2Base.noScroll);

await page.locator('[data-testid="remote-challenge"]').first().click();
await page.waitForSelector('[data-testid="remote-challenge-ask"]');
const h2Ask = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="remote-duell-share"]');
  const screen = document.querySelector('.remote-duell-invite-screen');
  const noScroll = screen ? screen.scrollHeight <= screen.clientHeight + 1 : false;
  if (!el) return { visible: false, noScroll };
  const r = el.getBoundingClientRect();
  return {
    visible: r.top >= 0 && r.bottom <= window.innerHeight,
    noScroll,
  };
});
record('M2: Code senden mit Rückfrage sichtbar', h2Ask.visible);
record('M2: Einladen mit Rückfrage ohne Scroll', h2Ask.noScroll);

await page.setViewportSize({ width: 375, height: 667 });
const inviteRoundMs = [200, 200, 200, 200, 200];
await page.evaluate(
  (roundMs) => {
    localStorage.setItem(
      'skillcheck-remote-duel-pending-v1',
      JSON.stringify({
        duelId: 'd-create',
        code: 'ZZZZ',
        seed: '42424242',
        roundMs,
      })
    );
    window.__skillcheck.ensureRemoteDuelSession({
      duelId: 'd-create',
      code: 'ZZZZ',
      seed: '42424242',
      roundMs,
      submitPending: true,
      postSubmitTarget: 'invite',
    });
    window.__skillcheck.navigate('remote-duell-einladen');
  },
  inviteRoundMs
);
submitFails = true;
await page.evaluate(() =>
  window.__skillcheck.tryFlushPendingSubmit({ silent: true, stayOnHub: false })
);
await page.waitForTimeout(350);
record(
  'N1: Sendefehler inline unter Laufkarte',
  (await page.locator('[data-testid="remote-invite-rpc-error"]').count()) === 1
);
record(
  'N1: Toast verdeckt Laufkarte nicht',
  await page.evaluate(() => {
    const card = document.querySelector('[data-testid="remote-draft-card"]');
    const toast = document.getElementById('app-toast');
    if (!card) return false;
    const cr = card.getBoundingClientRect();
    const inline = document.querySelector('[data-testid="remote-invite-rpc-error"]');
    if (inline) {
      const ir = inline.getBoundingClientRect();
      const overlap =
        cr.bottom > ir.top && cr.top < ir.bottom && cr.left < ir.right && cr.right > ir.left;
      return !overlap;
    }
    if (!toast || toast.hidden) return true;
    const tr = toast.getBoundingClientRect();
    return !(cr.bottom > tr.top && cr.top < tr.bottom && cr.left < tr.right && cr.right > tr.left);
  })
);
submitFails = false;

const matrixRoundMs = [200, 200, 200, 200, 200];
for (const [w, h] of [
  [375, 553],
  [375, 667],
  [320, 568],
]) {
  for (let oppCount = 0; oppCount <= 3; oppCount += 1) {
    for (const withError of [false, true]) {
      const tag = `${w}x${h} ${oppCount}G ${withError ? 'err' : 'ok'}`;
      const opps = makeOpponents(oppCount);
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate(
        ({ opps: rows, withError: err, roundMs: rm }) => {
          localStorage.removeItem('skillcheck-remote-duel-pending-v1');
          window.__skillcheck.state.remoteChallengeAsk = null;
          window.__skillcheck.state.remoteInviteRpcError = err
            ? 'Keine Verbindung, nochmal versuchen'
            : null;
          if (err) {
            window.__skillcheck.ensureRemoteDuelSession({
              duelId: 'd-create',
              code: 'ZZZZ',
              seed: '42424242',
              roundMs: rm,
              submitPending: true,
              submitOk: false,
              postSubmitTarget: 'invite',
            });
          } else {
            window.__skillcheck.ensureRemoteDuelSession({
              duelId: 'd-create',
              code: 'ZZZZ',
              seed: '42424242',
              submitOk: true,
            });
          }
          window.__skillcheck.state.remoteOpponents = rows;
          window.__skillcheck.navigate('remote-duell-einladen');
          window.__skillcheck.render();
        },
        { opps, withError, roundMs: matrixRoundMs }
      );
      record(`Einladen Knöpfe ${tag}`, await inviteButtonsReachable(page));
      if (!withError && w === 375 && h === 553 && oppCount === 3) {
        const noScroll = await page.evaluate(() => {
          const s = document.querySelector('.remote-duell-invite-screen');
          return s ? s.scrollHeight <= s.clientHeight + 1 : false;
        });
        record('M2: kompakt 3G 553 ohne Scroll', noScroll);
      }
      if (withError && w === 375 && h === 553 && oppCount === 2) {
        record(
          'Einladen Gegnerliste bei Fehler aus',
          (await page.locator('[data-testid="remote-opponents-list"]').count()) === 0
        );
      }
    }
  }
}

await page.setViewportSize({ width: 375, height: 667 });
await page.evaluate(() => {
  window.__skillcheck.state.remoteInviteRpcError = null;
  window.__skillcheck.state.remoteOpponents = [
    { id: 'o-1', name: 'Alexandra', last_duel_at: new Date().toISOString() },
  ];
  window.__skillcheck.state.remoteChallengeAsk = { id: 'o-1', name: 'Alexandra' };
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-create',
    code: 'ZZZZ',
    seed: '1',
    submitOk: true,
  });
  window.__skillcheck.navigate('remote-duell-einladen');
  window.__skillcheck.render();
});
record(
  'Rückfrage mit Name',
  (await page.locator('.remote-opponent-row__ask-text').textContent())?.includes('Gegen Alexandra?')
);

await browser.close();
server.kill('SIGTERM');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);