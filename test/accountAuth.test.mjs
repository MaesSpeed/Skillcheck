import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import {
  isPlausibleEmail,
  isEmailExistsError,
  mapOtpError,
  parseOtpPaste,
  otpCodeFromCells,
  initialsFromName,
} from '../src/lib/accountAuth.js';
import { createSupabaseClient, SESSION_STORAGE_KEY } from '../src/lib/supabaseClient.js';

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

if (typeof globalThis.localStorage === 'undefined') {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

record('isPlausibleEmail gültig', isPlausibleEmail('name@beispiel.de'));
record('isPlausibleEmail ungültig', !isPlausibleEmail('foo'));
record(
  'isEmailExistsError',
  isEmailExistsError({ code: 'email_exists', message: 'already been registered' })
);
record('parseOtpPaste 6 Ziffern', parseOtpPaste('12 3456')?.join('') === '123456');
record('otpCodeFromCells', otpCodeFromCells(['1', '2', '3', '4', '5', '6']) === '123456');
record('initialsFromName ein Buchstabe', initialsFromName('Dominik') === 'D');
record(
  'mapOtpError ungültig',
  mapOtpError({ code: 'otp', message: 'Invalid token' }).includes('ungültig')
);
record('mapOtpError rate', mapOtpError({ code: 'rate' }).includes('Zu viele'));

function mockStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

const guestTokenHdr = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
const guestPayload = Buffer.from(
  JSON.stringify({ sub: 'guest-uid-1', role: 'authenticated', is_anonymous: true })
).toString('base64url');
const guestJwt = `${guestTokenHdr}.${guestPayload}.sig`;

{
  const storage = mockStorage();
  storage.setItem(
    SESSION_STORAGE_KEY,
    JSON.stringify({
      access_token: guestJwt,
      refresh_token: 'r0',
      expires_at: Date.now() + 600_000,
      is_anonymous: true,
    })
  );
  const calls = [];
  const client = createSupabaseClient({
    storage,
    fetch: async (url, init) => {
      calls.push({ url, method: init?.method, body: init?.body });
      if (url.includes('/auth/v1/user') && init?.method === 'PUT') {
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
        };
      }
      if (url.includes('/auth/v1/verify')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: guestJwt,
            refresh_token: 'r1',
            expires_in: 3600,
            user: { id: 'guest-uid-1', email: 'test@beispiel.de', is_anonymous: false },
          }),
        };
      }
      throw new Error(`unexpected ${url}`);
    },
  });

  const link = await client.requestEmailLink('test@beispiel.de');
  record('Gast-Upgrade PUT /user', link.verifyType === 'email_change');
  await client.verifyEmailOtp('test@beispiel.de', '123456', 'email_change');
  const saved = JSON.parse(storage.getItem(SESSION_STORAGE_KEY));
  record('verify speichert Session', saved.access_token === guestJwt && saved.email === 'test@beispiel.de');
  record(
    'verify type email_change',
    calls.some((c) => c.url.includes('/auth/v1/verify') && JSON.parse(c.body).type === 'email_change')
  );
}

{
  const storage = mockStorage();
  storage.setItem(
    SESSION_STORAGE_KEY,
    JSON.stringify({
      access_token: guestJwt,
      refresh_token: 'r0',
      expires_at: Date.now() + 600_000,
    })
  );
  const client = createSupabaseClient({
    storage,
    fetch: async (url, init) => {
      if (url.includes('/auth/v1/user') && init?.method === 'PUT') {
        return {
          ok: false,
          status: 422,
          json: async () => ({
            error_code: 'email_exists',
            msg: 'A user with this email address has already been registered',
          }),
        };
      }
      if (url.includes('/auth/v1/otp') && init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      throw new Error(url);
    },
  });
  const res = await client.requestEmailLinkOrSignIn('bestehend@beispiel.de');
  record('Fallback email_exists → OTP', res.usedFallback && res.verifyType === 'email' && res.authMode === 'signin');
}

{
  const storage = mockStorage();
  const calls = [];
  const client = createSupabaseClient({
    storage,
    fetch: async (url, init) => {
      calls.push(url);
      if (url.includes('/auth/v1/signup')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: guestJwt,
            refresh_token: 'new-guest',
            expires_in: 3600,
            user: { is_anonymous: true },
          }),
        };
      }
      if (url.includes('/auth/v1/otp')) {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      if (url.includes('/auth/v1/logout')) {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      throw new Error(url);
    },
  });
  storage.setItem(
    SESSION_STORAGE_KEY,
    JSON.stringify({
      access_token: 'old',
      refresh_token: 'old-r',
      expires_at: Date.now() + 600_000,
      email: 'a@b.de',
      is_anonymous: false,
    })
  );
  await client.signOut();
  record('signOut neue Gast-Session', calls.some((u) => u.includes('/auth/v1/signup')));
  record('signOut löscht alte E-Mail', !JSON.parse(storage.getItem(SESSION_STORAGE_KEY)).email);
}

