import {
  clearGroupRoomPersistence,
  createGroupRoom,
  getGroupRoomState,
  leaveGroupRoom,
  loadGroupRoomPersistence,
  mapGroupRoomRpcError,
  saveGroupRoomPersistence,
  setGroupRoomMode,
  setGroupRoomGame,
  startGroupRoom,
  subscribeGroupRoom,
  groupRoomSessionShouldPersist,
} from '../lib/groupRoomClient.js';
import { groupCodeValidityLabel, normalizeGroupCodeInput } from '../lib/groupRoomDisplay.js';
import { joinLiveCode as defaultJoinLiveCode } from '../lib/liveCodeJoin.js';
import {
  renderGroupLobbyInRoom,
  renderGroupLobbyPreRoom,
  renderGroupLiveLobbyScreen,
  renderLiveEntrySegment,
} from '../ui/groupLobby.js';

/**
 * @param {Record<string, unknown> | null} json
 * @param {string | null} userId
 */
/**
 * Session-Metadaten mit erhaltenem Laufzeit-State (run, Endscreen-Auswahl).
 * @param {Record<string, unknown> | null | undefined} prev
 * @param {ReturnType<typeof parseGroupRoomSession>} session
 */
export function mergeGroupRoomSession(prev, session) {
  if (!session) return null;
  if (!prev || String(prev.roomId) !== String(session.roomId)) {
    return { ...session };
  }
  return {
    ...session,
    run: prev.run,
    endscreenSelectedRound: prev.endscreenSelectedRound,
  };
}

const GROUP_LOBBY_POLL_MS = 2500;

/**
 * Fallback polling + visibility/online resync while the group lobby is open.
 * @param {{
 *   getRoomId: () => string | null | undefined,
 *   isLobbyOpen: () => boolean,
 *   resync: () => void | Promise<void>,
 *   intervalMs?: number,
 *   setInterval?: typeof setInterval,
 *   clearInterval?: typeof clearInterval,
 *   document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> | null,
 *   window?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null,
 * }} opts
 */
export function createGroupLobbyResilience(opts) {
  const intervalMs = opts.intervalMs ?? GROUP_LOBBY_POLL_MS;
  const setIntervalFn = opts.setInterval ?? setInterval;
  const clearIntervalFn = opts.clearInterval ?? clearInterval;
  const doc = opts.document ?? (typeof document !== 'undefined' ? document : null);
  const win = opts.window ?? (typeof window !== 'undefined' ? window : null);

  /** @type {ReturnType<typeof setInterval> | null} */
  let pollTimer = null;
  let pollInFlight = false;

  function triggerResync() {
    const roomId = opts.getRoomId();
    if (!roomId) return;
    void Promise.resolve(opts.resync()).catch(() => {});
  }

  function onVisibilityChange() {
    if (doc?.visibilityState === 'visible') triggerResync();
  }

  function onOnline() {
    triggerResync();
  }

  function pollTick() {
    if (!opts.isLobbyOpen()) return;
    if (doc && doc.visibilityState !== 'visible') return;
    if (pollInFlight) return;
    pollInFlight = true;
    void Promise.resolve(opts.resync()).finally(() => {
      pollInFlight = false;
    });
  }

  function start() {
    stop();
    pollTimer = setIntervalFn(pollTick, intervalMs);
    doc?.addEventListener('visibilitychange', onVisibilityChange);
    win?.addEventListener('online', onOnline);
  }

  function stop() {
    if (pollTimer != null) clearIntervalFn(pollTimer);
    pollTimer = null;
    pollInFlight = false;
    doc?.removeEventListener('visibilitychange', onVisibilityChange);
    win?.removeEventListener('online', onOnline);
  }

  return { start, stop, pollTick };
}

/** Vergleichsschlüssel ohne die Serverzeit, die sich bei jedem Abruf ändert; mit Code-Gültigkeit. */
export function groupRoomStateKey(json, nowMs = Date.now()) {
  if (!json) return '';
  const { server_time: _serverTime, ...rest } = /** @type {Record<string, any>} */ (json);
  return `${JSON.stringify(rest)}|${groupCodeValidityLabel(rest.room?.expires_at ?? null, nowMs) ?? ''}`;
}

