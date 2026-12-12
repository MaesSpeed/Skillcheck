import { createRemoteDuellRun } from './remoteDuellRun.js';
import { parseSeed } from '../lib/parseSeed.js';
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
  } = ctx;

  const isOwnCode = (norm) => {
    const pending = loadRemoteDuelPending();
    if (pending?.code && normalizeRemoteCodeInput(pending.code) === norm) return true;
    if (state.remoteDuel?.code && normalizeRemoteCodeInput(state.remoteDuel.code) === norm) return true;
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

  const startRun = ({ duelId, seed, code, postSubmitTarget, postSubmitToast, role }) => {
    if (state.remoteDuel?.run) return;
    const playerName = loadRemotePlayer() || 'Du';
    const run = createRemoteDuellRun({ playerName, seed, duelId, code: code || '' });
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
    });
    closeJoinSheet();
    navigate('remote-duell-spiel');
  };

  async function refreshOpponents() {
    if (!supabase.hasStoredSession()) return;
    try {
      const rows = await supabase.rpc('last_opponents', { p_limit: 10 });
      state.remoteOpponents = Array.isArray(rows) ? rows : [];
    } catch {
      /* optional */
    }
  }

  async function refreshHubLists() {
    await refreshOpponents();
    if (!supabase.hasStoredSession()) return;
    try {
      const rows = await supabase.rpc('my_duels', {});
      const list = Array.isArray(rows) ? rows : [];
      state.remoteTurnDuels = list
        .filter((d) => d.status === 'active' && !d.i_played)
        .map((d) => ({
          duelId: d.duel_id,
          opponentName: d.opponent_name || 'Gegner',
          seed: loadDuelSeedMeta(d.duel_id)?.seed ?? null,
        }))
        .filter((d) => d.seed != null);
      if (state.route === 'remote-duell') render();
    } catch {
      /* optional */
    }
  }

  async function resolveCreatorName(duelRow) {
    try {
      const rows = await supabase.rpc('my_duels', {});
      const hit = Array.isArray(rows) ? rows.find((d) => d.duel_id === duelRow.id) : null;
      if (hit?.opponent_name) return hit.opponent_name;
    } catch {
      /* ignore */
    }
    return 'Gegner';
  }

  function openCodeSheet() {
    if (joinBusy || state.remoteDuel?.run || loadRemoteDuelPending()) return;
    state.remoteJoinSheet = { phase: 'code', code: '', error: '', busy: false };
    render();
    focusCodeInput();
  }

  async function tryJoin(codeRaw) {
    if (joinBusy) return;
    const code = normalizeRemoteCodeInput(codeRaw);
    if (code.length !== 4) return;
    if (isOwnCode(code)) {
      state.remoteJoinSheet = { phase: 'code', code: '', error: 'Das ist dein eigenes Duell', busy: false };
      render();
      focusCodeInput();
      return;
    }
    joinBusy = true;
    state.remoteJoinSheet = { ...(state.remoteJoinSheet || {}), phase: 'code', code, error: '', busy: true };
    render();
    try {
      const row = await supabase.rpc('join_by_code', { p_code: code });
      if (!row?.id) {
        state.remoteJoinSheet = { phase: 'code', code: '', error: 'Code unbekannt oder schon vergeben', busy: false };
        render();
        focusCodeInput();
        return;
      }
      const creatorName = await resolveCreatorName(row);
      rememberDuelSeed(row.id, row.seed, creatorName);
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
      focusCodeInput();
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
    const name = storedName || normalizePlayerName(sheet.acceptName);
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
      });
    } catch (e) {
      sheet.busy = false;
      sheet.nameError = isRemoteConnError(e) ? REMOTE_CONN_MSG : REMOTE_FAIL_MSG;
      render();
    }
  }

  async function challenge(opponentId, opponentName) {
    if (remoteChallengeBusyRef.value || state.remoteDuel?.run) return;
    remoteChallengeBusyRef.value = true;
    if (state.route === 'remote-duell-einladen' || state.route === 'remote-duell') render();
    try {
      const row = await supabase.rpc('challenge_player', { p_opponent_id: opponentId });
      if (!row?.id) throw new Error('fail');
      rememberDuelSeed(row.id, row.seed, opponentName);
      startRun({
        duelId: row.id,
        seed: row.seed,
        code: null,
        postSubmitTarget: 'hub',
        postSubmitToast: `Duell an ${opponentName} geschickt`,
        role: 'challenge',
      });
    } catch (e) {
      const msg = String(e?.message || '');
      if (msg.includes('gemeinsames Duell')) showAppToast('Noch kein gemeinsames Duell');
      else showRemoteRpcError(e);
    } finally {
      remoteChallengeBusyRef.value = false;
      state.remoteChallengeAsk = null;
      if (state.route === 'remote-duell-einladen' || state.route === 'remote-duell') render();
    }
  }

  function playTurn(turn) {
    if (!turn?.duelId || turn.seed == null || state.remoteDuel?.run) return;
    startRun({
      duelId: turn.duelId,
      seed: turn.seed,
      code: null,
      postSubmitTarget: 'hub',
      postSubmitToast: 'Ergebnis gesendet',
      role: 'join',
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
        if (code.length === 4 && !joinBusy) void tryJoin(code);
      };
      input?.addEventListener('input', () => syncCode(input.value));
      input?.addEventListener('paste', (e) => {
        e.preventDefault();
        syncCode(e.clipboardData?.getData('text') || '');
      });
      root.querySelector('#remote-code-cancel')?.addEventListener('click', closeJoinSheet);
      root.querySelector('[data-testid="remote-code-sheet"]')?.addEventListener('click', (e) => {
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
      go.disabled = !normalizePlayerName(nameInput?.value ?? '') || sheet.busy;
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
    root.querySelector('[data-testid="remote-accept-sheet"]')?.addEventListener('click', (e) => {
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
    bindJoinSheet,
    resetJoinBusy: () => {
      joinBusy = false;
    },
    isJoinBusy: () => joinBusy,
  };
}