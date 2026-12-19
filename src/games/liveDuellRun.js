import {
  claimLiveDisconnectWin,
  forfeitLiveDuel,
  getLiveDuelState,
  prepareLiveRoundForDisplay,
  submitLiveRound,
  subscribeLiveDuel,
  LiveDisconnectTracker,
  mapLiveDuellRpcError,
} from '../lib/liveDuellClient.js';
import {
  computeFirstSignalAtServerMs,
  computeNextSignalAtServerMs,
  computeServerOffsetMs,
  countdownFinished,
  countdownLabelAt,
  createLiveGameViewModel,
  deriveLivePlayPhase,
  duelFinishedAfterRound,
  formatLiveResultLabel,
  LIVE_COUNTDOWN_TOTAL_MS,
  LIVE_DUST_MS,
  LIVE_ROUND_FREEZE_MS,
  LIVE_SIGNAL_TIMEOUT_MS,
  LIVE_VERSUS_HOLD_MS,
  liveRoundWaits,
  localReactionFromTap,
  reduceLiveGameState,
  shouldAutoTimeout,
  toServerMs,
  winnerHighlightSide,
  buildLiveRoundPips,
  buildLiveSpielRenderKey,
  dustKindForSide,
} from '../lib/liveDuellGame.js';
import { LIVE_DUEL_ROUNDS } from '../lib/liveDuellRules.js';
import {
  buildVersusDisplay,
  LIVE_VS_CREATOR_COLOR,
  LIVE_VS_OPPONENT_COLOR,
} from '../lib/liveDuellDisplay.js';
import { renderLiveDuellSpiel, renderLiveDuellErgebnisPlaceholder } from './liveDuellScreens.js';

export const LIVE_LEAVE_SHEET_OPEN_GUARD_MS = 300;

/** @param {number | null | undefined} openedAtMs @param {number} nowMs */
export function leaveScrimCloseAllowed(openedAtMs, nowMs, guardMs = LIVE_LEAVE_SHEET_OPEN_GUARD_MS) {
  if (openedAtMs == null || !Number.isFinite(openedAtMs)) return true;
  return nowMs - openedAtMs >= guardMs;
}

/**
 * @param {{
 *   state: Record<string, unknown>,
 *   render: () => void,
 *   navigate: (r: string) => void,
 *   loadRemotePlayer: () => string | null,
 *   armUiClickShield: (ms?: number) => void,
 *   showAppToast: (msg: string, pos?: string) => void,
 *   now?: () => number,
 *   perfNow?: () => number,
 *   setTimeout?: typeof setTimeout,
 *   clearTimeout?: typeof clearTimeout,
 * }} ctx
 */
