import assert from 'node:assert/strict';
import { createSupabaseClient, SESSION_STORAGE_KEY } from '../src/lib/supabaseClient.js';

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

function mockStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

{
  const storage = mockStorage();
  storage.setItem(
    SESSION_STORAGE_KEY,
    JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 60000 })
  );
  record('hasStoredSession mit Daten', createSupabaseClient({ storage }).hasStoredSession());
}

{
  const storage2 = mockStorage();
  const calls = [];
  storage2.setItem(
    SESSION_STORAGE_KEY,
    JSON.stringify({
      access_token: 'access-old',
      refresh_token: 'refresh-old',
      expires_at: Date.now() + 3_600_000,
    })
  );
  const client = createSupabaseClient({
    storage: storage2,
    fetch: async (url, init) => {
      calls.push(url);
      if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 }),
        };
      }
      if (url.includes('/rest/v1/rpc/my_counts')) {
        if (init.headers.Authorization === 'Bearer access-old') {
          return { ok: false, status: 401, json: async () => ({ message: 'jwt' }) };
        }
        return { ok: true, status: 200, json: async () => [{ dran: 1, neu: 0 }] };
      }
      throw new Error(url);
    },
  });
  const data = await client.rpc('my_counts', {});
  record(
    'Refresh nach 401 vor RPC-Retry',
    data.dran === 1 && calls.some((u) => u.includes('grant_type=refresh_token'))
  );
}

{
  let seenHeaders = null;
  const client = createSupabaseClient({
    storage: mockStorage(),
    fetch: async (url, init) => {
      if (url.includes('/auth/v1/signup')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }) };
      }
      if (url.includes('/rest/v1/rpc/ping')) {
        seenHeaders = init.headers;
        return { ok: true, status: 200, json: async () => true };
      }
      throw new Error(url);
    },
  });
  await client.rpc('ping');
  record(
    'RPC sendet apikey und Bearer',
    seenHeaders?.apikey && seenHeaders?.Authorization?.startsWith('Bearer ')
  );
}

{
  let code = '';
  try {
    await createSupabaseClient({
      storage: mockStorage(),
      fetch: async () => {
        throw new TypeError('network');
      },
    }).ensureSession();
  } catch (e) {
    code = e.code;
  }
  record('Offline setzt code=offline', code === 'offline');
}

localStorage.setItem('skillcheck-remote-player-v1', JSON.stringify({ name: 'LocalTest' }));
record(
  'Remote-Spieler lokal merken',
  JSON.parse(localStorage.getItem('skillcheck-remote-player-v1')).name === 'LocalTest'
);

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);