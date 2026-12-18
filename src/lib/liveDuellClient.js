/**
 * Live-Duell: RPC-Wrapper, Realtime-Abos und Presence (Paket L1).
 * Vertrag: supabase/migrations/20261218120000_live_duel.sql, docs/live-duel-db.md
 */
import {
  supabase,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
} from './supabaseClient.js';
import { rpcListRows } from './rpcList.js';
import { LIVE_DISCONNECT_GRACE_MS } from './liveDuellRules.js';
import { normalizeGame, normalizeStufe } from '../games/remoteGames.js';

const REALTIME_HEARTBEAT_MS = 25_000;
const PRESENCE_RECENT_MS = 5_000;

/** @param {unknown} e */
export function mapLiveDuellRpcError(e) {
  const code = e?.code;
  if (code === 'offline') return 'Keine Verbindung, nochmal versuchen';
  if (code === 'timeout') return 'Zeitüberschreitung, nochmal versuchen';
  if (code === 'rate') return 'Zu viele Anfragen, bitte kurz warten';

  const msg = String(e?.message || e?.msg || '').trim();
  if (!msg) return 'Aktion fehlgeschlagen, nochmal versuchen';

  const known = [
    'Nicht angemeldet',
    'Profil fehlt',
    'Ungültiges Spiel',
    'Ungültige Stufe',
    'Duell konnte nicht erstellt werden',
    'Zu viele Fehlversuche, bitte später erneut versuchen',
    'Ungültiger Gegner',
    'Noch kein gemeinsames Duell',
    'Gegner ist nicht online',
    'Duell nicht gefunden',
    'Einladung nicht mehr offen',
    'Duell ist nicht aktiv',
    'Ungültiges Ergebnis',
    'Ungültige Rundenzeit',
    'Falsche Runde',
    'Runde bereits abgegeben',
    'Gegner ist noch verbunden',
    'Duell ist noch nicht beendet',
  ];
  if (known.some((k) => msg.includes(k))) return msg;

  return 'Aktion fehlgeschlagen, nochmal versuchen';
}

/**
 * Bereitet eine Rundenzeile für die Anzeige auf: Gegner-Ergebnis erst sichtbar,
 * wenn die eigene Seite abgegeben hat oder die Runde aufgelöst ist.
 * @param {Record<string, unknown>} round
 * @param {'creator' | 'opponent'} mySide
 */
export function prepareLiveRoundForDisplay(round, mySide) {
  if (!round || (mySide !== 'creator' && mySide !== 'opponent')) {
    return { ...round, opponentRevealed: false };
  }
  const own = mySide;
  const opp = mySide === 'creator' ? 'opponent' : 'creator';
  const ownKey = `${own}_outcome`;
  const oppOutcomeKey = `${opp}_outcome`;
  const oppMsKey = `${opp}_ms`;
  const ownSubmitted = round[ownKey] != null;
  const resolved = round.resolved_at != null;
  const opponentRevealed = resolved || ownSubmitted;

  return {
    ...round,
    opponentRevealed,
    [oppOutcomeKey]: opponentRevealed ? round[oppOutcomeKey] ?? null : null,
    [oppMsKey]: opponentRevealed ? round[oppMsKey] ?? null : null,
  };
}

/** Zustandshilfe für die 15-Sekunden-Regel bei Gegner-Disconnect (ohne UI). */
export class LiveDisconnectTracker {
  /**
   * @param {{ graceMs?: number, now?: () => number, recentMs?: number }} [opts]
   */
  constructor(opts = {}) {
    this.graceMs = opts.graceMs ?? LIVE_DISCONNECT_GRACE_MS;
    this.now = opts.now ?? (() => Date.now());
    this.recentMs = opts.recentMs ?? PRESENCE_RECENT_MS;
    /** @type {number | null} */
    this._opponentLastSeenMs = null;
  }

  /** @param {string | number | Date | null | undefined} value */
  setOpponentLastSeen(value) {
    if (value == null) {
      this._opponentLastSeenMs = null;
      return;
    }
    if (value instanceof Date) {
      this._opponentLastSeenMs = value.getTime();
      return;
    }
    if (typeof value === 'number') {
      this._opponentLastSeenMs = value;
      return;
    }
    const parsed = Date.parse(value);
    this._opponentLastSeenMs = Number.isFinite(parsed) ? parsed : null;
  }

