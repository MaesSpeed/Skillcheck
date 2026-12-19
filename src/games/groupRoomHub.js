import {
  clearGroupRoomPersistence,
  createGroupRoom,
  getGroupRoomState,
  joinGroupRoom,
  leaveGroupRoom,
  loadGroupRoomPersistence,
  mapGroupRoomRpcError,
  saveGroupRoomPersistence,
  setGroupRoomMode,
  startGroupRoom,
  subscribeGroupRoom,
  groupRoomSessionShouldPersist,
} from '../lib/groupRoomClient.js';
import { normalizeGroupCodeInput } from '../lib/groupRoomDisplay.js';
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
  } = ctx;

  let lobbyBusy = false;
  /** @type {{ unsubscribe: () => void, refreshState?: () => void } | null} */
  let roomSub = null;
  let resyncInFlight = false;

  function setBusy(v) {
    lobbyBusy = v;
    state.groupLobbyBusy = v;
  }

  function detachRoomSubscription() {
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
      const json = await getGroupRoomState(roomId);
      const session = applySessionFromJson(json);
      if (!session) return;
      handleRoomStatus(session);
      if (state.route === 'group-live-spiel' || state.route === 'group-live-ergebnis') {
        onGameStateSync?.(session.stateJson);
      }
      render();
    } catch {
      /* optional */
    }
  }

  function handleRoomStatus(session) {
    const status = session.status;
    if (status === 'playing') {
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
      if (state.route !== 'group-live-ergebnis') {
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
      const json = await joinGroupRoom(norm, { displayName: displayName() });
      const session = applySessionFromJson(json);
      if (session) {
        attachRoomSubscription(session.roomId);
        state.liveEntryMode = 'group';
        state.groupJoinCode = '';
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

  function lobbyHtml() {
    const inRoom = Boolean(state.groupRoom?.roomId && state.groupRoom?.status === 'lobby');
    const segment = renderLiveEntrySegment(state.liveEntryMode ?? 'duel', { locked: inRoom });
    const body = inRoom
      ? renderGroupLobbyInRoom({
          code: state.groupRoom.code,
          codeExpiresAt: state.groupRoom.codeExpiresAt,
          mode: state.groupRoom.mode,
          hostId: state.groupRoom.hostId,
          players: state.groupRoom.stateJson?.players ?? [],
          myUserId: supabase.getAuthUserId(),
          busy: lobbyBusy,
          lobbyError: state.groupLobbyError ?? '',
        })
      : renderGroupLobbyPreRoom({
          modePref: state.groupModePref ?? 'points',
          joinCode: state.groupJoinCode ?? '',
          joinError: state.groupJoinError ?? '',
          lobbyError: state.groupLobbyError ?? '',
          busy: lobbyBusy,
        });
    return renderGroupLiveLobbyScreen({ entrySegment: segment, bodyHtml: body });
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
    tryRestorePersistedRoom,
    syncRoomState,
    leaveRoom,
    isLobbyBusy: () => lobbyBusy,
  };
}