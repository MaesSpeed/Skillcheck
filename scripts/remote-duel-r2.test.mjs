import assert from 'node:assert/strict';
import net from 'node:net';
import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { waitSequence } from '../src/games/duell.js';
import {
  buildInviteShareText,
  classifySubmitRpcError,
  classifyTapMs,
  copyInviteShareText,
  createRemoteDuellRun,
  onRemoteDuellPointerDown,
  remoteRoundFailLabel,
  REMOTE_DUEL_ROUNDS,
  validateRoundMsArray,
  waitsForDuelSeed,
} from '../src/games/remoteDuellRun.js';
import { parseSeed } from '../src/lib/parseSeed.js';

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

const seedA = '9223372036854775807';
record(
  'gleicher Seed → gleiche Wartezeiten',
  waitsForDuelSeed(seedA).every((v, i) => v === waitsForDuelSeed(seedA)[i])
);

{
  const p = parseSeed(seedA);
  record('parseSeed speichert volle String-Form', p.storage === seedA);
  record(
    'JS-Number verfälscht großen Seed',
    String(Number(seedA)) !== seedA
  );
  record(
    'parseSeed rngSeed stabil',
    waitSequence(p.rngSeed, 5).every((v, i) => v === waitSequence(parseSeed(seedA).rngSeed, 5)[i])
  );
}

record('Zu langsam Label', remoteRoundFailLabel('slow') === 'Zu langsam');
record(
  'classifySubmitRpcError bereits eingereicht',
  classifySubmitRpcError(new Error('Ergebnis bereits eingereicht')) === 'already_submitted'
);
record(
  'classifySubmitRpcError nicht gefunden',
  classifySubmitRpcError(new Error('Duell nicht gefunden')) === 'duel_gone'
);

record('Tap 41 ms → Frühstart/-1', classifyTapMs(41) === -1);
record('Tap 6011 ms → -1', classifyTapMs(6011) === -1);
record(
  'validateRoundMs clamp ungültig',
  validateRoundMsArray([41, 6011, -1, 200, 300])?.join(',') === '-1,-1,-1,200,300'
);

{
  const run = createRemoteDuellRun({ playerName: 'T', seed: 42, duelId: 'x', code: 'ABCD' });
  run.phase = 'wait';
  onRemoteDuellPointerDown(run, 1, () => {}, () => {});
  record('Frühstart → -1 in round_ms', run.roundMs[0] === -1);
}

{
  const run = createRemoteDuellRun({ playerName: 'T', seed: 42, duelId: 'x', code: 'ABCD' });
  run.phase = 'active';
  run.signalAt = performance.now() - 50;
  onRemoteDuellPointerDown(run, 1, () => {}, () => {});
  record('Tipp unter 100 ms → -1', run.roundMs[0] === -1);
}

{
  const run = createRemoteDuellRun({ playerName: 'T', seed: 42, duelId: 'x', code: 'ABCD' });
  run.phase = 'active';
  run.signalAt = performance.now() - 180;
  onRemoteDuellPointerDown(run, 1, () => {}, () => {});
  record('Treffer 100–5000 ms', run.roundMs[0] >= 100 && run.roundMs[0] <= 5000);
}

{
  const run = createRemoteDuellRun({ playerName: 'T', seed: 7, duelId: 'x', code: 'ZZZZ' });
  const plan = [210, 220, -1, 240, 250];
  for (let i = 0; i < REMOTE_DUEL_ROUNDS; i += 1) {
    run.roundIndex = i + 1;
    if (plan[i] === -1) {
      run.phase = 'wait';
      run._early = false;
      onRemoteDuellPointerDown(run, 1, () => {}, () => {});
    } else {
      run.phase = 'active';
      run.signalAt = performance.now() - plan[i];
      onRemoteDuellPointerDown(run, 1, () => {}, () => {});
    }
  }
  record('round_ms-Länge 5', run.roundMs.length === 5);
}

record(
  'Share-Text enthält Code und Link',
  buildInviteShareText('Max', 'K7QM').includes('K7QM')
);

