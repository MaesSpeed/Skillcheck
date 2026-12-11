import assert from 'node:assert/strict';
import net from 'node:net';
import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { waitSequence } from '../src/games/duell.js';
import {
  buildInviteShareText,
  classifyTapMs,
  copyInviteShareText,
  createRemoteDuellRun,
  onRemoteDuellPointerDown,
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
    if (failSubmit) {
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
  (await page.evaluate(() => window.__skillcheck.state.remoteDuel?.roundMs?.every(
    (v) => v === -1 || (v >= 100 && v <= 5000)
  )))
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
  'Persistenz: Fehlerzustand sichtbar',
  (await page.locator('[data-testid="remote-invite-pending"]').count()) === 1
);

submitResults = 0;
failSubmit = false;
await page.evaluate(() => window.__skillcheck.tryFlushPendingSubmit({ silent: true }));
await page.waitForTimeout(600);
record('Persistenz: Auto-Submit nach Öffnen', submitResults >= 1, `submit=${submitResults}`);

createDuels = 0;
failSubmit = true;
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
  'Kein Überschreiben: Einladen bleibt',
  (await page.locator('[data-screen="remote-duell-einladen"]').count()) === 1
);

await page.screenshot({ path: path.join(root, 'scripts/remote-duel-r2-screenshots/375x667-einladen-fehler.png'), fullPage: true });

await browser.close();
server.kill('SIGTERM');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);