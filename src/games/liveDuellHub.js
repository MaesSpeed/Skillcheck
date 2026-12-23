import {
  challengeLiveOpponent,
  createLiveDuel,
  forfeitLiveDuel,
  getLiveDuelState,
  getLiveOpponents,
  mapLiveDuellRpcError,
  respondLiveInvite,
  subscribeLiveDuel,
} from '../lib/liveDuellClient.js';
import {
  formatLiveMmr,
  liveDuelIsWaiting,
  liveDuelReadyForVersus,
  normalizeLiveCodeInput,
  sortLiveOpponents,
} from '../lib/liveDuellDisplay.js';

import { normalizeLiveGame } from '../lib/liveDuellRules.js';
import { normalizeStufe } from './remoteGames.js';
import { resolveServerOffsetMs } from '../lib/serverClock.js';
import { joinLiveCode as defaultJoinLiveCode } from '../lib/liveCodeJoin.js';

const VERSUS_HOLD_MS = 2200;
const LIVE_CHOICE_STORAGE_KEY = 'skillcheck-live-game-v1';

/** Spielscreen-Route je Live-Spiel. */
export function liveSpielRoute(game) {
  return normalizeLiveGame(game) === 'geoguess' ? 'live-duell-geo' : 'live-duell-spiel';
}

export function isLivePlayRoute(route) {
  return route === 'live-duell-spiel' || route === 'live-duell-geo';
}

function loadLiveChoice() {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(LIVE_CHOICE_STORAGE_KEY) ?? 'null');
    return { game: normalizeLiveGame(raw?.game), stufe: normalizeStufe(raw?.stufe) };
  } catch {
    return { game: 'signal', stufe: 'mittel' };
  }
}

function saveLiveChoice(choice) {
  try {
    globalThis.localStorage?.setItem(LIVE_CHOICE_STORAGE_KEY, JSON.stringify(choice));
  } catch {
    /* optional */
  }
}

