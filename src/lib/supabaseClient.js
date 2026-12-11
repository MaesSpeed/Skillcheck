const SUPABASE_URL = 'https://zozaawdrywyyntybrcng.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_ilF2IG_BAK5wNaSDIaovCA_AGPX10wS';
export const SESSION_STORAGE_KEY = 'skillcheck-supabase-session-v1';

const EXPIRY_BUFFER_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8000;

function rpcRow(body) {
  if (Array.isArray(body) && body.length === 1 && body[0] && typeof body[0] === 'object') return body[0];
  return body;
}

function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

export function createSupabaseClient(options = {}) {
  const storage = options.storage ?? globalThis.localStorage;
  const fetchImpl = options.fetch ?? globalThis.fetch;

  function loadSession() {
    try {
      const raw = storage?.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data?.access_token || !data?.refresh_token) return null;
      return data;
    } catch {
      return null;
    }
  }

  function saveSession(session) {
    storage?.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  }

  function clearSession() {
    storage?.removeItem(SESSION_STORAGE_KEY);
  }

  function hasStoredSession() {
    return loadSession() !== null;
  }

  function sessionFromPayload(payload) {
    return {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
      expires_at: Date.now() + (payload.expires_in ?? 3600) * 1000,
    };
  }

  function isExpired(session) {
    return !session?.expires_at || Date.now() >= session.expires_at - EXPIRY_BUFFER_MS;
  }

  async function request(path, init = {}) {
    if (!fetchImpl) throw err('offline', 'Keine Netzwerkverbindung');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${SUPABASE_URL}${path}`, { ...init, signal: ac.signal });
      return res;
    } catch (e) {
      if (e?.name === 'AbortError') throw err('timeout', 'Zeitüberschreitung');
      throw err('offline', 'Netzwerk nicht erreichbar');
    } finally {
      clearTimeout(timer);
    }
  }

  async function signUpAnonymous() {
    const res = await request('/auth/v1/signup', {
      method: 'POST',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: '{}',
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 429) throw err('rate', 'Zu viele Anfragen');
    if (!res.ok) throw err('auth', body.msg || body.error_description || 'Anmeldung fehlgeschlagen');
    const session = sessionFromPayload(body);
    saveSession(session);
    return session;
  }

  async function refreshSession(refreshToken) {
    const res = await request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      clearSession();
      throw err('auth', body.msg || 'Sitzung abgelaufen');
    }
    const session = sessionFromPayload(body);
    saveSession(session);
    return session;
  }

  async function getSession(opts = {}) {
    let session = loadSession();
    if (opts.forceNew || !session) {
      return signUpAnonymous();
    }
    if (opts.forceRefresh || isExpired(session)) {
      try {
        return await refreshSession(session.refresh_token);
      } catch {
        return signUpAnonymous();
      }
    }
    return session;
  }

  async function ensureSession() {
    return getSession();
  }

  async function rpc(name, params = {}, authRetry = true) {
    const session = await getSession();
    const res = await request(`/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });

    if (res.status === 401 && authRetry) {
      const current = loadSession();
      try {
        if (current?.refresh_token) await refreshSession(current.refresh_token);
        else await signUpAnonymous();
      } catch {
        await signUpAnonymous();
      }
      return rpc(name, params, false);
    }

    const body = await res.json().catch(() => null);
    if (res.status === 429) throw err('rate', 'Zu viele Anfragen');
    if (!res.ok) {
      const msg = body?.message || body?.msg || body?.error || `RPC ${name} fehlgeschlagen`;
      throw err('rpc', msg);
    }
    return rpcRow(body);
  }

  return { ensureSession, rpc, hasStoredSession };
}

export const supabase = createSupabaseClient();