{
  let clip = '';
  const ok = await copyInviteShareText('Max', 'K7QM', {
    clipboard: { writeText: async (t) => { clip = t; } },
  });
  record('Copy-Fallback ohne share', ok && clip.includes('K7QM'));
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
const page = await browser.newPage({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
  hasTouch: true,
});

const url = `http://127.0.0.1:${port}/Skillcheck/?screenshot=1`;
let createDuels = 0;
let submitResults = 0;
let failSubmit = false;
/** @type {'ok'|'err'|'already'|'gone'} */
let submitMode = 'ok';
let submitHoldMs = 0;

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
  if (u.includes('/rpc/create_duel')) {
    createDuels += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 'd0000000-0000-4000-8000-000000000099', code: 'K7QM', seed: '42424242' }]),
    });
  }
  if (u.includes('/rpc/submit_result')) {
    submitResults += 1;
    if (submitHoldMs > 0) await new Promise((r) => setTimeout(r, submitHoldMs));
    if (submitMode === 'already') {
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Ergebnis bereits eingereicht' }),
      });
    }
    if (submitMode === 'gone') {
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Duell nicht gefunden' }),
      });
    }
    if (failSubmit || submitMode === 'err') {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'err' }) });
    }
    const ms = post.p_round_ms || [];
    const valid = ms.every((v) => v === -1 || (v >= 100 && v <= 5000));
    if (!valid) {
      return route.fulfill({ status: 400, body: JSON.stringify({ message: 'invalid' }) });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ duel_id: post.p_duel_id, round_ms: ms }),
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
  window.__skillcheck.navigate('remote-duell');
});

createDuels = 0;
submitResults = 0;
await page.click('[data-testid="remote-duell-new"]');
await page.click('[data-testid="remote-game-sheet-go"]');
await page.waitForSelector('[data-screen="remote-duell-spiel"]', { timeout: 8000 });

await page.evaluate(async () => {
  const api = window.__skillcheck;
  const run = api.state.remoteDuel.run;
  run._testFast = true;
  run.roundMs = [];
  for (let i = 0; i < 5; i += 1) {
    run.roundIndex = i + 1;
    run.phase = 'active';
    run.signalAt = performance.now() - (200 + i * 10);
    api.onRemoteDuellPointerDown(run, 1, () => api.render(), () => {});
  }
  await api.finishRemoteRunAndSubmit();
});

await page.waitForSelector('[data-screen="remote-duell-einladen"]', { timeout: 5000 });
record(
  'E2E: kein Hub-Aufblitzen',
  (await page.locator('[data-testid="remote-duell-new"]').count()) === 0
);

record('E2E: sofort Einladen-Screen', (await page.locator('[data-screen="remote-duell-einladen"]').count()) === 1);
record('E2E: genau 1 create_duel', createDuels === 1, `count=${createDuels}`);
record('E2E: genau 1 submit_result', submitResults === 1, `count=${submitResults}`);
record(
  'E2E: submit round_ms gültig',
  (await page.evaluate(() =>
    window.__skillcheck.state.remoteDuel?.roundMs?.every(
      (v) => v === -1 || (v >= 100 && v <= 5000)
    )
  ))
);

failSubmit = true;
await page.evaluate(() => {
  localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
    duelId: 'd0000000-0000-4000-8000-000000000099',
    code: 'K7QM',
    seed: '42424242',
    roundMs: [210, 220, -1, 240, 250],
  }));
});
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__skillcheck?.navigate);
await page.evaluate(() => window.__skillcheck.navigate('remote-duell'));
await page.waitForTimeout(500);
record(
  'Persistenz: Hub-Hinweis bei Pending',
  (await page.locator('[data-testid="remote-hub-pending"]').count()) === 1
);
record(
  'Zurück ohne Rücksprung: bleibt auf Hub',
  (await page.locator('[data-screen="remote-duell"]').count()) === 1
);

await page.click('[data-testid="remote-open-invite"]');
await page.waitForSelector('[data-screen="remote-duell-einladen"]');
await page.click('[data-testid="remote-invite-back"]');
await page.waitForSelector('[data-screen="remote-duell"]');
await page.waitForFunction(
  () => document.querySelector('[data-screen="remote-duell-einladen"]') === null
);
record(
  'Zurück von Einladen: kein Auto-Rücksprung',
  (await page.locator('[data-screen="remote-duell-einladen"]').count()) === 0
);

submitResults = 0;
failSubmit = false;
submitMode = 'ok';
await page.waitForFunction(
  () => window.__skillcheck.state.remoteDuel?.submitInFlight !== true,
  null,
  { timeout: 15000 }
);
await page.evaluate(() => window.__skillcheck.tryFlushPendingSubmit({ silent: true, stayOnHub: true }));
await page.waitForFunction(
  () => window.__skillcheck.loadRemoteDuelPending() == null,
  null,
  { timeout: 15000 }
);
record('Persistenz: Auto-Submit nach Öffnen', submitResults >= 1, `submit=${submitResults}`);
record(
  'Auto-Flush: kein Sprung zu Einladen',
  (await page.locator('[data-screen="remote-duell"]').count()) === 1
);