export function createLiveDuellHub(ctx) {
  const {
    state,
    supabase,
    render,
    navigate,
    loadRemotePlayer,
    isRemoteConnError,
    showAppToast,
    armUiClickShield,
    armRemoteBackShield,
  } = ctx;
  const joinLiveCode = ctx.joinLiveCode ?? defaultJoinLiveCode;

  let lobbyBusy = false;
  /** @type {{ unsubscribe: () => void } | null} */
  let duelSub = null;

  function gameChoice() {
    if (!state.liveGameChoice) state.liveGameChoice = loadLiveChoice();
    return state.liveGameChoice;
  }

  function setGameChoice(patch) {
    if (lobbyBusy || (state.liveDuel?.duelId && liveDuelIsWaiting(state.liveDuel.status))) return;
    const next = {
      game: normalizeLiveGame(patch.game ?? gameChoice().game),
      stufe: normalizeStufe(patch.stufe ?? gameChoice().stufe),
    };
    state.liveGameChoice = next;
    saveLiveChoice(next);
    render();
  }
  /** @type {ReturnType<typeof setTimeout> | null} */
  let versusTimer = null;

  function clearVersusTimer() {
    if (versusTimer) clearTimeout(versusTimer);
    versusTimer = null;
  }

  function detachDuelSubscription() {
    duelSub?.unsubscribe();
    duelSub = null;
  }

  function ensureLiveDuelSession(data) {
    state.liveDuel = {
      duelId: data.duelId,
      code: data.code ?? state.liveDuel?.code ?? null,
      codeExpiresAt: data.codeExpiresAt ?? state.liveDuel?.codeExpiresAt ?? null,
      status: data.status ?? state.liveDuel?.status ?? null,
      mySide: data.mySide ?? state.liveDuel?.mySide ?? null,
      role: data.role ?? state.liveDuel?.role ?? null,
      opponentId: data.opponentId ?? state.liveDuel?.opponentId ?? null,
      opponentName: data.opponentName ?? state.liveDuel?.opponentName ?? null,
      stateJson: data.stateJson ?? state.liveDuel?.stateJson ?? null,
      game: normalizeLiveGame(data.stateJson?.duel?.game ?? data.game ?? state.liveDuel?.game),
      stufe: normalizeStufe(data.stateJson?.duel?.stufe ?? data.stufe ?? state.liveDuel?.stufe),
    };
  }

  function clearLiveSession() {
    detachDuelSubscription();
    clearVersusTimer();
    state.liveDuel = null;
    state.liveJoinCode = '';
    state.liveJoinError = '';
    state.liveLobbyError = '';
    state.liveChallengeBusyId = null;
  }

  function waitingLabelFor(status, mySide) {
    if (status === 'invited' && mySide === 'opponent') return 'Einladung offen …';
    if (status === 'invited') return 'Warte auf Annahme …';
    return 'Warte auf Gegner …';
  }

  /** Versus-Bild bis `started_at` + Haltezeit (Server-Zeit), damit beide gleichzeitig ins Spiel wechseln. */
  function scheduleVersusToSpiel(stateJson) {
    clearVersusTimer();
    const startedMs = Date.parse(String(stateJson?.duel?.started_at ?? ''));
    const serverNowMs = Date.now() + resolveServerOffsetMs(stateJson?.server_time);
    const delay = Number.isFinite(startedMs)
      ? Math.max(0, Math.min(VERSUS_HOLD_MS, startedMs + VERSUS_HOLD_MS - serverNowMs))
      : VERSUS_HOLD_MS;
    versusTimer = setTimeout(() => {
      versusTimer = null;
      if (!state.liveDuel?.duelId) return;
      armUiClickShield?.(320);
      navigate(liveSpielRoute(state.liveDuel.game));
    }, delay);
  }

  function enterVersus(stateJson) {
    goVersus(stateJson);
  }

  function goVersus(stateJson) {
    if (!stateJson?.duel?.id) return;
    ensureLiveDuelSession({
      duelId: stateJson.duel.id,
      code: stateJson.duel.code ?? null,
      codeExpiresAt: stateJson.duel.code_expires_at ?? null,
      status: stateJson.duel.status,
      mySide: stateJson.my_side,
      opponentId:
        stateJson.my_side === 'creator'
          ? stateJson.opponent?.id ?? null
          : stateJson.creator?.id ?? null,
      opponentName:
        stateJson.my_side === 'creator'
          ? stateJson.opponent?.name ?? null
          : stateJson.creator?.name ?? null,
      stateJson,
    });
    state.liveIncomingInvite =
      state.liveIncomingInvite?.duelId === stateJson.duel.id ? null : state.liveIncomingInvite;
    // Weitere Duell-Updates (z. B. Präsenz) dürfen die Versus-Haltezeit nicht neu starten.
    if (isLivePlayRoute(state.route)) return;
    if (state.route === 'live-duell-versus' && versusTimer) return;
    navigate('live-duell-versus');
    scheduleVersusToSpiel(stateJson);
  }

  async function syncDuelState(duelId) {
    if (!duelId) return;
    try {
      const stateJson = await getLiveDuelState(duelId);
      const status = stateJson?.duel?.status;
      ensureLiveDuelSession({
        duelId,
        code: stateJson.duel?.code ?? null,
        codeExpiresAt: stateJson.duel?.code_expires_at ?? null,
        status,
        mySide: stateJson.my_side,
        stateJson,
        opponentId:
          stateJson.my_side === 'creator'
            ? stateJson.opponent?.id ?? null
            : stateJson.creator?.id ?? null,
        opponentName:
          stateJson.my_side === 'creator'
            ? stateJson.opponent?.name ?? null
            : stateJson.creator?.name ?? null,
      });
      if (liveDuelReadyForVersus(status)) {
        if (state.route !== 'live-duell-versus' && !isLivePlayRoute(state.route)) {
          goVersus(stateJson);
        } else {
          render();
        }
        return;
      }
      if (liveDuelIsWaiting(status)) {
        if (state.route.startsWith('live-duell')) render();
      }
    } catch {
      /* sync optional */
    }
  }

  function attachDuelSubscription(duelId) {
    if (!duelId) return;
    detachDuelSubscription();
    duelSub = subscribeLiveDuel(duelId, {
      onDuelChange: (row) => {
        const status = String(row.status || '');
        ensureLiveDuelSession({
          duelId,
          code: row.code ?? state.liveDuel?.code,
          codeExpiresAt: row.code_expires_at ?? state.liveDuel?.codeExpiresAt,
          status,
          opponentId: row.opponent_id ?? state.liveDuel?.opponentId,
        });
        if (liveDuelReadyForVersus(status)) {
          void getLiveDuelState(duelId)
            .then((json) => goVersus(json))
            .catch(() => syncDuelState(duelId));
          return;
        }
        if (status === 'finished') {
          if (
            state.liveDuel?.duelId === duelId &&
            (isLivePlayRoute(state.route) || state.route === 'live-duell-ergebnis')
          ) {
            return;
          }
          if (state.liveDuel?.duelId === duelId) {
            showAppToast('Duell beendet');
            clearLiveSession();
            if (state.route.startsWith('live-duell')) navigate('live-duell');
            else render();
          }
          return;
        }
        if (status === 'cancelled' || status === 'expired') {
          if (state.liveDuel?.duelId === duelId) {
            const msg = status === 'expired' ? 'Einladung abgelaufen' : 'Duell abgebrochen';
            showAppToast(msg);
            clearLiveSession();
            if (state.route.startsWith('live-duell')) navigate('live-duell');
            else render();
          }
          return;
        }
        if (state.route.startsWith('live-duell')) render();
      },
      onStatusChange: () => {},
    });
  }

  function showLiveRpcError(e) {
    const msg = isRemoteConnError(e)
      ? 'Keine Verbindung. Bitte später erneut versuchen.'
      : mapLiveDuellRpcError(e);
    state.liveLobbyError = msg;
    render();
    showAppToast(msg);
  }

  async function refreshOpponents() {
    if (!supabase.hasStoredSession()) return;
    try {
      const rows = sortLiveOpponents(await getLiveOpponents());
      state.liveOpponents = rows;
      if (state.route === 'live-duell') render();
    } catch {
      /* optional */
    }
  }

  async function createCode() {
    if (lobbyBusy || state.liveDuel?.duelId) return;
    lobbyBusy = true;
    state.liveLobbyError = '';
    state.liveJoinError = '';
    render();
    try {
      const choice = gameChoice();
      const row = await createLiveDuel(choice);
      const duelId = row?.id;
      const code = row?.code;
      if (!duelId || !code) throw new Error('Duell konnte nicht erstellt werden');
      ensureLiveDuelSession({
        duelId,
        code: String(code).toUpperCase(),
        codeExpiresAt: row.code_expires_at ?? null,
        status: row.status ?? 'open',
        role: 'creator',
        mySide: 'creator',
        game: row.game ?? choice.game,
        stufe: row.stufe ?? choice.stufe,
      });
      attachDuelSubscription(duelId);
      await refreshOpponents();
    } catch (e) {
      showLiveRpcError(e);
    } finally {
      lobbyBusy = false;
      render();
    }
  }

  async function enterJoinedDuel(row) {
    ensureLiveDuelSession({
      duelId: row.id,
      code: null,
      status: row.status,
      role: 'opponent',
      mySide: 'opponent',
      opponentId: row.creator_id ?? null,
      game: row.game,
      stufe: row.stufe,
    });
    state.liveEntryMode = 'duel';
    state.liveJoinCode = '';
    attachDuelSubscription(row.id);
    const json = await getLiveDuelState(row.id);
    if (liveDuelReadyForVersus(json?.duel?.status)) goVersus(json);
    else render();
  }

  async function joinByCode(raw) {
    const code = normalizeLiveCodeInput(raw);
    state.liveJoinCode = code;
    state.liveJoinError = '';
    if (code.length !== 4) {
      state.liveJoinError = 'Bitte 4 Zeichen eingeben';
      render();
      return;
    }
    if (lobbyBusy) return;
    lobbyBusy = true;
    render();
    try {
      const res = await joinLiveCode(code, { displayName: loadRemotePlayer?.() || null });
      if (res?.kind === 'group') {
        state.liveJoinCode = '';
        ctx.onGroupJoined?.(res.state);
        render();
        return;
      }
      if (res?.kind !== 'duel') {
        state.liveJoinError = 'Code nicht gefunden oder abgelaufen';
        render();
        return;
      }
      await enterJoinedDuel(res.duel);
    } catch (e) {
      state.liveJoinError = mapLiveDuellRpcError(e);
      render();
    } finally {
      lobbyBusy = false;
    }
  }

  async function challenge(opponentId) {
    if (!opponentId || lobbyBusy || state.liveDuel?.duelId) return;
    lobbyBusy = true;
    state.liveChallengeBusyId = opponentId;
    state.liveLobbyError = '';
    render();
    try {
      const row = await challengeLiveOpponent(opponentId, gameChoice());
      const duelId = row?.id;
      if (!duelId) throw new Error('Duell konnte nicht erstellt werden');
      ensureLiveDuelSession({
        duelId,
        code: null,
        codeExpiresAt: row.code_expires_at ?? null,
        status: row.status ?? 'invited',
        role: 'creator',
        mySide: 'creator',
        opponentId,
      });
      attachDuelSubscription(duelId);
      const status = row.status;
      if (liveDuelReadyForVersus(status)) {
        const json = await getLiveDuelState(duelId);
        goVersus(json);
      } else render();
    } catch (e) {
      showLiveRpcError(e);
    } finally {
      lobbyBusy = false;
      state.liveChallengeBusyId = null;
      render();
    }
  }

  async function cancelWaiting() {
    const duelId = state.liveDuel?.duelId;
    if (!duelId || lobbyBusy) return;
    lobbyBusy = true;
    render();
    try {
      await forfeitLiveDuel(duelId);
    } catch {
      /* leave locally anyway */
    } finally {
      lobbyBusy = false;
      clearLiveSession();
      navigate('live-duell');
    }
  }

  async function acceptIncomingInvite() {
    const inv = state.liveIncomingInvite;
    if (!inv?.duelId || lobbyBusy) return;
    lobbyBusy = true;
    render();
    try {
      const row = await respondLiveInvite(inv.duelId, true);
      state.liveIncomingInvite = null;
      ensureLiveDuelSession({
        duelId: row.id,
        status: row.status,
        role: 'opponent',
        mySide: 'opponent',
        opponentId: row.creator_id ?? null,
      });
      attachDuelSubscription(row.id);
      const json = await getLiveDuelState(row.id);
      goVersus(json);
    } catch (e) {
      showLiveRpcError(e);
      state.liveIncomingInvite = null;
      render();
    } finally {
      lobbyBusy = false;
    }
  }

  async function declineIncomingInvite() {
    const inv = state.liveIncomingInvite;
    if (!inv?.duelId) return;
    const duelId = inv.duelId;
    state.liveIncomingInvite = null;
    render();
    try {
      await respondLiveInvite(duelId, false);
    } catch {
      /* ignore */
    }
  }

  function onIncomingInvite(row) {
    const duelId = row?.id;
    if (!duelId || row.status !== 'invited') return;
    if (state.liveDuel?.duelId === duelId) return;
    if (state.liveIncomingInvite?.duelId === duelId) return;
    const creatorId = row.creator_id;
    const game = normalizeLiveGame(row.game);
    const stufe = normalizeStufe(row.stufe);
    void getLiveDuelState(duelId)
      .then((json) => {
        const creator = json?.creator;
        state.liveIncomingInvite = {
          duelId,
          creatorId,
          creatorName: creator?.name || 'Gegner',
          mmrLabel: formatLiveMmr(creator?.mmr),
          game,
          stufe,
        };
        render();
      })
      .catch(() => {
        state.liveIncomingInvite = {
          duelId,
          creatorId,
          creatorName: 'Gegner',
          mmrLabel: '',
          game,
          stufe,
        };
        render();
      });
  }

  function leaveLiveFlow() {
    clearLiveSession();
    armRemoteBackShield?.();
    armUiClickShield?.(360);
    navigate('spielmodus');
  }

  function leaveLiveSpielPlaceholder() {
    const duelId = state.liveDuel?.duelId;
    clearLiveSession();
    if (duelId) {
      void forfeitLiveDuel(duelId).catch(() => {});
    }
    armUiClickShield?.(450);
    navigate('live-duell');
    void refreshOpponents();
  }

  function lobbyViewModel() {
    const duel = state.liveDuel;
    const status = duel?.status ?? null;
    const waiting = duel?.duelId != null && liveDuelIsWaiting(status);
    return {
      code: duel?.code ?? '',
      codeExpiresAt: duel?.codeExpiresAt ?? null,
      joinCode: state.liveJoinCode ?? '',
      joinError: state.liveJoinError ?? '',
      waiting,
      waitingLabel: waitingLabelFor(status, duel?.mySide),
      busy: lobbyBusy,
      lobbyError: state.liveLobbyError ?? '',
      opponents: state.liveOpponents ?? [],
      challengeBusyId: state.liveChallengeBusyId,
      blockActions: Boolean(duel?.duelId && waiting),
      game: waiting ? duel.game : gameChoice().game,
      stufe: waiting ? duel.stufe : gameChoice().stufe,
    };
  }

  function bindLobby(root) {
    root.querySelector('#live-duell-back')?.addEventListener('click', (e) => {
      if (ctx.remoteBackShielded?.()) {
        e.preventDefault();
        return;
      }
      if (state.liveDuel?.duelId && liveDuelIsWaiting(state.liveDuel.status)) {
        void cancelWaiting();
        return;
      }
      clearLiveSession();
      armRemoteBackShield?.();
      navigate('spielmodus');
    });
    root.querySelector('#live-create-code')?.addEventListener('click', () => void createCode());
    root.querySelectorAll('[data-live-game]').forEach((btn) => {
      btn.addEventListener('click', () => setGameChoice({ game: btn.dataset.liveGame }));
    });
    root.querySelectorAll('[data-live-stufe]').forEach((btn) => {
      btn.addEventListener('click', () => setGameChoice({ stufe: btn.dataset.liveStufe }));
    });
    root.querySelector('#live-code-copy')?.addEventListener('click', () => {
      const code = state.liveDuel?.code;
      if (!code) return;
      void navigator.clipboard?.writeText(code).then(
        () => showAppToast('Code kopiert', 'bottom'),
        () => showAppToast('Kopieren nicht möglich', 'bottom')
      );
    });
    const input = root.querySelector('#live-join-code-input');
    const joinBtn = root.querySelector('#live-join-go');
    const syncJoinButton = () => {
      if (!joinBtn) return;
      const norm = normalizeLiveCodeInput(input?.value ?? state.liveJoinCode ?? '');
      const waiting =
        state.liveDuel?.duelId != null && liveDuelIsWaiting(state.liveDuel?.status ?? '');
      joinBtn.disabled = lobbyBusy || waiting || norm.length !== 4;
    };
    input?.addEventListener('input', () => {
      const norm = normalizeLiveCodeInput(input.value);
      if (input.value !== norm) input.value = norm;
      state.liveJoinCode = norm;
      state.liveJoinError = '';
      syncJoinButton();
    });
    syncJoinButton();
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void joinByCode(state.liveJoinCode);
      }
    });
    root.querySelector('#live-join-go')?.addEventListener('click', () => void joinByCode(state.liveJoinCode));
    root.querySelectorAll('[data-live-challenge-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        void challenge(btn.dataset.liveChallengeId);
      });
    });
    root.querySelector('#live-wait-cancel')?.addEventListener('click', () => void cancelWaiting());
  }

  function bindInviteBanner(root) {
    root.querySelector('#live-invite-accept')?.addEventListener('click', () => void acceptIncomingInvite());
    root.querySelector('#live-invite-decline')?.addEventListener('click', () => void declineIncomingInvite());
  }

  return {
    refreshOpponents,
    createCode,
    joinByCode,
    enterJoinedDuel,
    challenge,
    cancelWaiting,
    onIncomingInvite,
    syncDuelState,
    attachDuelSubscription,
    detachDuelSubscription,
    clearLiveSession,
    leaveLiveSpielPlaceholder,
    lobbyViewModel,
    setGameChoice,
    bindLobby,
    bindInviteBanner,
    enterVersus,
    isLobbyBusy: () => lobbyBusy,
  };
}