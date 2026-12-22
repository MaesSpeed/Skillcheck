import { attachSwipeDismiss } from '../ui/attachSwipeDismiss.js';
import { createRemoteDuellRun } from './remoteDuellRun.js';
import { normalizeGame, normalizeStufe } from './remoteGames.js';
import { parseSeed } from '../lib/parseSeed.js';
import { rpcListRows } from '../lib/rpcList.js';
import { duelsListKey, groupMyDuels, hubHasDuels, normalizeMyCounts } from '../lib/remoteDuelGroups.js';
import { loadDuelSeedMeta, rememberDuelSeed } from '../lib/remoteDuelSeeds.js';
import {
  classifyJoinByCodeError,
  normalizeRemoteCodeInput,
} from './remoteDuellJoin.js';

export function createRemoteHubApi(ctx) {
  let joinBusy = false;
  const {
    state,
    supabase,
    render,
    navigate,
    app,
    loadRemoteDuelPending,
    loadRemotePlayer,
    saveRemotePlayer,
    ensureRemoteDuelSession,
    normalizePlayerName,
    isRemoteConnError,
    showAppToast,
    showRemoteRpcError,
    NAME_LEN_MSG,
    REMOTE_CONN_MSG,
    REMOTE_FAIL_MSG,
    remoteChallengeBusyRef,
    applyRemoteMenuCounts,
    patchDuellMenuBadge,
    armRemoteBackShield,
  } = ctx;

  let hubListInFlight = false;

  const isOwnCodeSync = (norm) => {
    const pending = loadRemoteDuelPending();
    if (pending?.code && normalizeRemoteCodeInput(pending.code) === norm) return true;
    if (state.remoteDuel?.code && normalizeRemoteCodeInput(state.remoteDuel.code) === norm) return true;
    if (state.remoteOpenCodes?.includes(norm)) return true;
    return false;
  };

  const focusCodeInput = () => {
    requestAnimationFrame(() => app.querySelector('#remote-code-input')?.focus({ preventScroll: true }));
  };

  const closeJoinSheet = () => {
    state.remoteJoinSheet = null;
    joinBusy = false;
    render();
  };

  const duelMetaFrom = (row, duelId) => {
    const meta = loadDuelSeedMeta(duelId);
    return {
      game: normalizeGame(row?.game ?? meta?.game),
      stufe: normalizeStufe(row?.stufe ?? meta?.stufe),
    };
  };

  const startRun = ({
    duelId,
    seed,
    code,
    postSubmitTarget,
    postSubmitToast,
    role,
    opponentName,
    opponentId,
    stufe = 'mittel',
    game = 'signal',
  }) => {
    if (state.remoteDuel?.run || ctx.hasRemotePendingSubmit()) return;
    state.remoteResultView = null;
    const normStufe = normalizeStufe(stufe);
    const normGame = normalizeGame(game);
    rememberDuelSeed(duelId, seed, opponentName, code || null, { stufe: normStufe, game: normGame });
    const playerName = loadRemotePlayer() || 'Du';
    const run = createRemoteDuellRun({ playerName, seed, duelId, code: code || '', stufe: normStufe });
    run.abortSubmits = role === 'join' || role === 'challenge';
    ensureRemoteDuelSession({
      duelId,
      code,
      seed: parseSeed(seed).storage,
      run,
      roundMs: null,
      submitPending: false,
      submitInFlight: false,
      submitOk: false,
      postSubmitTarget,
      postSubmitToast,
      role,
      opponentName: opponentName || null,
      opponentId: opponentId || null,
      stufe: normStufe,
      game: normGame,
    });
    closeJoinSheet();
    armRemoteBackShield?.();
    navigate('remote-duell-spiel');
  };

  async function loadOpenCodes() {
    if (!supabase.fetchOpenDuelCodes) return;
    try {
      state.remoteOpenCodes = await supabase.fetchOpenDuelCodes();
    } catch {
      state.remoteOpenCodes = [];
    }
  }

  async function applyCountsRpc() {
    try {
      const counts = normalizeMyCounts(await supabase.rpc('my_counts', {}));
      state.remoteMenuCounts = counts;
      applyRemoteMenuCounts?.(counts);
    } catch {
      /* optional */
    }
  }

  async function syncTurnSeedsFromList(list) {
    const turns = [];
    const meta = {};
    for (const d of list) {
      if (d.status !== 'active' || d.i_played) continue;
      const duelId = d.duel_id;
      let seed = loadDuelSeedMeta(duelId)?.seed ?? null;
      if (seed == null && supabase.fetchDuelSeed) {
        try {
          const remoteSeed = await supabase.fetchDuelSeed(duelId);
          if (remoteSeed != null) {
            seed = parseSeed(remoteSeed).storage;
            rememberDuelSeed(duelId, seed, d.opponent_name || 'Gegner', null, {
              stufe: d.stufe,
              game: d.game,
            });
          }
        } catch {
          turns.push({
            duelId,
            opponentName: d.opponent_name || 'Gegner',
            seed: null,
            loadFailed: true,
          });
          meta[duelId] = { loadFailed: true };
          continue;
        }
      }
      if (seed != null) {
        turns.push({
          duelId,
          opponentName: d.opponent_name || 'Gegner',
          opponentId: d.opponent_id ?? null,
          seed,
          loadFailed: false,
          stufe: normalizeStufe(d.stufe),
          game: normalizeGame(d.game),
        });
        meta[duelId] = { loadFailed: false };
      }
    }
    state.remoteTurnDuels = turns;
    state.remoteTurnMeta = meta;
  }

  async function refreshRemoteData() {
    if (state._pauseRemoteRefresh || !supabase.hasStoredSession()) return;
    if (hubListInFlight) return;
    hubListInFlight = true;
    const routes = ['remote-duell', 'remote-duell-einladen'];
    let needsRender = false;
    try {
      const hadList = hubHasDuels(state.remoteDuelGroups);
      if (!state.remoteHubLoadedOnce && !hadList) {
        state.remoteHubListState = 'loading';
        if (state.route === 'remote-duell') render();
      }

      try {
        const wasStale = state.remoteHubStale;
        const list = rpcListRows(await supabase.rpc('my_duels', {}));
        const key = duelsListKey(list);
        const listChanged = key !== state.remoteHubListKey;
        if (listChanged) {
          state.remoteDuelGroups = groupMyDuels(list);
          state.remoteHubDuelsRaw = list;
          state.remoteHubListKey = key;
        }
        state.remoteHubStale = false;
        state.remoteHubListState = 'idle';
        state.remoteHubLoadedOnce = true;
        needsRender = listChanged || wasStale;
        await syncTurnSeedsFromList(list);
      } catch {
        if (hadList || hubHasDuels(state.remoteDuelGroups)) {
          state.remoteHubStale = true;
          state.remoteHubListState = 'idle';
        } else {
          state.remoteHubListState = 'error';
        }
        needsRender = true;
      }

      try {
        const opp = rpcListRows(await supabase.rpc('last_opponents', { p_limit: 10 }));
        state.remoteOpponents = opp;
        needsRender = true;
      } catch {
        /* optional */
      }

      await applyCountsRpc();
      void loadOpenCodes();
      if (needsRender && state.route === 'remote-duell') render();
      if (state.route === 'spielmodus') patchDuellMenuBadge?.();
    } finally {
      hubListInFlight = false;
    }
  }

  async function refreshOpponents() {
    if (state._pauseRemoteRefresh || !supabase.hasStoredSession()) return;
    try {
      state.remoteOpponents = rpcListRows(await supabase.rpc('last_opponents', { p_limit: 10 }));
      if (state.route === 'remote-duell-einladen' || state.route === 'remote-duell' || state.route === 'remote-duell-ergebnis') render();
    } catch {
      /* optional */
    }
  }

  async function refreshHubLists() {
    return refreshRemoteData();
  }

  function resolveCreatorNameFromDuels(list, duelRow) {
    const hit = list.find((d) => d.duel_id === duelRow.id);
    return hit?.opponent_name || 'Gegner';
  }

  function openCodeSheet() {
    if (joinBusy || state.remoteDuel?.run || ctx.hasRemotePendingSubmit()) return;
    state.remoteJoinSheet = { phase: 'code', code: '', error: '', busy: false };
    render();
    focusCodeInput();
  }

  async function tryJoin(codeRaw) {
    if (joinBusy) return;
    const code = normalizeRemoteCodeInput(codeRaw);
    if (code.length !== 4) return;
    const inputAfter = () => app.querySelector('#remote-code-input');
    if (isOwnCodeSync(code)) {
      state.remoteJoinSheet = { phase: 'code', code: '', error: 'Das ist dein eigenes Duell', busy: false };
      render();
      inputAfter()?.focus({ preventScroll: true });
      return;
    }
    joinBusy = true;
    state.remoteJoinSheet = { ...(state.remoteJoinSheet || {}), phase: 'code', code, error: '', busy: true };
    render();
    try {
      await loadOpenCodes();
      if (isOwnCodeSync(code)) {
        state.remoteJoinSheet = { phase: 'code', code: '', error: 'Das ist dein eigenes Duell', busy: false };
        render();
        inputAfter()?.focus({ preventScroll: true });
        return;
      }
      const row = await supabase.rpc('join_by_code', { p_code: code });
      if (!row?.id) {
        state.remoteJoinSheet = { phase: 'code', code: '', error: 'Code unbekannt oder schon vergeben', busy: false };
        render();
        inputAfter()?.focus({ preventScroll: true });
        return;
      }
      const duels = rpcListRows(await supabase.rpc('my_duels', {}));
      const creatorName = resolveCreatorNameFromDuels(duels, row);
      rememberDuelSeed(row.id, row.seed, creatorName, null, { stufe: row.stufe, game: row.game });
      state.remoteJoinSheet = {
        phase: 'accept',
        code,
        duel: row,
        creatorName,
        acceptName: loadRemotePlayer() || '',
        nameError: '',
        busy: false,
      };
      render();
    } catch (e) {
      const kind = classifyJoinByCodeError(e);
      let error = 'Code unbekannt oder schon vergeben';
      if (kind === 'rate_limit') error = 'Zu viele Fehlversuche, bitte später erneut versuchen';
      else if (kind === 'network') error = 'Keine Verbindung, nochmal versuchen';
      state.remoteJoinSheet = { phase: 'code', code: '', error, busy: false };
      render();
      inputAfter()?.focus({ preventScroll: true });
    } finally {
      joinBusy = false;
      if (state.remoteJoinSheet?.phase === 'code' && state.remoteJoinSheet.busy) {
        state.remoteJoinSheet.busy = false;
        render();
      }
    }
  }

  async function confirmAccept() {
    const sheet = state.remoteJoinSheet;
    if (!sheet || sheet.phase !== 'accept' || sheet.busy) return;
    const duel = sheet.duel;
    if (!duel?.id) return;
    const storedName = loadRemotePlayer();
    const name = storedName || normalizePlayerName(String(sheet.acceptName ?? '').trim());
    if (!name) {
      sheet.nameError = NAME_LEN_MSG;
      render();
      return;
    }
    sheet.busy = true;
    sheet.nameError = '';
    render();
    try {
      if (!storedName) {
        await supabase.rpc('upsert_player', { p_name: name, p_color: null });
        saveRemotePlayer(name);
      }
      startRun({
        duelId: duel.id,
        seed: duel.seed,
        code: null,
        postSubmitTarget: 'hub',
        postSubmitToast: 'Ergebnis gesendet',
        role: 'join',
        opponentName: sheet.creatorName,
        opponentId: duel.creator_id ?? null,
        stufe: duel.stufe,
        game: duel.game,
      });
    } catch (e) {
      sheet.busy = false;
      sheet.nameError = isRemoteConnError(e) ? REMOTE_CONN_MSG : REMOTE_FAIL_MSG;
      render();
    }
  }

  async function challenge(opponentId, opponentName, { game = 'signal', stufe = 'mittel' } = {}) {
    if (remoteChallengeBusyRef.value || state.remoteDuel?.run || ctx.hasRemotePendingSubmit()) return;
    remoteChallengeBusyRef.value = true;
    if (state.route === 'remote-duell-einladen' || state.route === 'remote-duell' || state.route === 'remote-duell-ergebnis') render();
    try {
      const row = await supabase.rpc('challenge_player', {
        p_opponent_id: opponentId,
        p_game: normalizeGame(game),
        p_stufe: normalizeStufe(stufe),
      });
      if (!row?.id) throw new Error('fail');
      startRun({
        duelId: row.id,
        seed: row.seed,
        code: null,
        postSubmitTarget: 'hub',
        postSubmitToast: `Duell an ${opponentName} geschickt`,
        role: 'challenge',
        opponentName,
        opponentId,
        stufe: row.stufe ?? stufe,
        game: row.game,
      });
    } catch (e) {
      const msg = String(e?.message || '');
      if (msg.includes('gemeinsames Duell')) showAppToast('Noch kein gemeinsames Duell');
      else showRemoteRpcError(e);
    } finally {
      remoteChallengeBusyRef.value = false;
      state.remoteChallengeAsk = null;
      if (state.route === 'remote-duell-einladen' || state.route === 'remote-duell' || state.route === 'remote-duell-ergebnis') render();
    }
  }

  const patchTurnRow = (duelId, patch) => {
    const i = state.remoteTurnDuels.findIndex((d) => d.duelId === duelId);
    if (i < 0) return;
    state.remoteTurnDuels[i] = { ...state.remoteTurnDuels[i], ...patch };
    if (state.route === 'remote-duell' || state.route === 'remote-duell-einladen') render();
  };

  function resultViewFromRow(duelRow, patch = {}) {
    const meta = duelMetaFrom(duelRow, duelRow.duel_id);
    return {
      duelId: duelRow.duel_id,
      opponentId: duelRow.opponent_id ?? null,
      opponentName: duelRow.opponent_name || 'Gegner',
      myName: loadRemotePlayer() || 'Du',
      myRoundMs: null,
      oppRoundMs: null,
      roundsOpen: false,
      waiting: false,
      loading: true,
      error: '',
      status: duelRow.status,
      game: meta.game,
      stufe: meta.stufe,
      ...patch,
    };
  }

  function splitDuelResults(rows) {
    const uid = supabase.getAuthUserId?.();
    let myRoundMs = null;
    let oppRoundMs = null;
    for (const r of rows) {
      const ms = Array.isArray(r.round_ms) ? r.round_ms : null;
      if (uid && r.player_id === uid) myRoundMs = ms;
      else oppRoundMs = ms;
    }
    return { myRoundMs, oppRoundMs };
  }

  function markSeenLocal(duelId) {
    const raw = state.remoteHubDuelsRaw;
    if (!Array.isArray(raw)) return;
    const i = raw.findIndex((d) => d.duel_id === duelId);
    if (i >= 0) raw[i] = { ...raw[i], seen: true };
    state.remoteDuelGroups = groupMyDuels(raw);
  }

  async function loadRemoteResultData(duelId) {
    try {
      const rows = await supabase.fetchDuelResults(duelId);
      if (state.remoteResultView?.duelId !== duelId) return;
      const { myRoundMs, oppRoundMs } = splitDuelResults(rows);
      const waiting = myRoundMs == null || oppRoundMs == null;
      state.remoteResultView = {
        ...state.remoteResultView,
        myRoundMs: myRoundMs ?? state.remoteResultView.myRoundMs,
        oppRoundMs,
        waiting,
        loading: false,
        error:
          waiting || myRoundMs != null || state.remoteResultView.myRoundMs
            ? ''
            : 'Ergebnis nicht verfügbar',
      };
      render();
    } catch (e) {
      if (state.remoteResultView?.duelId !== duelId) return;
      state.remoteResultView = {
        ...state.remoteResultView,
        loading: false,
        error: isRemoteConnError(e) ? REMOTE_CONN_MSG : 'Ergebnis nicht geladen',
      };
      render();
    }
  }

  async function openDuelResult(duelRow) {
    if (state.remoteDuel?.run) return;
    if (!duelRow?.duel_id) return;
    const duelId = duelRow.duel_id;
    state.remoteResultView = resultViewFromRow(duelRow, { roundsOpen: false });
    navigate('remote-duell-ergebnis');
    if (String(duelRow.status) === 'done') {
      void supabase.rpc('mark_seen', { p_duel_id: duelId }).catch(() => {});
      markSeenLocal(duelId);
      void applyCountsRpc();
    }
    void loadRemoteResultData(duelId);
  }

  function openDuelResultAfterSubmit({ duelId, opponentId, opponentName, myRoundMs, stufe, game }) {
    if (!duelId || !myRoundMs) return;
    const meta = loadDuelSeedMeta(duelId);
    state.remoteResultView = resultViewFromRow(
      {
        duel_id: duelId,
        opponent_id: opponentId,
        opponent_name: opponentName,
        status: 'active',
        stufe: stufe ?? meta?.stufe,
        game: game ?? meta?.game,
      },
      { myRoundMs, loading: true, waiting: true, oppRoundMs: null }
    );
    armRemoteBackShield?.();
    navigate('remote-duell-ergebnis');
    void loadRemoteResultData(duelId);
  }

  function onHubDuelRow(action, duelId) {
    const find = (g) => (g || []).find((d) => d.duel_id === duelId);
    const row =
      find(state.remoteDuelGroups?.dran) ||
      find(state.remoteDuelGroups?.waiting) ||
      find(state.remoteDuelGroups?.done) ||
      (state.remoteHubDuelsRaw || []).find((d) => d.duel_id === duelId);
    if (!row) return;
    if (action === 'play') {
      const turn = state.remoteTurnDuels.find((t) => t.duelId === duelId) || {
        duelId,
        opponentName: row.opponent_name || 'Gegner',
        opponentId: row.opponent_id ?? null,
        seed: loadDuelSeedMeta(duelId)?.seed ?? null,
        loadFailed: state.remoteTurnMeta?.[duelId]?.loadFailed,
        stufe: normalizeStufe(row.stufe),
        game: normalizeGame(row.game),
      };
      void playTurn(turn);
      return;
    }
    if (action === 'result') void openDuelResult(row);
    if (action === 'invite') void openCreatorInvite(row);
  }

  async function openCreatorInvite(row) {
    if (state.remoteDuel?.run) return;
    const duelId = row?.duel_id;
    if (!duelId) return;
    const pending = loadRemoteDuelPending();
    const seedMeta = loadDuelSeedMeta(duelId);
    let code =
      pending?.duelId === duelId
        ? pending.code
        : state.remoteDuel?.duelId === duelId
          ? state.remoteDuel.code
          : seedMeta?.code || null;
    let seed =
      pending?.duelId === duelId
        ? pending.seed
        : state.remoteDuel?.duelId === duelId
          ? state.remoteDuel.seed
          : seedMeta?.seed ?? null;
    if ((!code || seed == null) && supabase.fetchDuelOpenMeta) {
      try {
        const meta = await supabase.fetchDuelOpenMeta(duelId);
        if (!code && meta?.code) code = String(meta.code);
        if (seed == null && meta?.seed != null) seed = parseSeed(meta.seed).storage;
        if (code && seed != null) {
          rememberDuelSeed(duelId, seed, row.opponent_name || 'Gegner', code, {
            stufe: row.stufe,
            game: row.game,
          });
        }
      } catch {
        showAppToast('Konnte Duell nicht laden', 'bottom');
        if (!code && seed == null) return;
      }
    }
    ensureRemoteDuelSession({
      duelId,
      code: code || '',
      seed: seed ?? parseSeed('0').storage,
      roundMs:
        pending?.duelId === duelId
          ? pending.roundMs
          : state.remoteDuel?.duelId === duelId
            ? state.remoteDuel.roundMs
            : null,
      submitPending:
        pending?.duelId === duelId
          ? true
          : state.remoteDuel?.duelId === duelId
            ? state.remoteDuel.submitPending
            : false,
      submitOk: state.remoteDuel?.duelId === duelId ? state.remoteDuel.submitOk : false,
      submitInFlight: false,
      role: 'creator',
      opponentName: row.opponent_name || null,
      stufe: normalizeStufe(row.stufe ?? seedMeta?.stufe),
      game: normalizeGame(row.game ?? seedMeta?.game),
    });
    navigate('remote-duell-einladen');
  }

  async function playTurn(turn) {
    if (ctx.hasRemotePendingSubmit() || state.remoteDuel?.run) return;
    if (!turn?.duelId) return;
    let seed = turn.loadFailed ? null : turn.seed;
    if (seed == null && supabase.fetchDuelSeed) {
      try {
        const remoteSeed = await supabase.fetchDuelSeed(turn.duelId);
        if (remoteSeed == null) throw new Error('no seed');
        seed = parseSeed(remoteSeed).storage;
        rememberDuelSeed(turn.duelId, seed, turn.opponentName, null, {
          stufe: turn.stufe,
          game: turn.game,
        });
        patchTurnRow(turn.duelId, { seed, loadFailed: false });
      } catch {
        patchTurnRow(turn.duelId, { loadFailed: true });
        showAppToast('Konnte Duell nicht laden', 'bottom');
        return;
      }
    }
    if (seed == null) return;
    const row = (state.remoteHubDuelsRaw || []).find((d) => d.duel_id === turn.duelId);
    const meta = duelMetaFrom(row, turn.duelId);
    startRun({
      duelId: turn.duelId,
      seed,
      code: null,
      postSubmitTarget: 'hub',
      postSubmitToast: 'Ergebnis gesendet',
      role: 'join',
      opponentName: turn.opponentName,
      opponentId: turn.opponentId ?? row?.opponent_id ?? null,
      stufe: turn.stufe ?? row?.stufe ?? meta.stufe,
      game: turn.game ?? row?.game ?? meta.game,
    });
  }

  function bindJoinSheet(root) {
    const sheet = state.remoteJoinSheet;
    if (!sheet) return;
    if (sheet.phase === 'code') {
      const input = root.querySelector('#remote-code-input');
      const syncCode = (raw) => {
        const code = normalizeRemoteCodeInput(raw);
        sheet.code = code;
        if (input && input.value !== code) input.value = code;
        root.querySelectorAll('[data-remote-code-slot]').forEach((el, i) => {
          const ch = code.padEnd(4, ' ')[i];
          el.textContent = ch.trim() ? ch : '·';
        });
        if (code.length === 4 && !joinBusy) {
          void tryJoin(code).then(() => {
            if (state.remoteJoinSheet?.phase === 'code') input?.focus({ preventScroll: true });
          });
        }
      };
      input?.addEventListener('input', () => syncCode(input.value));
      input?.addEventListener('paste', (e) => {
        e.preventDefault();
        syncCode(e.clipboardData?.getData('text') || '');
      });
      root.querySelector('#remote-code-cancel')?.addEventListener('click', closeJoinSheet);
      const codeOverlay = root.querySelector('[data-testid="remote-code-sheet"]');
      const codeSheet = codeOverlay?.querySelector('.modal-sheet');
      attachSwipeDismiss(codeSheet, closeJoinSheet, {
        scrimEl: codeOverlay,
        scrollSelector: null,
        canDismiss: () => !sheet.busy && !joinBusy,
      });
      codeOverlay?.addEventListener('click', (e) => {
        if (e.target.matches('.remote-sheet-overlay')) closeJoinSheet();
      });
      root.querySelector('[data-testid="remote-code-entry"]')?.addEventListener('click', focusCodeInput);
      input?.focus({ preventScroll: true });
      return;
    }
    if (sheet.phase !== 'accept') return;
    const nameInput = root.querySelector('#remote-accept-name');
    const go = root.querySelector('#remote-accept-go');
    const syncGo = () => {
      if (!go || loadRemotePlayer()) return;
      go.disabled = !normalizePlayerName(String(nameInput?.value ?? '').trim()) || sheet.busy;
    };
    nameInput?.addEventListener('input', () => {
      sheet.acceptName = nameInput.value ?? '';
      syncGo();
    });
    go?.addEventListener('click', () => {
      if (!go.disabled) void confirmAccept();
    });
    nameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !go?.disabled) {
        e.preventDefault();
        void confirmAccept();
      }
    });
    root.querySelector('#remote-accept-cancel')?.addEventListener('click', closeJoinSheet);
    const acceptOverlay = root.querySelector('[data-testid="remote-accept-sheet"]');
    const acceptSheet = acceptOverlay?.querySelector('.modal-sheet');
    attachSwipeDismiss(acceptSheet, closeJoinSheet, {
      scrimEl: acceptOverlay,
      scrollSelector: null,
      canDismiss: () => !sheet.busy,
    });
    acceptOverlay?.addEventListener('click', (e) => {
      if (e.target.matches('.remote-sheet-overlay')) closeJoinSheet();
    });
    syncGo();
    if (!loadRemotePlayer()) nameInput?.focus({ preventScroll: true });
  }

  return {
    refreshOpponents,
    refreshHubLists,
    openCodeSheet,
    tryJoin,
    challenge,
    playTurn,
    onHubDuelRow,
    openDuelResult,
    openDuelResultAfterSubmit,
    openCreatorInvite,
    bindJoinSheet,
    resetJoinBusy: () => {
      joinBusy = false;
    },
    isJoinBusy: () => joinBusy,
  };
}