failSubmit = true;
submitMode = 'err';
await page.evaluate(() => {
  localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
    duelId: 'd0000000-0000-4000-8000-000000000099',
    code: 'K7QM',
    seed: '42424242',
    roundMs: [210, 220, -1, 240, 250],
  }));
  window.__skillcheck.navigate('remote-duell-einladen');
});
await page.waitForTimeout(200);
await page.evaluate(async () => {
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd0000000-0000-4000-8000-000000000099',
    code: 'K7QM',
    seed: '42424242',
    roundMs: [210, 220, -1, 240, 250],
    submitPending: true,
    submitOk: false,
  });
  await window.__skillcheck.submitRemoteResult([210, 220, -1, 240, 250]);
});
await page.waitForTimeout(200);
record(
  'M2-Rest: Toast bei Fehler',
  await page.evaluate(() => {
    const inline = document.querySelector('[data-testid="remote-invite-rpc-error"]')?.textContent || '';
    const toast = document.getElementById('app-toast')?.textContent || '';
    return inline.includes('nicht geklappt') || toast.includes('nicht geklappt');
  })
);

createDuels = 0;
failSubmit = true;
submitMode = 'err';
await page.evaluate(async () => {
  localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
    duelId: 'd0000000-0000-4000-8000-000000000001',
    code: 'ABCD',
    seed: '99',
    roundMs: [200, 200, 200, 200, 200],
  }));
  await window.__skillcheck.startNewRemoteDuell();
});
await page.waitForTimeout(300);
record('Kein Überschreiben: kein zweites create_duel', createDuels === 0, `create=${createDuels}`);
record(
  'Kein Überschreiben: bleibt auf Hub',
  (await page.locator('[data-screen="remote-duell"]').count()) === 1
);

submitMode = 'already';
failSubmit = false;
submitResults = 0;
await page.evaluate(async () => {
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd0000000-0000-4000-8000-000000000001',
    code: 'ABCD',
    seed: '99',
    roundMs: [200, 200, 200, 200, 200],
    submitPending: true,
  });
  await window.__skillcheck.submitRemoteResult([200, 200, 200, 200, 200]);
});
await page.waitForFunction(
  () => {
    const api = window.__skillcheck;
    return !api.loadRemoteDuelPending() && api.state.remoteDuel?.submitOk === true;
  },
  null,
  { timeout: 8000 }
);
record(
  'H3: bereits eingereicht = Erfolg',
  (await page.evaluate(() => !window.__skillcheck.loadRemoteDuelPending() && window.__skillcheck.state.remoteDuel?.submitOk))
);
record('H3: bereits eingereicht löscht Pending', submitResults >= 1);

submitMode = 'gone';
failSubmit = false;
await page.evaluate(() => {
  localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
    duelId: 'd-dead',
    code: 'DEAD',
    seed: '1',
    roundMs: [200, 200, 200, 200, 200],
  }));
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-dead',
    code: 'DEAD',
    seed: '1',
    roundMs: [200, 200, 200, 200, 200],
    submitPending: true,
  });
});
await page.evaluate(() => window.__skillcheck.navigate('remote-duell-einladen'));
await page.evaluate(() => window.__skillcheck.tryFlushPendingSubmit());
await page.waitForTimeout(400);
record(
  'H3: Duell weg → Hub',
  (await page.locator('[data-screen="remote-duell"]').count()) === 1
);
record(
  'H3: Duell weg Toast',
  (await page.locator('#app-toast').textContent())?.includes('nicht mehr')
);
record('H3: Pending weg nach Duell weg', (await page.evaluate(() => !window.__skillcheck.loadRemoteDuelPending())));

await page.waitForFunction(
  () => window.__skillcheck.state.remoteDuel?.submitInFlight !== true,
  null,
  { timeout: 15000 }
);
submitMode = 'ok';
failSubmit = false;
submitHoldMs = 800;
await page.evaluate(() => {
  localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
    duelId: 'd-inflight',
    code: 'FLY1',
    seed: '3',
    roundMs: [200, 200, 200, 200, 200],
  }));
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-inflight',
    code: 'FLY1',
    seed: '3',
    roundMs: [200, 200, 200, 200, 200],
    submitPending: true,
  });
  window.__skillcheck.navigate('remote-duell-einladen');
  void window.__skillcheck.submitRemoteResult([200, 200, 200, 200, 200]);
});
await page.waitForFunction(
  () => window.__skillcheck.state.remoteDuel?.submitInFlight === true,
  null,
  { timeout: 10000 }
);
await page.locator('[data-testid="remote-duell-discard"]').click({ force: true });
await page.waitForSelector('[data-testid="remote-duell-discard"].remote-duell-discard--armed');
await page.locator('[data-testid="remote-duell-discard"]').click({ force: true });
await page.waitForSelector('[data-screen="remote-duell"]');
await page.waitForFunction(
  () => window.__skillcheck.state.remoteDuel?.submitInFlight !== true,
  null,
  { timeout: 15000 }
);
submitHoldMs = 0;
record(
  'H4: Verwerfen während Senden hält Pending weg',
  await page.evaluate(() => !window.__skillcheck.loadRemoteDuelPending())
);
record(
  'H4: Hub ohne erneuten Pending-Banner',
  (await page.locator('[data-testid="remote-hub-pending"]').count()) === 0
);

