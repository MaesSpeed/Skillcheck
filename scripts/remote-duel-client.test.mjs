import assert from 'node:assert/strict';

if (typeof globalThis.localStorage === 'undefined') {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}
import {
  createSupabaseClient,
  SupabaseClientError,
} from '../src/lib/supabaseClient.js';
import {
  normalizePlayerName,
  saveRemotePlayer,
  loadRemotePlayer,
  hasRemotePlayer,
} from '../src/lib/remotePlayer.js';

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

function authOkBody() {
  return {
    access_token: 'access-1',
    refresh_token: 'refresh-1',
    expires_in: 3600,
    user: { id: 'u1' },
  };
}

record(
  'Session speichern und laden',
  (() => {
    const storage = mockStorage();
    const client = createSupabaseClient({ storage });
    client.saveSession({ access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 60000 });
    const loaded = client.loadSession();
    return loaded?.access_token === 'a' && loaded?.refresh_token === 'r';
  })()
);

record(
  'hasStoredSession ohne Daten',
  (() => {
    const storage = mockStorage();
    const client = createSupabaseClient({ storage });
    return client.hasStoredSession() === false;
  })()
);

{
  const storage = mockStorage();
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/auth/v1/token?grant_type=refresh_token')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'access-2',
          refresh_token: 'refresh-2',
          expires_in: 3600,
        }),
      };
    }
    if (url.endsWith('/rest/v1/rpc/my_counts')) {
      const auth = init.headers.Authorization;
      if (auth === 'Bearer access-old') {
        return { ok: false, status: 401, json: async () => ({ message: 'jwt expired' }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ dran: 1, neu: 0 }),
      };
    }
    throw new Error(`unexpected ${url}`);
  };

  const client = createSupabaseClient({ storage, fetch: fetchImpl });
  client.saveSession({
    access_token: 'access-old',
    refresh_token: 'refresh-old',
    expires_at: Date.now() + 3600_000,
  });

  const data = await client.rpc('my_counts', {});
  const refreshed = client.loadSession();
  record(
    'Refresh nach 401 vor RPC-Retry',
    data.dran === 1 &&
      refreshed.access_token === 'access-2' &&
      calls.some((c) => c.url.includes('grant_type=refresh_token'))
  );
}

{
  let seenHeaders = null;
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/auth/v1/signup')) {
      return { ok: true, status: 200, json: async () => authOkBody() };
    }
    if (url.endsWith('/rest/v1/rpc/ping')) {
      seenHeaders = init.headers;
      return { ok: true, status: 200, json: async () => true };
    }
    throw new Error(url);
  };
  const client = createSupabaseClient({ storage: mockStorage(), apiKey: 'test-key', fetch: fetchImpl });
  await client.rpc('ping');
  record(
    'RPC sendet apikey und Bearer',
    seenHeaders?.apikey === 'test-key' && seenHeaders?.Authorization?.startsWith('Bearer ')
  );
}

{
  const client = createSupabaseClient({
    storage: mockStorage(),
    fetch: async () => {
      throw new TypeError('network');
    },
  });
  let err;
  try {
    await client.signUpAnonymous();
  } catch (e) {
    err = e;
  }
  record('Offline wirft SupabaseClientError', err?.code === 'offline' && err instanceof SupabaseClientError);
}

record(
  'Spielername normalisieren',
  normalizePlayerName('  Anna ') === 'Anna' &&
    normalizePlayerName('') === null &&
    normalizePlayerName('1234567890123') === null
);

saveRemotePlayer('LocalTest');
record('Remote-Spieler lokal merken', hasRemotePlayer() && loadRemotePlayer().name === 'LocalTest');

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);