export function createLiveDuellRun(ctx) {
  const now = ctx.now ?? (() => Date.now());
  const perfNow = ctx.perfNow ?? (() => performance.now());
  const setTimeoutImpl = ctx.setTimeout ?? setTimeout;
  const clearTimeoutImpl = ctx.clearTimeout ?? clearTimeout;

  /** @type {ReturnType<typeof setInterval> | null} */
  let tickTimer = null;
  /** @type {ReturnType<typeof subscribeLiveDuel> | null} */
  let duelSub = null;
  const disconnect = new LiveDisconnectTracker({ now });

  function getRun() {
    return ctx.state.liveDuel?.run ?? null;
  }

  function setRun(run) {
    if (!ctx.state.liveDuel) return;
    ctx.state.liveDuel.run = run;
  }

  function requestRender(run) {
    if (!run) {
      ctx.render();
      return;
    }
    const key = buildLiveSpielRenderKey(run.view);
    if (key === run.lastRenderKey) return;
    run.lastRenderKey = key;
    ctx.render();
  }

  function syncScoresFromDuelRow(row, run = getRun()) {
    if (!run || !row) return;
    if (row.creator_score != null) run.view.creatorScore = Number(row.creator_score) || 0;
    if (row.opponent_score != null) run.view.opponentScore = Number(row.opponent_score) || 0;
  }

  function isTransitionBlockingFinish(run) {
    if (!run) return false;
    const r5 = run.roundNo >= LIVE_DUEL_ROUNDS || (run.pendingResolvedRound ?? 0) >= LIVE_DUEL_ROUNDS;
    if (!r5) return false;
    return (
      run.freezeScheduled ||
      run.view.phase === 'freeze' ||
      run.view.phase === 'dust' ||
      run.freezeUntilServerMs != null ||
      run.dustUntilServerMs != null
    );
  }

  function cleanup() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    duelSub?.unsubscribe();
    duelSub = null;
    const run = getRun();
    if (run?._timeouts) {
      run._timeouts.forEach(clearTimeoutImpl);
      run._timeouts = [];
    }
    setRun(null);
  }

  function schedule(run, fn, ms) {
    const id = setTimeoutImpl(() => {
      run._timeouts = run._timeouts.filter((x) => x !== id);
      fn();
    }, ms);
    run._timeouts.push(id);
    return id;
  }

  function viewModel() {
    const run = getRun();
    if (!run) return createLiveGameViewModel();
    return run.view;
  }

  function renderPlay() {
    const run = getRun();
    if (!run) return renderLiveDuellSpiel(createLiveGameViewModel());
    return renderLiveDuellSpiel(run.view, {
      creatorColor: LIVE_VS_CREATOR_COLOR,
      opponentColor: LIVE_VS_OPPONENT_COLOR,
      opponentNameForLeave: run.opponentLeaveName,
    });
  }

  function renderErgebnis() {
    const json = ctx.state.liveDuel?.stateJson;
    return renderLiveDuellErgebnisPlaceholder(json);
  }

  function applyRoundRow(row) {
    const run = getRun();
    if (!run || !row) return;
    const disp = prepareLiveRoundForDisplay(row, run.mySide);
    run.roundsByNo.set(Number(row.round_no), disp);
    const roundNo = Number(row.round_no);
    if (row.resolved_at) {
      run.pendingResolvedRound = roundNo;
      if (run.roundNo === roundNo && !run.freezeScheduled) {
        beginFreezeFromRow(disp);
      }
    }
    mergeOpponentDisplay(disp);
    run.view.pips = buildLiveRoundPips([...run.roundsByNo.values()], run.roundNo);
    requestRender(run);
  }

  function mergeOpponentDisplay(roundRow) {
    const run = getRun();
    if (!run) return;
    const opp = run.mySide === 'creator' ? 'opponent' : 'creator';
    const oppOutcome = roundRow[`${opp}_outcome`];
    const oppMs = roundRow[`${opp}_ms`];
    const hidden = !roundRow.opponentRevealed;
    const card = {
      outcome: oppOutcome,
      ms: oppMs,
      hidden,
      label: formatLiveResultLabel(oppOutcome, oppMs, { hidden }),
    };
    if (opp === 'creator') run.view.creatorResult = { ...run.view.creatorResult, ...card };
    else run.view.opponentResult = { ...run.view.opponentResult, ...card };
    if (roundRow.opponentRevealed && run.mySide !== opp) {
      run.view = reduceLiveGameState(run.view, { type: 'REVEAL_OPP', side: opp, card });
    }
  }

  function beginFreezeFromRow(row) {
    const run = getRun();
    if (!run) return;
    run.signalPerfAt = null;
    beginFreezeFromResolved(row);
  }

  async function syncState() {
    const duelId = ctx.state.liveDuel?.duelId;
    if (!duelId) return;
    try {
      const json = await getLiveDuelState(duelId);
      ctx.state.liveDuel.stateJson = json;
      ingestStateJson(json);
    } catch {
      /* optional */
    }
  }

  function ingestStateJson(json) {
    const run = getRun();
    if (!run || !json?.duel) return;
    run.view.creatorScore = Number(json.duel.creator_score) || 0;
    run.view.opponentScore = Number(json.duel.opponent_score) || 0;
    const rounds = json.rounds || [];
    for (const r of rounds) {
      run.roundsByNo.set(Number(r.round_no), prepareLiveRoundForDisplay(r, run.mySide));
    }
    const resolved = rounds.filter((r) => r.resolved_at);
    const openNo = resolved.length + 1;
    if (openNo > run.roundNo && openNo <= LIVE_DUEL_ROUNDS + 1) {
      run.roundNo = Math.min(openNo, LIVE_DUEL_ROUNDS);
    }
    run.view.pips = buildLiveRoundPips(rounds, run.roundNo);
    if (json.duel.status === 'finished') {
      const reason = json.duel.finish_reason;
      if (reason === 'forfeit' || reason === 'disconnect' || !isTransitionBlockingFinish(run)) {
        finishToErgebnis(json);
      } else {
        run.pendingFinishJson = json;
      }
    }
  }

  function finishToErgebnis(json) {
    cleanupTimersOnly();
    const run = getRun();
    if (run) {
      run.view = reduceLiveGameState(run.view, { type: 'ENDED' });
    }
    ctx.state.liveDuel.stateJson = json ?? ctx.state.liveDuel.stateJson;
    ctx.armUiClickShield(400);
    ctx.navigate('live-duell-ergebnis');
  }

  function cleanupTimersOnly() {
    const run = getRun();
    if (run?._timeouts) {
      run._timeouts.forEach(clearTimeoutImpl);
      run._timeouts = [];
    }
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
  }

  async function start() {
    if (getRun()) return;
    const ld = ctx.state.liveDuel;
    if (!ld?.duelId || !ld.stateJson) return;

    const json = ld.stateJson;
    const duel = json.duel;
    const versus = buildVersusDisplay({
      creator: json.creator,
      opponent: json.opponent,
      mySide: json.my_side,
      myNameFallback: ctx.loadRemotePlayer() || 'Spieler',
    });

    const waits = liveRoundWaits(duel.seed, duel.stufe || 'mittel');
    const startedAtMs = duel.started_at ? Date.parse(duel.started_at) : now();
    const offsetMs = computeServerOffsetMs(json.server_time, now());

    const opponentLeaveName =
      json.my_side === 'creator'
        ? versus.opponent.name
        : versus.creator.name;

    /** @type {import('../lib/liveDuellGame.js').createLiveGameViewModel extends () => infer R ? R : never} */
    const view = createLiveGameViewModel();
    view.creatorName = versus.creator.name;
    view.opponentName = versus.opponent.name;
    view.mySide = json.my_side === 'opponent' ? 'opponent' : 'creator';
    view.creatorScore = Number(duel.creator_score) || 0;
    view.opponentScore = Number(duel.opponent_score) || 0;

    const run = {
      duelId: ld.duelId,
      mySide: view.mySide,
      waits,
      startedAtMs,
      offsetMs,
      roundNo: 1,
      signalAtServerMs: null,
      signalPerfAt: null,
      countdownStartedAtServerMs: null,
      freezeUntilServerMs: null,
      dustUntilServerMs: null,
      freezeScheduled: false,
      ownSubmitted: false,
      falseStartLocal: false,
      roundsByNo: new Map(),
      pendingResolvedRound: null,
      opponentLeaveName,
      view,
      lastRenderKey: '',
      pendingFinishJson: null,
      leaveSheetOpenedAt: null,
      _timeouts: [],
      _testFast: false,
    };

    run.view.roundNo = 1;

    run.countdownStartedAtServerMs =
      startedAtMs + LIVE_VERSUS_HOLD_MS + (run._testFast ? 0 : 80);
    run.signalAtServerMs = computeFirstSignalAtServerMs(startedAtMs, waits[0]);

    setRun(run);
    ingestStateJson(json);

    duelSub?.unsubscribe();
    duelSub = subscribeLiveDuel(ld.duelId, {
      onDuelChange: (row) => {
        const activeRun = getRun();
        syncScoresFromDuelRow(row, activeRun);
        if (ctx.state.liveDuel?.stateJson?.duel) {
          ctx.state.liveDuel.stateJson.duel = { ...ctx.state.liveDuel.stateJson.duel, ...row };
        }
        const oppSeen =
          activeRun?.mySide === 'creator'
            ? row.opponent_last_seen_at
            : row.creator_last_seen_at;
        disconnect.setOpponentLastSeen(oppSeen);
        if (row.status === 'finished') {
          void getLiveDuelState(ld.duelId)
            .then((json) => {
              ctx.state.liveDuel.stateJson = json;
              syncScoresFromDuelRow(json?.duel, getRun());
              const reason = json?.duel?.finish_reason ?? row.finish_reason;
              const r = getRun();
              if (reason === 'forfeit' || reason === 'disconnect') {
                finishToErgebnis(json);
                return;
              }
              if (r && isTransitionBlockingFinish(r)) {
                r.pendingFinishJson = json;
                requestRender(r);
                return;
              }
              finishToErgebnis(json);
            })
            .catch(() => {});
        } else if (activeRun) {
          requestRender(activeRun);
        }
      },
      onRoundChange: (row) => applyRoundRow(row),
    });

    const oppSeen =
      view.mySide === 'creator' ? duel.opponent_last_seen_at : duel.creator_last_seen_at;
    disconnect.setOpponentLastSeen(oppSeen);

    tickTimer = setInterval(tick, run._testFast ? 16 : 50);
    tick();
  }

  function tick() {
    const run = getRun();
    if (!run) return;

    const localMs = now();
    const serverMs = toServerMs(localMs, run.offsetMs);

    const disc = disconnect.evaluate();
    if (disc.phase === 'claimable' && ctx.state.liveDuel?.duelId) {
      void claimLiveDisconnectWin(ctx.state.liveDuel.duelId)
        .then(() => getLiveDuelState(ctx.state.liveDuel.duelId))
        .then(finishToErgebnis)
        .catch(() => {});
    }
    run.view.disconnectRemainingMs = disc.phase === 'grace' ? disc.remainingMs : null;

    if (run.freezeUntilServerMs != null && serverMs < run.freezeUntilServerMs) {
      run.view.phase = 'freeze';
    } else if (run.dustUntilServerMs != null && serverMs < run.dustUntilServerMs) {
      run.view.phase = 'dust';
    } else if (run.dustUntilServerMs != null && serverMs >= run.dustUntilServerMs) {
      advanceAfterDust();
    } else if (run.roundNo === 1 && run.countdownStartedAtServerMs != null) {
      const cdElapsed = serverMs - run.countdownStartedAtServerMs;
      if (!countdownFinished(cdElapsed)) {
        const label = countdownLabelAt(cdElapsed);
        run.view = reduceLiveGameState(run.view, { type: 'COUNTDOWN', label });
        run.view.phase = 'countdown';
      } else if (serverMs < run.signalAtServerMs) {
        run.view = reduceLiveGameState(run.view, { type: 'WAIT' });
        run.view.phase = 'wait';
      } else if (!run.ownSubmitted && !run.falseStartLocal) {
        if (run.view.phase !== 'signal') {
          run.view = reduceLiveGameState(run.view, { type: 'SIGNAL' });
          run.signalPerfAt = perfNow();
          scheduleSignalTimeout();
        }
        run.view.phase = 'signal';
        if (shouldAutoTimeout(run.signalPerfAt, perfNow()) && !run.ownSubmitted) {
          void submitOwn('timeout', null);
        }
      }
    } else if (run.signalAtServerMs != null) {
      if (serverMs < run.signalAtServerMs) {
        run.view = reduceLiveGameState(run.view, { type: 'WAIT' });
        run.view.phase = 'wait';
      } else if (!run.ownSubmitted && !run.falseStartLocal) {
        if (run.signalPerfAt == null) {
          run.signalPerfAt = perfNow();
          scheduleSignalTimeout();
          run.view = reduceLiveGameState(run.view, { type: 'SIGNAL' });
        }
        run.view.phase = 'signal';
        if (shouldAutoTimeout(run.signalPerfAt, perfNow()) && !run.ownSubmitted) {
          void submitOwn('timeout', null);
        }
      }
    }

    run.view.phase = deriveLivePlayPhase({
      roundNo: run.roundNo,
      phase: run.view.phase,
      nowServerMs: serverMs,
      startedAtMs: run.startedAtMs,
      signalAtServerMs: run.signalAtServerMs,
      freezeUntilServerMs: run.freezeUntilServerMs,
      dustUntilServerMs: run.dustUntilServerMs,
      countdownStartedAtServerMs: run.countdownStartedAtServerMs,
      roundsComplete: run.roundsByNo.size,
    });
    run.view.roundNo = run.roundNo;

    requestRender(run);
  }

  function scheduleSignalTimeout() {
    const run = getRun();
    if (!run) return;
    const wait = run._testFast ? 30 : LIVE_SIGNAL_TIMEOUT_MS;
    schedule(run, () => {
      if (!run.ownSubmitted && run.signalPerfAt != null) void submitOwn('timeout', null);
    }, wait);
  }

  async function submitOwn(outcome, ms) {
    const run = getRun();
    if (!run || run.ownSubmitted) return;
    run.ownSubmitted = true;
    try {
      const json = await submitLiveRound(run.duelId, run.roundNo, outcome, ms);
      ctx.state.liveDuel.stateJson = json;
      const side = run.mySide;
      const card = {
        hidden: false,
        outcome,
        ms,
        label: formatLiveResultLabel(outcome, ms),
      };
      run.view = reduceLiveGameState(run.view, { type: 'OWN_RESULT', side, label: card.label, card });
      if (side === 'creator') run.view.creatorResult = card;
      else run.view.opponentResult = card;
      run.view.centerText = card.label;
      const row = (json.rounds || []).find((r) => Number(r.round_no) === run.roundNo);
      if (row) applyRoundRow(prepareLiveRoundForDisplay(row, run.mySide));
    } catch (e) {
      run.ownSubmitted = false;
      ctx.showAppToast(mapLiveDuellRpcError(e), 'bottom');
    }
  }

  function syncResultCardsFromRow(row, revealAll = false) {
    const run = getRun();
    if (!run || !row) return;
    const base = revealAll ? { ...row, opponentRevealed: true } : prepareLiveRoundForDisplay(row, run.mySide);
    for (const side of ['creator', 'opponent']) {
      const outcome = base[`${side}_outcome`];
      const ms = base[`${side}_ms`];
      const hidden = side !== run.mySide && !base.opponentRevealed;
      const card = {
        outcome,
        ms,
        hidden,
        label: formatLiveResultLabel(outcome, ms, { hidden }),
      };
      if (side === 'creator') run.view.creatorResult = card;
      else run.view.opponentResult = card;
    }
  }

  function beginFreezeFromResolved(row) {
    const run = getRun();
    if (!run || run.freezeScheduled) return;
    run.freezeScheduled = true;
    const serverMs = toServerMs(now(), run.offsetMs);
    run.freezeUntilServerMs = serverMs + LIVE_ROUND_FREEZE_MS;
    run.dustUntilServerMs = run.freezeUntilServerMs + LIVE_DUST_MS;

    syncResultCardsFromRow(row, true);
    run.view = reduceLiveGameState(run.view, { type: 'FREEZE', winnerSide: row.winner_side });
    run.view.creatorScore = Number(ctx.state.liveDuel?.stateJson?.duel?.creator_score) || run.view.creatorScore;
    run.view.opponentScore = Number(ctx.state.liveDuel?.stateJson?.duel?.opponent_score) || run.view.opponentScore;
    requestRender(run);

    schedule(run, () => {
      run.view = reduceLiveGameState(run.view, { type: 'DUST', winnerSide: row.winner_side });
      requestRender(run);
    }, run._testFast ? 1 : LIVE_ROUND_FREEZE_MS);
  }

  function advanceAfterDust() {
    const run = getRun();
    if (!run) return;
    run.dustUntilServerMs = null;
    run.freezeUntilServerMs = null;
    run.freezeScheduled = false;
    run.view = reduceLiveGameState(run.view, { type: 'CLEAR_DUST' });

    const resolvedNo = run.pendingResolvedRound ?? run.roundNo;
    const row = run.roundsByNo.get(resolvedNo);
    const resolvedAtMs = row?.resolved_at ? Date.parse(row.resolved_at) : toServerMs(now(), run.offsetMs);

    if (resolvedNo >= LIVE_DUEL_ROUNDS) {
      const pending = run.pendingFinishJson;
      if (pending) {
        finishToErgebnis(pending);
        return;
      }
      void syncState().then(() => {
        const json = ctx.state.liveDuel?.stateJson;
        const r = getRun();
        if (json?.duel?.status === 'finished') {
          if (r) r.pendingFinishJson = json;
          finishToErgebnis(json);
        }
      });
      return;
    }

    run.roundNo = resolvedNo + 1;
    run.pendingResolvedRound = null;
    run.ownSubmitted = false;
    run.falseStartLocal = false;
    run.signalPerfAt = null;
    run.countdownStartedAtServerMs = null;
    const wait = run.waits[run.roundNo - 1] ?? 0;
    run.signalAtServerMs = computeNextSignalAtServerMs(resolvedAtMs, wait);
    run.view.creatorResult = { label: '– ms', hidden: false, outcome: null, ms: null };
    run.view.opponentResult = { label: '– ms', hidden: false, outcome: null, ms: null };
    run.view = reduceLiveGameState(run.view, { type: 'WAIT' });
    run.view.pips = buildLiveRoundPips([...run.roundsByNo.values()], run.roundNo);
    run.view.roundNo = run.roundNo;
    requestRender(run);
  }

  function onPointerDown() {
    const run = getRun();
    if (!run || run.view.leaveSheetOpen) return;
    const phase = run.view.phase;
    const ts = perfNow();

    if (phase === 'countdown' || phase === 'freeze' || phase === 'dust' || phase === 'ended') return;

    if (phase === 'wait') {
      if (run.falseStartLocal || run.ownSubmitted) return;
      run.falseStartLocal = true;
      void submitOwn('false_start', null);
      return;
    }

    if (phase === 'signal' && run.signalPerfAt != null && !run.ownSubmitted) {
      const sub = localReactionFromTap(run.signalPerfAt, ts);
      if (sub.outcome === 'false_start') {
        run.falseStartLocal = true;
        void submitOwn('false_start', null);
        return;
      }
      if (sub.outcome === 'valid') void submitOwn('valid', sub.ms);
      else void submitOwn('timeout', null);
    }
  }

  function openLeaveSheet() {
    const run = getRun();
    if (!run) return;
    run.leaveSheetOpenedAt = now();
    run.view = reduceLiveGameState(run.view, { type: 'LEAVE_SHEET', open: true });
    requestRender(run);
  }

  function closeLeaveSheet() {
    const run = getRun();
    if (!run) return;
    run.leaveSheetOpenedAt = null;
    run.view = reduceLiveGameState(run.view, { type: 'LEAVE_SHEET', open: false });
    ctx.armUiClickShield(320);
    requestRender(run);
  }

  function closeLeaveSheetFromScrim() {
    const run = getRun();
    if (!run) return;
    if (!leaveScrimCloseAllowed(run.leaveSheetOpenedAt, now())) return;
    closeLeaveSheet();
  }

  async function confirmForfeit() {
    const duelId = ctx.state.liveDuel?.duelId;
    closeLeaveSheet();
    cleanup();
    ctx.armUiClickShield(450);
    if (duelId) {
      try {
        await forfeitLiveDuel(duelId);
        const json = await getLiveDuelState(duelId);
        finishToErgebnis(json);
        return;
      } catch {
        /* fall through */
      }
    }
    ctx.navigate('live-duell');
  }

  function bind(root) {
    root.querySelector('#live-spiel-continue')?.addEventListener('click', () => closeLeaveSheet());
    root.querySelector('#live-spiel-forfeit')?.addEventListener('click', () => void confirmForfeit());
    root.querySelector('#live-spiel-leave-scrim')?.addEventListener('click', () => closeLeaveSheet());
    root.querySelector('#live-ergebnis-back')?.addEventListener('click', () => {
      ctx.armUiClickShield(400);
      ctx.state.liveDuel = null;
      ctx.navigate('live-duell');
    });
  }

  return {
    start,
    cleanup,
    renderPlay,
    renderErgebnis,
    viewModel,
    onPointerDown,
    openLeaveSheet,
    closeLeaveSheet,
    closeLeaveSheetFromScrim,
    confirmForfeit,
    bind,
    syncState,
    /** @internal */
    _getRun: getRun,
    /** @internal Tests: ein Tick ohne Render-Mock */
    _tick: tick,
    /** @internal */
    _requestRender: requestRender,
  };
}

export { winnerHighlightSide, dustKindForSide };