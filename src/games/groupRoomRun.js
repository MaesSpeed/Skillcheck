import {
  advanceGroupRoundTimeout,
  getGroupRoomState,
  isGroupWrongRoundError,
  mapGroupRoomRpcError,
  rematchGroupRoom,
  submitGroupRoundResult,
} from '../lib/groupRoomClient.js';
import {
  buildGroupEndscreenView,
  toggleGroupEndscreenRound,
} from '../lib/groupRoomEndscreen.js';
import {
  buildGroupSpielRenderKey,
  computeGroupSignalAtServerMs,
  countLmsRemaining,
  createGroupGameViewModel,
  bestGeoUserIdFromResults,
  fastestUserIdFromResults,
  formatGroupResultLabel,
  formatLmsStatusPill,
  groupCountdownFinished,
  groupCountdownLabelAt,
  groupGameCountdownStartMs,
  initialGroupGameCountdownDone,
  latestHistoryEntry,
  localGroupReactionFromTap,
  planGroupTransition,
  parseGroupRoundSubmissions,
  shouldScheduleRoundTimeout,
  sortPlayersForTopBar,
  toServerMs,
} from '../lib/groupRoomGame.js';
import { groupPlayerColorHex } from '../lib/groupRoomDisplay.js';
import { resolveServerOffsetMs, serverClockOffsetMs } from '../lib/serverClock.js';
import { leaveScrimCloseAllowed } from './liveDuellRun.js';
import { renderGroupLiveErgebnis, renderGroupLiveGeoSpiel, renderGroupLiveSpiel } from '../ui/groupGameScreen.js';
import { attachSwipeDismiss } from '../ui/attachSwipeDismiss.js';
import { createGeoGroupController } from './geoGroupRun.js';
import { geoGroupPayload, geoGroupResultRow } from './geoGroup.js';

const LEAVE_SHEET_GUARD_MS = 300;
const ADVANCE_FETCH_RETRY_MS = 1500;
const ADVANCE_FETCH_MAX_ATTEMPTS = 40;
/** Abgleich im Spiel, falls Realtime-Pushes ausbleiben. */
const RESYNC_POLL_MS = 4000;

/**
 * @param {{
 *   state: Record<string, unknown>,
 *   render: () => void,
 *   navigate: (r: string) => void,
 *   supabase: { getAuthUserId: () => string | null },
 *   showAppToast: (msg: string, pos?: string) => void,
 *   armUiClickShield: (ms?: number) => void,
 *   groupHub: { leaveRoom: (o?: { navigateAfter?: boolean }) => Promise<void>, syncRoomState: (id: string) => Promise<void>, attachRoomSubscription: (id: string) => void, applySessionFromJson?: (j: Record<string, unknown>) => unknown },
 *   now?: () => number,
 *   perfNow?: () => number,
 *   setTimeout?: typeof setTimeout,
 *   clearTimeout?: typeof clearTimeout,
 * }} ctx
 */