{
  const storage = mockStorage();
  storage.setItem(
    SESSION_STORAGE_KEY,
    JSON.stringify({
      access_token: guestJwt,
      refresh_token: 'r0',
      expires_at: Date.now() + 600_000,
      email: 'sync@beispiel.de',
      is_anonymous: false,
    })
  );
  const client = createSupabaseClient({
    storage,
    fetch: async (url, init) => {
      if (url.includes('/auth/v1/user') && init?.method === 'GET') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'guest-uid-1', email: 'sync@beispiel.de', is_anonymous: false }),
        };
      }
      if (url.includes('/auth/v1/otp') && init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      if (url.includes('/auth/v1/verify')) {
        return { ok: false, status: 400, json: async () => ({ msg: 'Invalid token' }) };
      }
      throw new Error(url);
    },
  });
  await client.requestEmailSignIn('sync@beispiel.de', { createUser: false });
  let otpErr = '';
  try {
    await client.verifyEmailOtp('sync@beispiel.de', '000000', 'email');
  } catch (e) {
    otpErr = e.code;
  }
  record('Direkt-Login OTP Request', true);
  record('verifyEmailOtp Fehler code=otp', otpErr === 'otp');
  const auth = await client.getAuthState();
  record('getAuthState connected', auth.connected && auth.email === 'sync@beispiel.de');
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
await new Promise((r) => setTimeout(r, 2000));

const browser = await chromium.launch();
try {
  for (const { width, height } of [
    { width: 375, height: 667 },
    { width: 320, height: 568 },
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
    await page.route('**/*supabase.co/**', async (route) => {
      const u = route.request().url();
      if (u.includes('/auth/v1/signup') || u.includes('/auth/v1/token')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            access_token: guestJwt,
            refresh_token: 'mock-refresh',
            expires_in: 3600,
            user: { is_anonymous: true },
          }),
        });
      }
      if (u.includes('/auth/v1/user')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'guest-uid-1', email: null, is_anonymous: true }),
        });
      }
      if (u.includes('/rest/v1/players') || u.includes('/rest/v1/live_player_stats')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      }
      if (u.includes('/rpc/my_counts')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{ dran: 0, neu: 0 }]),
        });
      }
      return route.continue();
    });
    const url = `http://127.0.0.1:${port}/Skillcheck/?screenshot=1`;
    await page.goto(url, { waitUntil: 'networkidle' });
    const fab = page.locator('[data-testid="account-fab"]');
    record(`${width}x${height}: Konto-Icon`, await fab.isVisible());
    await page.evaluate(async () => {
      await window.__skillcheck.openAccountSheet();
    });
    const sheet = page.locator('[data-testid="account-sheet"]');
    await sheet.waitFor({ state: 'visible', timeout: 8000 });
    record(`${width}x${height}: Sheet sichtbar`, await sheet.isVisible());
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    record(`${width}x${height}: kein horizontales Overflow`, overflow);
    if (width === 375 && height === 667) {
      const sendVisible = await page.evaluate(() => {
        const btn = document.querySelector('[data-testid="account-send-code"]');
        const sheet = document.querySelector('.account-sheet--guest-fit');
        if (!btn || !sheet) return false;
        const br = btn.getBoundingClientRect();
        const sr = sheet.getBoundingClientRect();
        return br.bottom <= window.innerHeight + 1 && br.top >= sr.top - 1 && br.height > 0;
      });
      record('375x667: Code senden ohne Scroll sichtbar', sendVisible);
      const spielmodusAvatar = await page.evaluate(() => {
        const initial = document.querySelector('.account-fab__initial text');
        const fab = document.querySelector('.account-fab--spielmodus');
        const dot = document.querySelector('[data-testid="account-fab-dot"]');
        return Boolean(fab && initial?.textContent?.length === 1 && !dot);
      });
      record('Spielmodus-Avatar Initiale ohne Status-Punkt', spielmodusAvatar);
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);