/**
 * Gruppen-Live-Räume: RPC-Wrapper, Realtime und Session-Persistenz (Paket M1).
 * Vertrag: supabase/migrations/20261219140000_group_live_rooms.sql
 */
import {
  supabase,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
} from './supabaseClient.js';
import { GROUP_CODE_TTL_MS } from './groupRoomRules.js';
import { normalizeGroupCodeInput } from './groupRoomDisplay.js';

const REALTIME_HEARTBEAT_MS = 25_000;
const REALTIME_TOKEN_REFRESH_MS = 30 * 60 * 1000;
const REALTIME_RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 10_000];

const GROUP_ROOM_STORAGE_KEY = 'skillcheck-group-room-v1';

/** @param {unknown} e */
export function mapGroupRoomRpcError(e) {
  const code = e?.code;
  if (code === 'offline') return 'Keine Verbindung, nochmal versuchen';
  if (code === 'timeout') return 'Zeitüberschreitung, nochmal versuchen';
  if (code === 'rate') return 'Zu viele Anfragen, bitte kurz warten';

  const msg = String(e?.message || e?.msg || '').trim();
  if (!msg) return 'Aktion fehlgeschlagen, nochmal versuchen';

  const known = [
    'Nicht angemeldet',
    'Profil fehlt',
    'Ungültiger Modus',
    'Raum konnte nicht erstellt werden',
    'Zu viele Fehlversuche, bitte später erneut versuchen',
    'Code ungültig oder abgelaufen',
    'Raum ist voll',
    'Raum nicht gefunden',
    'Nur der Gastgeber kann den Modus ändern',
    'Raum ist nicht in der Lobby',
    'Nicht im Raum',
    'Mindestens zwei Spieler nötig',
    'Nur der Gastgeber kann starten',
    'Spiel läuft nicht',
    'Falsche Runde',
    'Runde ist bereits aufgelöst',
    'In dieser Runde nicht aktiv',
    'Bereits ausgeschieden',
    'Ungültige Abgabe',
    'Ungültige Rundenzeit',
    'Runde bereits abgegeben',
    'Timeout noch nicht erreicht',
    'Spiel ist noch nicht beendet',
    'Name muss 1–12 Zeichen haben',
    'Ungültiges Spiel',
    'Ungültige Stufe',
    'Nur der Gastgeber kann das Spiel ändern',
    'Ungültiger Tipp',
  ];
  if (known.some((k) => msg.includes(k))) return msg;

  return 'Aktion fehlgeschlagen, nochmal versuchen';
}

/** @param {unknown} e */
export function isGroupWrongRoundError(e) {
  const msg = String(e?.message || e?.msg || '').trim();
  return e?.code === 'wrong_round' || msg.includes('Falsche Runde');
}

/**
 * @param {{ roomId: string, userId: string }} session
 */
export function saveGroupRoomPersistence(session) {
  if (!session?.roomId || !session?.userId) return;
  try {
    sessionStorage.setItem(
      GROUP_ROOM_STORAGE_KEY,
      JSON.stringify({
        roomId: session.roomId,
        userId: session.userId,
        savedAt: Date.now(),
      }),
    );
  } catch {
    /* ignore */
  }
}

/** @param {string | null | undefined} userId */
export function loadGroupRoomPersistence(userId) {
  if (!userId) return null;
  try {
    const raw = sessionStorage.getItem(GROUP_ROOM_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data?.userId !== userId || !data?.roomId) return null;
    const age = Date.now() - Number(data.savedAt || 0);
    if (!Number.isFinite(age) || age > GROUP_CODE_TTL_MS * 3) {
      sessionStorage.removeItem(GROUP_ROOM_STORAGE_KEY);
      return null;
    }
    return { roomId: String(data.roomId), userId: String(data.userId) };
  } catch {
    return null;
  }
}