export function parseGroupRoomSession(json, userId) {
  if (!json?.room) return null;
  const room = /** @type {Record<string, unknown>} */ (json.room);
  const roomId = room.id != null ? String(room.id) : null;
  if (!roomId) return null;
  return {
    roomId,
    code: room.code != null ? String(room.code) : '',
    codeExpiresAt: room.expires_at != null ? String(room.expires_at) : null,
    mode: room.mode === 'lms' ? 'lms' : 'points',
    gameId: room.game_id === 'geoguess' ? 'geoguess' : 'reaktion',
    stufe: room.stufe === 'leicht' || room.stufe === 'schwer' ? String(room.stufe) : 'mittel',
    status: room.status != null ? String(room.status) : 'lobby',
    hostId: room.host_id != null ? String(room.host_id) : '',
    stateJson: json,
    myUserId: userId ?? '',
  };
}

export function createGroupRoomHub(ctx) {
  const {
    state,
    supabase,
    render,
    navigate,
    loadRemotePlayer,
    isRemoteConnError,
    showAppToast,
    armRemoteBackShield,
    armUiClickShield,
    remoteBackShielded,
    onRoomStarted,
    onGameStateSync,
    getGroupRoomState: fetchRoomState = getGroupRoomState,
  } = ctx;
  const joinLiveCode = ctx.joinLiveCode ?? defaultJoinLiveCode;

  let lobbyBusy = false;
  /** @type {{ unsubscribe: () => void, refreshState?: () => void } | null} */
  let roomSub = null;
  let resyncInFlight = false;
  /** @type {ReturnType<typeof createGroupLobbyResilience> | null} */
  let lobbyResilience = null;

  function stopLobbyResilience() {
    lobbyResilience?.stop();
    lobbyResilience = null;
  }

  function startLobbyResilience(roomId) {
    stopLobbyResilience();
    if (!roomId) return;
    lobbyResilience = createGroupLobbyResilience({
      getRoomId: () => state.groupRoom?.roomId,
      isLobbyOpen: () => state.groupRoom?.roomId === roomId && state.groupRoom?.status === 'lobby',
      resync: () => {
        if (resyncInFlight) return;
        resyncInFlight = true;
        return syncRoomState(roomId).finally(() => {
          resyncInFlight = false;
        });
      },
    });
    lobbyResilience.start();
  }

  function setBusy(v) {
    lobbyBusy = v;
    state.groupLobbyBusy = v;
  }

  function detachRoomSubscription() {
    stopLobbyResilience();
    roomSub?.unsubscribe();
    roomSub = null;
  }

  function applySessionFromJson(json) {
    const uid = supabase.getAuthUserId();
    const session = parseGroupRoomSession(json, uid);
    if (!session) {
      state.groupRoom = null;
      clearGroupRoomPersistence();
      return null;
    }
    state.groupRoom = mergeGroupRoomSession(state.groupRoom, session);
    if (uid && groupRoomSessionShouldPersist(session.status)) {
      saveGroupRoomPersistence({ roomId: session.roomId, userId: uid });
    } else {
      clearGroupRoomPersistence();
    }
    return session;
  }

  function clearGroupSession() {
    detachRoomSubscription();
    state.groupRoom = null;
    state.groupJoinCode = '';
    state.groupJoinError = '';
    state.groupLobbyError = '';
    clearGroupRoomPersistence();
  }

  async function syncRoomState(roomId) {
    if (!roomId) return;
    try {
      const json = await fetchRoomState(roomId);
      const prevKey = groupRoomStateKey(state.groupRoom?.stateJson);
      const prevRoute = state.route;
      const session = applySessionFromJson(json);
      if (!session) return;
      handleRoomStatus(session);
      if (state.route === 'group-live-spiel' || state.route === 'group-live-ergebnis') {
        onGameStateSync?.(session.stateJson);
      }
      if (state.route === prevRoute && groupRoomStateKey(session.stateJson) === prevKey) return;
      render();
    } catch {
      /* optional */
    }
  }

  function handleRoomStatus(session) {
    const status = session.status;
    if (status === 'playing') {
      stopLobbyResilience();
      if (state.route !== 'group-live-spiel') {
        armUiClickShield?.(320);
        navigate('group-live-spiel');
      }
      onRoomStarted?.(session.stateJson);
      return;
    }
    if (status === 'cancelled') {
      showAppToast('Gruppe aufgelöst');
      clearGroupSession();
      if (state.route === 'group-live-spiel' || state.route === 'group-live-ergebnis') {
        navigate('live-duell');
      } else {
        render();
      }
      return;
    }
    if (status === 'finished') {
      stopLobbyResilience();
      const deferForFinalReveal = state.route === 'group-live-spiel';
      if (!deferForFinalReveal && state.route !== 'group-live-ergebnis') {
        armUiClickShield?.(320);
        navigate('group-live-ergebnis');
      }
      onGameStateSync?.(session.stateJson);
    }
  }

  function attachRoomSubscription(roomId) {
    if (!roomId) return;
    detachRoomSubscription();
    roomSub = subscribeGroupRoom(roomId, {
      onRoomChange: () => {
        void syncRoomState(roomId);
      },
      onPlayerChange: () => {
        void syncRoomState(roomId);
      },
      onResync: () => {
        if (resyncInFlight) return;
        resyncInFlight = true;
        void syncRoomState(roomId).finally(() => {
          resyncInFlight = false;
        });
      },
    });
    startLobbyResilience(roomId);
  }

  function displayName() {
    return loadRemotePlayer() || null;
  }

  async function createRoom() {
    if (lobbyBusy) return;
    setBusy(true);
    state.groupLobbyError = '';
    render();
    try {
      const json = await createGroupRoom({
        mode: state.groupModePref === 'lms' ? 'lms' : 'points',
        gameId: state.groupGamePref === 'geoguess' ? 'geoguess' : 'reaktion',
        stufe: state.groupStufePref || 'mittel',
        displayName: displayName(),
      });
      const session = applySessionFromJson(json);
      if (session) {
        attachRoomSubscription(session.roomId);
        state.liveEntryMode = 'group';
      }
    } catch (e) {
      state.groupLobbyError = isRemoteConnError(e)
        ? 'Keine Verbindung. Bitte später erneut versuchen.'
        : mapGroupRoomRpcError(e);
    } finally {
      setBusy(false);
      render();
    }
  }

  function enterJoinedRoom(json) {
    const session = applySessionFromJson(json);
    if (!session) return;
    attachRoomSubscription(session.roomId);
    state.liveEntryMode = 'group';
    state.groupJoinCode = '';
    state.groupJoinError = '';
    if (session.status !== 'lobby') handleRoomStatus(session);
  }

  async function joinByCode(code) {
    if (lobbyBusy) return;
    const norm = String(code ?? state.groupJoinCode ?? '').trim();
    state.groupJoinCode = norm;
    state.groupJoinError = '';
    if (norm.length !== 4) {
      state.groupJoinError = 'Bitte 4-stelligen Code eingeben';
      render();
      return;
    }
    setBusy(true);
    render();
    try {
      const res = await joinLiveCode(norm, { displayName: displayName() });
      if (res?.kind === 'group') {
        enterJoinedRoom(res.state);
      } else if (res?.kind === 'duel') {
        state.groupJoinCode = '';
        await ctx.onDuelJoined?.(res.duel);
      } else {
        state.groupJoinError = 'Code nicht gefunden oder abgelaufen';
      }
    } catch (e) {
      state.groupJoinError = isRemoteConnError(e)
        ? 'Keine Verbindung. Bitte später erneut versuchen.'
        : mapGroupRoomRpcError(e);
    } finally {
      setBusy(false);
      render();
    }
  }

  async function setGame(gameId, stufe) {
    const roomId = state.groupRoom?.roomId;
    if (!roomId || lobbyBusy || state.groupRoom?.status !== 'lobby') return;
    if (String(state.groupRoom.hostId) !== String(supabase.getAuthUserId())) return;
    const nextGame = gameId === 'geoguess' ? 'geoguess' : 'reaktion';
    const nextStufe = stufe === 'leicht' || stufe === 'schwer' ? stufe : 'mittel';
    if (state.groupRoom.gameId === nextGame && state.groupRoom.stufe === nextStufe) return;
    setBusy(true);
    render();
    try {
      const json = await setGroupRoomGame(roomId, nextGame, nextStufe);
      applySessionFromJson(json);
    } catch (e) {
      state.groupLobbyError = mapGroupRoomRpcError(e);
    } finally {
      setBusy(false);
      render();
    }
  }

  async function setMode(mode) {
    const roomId = state.groupRoom?.roomId;
    if (!roomId || lobbyBusy || state.groupRoom?.status !== 'lobby') return;
    if (String(state.groupRoom.hostId) !== String(supabase.getAuthUserId())) return;
    const next = mode === 'lms' ? 'lms' : 'points';
    if (state.groupRoom.mode === next) return;
    setBusy(true);
    render();
    try {
      const json = await setGroupRoomMode(roomId, next);
      applySessionFromJson(json);
    } catch (e) {
      state.groupLobbyError = mapGroupRoomRpcError(e);
    } finally {
      setBusy(false);
      render();
    }
  }

  async function startRoom() {
    const roomId = state.groupRoom?.roomId;
    if (!roomId || lobbyBusy) return;
    setBusy(true);
    render();
    try {
      const json = await startGroupRoom(roomId);
      const session = applySessionFromJson(json);
      if (session) handleRoomStatus(session);
    } catch (e) {
      state.groupLobbyError = mapGroupRoomRpcError(e);
    } finally {
      setBusy(false);
      render();
    }
  }

  async function leaveRoom({ navigateAfter = true } = {}) {
    const roomId = state.groupRoom?.roomId;
    if (!roomId || lobbyBusy) {
      if (!roomId) clearGroupSession();
      return;
    }
    setBusy(true);
    render();
    try {
      await leaveGroupRoom(roomId);
    } catch {
      /* leave lokal trotzdem */
    } finally {
      clearGroupSession();
      setBusy(false);
      if (navigateAfter) {
        armUiClickShield?.(300);
        if (state.route === 'group-live-spiel') navigate('live-duell');
        else render();
      }
    }
  }

  async function tryRestorePersistedRoom() {
    const uid = supabase.getAuthUserId();
    const persisted = loadGroupRoomPersistence(uid);
    if (!persisted?.roomId) return;
    try {
      const json = await getGroupRoomState(persisted.roomId);
      const session = applySessionFromJson(json);
      if (!session) return;
      state.liveEntryMode = 'group';
      attachRoomSubscription(session.roomId);
      handleRoomStatus(session);
    } catch {
      clearGroupRoomPersistence();
    }
  }

  function lobbyHtml({ slideIn = false } = {}) {
    const inRoom = Boolean(state.groupRoom?.roomId && state.groupRoom?.status === 'lobby');
    const segment = renderLiveEntrySegment(state.liveEntryMode ?? 'duel', { locked: inRoom });
    const body = inRoom
      ? renderGroupLobbyInRoom({
          code: state.groupRoom.code,
          codeExpiresAt: state.groupRoom.codeExpiresAt,
          mode: state.groupRoom.mode,
          gameId: state.groupRoom.gameId ?? state.groupRoom.stateJson?.room?.game_id,
          stufe: state.groupRoom.stufe ?? state.groupRoom.stateJson?.room?.stufe,
          hostId: state.groupRoom.hostId,
          players: state.groupRoom.stateJson?.players ?? [],
          myUserId: supabase.getAuthUserId(),
          busy: lobbyBusy,
          lobbyError: state.groupLobbyError ?? '',
        })
      : renderGroupLobbyPreRoom({
          modePref: state.groupModePref ?? 'points',
          gamePref: state.groupGamePref ?? 'reaktion',
          stufePref: state.groupStufePref ?? 'mittel',
          joinCode: state.groupJoinCode ?? '',
          joinError: state.groupJoinError ?? '',
          lobbyError: state.groupLobbyError ?? '',
          busy: lobbyBusy,
        });
    return renderGroupLiveLobbyScreen({ entrySegment: segment, bodyHtml: body, slideIn });
  }

  function bindLiveEntrySegment(root, opts = {}) {
    if (opts.locked || state.groupRoom?.roomId) return;
    root.querySelector('#live-entry-duel')?.addEventListener('click', () => {
      if (state.liveEntryMode === 'duel') return;
      state.liveEntryMode = 'duel';
      render();
    });
    root.querySelector('#live-entry-group')?.addEventListener('click', () => {
      if (state.liveEntryMode === 'group') return;
      state.liveEntryMode = 'group';
      render();
    });
  }

  function bindGroupLobby(root) {
    root.querySelector('#live-duell-back')?.addEventListener('click', (e) => {
      if (remoteBackShielded?.()) {
        e.preventDefault();
        return;
      }
      if (state.groupRoom?.roomId) {
        void leaveRoom({ navigateAfter: false }).then(() => {
          armRemoteBackShield?.();
          navigate('spielmodus');
        });
        return;
      }
      armRemoteBackShield?.();
      navigate('spielmodus');
    });

    bindLiveEntrySegment(root, { locked: Boolean(state.groupRoom?.roomId) });

    root.querySelectorAll('[data-group-pref-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (lobbyBusy) return;
        state.groupModePref = btn.dataset.groupPrefMode === 'lms' ? 'lms' : 'points';
        render();
      });
    });

    root.querySelectorAll('[data-group-game]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled || lobbyBusy) return;
        const inRoom = Boolean(state.groupRoom?.roomId && state.groupRoom?.status === 'lobby');
        const game = btn.dataset.groupGame === 'geoguess' ? 'geoguess' : 'reaktion';
        if (inRoom) {
          void setGame(game, state.groupRoom.stufe ?? 'mittel');
          return;
        }
        state.groupGamePref = game;
        render();
      });
    });
    root.querySelectorAll('[data-group-stufe]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled || lobbyBusy) return;
        const stufe = btn.dataset.groupStufe;
        const inRoom = Boolean(state.groupRoom?.roomId && state.groupRoom?.status === 'lobby');
        if (inRoom) {
          void setGame(state.groupRoom.gameId ?? 'geoguess', stufe);
          return;
        }
        state.groupStufePref = stufe;
        render();
      });
    });

    root.querySelector('#group-create-room')?.addEventListener('click', () => void createRoom());

    const input = root.querySelector('#group-join-code-input');
    const joinBtn = root.querySelector('#group-join-go');
    const syncJoin = () => {
      if (!joinBtn || !input) return;
      const norm = normalizeGroupCodeInput(input.value ?? '');
      if (input.value !== norm) input.value = norm;
      state.groupJoinCode = norm;
      joinBtn.disabled = lobbyBusy || norm.length !== 4;
    };
    input?.addEventListener('input', () => {
      state.groupJoinError = '';
      syncJoin();
    });
    syncJoin();
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void joinByCode(state.groupJoinCode);
      }
    });
    joinBtn?.addEventListener('click', () => void joinByCode(state.groupJoinCode));

    root.querySelector('#group-code-copy')?.addEventListener('click', () => {
      const code = state.groupRoom?.code;
      if (!code) return;
      void navigator.clipboard?.writeText(code).then(
        () => showAppToast('Code kopiert', 'bottom'),
        () => showAppToast('Kopieren nicht möglich', 'bottom'),
      );
    });

    root.querySelectorAll('[data-group-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        void setMode(btn.dataset.groupMode);
      });
    });

    root.querySelector('#group-start-room')?.addEventListener('click', () => void startRoom());
    root.querySelector('#group-leave-room')?.addEventListener('click', () => void leaveRoom());
  }

  return {
    lobbyHtml,
    bindGroupLobby,
    bindLiveEntrySegment,
    clearGroupSession,
    detachRoomSubscription,
    attachRoomSubscription,
    joinByCode,
    enterJoinedRoom,
    tryRestorePersistedRoom,
    syncRoomState,
    leaveRoom,
    isLobbyBusy: () => lobbyBusy,
  };
}