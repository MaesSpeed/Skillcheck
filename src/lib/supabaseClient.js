export const SUPABASE_URL = 'https://zozaawdrywyyntybrcng.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_ilF2IG_BAK5wNaSDIaovCA_AGPX10wS';
export const SESSION_STORAGE_KEY = 'skillcheck-supabase-session-v1';

const EXPIRY_BUFFER_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8000;
const AUTH_HEADERS = { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' };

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

  const loadSession = () => {
    try {
      const raw = storage?.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      return data?.access_token && data?.refresh_token ? data : null;
    } catch {
      return null;
    }
  };

  const saveSession = (session) => storage?.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  const clearSession = () => storage?.removeItem(SESSION_STORAGE_KEY);
  const hasStoredSession = () => loadSession() !== null;

  function getAuthUserId() {
    const token = loadSession()?.access_token;
    if (!token) return null;
    const part = token.split('.')[1];
    if (!part) return null;
    try {
      const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
      return json?.sub ?? null;
    } catch {
      return null;
    }
  }
  const sessionFromPayload = (payload) => ({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
    expires_at: Date.now() + (payload.expires_in ?? 3600) * 1000,
  });
  const isExpired = (session) => !session?.expires_at || Date.now() >= session.expires_at - EXPIRY_BUFFER_MS;

  async function request(path, init = {}) {
    if (!fetchImpl) throw err('offline', 'Keine Netzwerkverbindung');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetchImpl(`${SUPABASE_URL}${path}`, { ...init, signal: ac.signal });
    } catch (e) {
      if (e?.name === 'AbortError') throw err('timeout', 'Zeitüberschreitung');
      throw err('offline', 'Netzwerk nicht erreichbar');
    } finally {
      clearTimeout(timer);
    }
  }

  async function signUpAnonymous() {
    const res = await request('/auth/v1/signup', { method: 'POST', headers: AUTH_HEADERS, body: '{}' });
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
      headers: AUTH_HEADERS,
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
    if (opts.forceNew || !session) return signUpAnonymous();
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

  async function authGet(path, authRetry = true) {
    const session = await getSession();
    const res = await request(path, {
      method: 'GET',
      headers: {
        ...AUTH_HEADERS,
        Authorization: `Bearer ${session.access_token}`,
        Accept: 'application/json',
      },
    });
    if (res.status === 401 && authRetry) {
      await signUpAnonymous();
      return authGet(path, false);
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw err('rpc', body?.message || body?.msg || 'Anfrage fehlgeschlagen');
    return body;
  }

  async function fetchDuelSeed(duelId) {
    if (!duelId) return null;
    const meta = await fetchDuelOpenMeta(duelId);
    return meta?.seed ?? null;
  }

  async function fetchDuelOpenMeta(duelId) {
    if (!duelId) return null;
    const q = `id=eq.${encodeURIComponent(duelId)}&select=code,seed`;
    const body = await authGet(`/rest/v1/duels?${q}`);
    const row = Array.isArray(body) ? body[0] : body;
    if (!row) return null;
    return { code: row.code ?? null, seed: row.seed ?? null };
  }

  async function fetchDuelResults(duelId) {
    if (!duelId) return [];
    const q = `duel_id=eq.${encodeURIComponent(duelId)}&select=player_id,avg_ms,round_ms`;
    const body = await authGet(`/rest/v1/duel_results?${q}`);
    return Array.isArray(body) ? body : body ? [body] : [];
  }

  async function fetchOpenDuelCodes() {
    const body = await authGet('/rest/v1/duels?status=eq.open&code=not.is.null&select=code');
    if (!Array.isArray(body)) return [];
    return body.map((r) => String(r.code || '').toUpperCase()).filter((c) => c.length === 4);
  }

  async function rpc(name, params = {}, authRetry = true) {
    const session = await getSession();
    const res = await request(`/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { ...AUTH_HEADERS, Authorization: `Bearer ${session.access_token}` },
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
    if (!res.ok) throw err('rpc', body?.message || body?.msg || body?.error || `RPC ${name} fehlgeschlagen`);
    return rpcRow(body);
  }

  return {
    ensureSession,
    rpc,
    hasStoredSession,
    getAuthUserId,
    fetchDuelSeed,
    fetchDuelOpenMeta,
    fetchDuelResults,
    fetchOpenDuelCodes,
  };
}

export const supabase = createSupabaseClient();