export function clearGroupRoomPersistence() {
  try {
    sessionStorage.removeItem(GROUP_ROOM_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** @param {string | null | undefined} status */
export function groupRoomSessionShouldPersist(status) {
  return status !== 'finished' && status !== 'cancelled';
}

/** @param {{ rpc: Function, ensureSession: () => Promise<{ access_token: string } | null> }} sb */
export function createGroupRoomClient(sb, opts = {}) {
  const WebSocketImpl = opts.WebSocket ?? globalThis.WebSocket;
  const baseUrl = (opts.supabaseUrl ?? SUPABASE_URL).replace(/\/$/, '');
  const apikey = opts.apikey ?? SUPABASE_PUBLISHABLE_KEY;
  const getDocument = opts.getDocument ?? (() => globalThis.document);
  const setTimeoutImpl = opts.setTimeout ?? globalThis.setTimeout.bind(globalThis);
  const clearTimeoutImpl = opts.clearTimeout ?? globalThis.clearTimeout.bind(globalThis);
  const setIntervalImpl = opts.setInterval ?? globalThis.setInterval.bind(globalThis);
  const clearIntervalImpl = opts.clearInterval ?? globalThis.clearInterval.bind(globalThis);
  const reconnectDelaysMs = opts.reconnectDelaysMs ?? REALTIME_RECONNECT_DELAYS_MS;

  /** @type {Set<{ refreshToken: () => Promise<void> }>} */
  const activeRealtimeSubs = new Set();

  const onDocumentVisible = () => {
    const doc = getDocument();
    if (!doc || doc.hidden) return;
    for (const sub of activeRealtimeSubs) void sub.refreshToken();
  };

  if (typeof getDocument() !== 'undefined' && getDocument()?.addEventListener) {
    getDocument().addEventListener('visibilitychange', onDocumentVisible);
  }

  async function rpcCall(name, params) {
    return sb.rpc(name, params);
  }

  async function createGroupRoom({
    mode = 'points',
    displayName = null,
    gameId = 'reaktion',
    stufe = 'mittel',
  } = {}) {
    const params = {
      p_mode: mode === 'lms' ? 'lms' : 'points',
      p_game_id: gameId === 'geoguess' ? 'geoguess' : 'reaktion',
      p_stufe: stufe === 'leicht' || stufe === 'schwer' ? stufe : 'mittel',
    };
    if (displayName != null) params.p_display_name = displayName;
    return rpcCall('create_group_room', params);
  }

  async function joinGroupRoom(code, { displayName = null } = {}) {
    const norm = normalizeGroupCodeInput(code);
    const params = { p_code: norm };
    if (displayName != null) params.p_display_name = displayName;
    return rpcCall('join_group_room', params);
  }

  async function setGroupRoomMode(roomId, mode) {
    return rpcCall('set_group_room_mode', {
      p_room_id: roomId,
      p_mode: mode === 'lms' ? 'lms' : 'points',
    });
  }

  async function setGroupRoomGame(roomId, gameId, stufe = 'mittel') {
    return rpcCall('set_group_room_game', {
      p_room_id: roomId,
      p_game_id: gameId === 'geoguess' ? 'geoguess' : 'reaktion',
      p_stufe: stufe === 'leicht' || stufe === 'schwer' ? stufe : 'mittel',
    });
  }

  async function leaveGroupRoom(roomId) {
    return rpcCall('leave_group_room', { p_room_id: roomId });
  }

  async function startGroupRoom(roomId) {
    return rpcCall('start_group_room', { p_room_id: roomId });
  }

  async function submitGroupRoundResult(
    roomId,
    roundNo,
    { ms = null, falseStart = false, payload = null, timeout = false } = {},
  ) {
    const params = {
      p_room_id: roomId,
      p_round: roundNo,
      p_false_start: !!falseStart,
    };
    if (payload != null) params.p_payload = payload;
    else if (timeout) params.p_payload = { timeout: true };
    else if (!falseStart && ms != null) params.p_ms = ms;
    return rpcCall('submit_group_round_result', params);
  }

  async function advanceGroupRoundTimeout(roomId, roundNo) {
    return rpcCall('advance_group_round_timeout', {
      p_room_id: roomId,
      p_round: roundNo,
    });
  }

  async function rematchGroupRoom(roomId, { gameId = null, stufe = null } = {}) {
    const params = { p_room_id: roomId };
    if (gameId != null) params.p_game_id = gameId === 'geoguess' ? 'geoguess' : 'reaktion';
    if (stufe != null) params.p_stufe = stufe;
    return rpcCall('rematch_group_room', params);
  }

  async function getGroupRoomState(roomId) {
    return rpcCall('get_group_room_state', { p_room_id: roomId });
  }

  /**
   * @param {string} table
   * @param {string} filter
   * @param {(payload: { type?: string, record?: Record<string, unknown>, old_record?: Record<string, unknown> }) => void} onPayload
   * @param {{ onConnectionStatus?: (status: string, detail?: Record<string, unknown>) => void }} [connection]
   */
  function subscribePostgresChanges(table, filter, onPayload, connection = {}) {
    if (!WebSocketImpl) {
      return { unsubscribe() {} };
    }

    const onConnectionStatus = connection.onConnectionStatus;
    const topic = `realtime:public:${table}`;
    let ws = null;
    let closed = false;
    let heartbeatTimer = null;
    let tokenRefreshTimer = null;
    let reconnectTimer = null;
    let reconnectAttempt = 0;
    let joined = false;
    let wasDisconnected = false;
    /** @type {string | null} */
    let accessToken = null;
    let ref = 0;

    const nextRef = () => {
      ref += 1;
      return String(ref);
    };

    const send = (event, topicName, payload, refOverride = null) => {
      if (!ws || ws.readyState !== WebSocketImpl.OPEN) return null;
      const r = refOverride ?? nextRef();
      ws.send(JSON.stringify({ topic: topicName, event, payload, ref: r }));
      return r;
    };

    const stopHeartbeat = () => {
      if (heartbeatTimer) clearIntervalImpl(heartbeatTimer);
      heartbeatTimer = null;
    };

    const stopTokenRefresh = () => {
      if (tokenRefreshTimer) clearIntervalImpl(tokenRefreshTimer);
      tokenRefreshTimer = null;
    };

    const clearReconnectTimer = () => {
      if (reconnectTimer) clearTimeoutImpl(reconnectTimer);
      reconnectTimer = null;
    };

    const startHeartbeat = () => {
      stopHeartbeat();
      heartbeatTimer = setIntervalImpl(() => {
        send('heartbeat', 'phoenix', {});
      }, REALTIME_HEARTBEAT_MS);
    };

    const scheduleReconnect = () => {
      if (closed || reconnectTimer) return;
      const delay = reconnectDelaysMs[Math.min(reconnectAttempt, reconnectDelaysMs.length - 1)];
      reconnectAttempt += 1;
      wasDisconnected = true;
      onConnectionStatus?.('reconnecting', { delay_ms: delay, attempt: reconnectAttempt });
      reconnectTimer = setTimeoutImpl(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const pushAccessToken = async () => {
      if (closed || !ws || ws.readyState !== WebSocketImpl.OPEN || !joined) return;
      try {
        const session = await sb.ensureSession();
        if (closed) return;
        const token = session?.access_token;
        if (!token) {
          onConnectionStatus?.('error', { reason: 'no_session', phase: 'token_refresh' });
          return;
        }
        accessToken = token;
        send('access_token', topic, { access_token: token });
      } catch (e) {
        onConnectionStatus?.('error', { reason: 'session_failed', error: String(e?.message || e) });
      }
    };

    const startTokenRefresh = () => {
      stopTokenRefresh();
      tokenRefreshTimer = setIntervalImpl(() => {
        void pushAccessToken();
      }, REALTIME_TOKEN_REFRESH_MS);
    };

    const teardownSocket = () => {
      stopHeartbeat();
      stopTokenRefresh();
      joined = false;
      if (ws) {
        try {
          if (ws.readyState === WebSocketImpl.OPEN) send('phx_leave', topic, {});
          ws.onopen = null;
          ws.onmessage = null;
          ws.onclose = null;
          ws.onerror = null;
          ws.close();
        } catch {
          /* ignore */
        }
        ws = null;
      }
    };

    const handleMessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }

      if (msg.event === 'phx_reply') {
        const status = msg.payload?.status;
        const replyTopic = msg.topic;
        if (replyTopic === topic) {
          if (status === 'ok') {
            joined = true;
            reconnectAttempt = 0;
            if (wasDisconnected) {
              wasDisconnected = false;
              onConnectionStatus?.('reconnected', {});
            }
          } else {
            joined = false;
            onConnectionStatus?.('error', msg.payload ?? { status });
          }
        }
        return;
      }

      if (msg.event === 'postgres_changes' && msg.payload?.data) {
        const data = msg.payload.data;
        onPayload({
          type: data.type,
          record: data.record,
          old_record: data.old_record,
        });
      }
    };

    const connect = async () => {
      if (closed) return;
      clearReconnectTimer();
      teardownSocket();

      let session;
      try {
        session = await sb.ensureSession();
      } catch (e) {
        onConnectionStatus?.('error', { reason: 'session_failed', error: String(e?.message || e) });
        scheduleReconnect();
        return;
      }
      if (closed) return;

      const token = session?.access_token;
      if (!token) {
        onConnectionStatus?.('error', { reason: 'no_session' });
        scheduleReconnect();
        return;
      }

      accessToken = token;
      const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(apikey)}&vsn=1.0.0`;
      ws = new WebSocketImpl(wsUrl);

      ws.onopen = () => {
        if (closed) return;
        send('phx_join', topic, {
          config: {
            broadcast: { self: false },
            presence: { key: '' },
            postgres_changes: [{ event: '*', schema: 'public', table, filter }],
          },
          access_token: accessToken,
        });
        startHeartbeat();
        startTokenRefresh();
      };

      ws.onmessage = handleMessage;

      ws.onclose = () => {
        joined = false;
        stopHeartbeat();
        stopTokenRefresh();
        if (!closed) scheduleReconnect();
      };

      ws.onerror = () => {
        if (!closed && ws) {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
        }
      };
    };

    const subHandle = { refreshToken: pushAccessToken };
    activeRealtimeSubs.add(subHandle);
    void connect();

    return {
      unsubscribe() {
        closed = true;
        clearReconnectTimer();
        teardownSocket();
        activeRealtimeSubs.delete(subHandle);
      },
    };
  }

  /**
   * @param {string} roomId
   * @param {{
   *   onRoomChange?: (row: Record<string, unknown>) => void,
   *   onPlayerChange?: (row: Record<string, unknown>) => void,
   *   onStatusChange?: (status: string, row: Record<string, unknown>) => void,
   *   onConnectionStatus?: (status: string, detail?: Record<string, unknown>) => void,
   *   onResync?: () => void,
   * }} handlers
   */
  function subscribeGroupRoom(roomId, handlers = {}) {
    const {
      onRoomChange,
      onPlayerChange,
      onStatusChange,
      onConnectionStatus,
      onResync,
    } = handlers;
    const filterRoom = `id=eq.${roomId}`;
    const filterPlayers = `room_id=eq.${roomId}`;

    const roomSub = subscribePostgresChanges(
      'group_rooms',
      filterRoom,
      ({ record }) => {
        if (!record) return;
        onRoomChange?.(record);
        if (record.status != null) onStatusChange?.(String(record.status), record);
      },
      {
        onConnectionStatus: (status, detail) => {
          onConnectionStatus?.(status, detail);
          if (status === 'reconnected') onResync?.();
        },
      },
    );

    const playersSub = subscribePostgresChanges(
      'group_room_players',
      filterPlayers,
      ({ record }) => {
        if (!record) return;
        onPlayerChange?.(record);
      },
      {
        onConnectionStatus: (status, detail) => {
          onConnectionStatus?.(status, detail);
          if (status === 'reconnected') onResync?.();
        },
      },
    );

    return {
      refreshState: () => onResync?.(),
      unsubscribe() {
        roomSub.unsubscribe();
        playersSub.unsubscribe();
      },
    };
  }

  return {
    mapGroupRoomRpcError,
    saveGroupRoomPersistence,
    loadGroupRoomPersistence,
    clearGroupRoomPersistence,
    groupRoomSessionShouldPersist,
    createGroupRoom,
    joinGroupRoom,
    setGroupRoomMode,
    setGroupRoomGame,
    leaveGroupRoom,
    startGroupRoom,
    submitGroupRoundResult,
    advanceGroupRoundTimeout,
    rematchGroupRoom,
    getGroupRoomState,
    subscribeGroupRoom,
    subscribePostgresChanges,
  };
}

const defaultClient = createGroupRoomClient(supabase);

export const {
  createGroupRoom,
  joinGroupRoom,
  setGroupRoomMode,
  setGroupRoomGame,
  leaveGroupRoom,
  startGroupRoom,
  submitGroupRoundResult,
  advanceGroupRoundTimeout,
  rematchGroupRoom,
  getGroupRoomState,
  subscribeGroupRoom,
} = defaultClient;