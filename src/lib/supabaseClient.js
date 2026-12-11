const SUPABASE_URL = 'https://zozaawdrywyyntybrcng.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_ilF2IG_BAK5wNaSDIaovCA_AGPX10wS';
export const SESSION_STORAGE_KEY = 'skillcheck-supabase-session-v1';

const EXPIRY_BUFFER_MS = 60_000;

/** PostgREST liefert SETOF/Rückgabezeilen oft als Array mit einem Objekt. */
export function normalizeRpcResult(body) {
  if (Array.isArray(body) && body.length === 1 && body[0] && typeof body[0] === 'object') {
    return body[0];
  }
  return body;
}

export class SupabaseClientError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'SupabaseClientError';
    this.code = code;
    this.cause = cause;
  }
}

export function createSupabaseClient(options = {}) {
  const url = options.url ?? SUPABASE_URL;
  const apiKey = options.apiKey ?? SUPABASE_PUBLISHABLE_KEY;
  const sessionKey = options.sessionKey ?? SESSION_STORAGE_KEY;
  const storage = options.storage ?? globalThis.localStorage;
  const fetchImpl = options.fetch ?? globalThis.fetch;

  function loadSession() {
    try {
      const raw = storage?.getItem(sessionKey);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data?.access_token || !data?.refresh_token) return null;
      return data;
    } catch {
      return null;
    }
  }

  function saveSession(session) {
    storage?.setItem(sessionKey, JSON.stringify(session));
  }

  function clearSession() {
    storage?.removeItem(sessionKey);
  }

  function hasStoredSession() {
    return loadSession() !== null;
  }

  function sessionFromAuthPayload(payload) {
    const expiresAt = Date.now() + (payload.expires_in ?? 3600) * 1000;
    return {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
      expires_at: expiresAt,
      user: payload.user ?? null,
    };
  }

  function isExpired(session) {
    if (!session?.expires_at) return true;
    return Date.now() >= session.expires_at - EXPIRY_BUFFER_MS;
  }

  async function request(path, init = {}) {
    if (!fetchImpl) {
      throw new SupabaseClientError('offline', 'Keine Netzwerkverbindung');
    }
    let res;
    try {
      res = await fetchImpl(`${url}${path}`, init);
    } catch (err) {
      throw new SupabaseClientError('offline', 'Netzwerk nicht erreichbar', err);
    }
    return res;
  }

  async function signUpAnonymous() {
    const res = await request('/auth/v1/signup', {
      method: 'POST',
      headers: {
        apikey: apiKey,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new SupabaseClientError('auth', body.msg || body.error_description || 'Anmeldung fehlgeschlagen');
    }
    const session = sessionFromAuthPayload(body);
    saveSession(session);
    return session;
  }

  async function refreshSession(refreshToken) {
    const res = await request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: {
        apikey: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      clearSession();
      throw new SupabaseClientError('auth', body.msg || 'Sitzung abgelaufen');
    }
    const session = sessionFromAuthPayload(body);
    saveSession(session);
    return session;
  }

  async function ensureSession() {
    let session = loadSession();
    if (!session) {
      return signUpAnonymous();
    }
    if (isExpired(session)) {
      try {
        session = await refreshSession(session.refresh_token);
      } catch {
        return signUpAnonymous();
      }
    }
    return session;
  }

  async function rpc(name, params = {}, attempt = 0) {
    const session = await ensureSession();
    const res = await request(`/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });

    if (res.status === 401 && attempt === 0) {
      const current = loadSession();
      if (current?.refresh_token) {
        try {
          await refreshSession(current.refresh_token);
        } catch {
          await signUpAnonymous();
        }
      } else {
        await signUpAnonymous();
      }
      return rpc(name, params, attempt + 1);
    }

    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const msg =
        (body && (body.message || body.msg || body.error)) || `RPC ${name} fehlgeschlagen (${res.status})`;
      throw new SupabaseClientError('rpc', msg);
    }
    return normalizeRpcResult(body);
  }

  return {
    loadSession,
    saveSession,
    clearSession,
    hasStoredSession,
    isExpired,
    signUpAnonymous,
    refreshSession,
    ensureSession,
    rpc,
    sessionKey,
    apiKey,
    url,
  };
}

export const supabase = createSupabaseClient();