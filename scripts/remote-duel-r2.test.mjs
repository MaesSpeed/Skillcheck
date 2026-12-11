import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { waitSequence } from '../src/games/duell.js';
import {
  buildInviteShareText,
  copyInviteShareText,
  createRemoteDuellRun,
  onRemoteDuellPointerDown,
  REMOTE_DUEL_ROUNDS,
  seedToRngSeed,
  waitsForDuelSeed,
} from '../src/games/remoteDuellRun.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const seedA = '9223372036854775807';
const w1 = waitsForDuelSeed(seedA);
const w2 = waitsForDuelSeed(seedA);
record(
  'gleicher Seed → gleiche Wartezeiten',
  w1.length === 5 && w1.every((v, i) => v === w2[i])
);

const seed32 = seedToRngSeed(seedA);
record(
  'Seed-Gleichheit waitSequence',
  waitSequence(seed32, 5).every((v, i) => v === waitSequence(seed32, 5)[i])
);

{
  const run = createRemoteDuellRun({ playerName: 'T', seed: 42, duelId: 'x', code: 'ABCD' });
  run.phase = 'wait';
  run._goStarted = true;
  onRemoteDuellPointerDown(run, 1, () => {}, () => {});
  record('Frühstart → -1 in round_ms', run.roundMs[0] === -1);
}

{
  const run = createRemoteDuellRun({ playerName: 'T', seed: 42, duelId: 'x', code: 'ABCD' });
  run.phase = 'active';
  run.signalAt = performance.now() - 180;
  onRemoteDuellPointerDown(run, 1, () => {}, () => {});
  record('Treffer speichert ms', run.roundMs.length === 1 && run.roundMs[0] >= 100 && run.roundMs[0] <= 5000);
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
  record('round_ms-Länge 5', run.roundMs.length === 5, `len=${run.roundMs.length}`);
}

record(
  'Share-Text enthält Code und Link',
  buildInviteShareText('Max', 'K7QM').includes('K7QM') &&
    buildInviteShareText('Max', 'K7QM').includes('Skillcheck')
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

const server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4182'], {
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

const url = 'http://127.0.0.1:4182/Skillcheck/?screenshot=1';
let createDuels = 0;
let submitResults = 0;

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
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        duel_id: post.p_duel_id,
        player_id: 'p',
        round_ms: post.p_round_ms,
        avg_ms: 200,
      }),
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
  run.waits = [1, 1, 1, 1, 1];
  run._goStarted = true;
  run.phase = 'wait';
  run.waitIndex = 0;
  run.roundIndex = 1;
  run.roundMs = [];
  api.render();
  for (let i = 0; i < 5; i += 1) {
    await new Promise((r) => setTimeout(r, 12));
    if (i === 2) {
      api.onRemoteDuellPointerDown(run, 1, () => api.render(), () => {});
    } else {
      run.phase = 'active';
      run.signalAt = performance.now() - (200 + i * 5);
      api.onRemoteDuellPointerDown(run, 1, () => api.render(), () => {});
    }
    await new Promise((r) => setTimeout(r, 8));
  }
  if (run.roundMs.length < 5) {
    throw new Error(`round_ms ${run.roundMs.length}`);
  }
  run.phase = 'finished';
  await api.finishRemoteRunAndSubmit?.();
  if (api.state.route !== 'remote-duell-einladen') {
    await api.submitRemoteResult([...run.roundMs], { toInvite: true });
  }
});

await page.waitForSelector('[data-screen="remote-duell-einladen"]', { timeout: 8000 });
const codeText = await page.locator('[data-testid="remote-invite-code"]').innerText();
record('E2E: Einladen-Screen mit Code', codeText.replace(/\s/g, '').includes('K7QM'));
record('E2E: genau 1 create_duel', createDuels === 1, `count=${createDuels}`);
record('E2E: genau 1 submit_result', submitResults === 1, `count=${submitResults}`);

await browser.close();
server.kill('SIGTERM');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);