  /** @returns {{ phase: 'connected' | 'grace' | 'claimable', remainingMs: number | null, canClaim: boolean }} */
  evaluate() {
    const now = this.now();
    if (this._opponentLastSeenMs == null || !Number.isFinite(this._opponentLastSeenMs)) {
      return { phase: 'connected', remainingMs: null, canClaim: false };
    }
    const age = now - this._opponentLastSeenMs;
    if (age < this.recentMs) {
      return { phase: 'connected', remainingMs: null, canClaim: false };
    }
    if (age >= this.graceMs) {
      return { phase: 'claimable', remainingMs: 0, canClaim: true };
    }
    return { phase: 'grace', remainingMs: this.graceMs - age, canClaim: false };
  }
}

/** @param {{ rpc: Function, ensureSession: () => Promise<{ access_token: string }> }} sb */
export function createLiveDuellClient(sb, opts = {}) {
  const WebSocketImpl = opts.WebSocket ?? globalThis.WebSocket;
  const baseUrl = (opts.supabaseUrl ?? SUPABASE_URL).replace(/\/$/, '');
  const apikey = opts.apikey ?? SUPABASE_PUBLISHABLE_KEY;
  const getDocument = opts.getDocument ?? (() => globalThis.document);

  async function rpcCall(name, params) {
    return sb.rpc(name, params);
  }

  async function createLiveDuel({ game = 'signal', stufe = 'mittel' } = {}) {
    return rpcCall('create_live_duel', {
      p_game: normalizeGame(game),
      p_stufe: normalizeStufe(stufe),
    });
  }

  async function joinLiveDuelByCode(code) {
    const row = await rpcCall('join_live_duel_by_code', { p_code: code });
    return row?.id ? row : null;
  }

  async function challengeLiveOpponent(opponentId, { game = 'signal', stufe = 'mittel' } = {}) {
    return rpcCall('challenge_live_opponent', {
      p_opponent_id: opponentId,
      p_game: normalizeGame(game),
      p_stufe: normalizeStufe(stufe),
    });
  }

  async function respondLiveInvite(duelId, accept) {
    return rpcCall('respond_live_invite', { p_duel_id: duelId, p_accept: !!accept });
  }

  async function submitLiveRound(duelId, roundNo, outcome, ms = null) {
    const params = { p_duel_id: duelId, p_round_no: roundNo, p_outcome: outcome };
    if (outcome === 'valid') params.p_ms = ms;
    return rpcCall('submit_live_round', params);
  }

  async function forfeitLiveDuel(duelId) {
    return rpcCall('forfeit_live_duel', { p_duel_id: duelId });
  }

  async function claimLiveDisconnectWin(duelId) {
    return rpcCall('claim_live_disconnect_win', { p_duel_id: duelId });
  }

  async function requestLiveRematch(duelId) {
    return rpcCall('request_live_rematch', { p_duel_id: duelId });
  }

  async function touchLivePresence(duelId = null) {
    const params = duelId ? { p_duel_id: duelId } : {};
    return rpcCall('touch_live_presence', params);
  }

  async function getLiveOpponents() {
    const body = await rpcCall('get_live_opponents', {});
    return rpcListRows(body);
  }

  async function getLiveDuelState(duelId) {
    return rpcCall('get_live_duel_state', { p_duel_id: duelId });
  }

  /**
   * @param {string} table
   * @param {string} filter
   * @param {(payload: { type?: string, record?: Record<string, unknown>, old_record?: Record<string, unknown> }) => void} onPayload
   */
  function subscribePostgresChanges(table, filter, onPayload) {
    if (!WebSocketImpl) {
      return { unsubscribe() {} };
    }

    let ws = null;
    let closed = false;
    let heartbeatTimer = null;
    let ref = 0;

    const nextRef = () => {
      ref += 1;
      return String(ref);
    };

    const send = (event, topic, payload) => {
      if (!ws || ws.readyState !== WebSocketImpl.OPEN) return;
      ws.send(JSON.stringify({ topic, event, payload, ref: nextRef() }));
    };

    const stopHeartbeat = () => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    };

    const startHeartbeat = () => {
      stopHeartbeat();
      heartbeatTimer = setInterval(() => {
        send('heartbeat', 'phoenix', {});
      }, REALTIME_HEARTBEAT_MS);
    };

    void (async () => {
      try {
        const session = await sb.ensureSession();
        if (closed) return;
        const token = session.access_token;
        const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(apikey)}&vsn=1.0.0`;
        ws = new WebSocketImpl(wsUrl);
        const topic = `realtime:public:${table}`;

        ws.onopen = () => {
          if (closed) return;
          send('phx_join', topic, {
            config: {
              broadcast: { self: false },
              presence: { key: '' },
              postgres_changes: [{ event: '*', schema: 'public', table, filter }],
            },
            access_token: token,
          });
          startHeartbeat();
        };

        ws.onmessage = (ev) => {
          let msg;
          try {
            msg = JSON.parse(String(ev.data));
          } catch {
            return;
          }
          if (msg.event !== 'postgres_changes' || !msg.payload?.data) return;
          const data = msg.payload.data;
          onPayload({
            type: data.type,
            record: data.record,
            old_record: data.old_record,
          });
        };

        ws.onclose = () => stopHeartbeat();
        ws.onerror = () => {};
      } catch {
        /* Abo endet still; L2/L3 können per get_live_duel_state nachziehen */
      }
    })();

    return {
      unsubscribe() {
        closed = true;
        stopHeartbeat();
        if (ws) {
          try {
            send('phx_leave', `realtime:public:${table}`, {});
            ws.close();
          } catch {
            /* ignore */
          }
          ws = null;
        }
      },
    };
  }

  /**
   * @param {string} duelId
   * @param {{ onDuelChange?: (row: Record<string, unknown>) => void, onRoundChange?: (row: Record<string, unknown>) => void, onStatusChange?: (status: string, row: Record<string, unknown>) => void }} handlers
   */
  function subscribeLiveDuel(duelId, handlers = {}) {
    const { onDuelChange, onRoundChange, onStatusChange } = handlers;
    const filterId = `id=eq.${duelId}`;
    const filterDuel = `duel_id=eq.${duelId}`;

    const duelSub = subscribePostgresChanges('live_duels', filterId, ({ record }) => {
      if (!record) return;
      onDuelChange?.(record);
      if (record.status != null) onStatusChange?.(String(record.status), record);
    });

    const roundSub = subscribePostgresChanges('live_duel_rounds', filterDuel, ({ record }) => {
      if (!record) return;
      onRoundChange?.(record);
    });

    return {
      unsubscribe() {
        duelSub.unsubscribe();
        roundSub.unsubscribe();
      },
    };
  }

  /**
   * @param {string} playerId
   * @param {{ onInvite?: (duel: Record<string, unknown>) => void }} handlers
   */
  function subscribeIncomingLiveInvites(playerId, handlers = {}) {
    const filter = `opponent_id=eq.${playerId}`;
    const sub = subscribePostgresChanges('live_duels', filter, ({ record }) => {
      if (!record || record.status !== 'invited') return;
      handlers.onInvite?.(record);
    });
    return { unsubscribe: () => sub.unsubscribe() };
  }

  /**
   * @param {{ intervalMs?: number, duelId?: string | null, onError?: (e: unknown) => void }} [options]
   */
  function startLivePresenceHeartbeat(options = {}) {
    const intervalMs = options.intervalMs ?? 20_000;
    const duelId = options.duelId ?? null;
    const onError = options.onError ?? (() => {});
    let timer = null;
    let stopped = false;

    const tick = () => {
      if (stopped) return;
      const p = duelId != null ? touchLivePresence(duelId) : touchLivePresence();
      p.catch(onError);
    };

    const startInterval = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(tick, intervalMs);
    };

    const stopInterval = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    const onVisibility = () => {
      const doc = getDocument();
      if (!doc || stopped) return;
      if (doc.hidden) {
        stopInterval();
        return;
      }
      tick();
      startInterval();
    };

    tick();
    startInterval();

    const doc = getDocument();
    doc?.addEventListener?.('visibilitychange', onVisibility);

    return {
      stop() {
        stopped = true;
        stopInterval();
        doc?.removeEventListener?.('visibilitychange', onVisibility);
      },
    };
  }

  return {
    mapLiveDuellRpcError,
    prepareLiveRoundForDisplay,
    LiveDisconnectTracker,
    createLiveDuel,
    joinLiveDuelByCode,
    challengeLiveOpponent,
    respondLiveInvite,
    subscribeLiveDuel,
    subscribeIncomingLiveInvites,
    startLivePresenceHeartbeat,
    submitLiveRound,
    forfeitLiveDuel,
    claimLiveDisconnectWin,
    requestLiveRematch,
    touchLivePresence,
    getLiveOpponents,
    getLiveDuelState,
    /** Nur für Tests: Postgres-Realtime-Abo einzeln. */
    subscribePostgresChanges,
  };
}

const defaultClient = createLiveDuellClient(supabase);

export const {
  createLiveDuel,
  joinLiveDuelByCode,
  challengeLiveOpponent,
  respondLiveInvite,
  subscribeLiveDuel,
  subscribeIncomingLiveInvites,
  startLivePresenceHeartbeat,
  submitLiveRound,
  forfeitLiveDuel,
  claimLiveDisconnectWin,
  requestLiveRematch,
  touchLivePresence,
  getLiveOpponents,
  getLiveDuelState,
} = defaultClient;