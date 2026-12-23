import { recordServerTimeSample, serverTimeFromRpcBody } from './serverClock.js';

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

function err(code, message, extra = {}) {
  const e = new Error(message);
  e.code = code;
  Object.assign(e, extra);
  return e;
}

function decodeJwtPayload(accessToken) {
  if (!accessToken) return null;
  const part = accessToken.split('.')[1];
  if (!part) return null;
  try {
    return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return null;
  }
}

function userFromAuthPayload(payload, prev = {}) {
  const u = payload?.user;
  const email = (u?.email || payload?.email || prev.email || '').trim() || null;
  const isAnonymous =
    u?.is_anonymous === true ||
    payload?.is_anonymous === true ||
    prev.is_anonymous === true ||
    (!email && u?.is_anonymous !== false);
  return {
    email,
    is_anonymous: email ? false : isAnonymous,
  };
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
  const sessionFromPayload = (payload, prev = null) => {
    const meta = userFromAuthPayload(payload, prev ?? loadSession() ?? {});
    return {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
      expires_at: Date.now() + (payload.expires_in ?? 3600) * 1000,
      email: meta.email,
      is_anonymous: meta.is_anonymous,
    };
  };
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

  async function authRequest(path, init = {}, authRetry = true) {
    const session = await getSession();
    const res = await request(path, {
      ...init,
      headers: {
        ...AUTH_HEADERS,
        Authorization: `Bearer ${session.access_token}`,
        ...(init.headers || {}),
      },
    });
    if (res.status === 401 && authRetry) {
      try {
        await refreshSession(session.refresh_token);
      } catch {
        await signUpAnonymous();
      }
      return authRequest(path, init, false);
    }
    const body = await res.json().catch(() => ({}));
    return { res, body };
  }

  async function fetchAuthUser() {
    const { res, body } = await authRequest('/auth/v1/user', { method: 'GET', headers: { Accept: 'application/json' } });
    if (!res.ok) throw err('auth', body?.msg || body?.message || 'Nutzerdaten nicht geladen');
    return body;
  }

  async function getAuthState() {
    await getSession();
    let session = loadSession();
    let user = null;
    try {
      user = await fetchAuthUser();
      if (user && session) {
        session = {
          ...session,
          email: user.email || session.email || null,
          is_anonymous: user.is_anonymous === true && !user.email,
        };
        saveSession(session);
      }
    } catch {
      const jwt = decodeJwtPayload(session?.access_token);
      if (jwt && session) {
        session = {
          ...session,
          email: session.email ?? jwt.email ?? null,
          is_anonymous: jwt.is_anonymous === true && !jwt.email,
        };
      }
    }
    const jwt = decodeJwtPayload(session?.access_token);
    const email = (user?.email || session?.email || jwt?.email || '').trim() || null;
    const isAnonymous =
      user != null ? Boolean(user.is_anonymous) && !email : session?.is_anonymous !== false && !email;
    return {
      userId: jwt?.sub ?? null,
      email,
      isAnonymous,
      connected: Boolean(email),
      session,
    };
  }

  async function requestEmailLink(email) {
    const trimmed = String(email || '').trim();
    const { res, body } = await authRequest('/auth/v1/user', {
      method: 'PUT',
      body: JSON.stringify({ email: trimmed }),
    });
    if (res.status === 429) throw err('rate', 'Zu viele Anfragen');
    if (res.status === 422 || res.status === 400) {
      const msg = body?.msg || body?.message || body?.error_description || '';
      const code = String(body?.error_code || body?.code || '').toLowerCase();
      const exists =
        code === 'email_exists' ||
        String(msg).toLowerCase().includes('already been registered') ||
        String(msg).toLowerCase().includes('already registered');
      if (exists) {
        throw err('email_exists', msg || 'E-Mail bereits registriert', {
          error_code: code,
          status: res.status,
        });
      }
      throw err('auth', msg || 'Anfrage fehlgeschlagen');
    }
    if (!res.ok) throw err('auth', body?.msg || body?.message || 'Code konnte nicht gesendet werden');
    return { verifyType: 'email_change', email: trimmed };
  }

  async function requestEmailSignIn(email, { createUser = false } = {}) {
    const trimmed = String(email || '').trim();
    const res = await request('/auth/v1/otp', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ email: trimmed, create_user: !!createUser }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 429) throw err('rate', 'Zu viele Anfragen');
    if (!res.ok) throw err('auth', body.msg || body.error_description || body.message || 'Code konnte nicht gesendet werden');
    return { verifyType: 'email', email: trimmed };
  }

  async function requestEmailLinkOrSignIn(email) {
    try {
      return { ...(await requestEmailLink(email)), authMode: 'upgrade', usedFallback: false };
    } catch (e) {
      if (e.code !== 'email_exists') throw e;
      await requestEmailSignIn(email, { createUser: false });
      return { verifyType: 'email', email: String(email).trim(), authMode: 'signin', usedFallback: true };
    }
  }

  async function verifyEmailOtp(email, token, type) {
    const res = await request('/auth/v1/verify', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ email: String(email).trim(), token: String(token).trim(), type }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 429) throw err('rate', 'Zu viele Anfragen');
    if (!res.ok) {
      const msg = body.msg || body.error_description || body.message || 'Verifizierung fehlgeschlagen';
      throw err('otp', msg);
    }
    const prev = loadSession();
    const session = sessionFromPayload(body, prev);
    saveSession(session);
    return { session, user: body.user ?? null };
  }

  async function signOut() {
    const session = loadSession();
    try {
      if (session?.access_token) {
        await request('/auth/v1/logout', {
          method: 'POST',
          headers: {
            ...AUTH_HEADERS,
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ refresh_token: session.refresh_token }),
        });
      }
    } catch {
      /* weiter mit neuem Gast */
    }
    clearSession();
    return signUpAnonymous();
  }

  async function fetchPlayerProfile(userId) {
    const uid = userId || getAuthUserId();
    if (!uid) return { name: null, mmr: null };
    const qPlayer = `id=eq.${encodeURIComponent(uid)}&select=name,color`;
    const qStats = `player_id=eq.${encodeURIComponent(uid)}&select=mmr`;
    let name = null;
    let mmr = null;
    try {
      const players = await authGet(`/rest/v1/players?${qPlayer}`);
      const row = Array.isArray(players) ? players[0] : players;
      if (row?.name) name = String(row.name);
    } catch {
      /* optional */
    }
    try {
      const stats = await authGet(`/rest/v1/live_player_stats?${qStats}`);
      const row = Array.isArray(stats) ? stats[0] : stats;
      if (row?.mmr != null) mmr = Number(row.mmr);
    } catch {
      /* optional */
    }
    return { name, mmr };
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
    const sentAt = Date.now();
    const res = await request(`/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { ...AUTH_HEADERS, Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(params),
    });
    const receivedAt = Date.now();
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
      throw err('rpc', body?.message || body?.msg || body?.error || `RPC ${name} fehlgeschlagen`, {
        pgCode: body?.code ?? null,
        status: res.status,
      });
    }
    const row = rpcRow(body);
    recordServerTimeSample(serverTimeFromRpcBody(row), sentAt, receivedAt);
    return row;
  }

  return {
    ensureSession,
    rpc,
    hasStoredSession,
    getAuthUserId,
    getAuthState,
    requestEmailLink,
    requestEmailSignIn,
    requestEmailLinkOrSignIn,
    verifyEmailOtp,
    signOut,
    fetchPlayerProfile,
    fetchAuthUser,
    fetchDuelSeed,
    fetchDuelOpenMeta,
    fetchDuelResults,
    fetchOpenDuelCodes,
  };
}

export const supabase = createSupabaseClient();