export function createGroupRoomRun(ctx) {
  const now = ctx.now ?? (() => Date.now());
  const perfNow = ctx.perfNow ?? (() => performance.now());
  const setTimeoutImpl = ctx.setTimeout ?? setTimeout;
  const clearTimeoutImpl = ctx.clearTimeout ?? clearTimeout;
  const api = {
    getGroupRoomState,
    advanceGroupRoundTimeout,
    submitGroupRoundResult,
    rematchGroupRoom,
    ...ctx.api,
  };
  /** @type {(() => void) | null} */
  let stopResyncFn = null;
  const geoCtrl = createGeoGroupController({
    loadGlobe: ctx.loadGlobe,
    now,
    setTimeout: setTimeoutImpl,
    clearTimeout: clearTimeoutImpl,
  });

  /** @type {ReturnType<typeof setInterval> | null} */
  let tickTimer = null;
  let rematchBusy = false;

  function myUserId() {
    return String(ctx.supabase.getAuthUserId() || '');
  }

  function getRun() {
    return ctx.state.groupRoom?.run ?? null;
  }

  function setRun(run) {
    if (!ctx.state.groupRoom) return;
    ctx.state.groupRoom.run = run;
  }

  function requestRender(run) {
    if (!run) {
      ctx.render();
      return;
    }
    const key = buildGroupSpielRenderKey(run.view);
    if (key === run.lastRenderKey) return;
    run.lastRenderKey = key;
    ctx.render();
  }

  function cleanup() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    stopResync();
    const run = getRun();
    if (run?._timeouts) {
      run._timeouts.forEach(clearTimeoutImpl);
      run._timeouts = [];
    }
    geoCtrl.cleanup();
    setRun(null);
    rematchBusy = false;
  }

  function cleanupErgebnis() {
    rematchBusy = false;
    if (ctx.state.groupRoom) ctx.state.groupRoom.endscreenSelectedRound = null;
  }

  function schedule(run, fn, ms) {
    const id = setTimeoutImpl(() => {
      run._timeouts = run._timeouts.filter((x) => x !== id);
      fn();
    }, ms);
    run._timeouts.push(id);
    return id;
  }

  function isSpectator(run, json) {
    const mode = json?.room?.mode === 'lms' ? 'lms' : 'points';
    if (mode !== 'lms') return false;
    const me = myUserId();
    const player = (json?.players || []).find((p) => String(p.user_id) === me);
    return player?.eliminated_round != null;
  }

  function isActiveThisRound(run, json) {
    const me = myUserId();
    const rs = json?.room?.round_state || {};
    const active = (rs.active_player_ids || []).map(String);
    if (!active.includes(me)) return false;
    return !isSpectator(run, json);
  }

  function antiSpoilerHides(run, json) {
    if (isSpectator(run, json)) return false;
    if (!isActiveThisRound(run, json)) return false;
    return !run.ownSubmitted;
  }

  function roomGameId(json) {
    return json?.room?.game_id === 'geoguess' ? 'geoguess' : 'reaktion';
  }

  function rebuildViewFromJson(run, json) {
    const room = json?.room || {};
    const gameId = roomGameId(json);
    const mode = room.mode === 'lms' ? 'lms' : 'points';
    const rs = room.round_state || {};
    const roundNo = Number(rs.round_number) || Number(room.current_round) || 1;
    const players = (json?.players || []).filter((p) => !p.left_at);
    const submissions = parseGroupRoundSubmissions(rs.submissions, gameId);
    const activeIds = (rs.active_player_ids || []).map(String);
    const hideOthers = antiSpoilerHides(run, json);

    const history = /** @type {Array<Record<string, unknown>>} */ (room.rounds_history || []);
    const freezeHistory =
      run.view.phase === 'freeze' || run.view.phase === 'dust'
        ? history.find((h) => Number(h.round) === run.freezeRoundNo) ?? history[history.length - 1]
        : null;
    const freezeResults = freezeHistory?.results ?? null;

    const inFreezeDust = run.view.phase === 'freeze' || run.view.phase === 'dust';
    let bottomSource;
    if (inFreezeDust && freezeResults?.length) {
      bottomSource = freezeResults.map((fr) => {
        const uid = String(fr.user_id);
        const p = players.find((pl) => String(pl.user_id) === uid);
        return (
          p ?? {
            user_id: uid,
            display_name: 'Spieler',
            color_index: 0,
          }
        );
      });
    } else if (mode === 'lms') {
      bottomSource = players.filter(
        (p) => activeIds.includes(String(p.user_id)) && p.eliminated_round == null,
      );
    } else {
      bottomSource = players;
    }

    const fastestId =
      freezeResults != null
        ? gameId === 'geoguess'
          ? bestGeoUserIdFromResults(freezeResults)
          : fastestUserIdFromResults(freezeResults)
        : null;

    const geoHideBottom = gameId === 'geoguess';
    const bottomPlayers = (geoHideBottom ? [] : bottomSource).map((p) => {
      const uid = String(p.user_id);
      const name = String(p.display_name || 'Spieler').trim() || 'Spieler';
      const color = groupPlayerColorHex(p.color_index);
      let sub = submissions[uid];
      let pointBadge = null;
      let dust = null;
      let crown = false;
      if (freezeResults) {
        const fr = freezeResults.find((r) => String(r.user_id) === uid);
        if (fr) {
          if (gameId === 'geoguess') {
            const row = geoGroupResultRow(fr);
            sub = {
              ms: null,
              falseStart: false,
              timedOut: row.timeout,
              distKm: row.distKm,
            };
          } else {
            sub = {
              ms: fr.ms != null ? Number(fr.ms) : null,
              falseStart: Boolean(fr.false_start),
              timedOut: fr.ms == null && !fr.false_start,
            };
          }
          if (mode === 'points' && fr.points_awarded != null) {
            pointBadge = `+${Number(fr.points_awarded)}`;
          }
          if (mode === 'lms' && fr.eliminated === true) {
            dust = run.view.phase === 'dust' ? 'elim' : null;
          }
          if (mode === 'points' && inFreezeDust) {
            if (run.view.phase === 'dust') {
              if (uid === fastestId && !sub.falseStart && sub.ms != null) dust = 'g2';
              else dust = 'v2';
            }
          }
          if (uid === fastestId) {
            if (gameId === 'geoguess' && sub.distKm != null) crown = true;
            else if (!sub.falseStart && sub.ms != null) crown = true;
          }
        }
      } else if (mode === 'points' && run.view.phase === 'freeze' && run.pointBadges?.[uid]) {
        pointBadge = run.pointBadges[uid];
      }

      const hidden = hideOthers && uid !== myUserId();
      return {
        userId: uid,
        name,
        color,
        label: formatGroupResultLabel(sub, { hidden, gameId }),
        hidden,
        crown,
        dust,
        pointBadge,
      };
    });

    const topPlayers = sortPlayersForTopBar(players, mode).map((p) => {
      const uid = String(p.user_id);
      const elim =
        p.eliminated_round != null &&
        (mode === 'lms' || p.eliminated_round <= roundNo);
      return {
        userId: uid,
        name: String(p.display_name || 'Spieler').trim() || 'Spieler',
        color: groupPlayerColorHex(p.color_index),
        score: Number(p.score) || 0,
        eliminatedX: mode === 'lms' && elim,
      };
    });

    const remaining = countLmsRemaining(players, activeIds, mode);
    run.view.mode = mode;
    run.view.roundNo = roundNo;
    const total = Number(room.total_rounds) || 5;
    run.view.totalRounds = total;
    if (mode === 'points') {
      const done = history.length;
      run.view.pointsSegments = Array.from({ length: total }, (_, i) => {
        const no = i + 1;
        if (no <= done) return { state: 'done' };
        if (no === roundNo && !rs.resolved_at) return { state: 'active' };
        return { state: 'pending' };
      });
    }
    run.view.lmsStatusPill = formatLmsStatusPill(roundNo, remaining);
    run.view.topPlayers = topPlayers;
    run.view.bottomPlayers = bottomPlayers;
    run.view.myUserId = myUserId();
    run.view.canTap =
      gameId !== 'geoguess' &&
      isActiveThisRound(run, json) &&
      !run.view.leaveSheetOpen &&
      run.view.phase !== 'freeze' &&
      run.view.phase !== 'dust' &&
      run.view.phase !== 'countdown' &&
      !run.ownSubmitted;
    run.view.gameId = gameId;
  }

  function ingestStateJson(json) {
    const run = getRun();
    if (!run || !json?.room) return;

    ctx.state.groupRoom.stateJson = json;
    const room = json.room;
    const rs = room.round_state || {};
    const roundNo = Number(rs.round_number) || 1;
    const history = /** @type {Array<Record<string, unknown>>} */ (room.rounds_history || []);
    const latest = latestHistoryEntry(history);
    const latestRound = latest ? Number(latest.round) || 0 : 0;
    let pendingFreeze = latest && latestRound > (Number(run.lastFreezeRound) || 0) ? latest : null;

    if (pendingFreeze && !run.freezeScheduled) {
      const plan = planGroupTransition({
        gameId: roomGameId(json),
        entryRound: latestRound,
        roundState: rs,
        serverMs: toServerMs(now(), run.offsetMs),
      });
      if (plan.skip && room.status !== 'finished') {
        run.lastFreezeRound = latestRound;
        if (run.geo) run.geo.revealHistoryRound = latestRound;
        pendingFreeze = null;
      } else {
        if (geoCtrl.isGeo(json)) geoCtrl.beginReveal(run, json, pendingFreeze);
        beginFreezeFromResolved(pendingFreeze, json, plan);
      }
    }

    if (room.status === 'finished') {
      run.pendingFinishJson = json;
      if (!isTransitionBlockingFinish(run) && !pendingFreeze) {
        finishToErgebnis(json);
        return;
      }
    }

    if (!run.freezeScheduled && run.view.phase !== 'freeze' && run.view.phase !== 'dust') {
      enterServerRound(run, json);
    }
    applyOwnSubmission(run, json);

    rebuildViewFromJson(run, json);
    run.view.roundNo = roundNo;
    requestRender(run);
  }

  /** Übernimmt die laufende Server-Runde (auch nach Hintergrund/Netzwechsel mitten im Spiel). */
  function enterServerRound(run, json) {
    if (json.room.status !== 'playing') return;
    const rs = json.room.round_state || {};
    const roundNo = Number(rs.round_number) || run.roundNo || 1;
    if (roundNo !== run.roundNo) {
      run.roundNo = roundNo;
      run.ownSubmitted = false;
      run.falseStartLocal = false;
      run.signalPerfAt = null;
      run.ownResultLabel = '';
      run.view.showOwnBallResult = false;
      run.view.centerBallText = '';
      if (geoCtrl.isGeo(json)) geoCtrl.onRoundAdvanced(run, json);
    }
    syncRoundTiming(run, json);
  }

  /** Eigene Abgabe der laufenden Runde aus dem Server-Zustand (Reload, verpasste Antwort). */
  function applyOwnSubmission(run, json) {
    const rs = json.room.round_state || {};
    if (Number(rs.round_number) !== run.roundNo || rs.resolved_at) return;
    const me = myUserId();
    const submitted = !!(rs.submissions && me && rs.submissions[me]);
    if (!geoCtrl.isGeo(json)) return;
    geoCtrl.ensureGeoState(run, json);
    if (json.my_submission?.lat != null && json.my_submission?.lon != null) {
      run.geo.pin = [Number(json.my_submission.lon), Number(json.my_submission.lat)];
    }
    if (submitted && !run.geo.submitted) {
      run.ownSubmitted = true;
      run.geo.submitted = true;
      if (run.geo.geoPhase === 'guess') run.geo.geoPhase = 'waiting';
    }
  }

  function syncRoundTiming(run, json) {
    const rs = json.room.round_state || {};
    const gameId = roomGameId(json);
    const timingRound = Number(rs.round_number) || run.roundNo || 1;
    if (run.scheduledTimeoutRound !== timingRound) {
      run.timeoutScheduled = false;
      run.scheduledTimeoutRound = timingRound;
    }
    const startedMs = rs.started_at ? Date.parse(String(rs.started_at)) : null;
    const delay = Number(rs.signal_delay_ms) || 0;
    if (startedMs == null || !Number.isFinite(startedMs)) return;
    run.roundStartedAtMs = startedMs;
    if (gameId === 'geoguess') {
      geoCtrl.ensureGeoState(run, json);
      geoCtrl.syncGuessTiming(run, json);
      run.signalAtServerMs = null;
    } else {
      run.signalAtServerMs = computeGroupSignalAtServerMs(
        startedMs,
        delay,
        !run.gameCountdownDone && run.roundNo <= 1 && run.view.phase !== 'ended',
      );
    }
    if (!run.timeoutScheduled) {
      run.timeoutScheduled = true;
      const serverNow = toServerMs(now(), run.offsetMs);
      const timeoutMs = gameId === 'geoguess' ? geoCtrl.GEO_GROUP_TIMEOUT_MS : 12_000;
      const wait = Math.max(0, startedMs + timeoutMs - serverNow);
      schedule(run, () => void tryAdvanceTimeout(), run._testFast ? 5 : wait);
    }
  }

  async function tryAdvanceTimeout(attempt = 0) {
    const run = getRun();
    const roomId = ctx.state.groupRoom?.roomId;
    if (!run || !roomId) return;
    const json = ctx.state.groupRoom?.stateJson;
    const rs = json?.room?.round_state || {};
    if (rs.resolved_at || json?.room?.status !== 'playing') return;
    const roundNo = Number(rs.round_number) || run.roundNo;
    const startedMs = run.roundStartedAtMs;
    const serverNow = toServerMs(now(), run.offsetMs);
    const gameId = roomGameId(json);
    if (startedMs == null) return;
    const retryLater = (ms) => {
      if (attempt >= ADVANCE_FETCH_MAX_ATTEMPTS) return;
      schedule(run, () => {
        const cur = ctx.state.groupRoom?.stateJson?.room?.round_state;
        if (getRun() === run && Number(cur?.round_number) === roundNo) void tryAdvanceTimeout(attempt + 1);
      }, run._testFast ? 5 : ms);
    };
    if (!shouldScheduleRoundTimeout(startedMs, serverNow, gameId)) {
      const timeoutMs = gameId === 'geoguess' ? geoCtrl.GEO_GROUP_TIMEOUT_MS : 12_000;
      retryLater(Math.max(200, startedMs + timeoutMs - serverNow + 100));
      return;
    }
    try {
      const next = await api.advanceGroupRoundTimeout(roomId, roundNo);
      if (getRun() === run) ingestStateJson(next);
    } catch {
      if (getRun() !== run) return;
      resyncNow(run);
      retryLater(ADVANCE_FETCH_RETRY_MS + Math.floor(Math.random() * 500));
    }
  }

  function beginFreezeFromResolved(entry, json, plan = null) {
    const run = getRun();
    if (!run || run.freezeScheduled) return;
    run.freezeScheduled = true;
    run.lastFreezeRound = Number(entry.round) || run.roundNo;
    run.freezeRoundNo = run.lastFreezeRound;

    const mode = json?.room?.mode === 'lms' ? 'lms' : 'points';
    const results = entry.results || [];
    if (mode === 'points') {
      /** @type {Record<string, string>} */
      run.pointBadges = {};
      for (const r of results) {
        if (r.points_awarded != null) {
          run.pointBadges[String(r.user_id)] = `+${Number(r.points_awarded)}`;
        }
      }
    }

    const serverMs = toServerMs(now(), run.offsetMs);
    const timing =
      plan ??
      planGroupTransition({
        gameId: roomGameId(json),
        entryRound: run.freezeRoundNo,
        roundState: json?.room?.round_state,
        serverMs,
      });
    run.freezeUntilServerMs = timing.freezeUntilMs;
    run.dustUntilServerMs = timing.dustUntilMs;
    const freezeMs = Math.max(0, timing.freezeUntilMs - serverMs);

    run.view.phase = 'freeze';
    run.view.centerMode = 'wait';
    run.view.signalActive = false;
    if (run.ownSubmitted && run.ownResultLabel) {
      run.view.showOwnBallResult = true;
      run.view.centerBallText = run.ownResultLabel;
    }
    rebuildViewFromJson(run, json);
    requestRender(run);

    schedule(
      run,
      () => {
        run.view.phase = 'dust';
        rebuildViewFromJson(run, json);
        requestRender(run);
      },
      run._testFast ? 1 : freezeMs,
    );
  }

  function advanceAfterDust() {
    const run = getRun();
    if (!run) return;
    run.dustUntilServerMs = null;
    run.freezeUntilServerMs = null;
    run.freezeScheduled = false;
    run.timeoutScheduled = false;
    run.lastFreezeRound = run.freezeRoundNo;
    run.view.phase = 'wait';
    run.view.centerMode = 'wait';
    run.view.signalActive = false;
    run.view.showOwnBallResult = false;
    run.view.centerBallText = '';
    run.ownSubmitted = false;
    run.falseStartLocal = false;
    run.signalPerfAt = null;
    run.ownResultLabel = '';
    run.pointBadges = null;

    const pending = run.pendingFinishJson;
    if (pending?.room?.status === 'finished') {
      finishToErgebnis(pending);
      return;
    }

    const known = ctx.state.groupRoom?.stateJson;
    if (known?.room && stateHasAdvanced(known, run.freezeRoundNo)) {
      ingestStateJson(known);
      return;
    }
    fetchAdvancedState(run, 0);
  }

  function stateHasAdvanced(json, afterRound) {
    if (json?.room?.status === 'finished') return true;
    return (Number(json?.room?.round_state?.round_number) || 0) > (Number(afterRound) || 0);
  }

  /** Nach der Auflösung: nächsten Zustand holen, bei Fehlern erneut versuchen statt hängen zu bleiben. */
  function fetchAdvancedState(run, attempt) {
    const roomId = ctx.state.groupRoom?.roomId;
    if (!roomId) return;
    const retry = () => {
      if (getRun() !== run || attempt >= ADVANCE_FETCH_MAX_ATTEMPTS) return;
      schedule(run, () => fetchAdvancedState(run, attempt + 1), run._testFast ? 5 : ADVANCE_FETCH_RETRY_MS);
    };
    void api.getGroupRoomState(roomId)
      .then((json) => {
        if (getRun() !== run || !json?.room) return;
        ingestStateJson(json);
        if (!stateHasAdvanced(json, run.freezeRoundNo)) retry();
      })
      .catch(retry);
  }

  function isTransitionBlockingFinish(run) {
    if (!run) return false;
    return (
      run.freezeScheduled ||
      run.view.phase === 'freeze' ||
      run.view.phase === 'dust' ||
      run.freezeUntilServerMs != null ||
      run.dustUntilServerMs != null
    );
  }

  function finishToErgebnis(json) {
    cleanupTimersOnly();
    ctx.state.groupRoom.stateJson = json ?? ctx.state.groupRoom.stateJson;
    ctx.state.groupRoom.status = 'finished';
    ctx.navigate('group-live-ergebnis');
  }

  function cleanupTimersOnly() {
    const run = getRun();
    if (run?._timeouts) {
      run._timeouts.forEach(clearTimeoutImpl);
      run._timeouts = [];
    }
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    stopResync();
  }

  function tick() {
    const run = getRun();
    if (!run) return;
    const localMs = now();
    run.offsetMs = serverClockOffsetMs(localMs) ?? run.offsetMs;
    const serverMs = toServerMs(localMs, run.offsetMs);
    const json = ctx.state.groupRoom?.stateJson;
    const gameId = roomGameId(json);

    if (run.freezeUntilServerMs != null && serverMs < run.freezeUntilServerMs) {
      run.view.phase = 'freeze';
    } else if (run.dustUntilServerMs != null && serverMs < run.dustUntilServerMs) {
      run.view.phase = 'dust';
    } else if (run.dustUntilServerMs != null && serverMs >= run.dustUntilServerMs) {
      run.dustUntilServerMs = null;
      run.freezeUntilServerMs = null;
      advanceAfterDust();
      return;
    } else if (
      !run.gameCountdownDone &&
      run.roundNo === 1 &&
      run.countdownStartedAtServerMs != null &&
      (gameId !== 'geoguess' || !run.geo?.globeReady)
    ) {
      const cdElapsed = serverMs - run.countdownStartedAtServerMs;
      if (!groupCountdownFinished(cdElapsed)) {
        run.view.phase = 'countdown';
        run.view.countdownLabel = groupCountdownLabelAt(cdElapsed);
        run.view.centerMode = 'countdown';
      } else {
        run.gameCountdownDone = true;
        run.view.countdownLabel = null;
        if (gameId !== 'geoguess' && serverMs < (run.signalAtServerMs ?? Infinity)) {
          run.view.phase = 'wait';
          run.view.centerMode = 'wait';
          run.view.signalActive = false;
        }
      }
    }

    if (gameId === 'geoguess' && run.view.phase !== 'freeze' && run.view.phase !== 'dust') {
      geoCtrl.ensureGeoState(run, json);
      if (run.roundNo === 1 && !run.gameCountdownDone && run.countdownStartedAtServerMs != null) {
        const cdElapsed = serverMs - run.countdownStartedAtServerMs;
        if (!groupCountdownFinished(cdElapsed)) {
          run.view.phase = 'countdown';
          if (run.geo) run.geo.geoPhase = 'countdown';
        } else {
          run.gameCountdownDone = true;
        }
      } else {
        run.view.phase = 'geo';
        run.view.centerMode = 'geo';
      }
      geoCtrl.tickGeo(run, json, geoCtx);
    } else if (
      run.gameCountdownDone &&
      run.signalAtServerMs != null &&
      run.view.phase !== 'freeze' &&
      run.view.phase !== 'dust'
    ) {
      const activeTap = isActiveThisRound(run, json);
      const spectator = isSpectator(run, json);
      if (serverMs < run.signalAtServerMs) {
        run.view.phase = 'wait';
        run.view.centerMode = 'wait';
        run.view.signalActive = false;
      } else if (activeTap && !run.ownSubmitted && !run.falseStartLocal) {
        if (run.signalPerfAt == null) run.signalPerfAt = perfNow();
        run.view.phase = 'signal';
        run.view.centerMode = 'signal';
        run.view.signalActive = true;
      } else if (spectator || (!activeTap && !run.ownSubmitted && !run.showOwnBallResult)) {
        run.view.phase = 'signal';
        run.view.centerMode = 'signal';
        run.view.signalActive = true;
        run.view.showOwnBallResult = false;
        run.view.centerBallText = '';
      }
    }

    if (
      gameId !== 'geoguess' &&
      run.ownSubmitted &&
      run.ownResultLabel &&
      run.view.phase !== 'countdown'
    ) {
      run.view.showOwnBallResult = true;
      run.view.centerBallText = run.ownResultLabel;
    }

    rebuildViewFromJson(run, json);
    if (gameId === 'geoguess') geoCtrl.syncGeoDom(run, json);
    requestRender(run);
  }

  async function submitGeo(run, payload) {
    const roomId = ctx.state.groupRoom?.roomId;
    if (!run || !roomId || run.ownSubmitted) throw new Error('skip');
    const known = ctx.state.groupRoom?.stateJson;
    const rs = known?.room?.round_state || {};
    const serverRound = Number(rs.round_number) || run.roundNo || 1;
    if (
      !isTransitionBlockingFinish(run) &&
      run.view.phase !== 'freeze' &&
      run.view.phase !== 'dust'
    ) {
      run.roundNo = serverRound;
    }
    let nextJson;
    try {
      nextJson = await api.submitGroupRoundResult(
        roomId,
        serverRound,
        payload ? { payload } : { timeout: true },
      );
    } catch (e) {
      if (isGroupWrongRoundError(e)) {
        run.ownSubmitted = false;
        if (run.geo) {
          run.geo.submitted = false;
          run.geo.submitting = false;
        }
        resyncNow(run);
        return null;
      }
      throw e;
    }
    run.ownSubmitted = true;
    if (run.geo) {
      run.geo.submitted = true;
      if (payload) {
        const target = geoCtrl.place(run, run.roundNo)?.coord;
        const distKm = target ? geoGroupPayload(run.geo.pin, target).dist_km : null;
        run.ownResultLabel = formatGroupResultLabel(
          { distKm, timedOut: false, falseStart: false, ms: null },
          { gameId: 'geoguess' },
        );
      } else {
        run.ownResultLabel = 'Kein Tipp';
      }
    }
    return nextJson;
  }

  async function submitOwn({ falseStart, ms }) {
    const run = getRun();
    const roomId = ctx.state.groupRoom?.roomId;
    if (!run || !roomId || run.ownSubmitted) return;
    run.ownSubmitted = true;
    try {
      const json = await api.submitGroupRoundResult(roomId, run.roundNo, {
        falseStart,
        ms: falseStart ? null : ms,
      });
      const label = formatGroupResultLabel(
        falseStart
          ? { ms: null, falseStart: true, timedOut: false }
          : ms != null
            ? { ms, falseStart: false, timedOut: false }
            : { ms: null, falseStart: false, timedOut: true },
      );
      run.ownResultLabel = label;
      run.view.showOwnBallResult = true;
      run.view.centerBallText = label;
      ingestStateJson(json);
    } catch (e) {
      run.ownSubmitted = false;
      ctx.showAppToast(mapGroupRoomRpcError(e), 'bottom');
    }
  }

  function start() {
    if (getRun()) return;
    const session = ctx.state.groupRoom;
    if (!session?.roomId || !session.stateJson) return;

    const json = session.stateJson;
    const offsetMs = resolveServerOffsetMs(json.server_time, now());
    const room = json.room;
    const rs = room.round_state || {};
    const gameId = roomGameId(json);
    const roundNo = Number(rs.round_number) || 1;
    const roundStartedAtMs = rs.started_at ? Date.parse(String(rs.started_at)) : null;
    const serverNowMs = toServerMs(now(), offsetMs);
    const gameCountdownDone = initialGroupGameCountdownDone(roundNo, roundStartedAtMs, serverNowMs, gameId);
    const countdownStartedAtServerMs = groupGameCountdownStartMs(gameId, roundStartedAtMs, serverNowMs);
    // Beim (Wieder-)Einstieg sind alle bisherigen Runden schon aufgelöst: keine alte Auflösung nachspielen.
    const latest = latestHistoryEntry(room.rounds_history || []);
    const lastResolvedRound = latest ? Number(latest.round) || 0 : 0;

    const run = {
      roomId: session.roomId,
      offsetMs,
      roundNo,
      roundStartedAtMs,
      signalAtServerMs: null,
      signalPerfAt: null,
      countdownStartedAtServerMs,
      gameCountdownDone,
      freezeUntilServerMs: null,
      dustUntilServerMs: null,
      freezeScheduled: false,
      freezeRoundNo: null,
      lastFreezeRound: lastResolvedRound,
      ownSubmitted: false,
      falseStartLocal: false,
      ownResultLabel: '',
      timeoutScheduled: false,
      scheduledTimeoutRound: null,
      pendingFinishJson: null,
      leaveSheetOpenedAt: null,
      pointBadges: null,
      view: createGroupGameViewModel(),
      lastRenderKey: '',
      _timeouts: [],
      _testFast: false,
    };

    if (gameId === 'geoguess') {
      geoCtrl.ensureGeoState(run, json);
      run.geo.revealHistoryRound = lastResolvedRound || null;
      run.view.phase = 'geo';
    } else {
      run.view.phase = 'countdown';
    }
    setRun(run);
    syncRoundTiming(run, json);
    applyOwnSubmission(run, json);
    rebuildViewFromJson(run, json);
    requestRender(run);

    tickTimer = setInterval(tick, run._testFast ? 16 : 50);
    startResync(run);
    tick();
  }

  function resyncNow(run) {
    const roomId = ctx.state.groupRoom?.roomId;
    if (!roomId || getRun() !== run || run.resyncBusy) return;
    run.resyncBusy = true;
    void api.getGroupRoomState(roomId)
      .then((json) => {
        if (getRun() === run && json?.room) ingestStateJson(json);
      })
      .catch(() => {})
      .finally(() => {
        run.resyncBusy = false;
      });
  }

  function startResync(run) {
    stopResync();
    if (typeof window === 'undefined') return;
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      resyncNow(run);
    };
    const poll = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      resyncNow(run);
    }, RESYNC_POLL_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    window.addEventListener('focus', onVisible);
    stopResyncFn = () => {
      clearInterval(poll);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }

  function stopResync() {
    stopResyncFn?.();
    stopResyncFn = null;
  }

  function startErgebnis() {
    cleanup();
  }

  function renderPlay() {
    const run = getRun();
    if (!run) return renderGroupLiveSpiel(createGroupGameViewModel());
    if (run.view.gameId === 'geoguess') return renderGroupLiveGeoSpiel(run.view);
    return renderGroupLiveSpiel(run.view);
  }

  function endscreenView() {
    const json = ctx.state.groupRoom?.stateJson;
    const selected = ctx.state.groupRoom?.endscreenSelectedRound ?? null;
    return buildGroupEndscreenView(json, myUserId(), { selectedRoundNo: selected });
  }

  function renderErgebnis() {
    return renderGroupLiveErgebnis(endscreenView(), { rematchBusy });
  }

  function onPointerDown() {
    const run = getRun();
    const json = ctx.state.groupRoom?.stateJson;
    if (!run || run.view.leaveSheetOpen) return;
    if (!isActiveThisRound(run, json)) return;

    const phase = run.view.phase;
    const ts = perfNow();

    if (phase === 'countdown' || phase === 'freeze' || phase === 'dust') return;

    if (phase === 'wait') {
      if (run.falseStartLocal || run.ownSubmitted) return;
      run.falseStartLocal = true;
      void submitOwn({ falseStart: true, ms: null });
      return;
    }

    if (phase === 'signal' && run.signalPerfAt != null && !run.ownSubmitted) {
      const sub = localGroupReactionFromTap(run.signalPerfAt, ts);
      if (sub.falseStart) {
        run.falseStartLocal = true;
        void submitOwn({ falseStart: true, ms: null });
        return;
      }
      if (sub.ms != null) void submitOwn({ falseStart: false, ms: sub.ms });
      else void submitOwn({ falseStart: false, ms: null });
    }
  }

  function openLeaveSheet() {
    const run = getRun();
    if (!run) return;
    run.leaveSheetOpenedAt = now();
    run.view.leaveSheetOpen = true;
    requestRender(run);
  }

  function closeLeaveSheet() {
    const run = getRun();
    if (!run) return;
    run.leaveSheetOpenedAt = null;
    run.view.leaveSheetOpen = false;
    ctx.armUiClickShield(320);
    requestRender(run);
  }

  function closeLeaveSheetFromScrim() {
    const run = getRun();
    if (!run) return;
    if (!leaveScrimCloseAllowed(run.leaveSheetOpenedAt, now(), LEAVE_SHEET_GUARD_MS)) return;
    closeLeaveSheet();
  }

  async function confirmLeave() {
    closeLeaveSheet();
    cleanup();
    ctx.armUiClickShield(450);
    await ctx.groupHub.leaveRoom({ navigateAfter: true });
  }

  function leaveErgebnis() {
    cleanupErgebnis();
    ctx.armUiClickShield(300);
    ctx.navigate('live-duell');
  }

  async function requestRematch() {
    const roomId = ctx.state.groupRoom?.roomId;
    if (!roomId || rematchBusy) return;
    rematchBusy = true;
    ctx.render();
    try {
      const json = await api.rematchGroupRoom(roomId);
      const newId = json?.room?.id;
      if (!newId) throw new Error('Rematch fehlgeschlagen');
      ctx.state.groupRoom = {
        roomId: String(newId),
        code: String(json.room.code || ''),
        codeExpiresAt: json.room.expires_at != null ? String(json.room.expires_at) : null,
        mode: json.room.mode === 'lms' ? 'lms' : 'points',
        gameId: json.room.game_id === 'geoguess' ? 'geoguess' : 'reaktion',
        stufe: json.room.stufe === 'leicht' || json.room.stufe === 'schwer' ? String(json.room.stufe) : 'mittel',
        status: String(json.room.status || 'lobby'),
        hostId: String(json.room.host_id || ''),
        stateJson: json,
        myUserId: myUserId(),
      };
      ctx.state.liveEntryMode = 'group';
      cleanupErgebnis();
      ctx.groupHub.attachRoomSubscription(String(newId));
      ctx.armUiClickShield(360);
      ctx.navigate('live-duell');
      ctx.render();
    } catch (e) {
      ctx.showAppToast(mapGroupRoomRpcError(e));
    } finally {
      rematchBusy = false;
      ctx.render();
    }
  }

  function onStatePushed(json) {
    ingestStateJson(json);
  }

  function bind(root) {
    const run = getRun();
    if (run?.view.gameId === 'geoguess') geoCtrl.bind(root, run, geoCtx);
    const leaveSheet = root.querySelector('[data-testid="group-leave-sheet"]');
    if (leaveSheet) {
      attachSwipeDismiss(leaveSheet, () => closeLeaveSheet(), {
        scrimEl: root.querySelector('[data-testid="group-leave-scrim"]'),
        scrollSelector: null,
      });
    }
  }

  function bindErgebnis(root) {
    root.querySelector('#group-ergebnis-back')?.addEventListener('click', () => leaveErgebnis());
    root.querySelector('#group-ergebnis-close')?.addEventListener('click', () => leaveErgebnis());
    root.querySelector('#group-ergebnis-rematch')?.addEventListener('click', () => void requestRematch());
    root.querySelectorAll('[data-group-round-bubble]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const no = Number(btn.getAttribute('data-group-round-bubble'));
        const prev = ctx.state.groupRoom?.endscreenSelectedRound ?? null;
        ctx.state.groupRoom.endscreenSelectedRound = toggleGroupEndscreenRound(prev, no);
        ctx.render();
      });
    });
  }

  const geoCtx = {
    isActiveThisRound,
    isSpectator,
    myUserId,
    submitGeo,
    ingestStateJson,
    requestRender,
    render: ctx.render,
    getStateJson: () => ctx.state.groupRoom?.stateJson,
    get stateJson() {
      return ctx.state.groupRoom?.stateJson;
    },
    showToast: (e) => ctx.showAppToast(mapGroupRoomRpcError(e), 'bottom'),
    resyncNow: (r) => resyncNow(r ?? getRun()),
  };
  geoCtrl.setCtxHelpers(geoCtx);

  return {
    start,
    startErgebnis,
    cleanup,
    cleanupErgebnis,
    renderPlay,
    renderErgebnis,
    bind,
    bindErgebnis,
    onPointerDown,
    openLeaveSheet,
    closeLeaveSheet,
    closeLeaveSheetFromScrim,
    confirmLeave,
    onStatePushed,
    ingestStateJson,
    rebuildViewFromJson,
    requestRender,
    getRun,
    setRun,
    finishToErgebnis,
    beginFreezeFromResolved,
    tick,
    submitOwn,
    endscreenView,
  };
}