await page.evaluate(() => {
  localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
    duelId: 'd-discard',
    code: 'DISC',
    seed: '2',
    roundMs: [200, 200, 200, 200, 200],
  }));
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd-discard',
    code: 'DISC',
    seed: '2',
    roundMs: [200, 200, 200, 200, 200],
    submitPending: true,
  });
  window.__skillcheck.navigate('remote-duell-einladen');
});
await page.locator('[data-testid="remote-duell-discard"]').click({ force: true });
await page.waitForSelector('[data-testid="remote-duell-discard"].remote-duell-discard--armed');
await page.locator('[data-testid="remote-duell-discard"]').click({ force: true });
await page.waitForSelector('[data-screen="remote-duell"]');
record('Verwerfen: zurück zum Hub', (await page.evaluate(() => !window.__skillcheck.loadRemoteDuelPending())));

record(
  'Signal-Timeout: Zu langsam im UI',
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const api = window.__skillcheck;
        const run = api.createRemoteDuellRun({ playerName: 'T', seed: 3, duelId: 'x', code: 'SLOW' });
        run._testFast = true;
        run.waits = [0, 0, 0, 0, 0];
        run.waitIndex = 0;
        run.roundIndex = 1;
        api.beginRemoteDuellGo(run, () => {}, () => {});
        setTimeout(() => resolve(run.roundHint === 'slow'), 1300);
      })
  )
);

failSubmit = true;
submitMode = 'err';
await page.evaluate(() => {
  localStorage.setItem('skillcheck-remote-duel-pending-v1', JSON.stringify({
    duelId: 'd0000000-0000-4000-8000-000000000099',
    code: 'K7QM',
    seed: '42424242',
    roundMs: [210, 220, -1, 240, 250],
  }));
  window.__skillcheck.ensureRemoteDuelSession({
    duelId: 'd0000000-0000-4000-8000-000000000099',
    code: 'K7QM',
    seed: '42424242',
    roundMs: [210, 220, -1, 240, 250],
    submitPending: true,
    submitOk: false,
  });
  window.__skillcheck.navigate('remote-duell-einladen');
});
await page.waitForSelector('[data-testid="remote-draft-card"]');
await page.setViewportSize({ width: 375, height: 667 });
record(
  'M7: Einladen ohne Scroll 667',
  await page.evaluate(() => {
    const s = document.querySelector('.remote-duell-invite-screen');
    return s ? s.scrollHeight <= s.clientHeight + 1 : false;
  })
);
await page.evaluate(() => {
  const d = window.__skillcheck.state.remoteDuel;
  d.submitInFlight = true;
  d.submitPending = true;
  d.submitOk = false;
  window.__skillcheck.render();
});
record('N12: „Sendet …“ nur einmal', (await page.getByText('Sendet …').count()) === 1);
await page.evaluate(() => {
  const d = window.__skillcheck.state.remoteDuel;
  d.submitInFlight = false;
  d.submitPending = true;
  window.__skillcheck.render();
});
await page.screenshot({ path: path.join(root, 'scripts/remote-duel-r2-screenshots/375x667-einladen-fehler.png'), fullPage: true });

await page.setViewportSize({ width: 375, height: 553 });
await page.waitForSelector('[data-testid="remote-duell-discard"]');
const discard = page.locator('[data-testid="remote-duell-discard"]');
const inviteMetrics = await page.evaluate(() => {
  const s = document.querySelector('.remote-duell-invite-screen');
  const d = document.querySelector('[data-testid="remote-duell-discard"]');
  const overflowY = s ? getComputedStyle(s).overflowY : '';
  const canScroll = s ? s.scrollHeight > s.clientHeight + 1 : false;
  const clipped = d ? d.getBoundingClientRect().bottom > window.innerHeight + 2 : false;
  return { overflowY, canScroll, clipped };
});
record('M9: overflow-y auto', inviteMetrics.overflowY === 'auto');
const m9Reach = await page.evaluate(() => {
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
record('M9: Knöpfe per Scroll erreichbar', m9Reach);
await discard.scrollIntoViewIfNeeded();
await page.waitForFunction(
  () => {
    const el = document.querySelector('[data-testid="remote-duell-discard"]');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight;
  },
  null,
  { timeout: 5000 }
);
await discard.click({ force: true });
await page.waitForSelector('[data-testid="remote-duell-discard"].remote-duell-discard--armed');
await discard.click({ force: true });
await page.waitForSelector('[data-screen="remote-duell"]');
record('M9: Verwerfen nach Scroll tippbar', true);

await browser.close();
server.kill('SIGTERM');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);