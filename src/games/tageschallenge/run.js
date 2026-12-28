import { renderSegmentBar } from '../../lib/segments.js';
import { renderTageschallengePlayShell } from './screens.js';
import {
  countdownFinished,
  countdownLabelAt,
} from '../../lib/liveDuellGame.js';
import { buildDailyChallengeConfig } from '../../lib/tageschallengeConfig.js';
import { berlinDateKey } from '../../lib/tageschallengeDate.js';
import {
  computeAllStationScores,
  SIGNAL_AVG_PENALTY_MS,
  signalAvgMsFromRaw,
} from '../../lib/tageschallengeScoring.js';
import {
  markTageschallengeDayStarted,
  saveTageschallengeResult,
} from '../../lib/tageschallengeStorage.js';
import {
  fetchTageschallengePlacement,
  submitTageschallengeResult,
} from '../../lib/tageschallengeClient.js';
import {
  TAGESCHALLENGE_SIMON_START,
  nextSimonLength,
} from '../../lib/tageschallengeSimon.js';
import {
  KIND_DISTRACT,
  TARGET_LEFT,
  TARGET_RIGHT,
} from '../signalwahlGen.js';
import { escapeHtml } from '../../ui/geoGuessScreen.js';
import { createTageschallengeGeoStation } from './geoStation.js';

const STATION_ORDER = ['signal', 'math', 'simon', 'geo'];
const TC_SIGNAL_DISTRACT_MS = 750;
const TC_SIGNAL_REACTION_MS = 1500;
const TC_SIGNAL_FEEDBACK_HIT_MS = 600;
const TC_SIGNAL_FEEDBACK_ERR_MS = 750;
const SIMON_PLAYBACK_PAUSE_MS = 350;
const SIMON_TAP_LIT_MS = 250;
const SIMON_AFTER_OK_MS = 600;
const SIMON_WRONG_SHOW_MS = 650;
const SIMON_DOUBLE_TAP_MS = 120;

/** @typedef {'tageschallenge' | 'mix'} ChallengeRunMode */

/**
 * @param {{
 *   navigate: (r: string, o?: object) => void,
 *   render: () => void,
 *   state: Record<string, any>,
 *   showAppToast: (msg: string) => void,
 *   app: HTMLElement,
 * }} ctx
 * @param {{
 *   mode?: ChallengeRunMode,
 *   badge?: string,
 *   playRoute?: string,
 *   endRoute?: string,
 *   exitRoute?: string,
 *   stateRunKey?: string,
 *   buildConfig?: () => import('../../lib/tageschallengeConfig.js').buildMixConfig extends () => infer R ? R : never,
 *   onComplete?: (result: Record<string, unknown>) => void,
 *   playShell?: { screen?: string, testId?: string, closeId?: string, progressTestId?: string },
 * }} [opts]
 */
export function createTageschallengeRun(ctx, opts = {}) {
  const mode = opts.mode ?? 'tageschallenge';
  const isMix = mode === 'mix';
  const badge = opts.badge ?? (isMix ? 'MIX' : 'Tageschallenge');
  const playRoute = opts.playRoute ?? (isMix ? 'mix-play' : 'tageschallenge-play');
  const endRoute = opts.endRoute ?? (isMix ? 'mix-end' : 'tageschallenge-end');
  const exitRoute = opts.exitRoute ?? (isMix ? 'auswahl' : 'tageschallenge-end');
  const stateRunKey = opts.stateRunKey ?? (isMix ? 'mixRun' : 'tageschallengeRun');
  const playShell = opts.playShell ?? {};
  /** @type {Record<string, any> | null} */
  let run = null;
  let rafId = 0;
  let leaveConfirm = false;

  const geo = createTageschallengeGeoStation({
    onDone(totalKm) {
      if (!run) return;
      run.raw.geoTotalKm = totalKm;
      markStationComplete('geo');
      finishAll();
    },
  });

  function markStationComplete(id) {
    if (!run) return;
    if (!run.stationsCompleted) {
      run.stationsCompleted = { signal: false, math: false, simon: false, geo: false };
    }
    run.stationsCompleted[id] = true;
  }

  function stationIndex() {
    return run?.stationIdx ?? 0;
  }

  function progressLabel() {
    return `${Math.min(stationIndex() + 1, 4)}/4`;
  }

  function gameNameForStation(id) {
    const cfg = run?.config;
    if (id === 'signal') return cfg?.signal?.variant === 'signalwahl' ? 'Signalwahl' : 'Signal';
    if (id === 'math') return 'Grundrechnen';
    if (id === 'simon') return 'Simon Says';
    return 'Geo Guess';
  }

  function cleanupTimers() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    const g = run?.station;
    if (g?._timeout) clearTimeout(g._timeout);
    if (g?._signalTimeout) clearTimeout(g._signalTimeout);
    if (g?._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    if (g?._shownTimeout) clearTimeout(g._shownTimeout);
    if (g?._earlyTimeout) clearTimeout(g._earlyTimeout);
    if (g?._timerRaf) cancelAnimationFrame(g._timerRaf);
    if (g?._timeouts) g._timeouts.forEach((id) => clearTimeout(id));
    if (g?._simonTimeouts) g._simonTimeouts.forEach((id) => clearTimeout(id));
    if (g?._mathOverlayTimer) clearTimeout(g._mathOverlayTimer);
  }

  function cleanup() {
    cleanupTimers();
    geo.cleanup();
    leaveConfirm = false;
    run = null;
    if (ctx.state[stateRunKey]) ctx.state[stateRunKey] = null;
  }

  function startNew() {
    cleanup();
    let dateKey = berlinDateKey();
    let config;
    if (isMix && opts.buildConfig) {
      config = opts.buildConfig();
      dateKey = '';
    } else {
      markTageschallengeDayStarted(dateKey);
      config = buildDailyChallengeConfig(dateKey);
    }
    run = {
      dateKey,
      config,
      phase: 'countdown',
      stationIdx: 0,
      countdownStartedAt: null,
      countdownLabel: null,
      raw: {
        signalSumMs: 0,
        signalHits: 0,
        signalMisses: 0,
        signalIgnored: 0,
        signalTrials: 0,
        signalVariant: config.signal.variant,
        mathCorrect: 0,
        simonBestLength: 0,
        geoTotalKm: 0,
      },
      stationsCompleted: { signal: false, math: false, simon: false, geo: false },
      station: null,
    };
    ctx.state[stateRunKey] = run;
    beginCountdown();
    ctx.navigate(playRoute);
  }

  function beginCountdown() {
    if (!run) return;
    run.phase = 'countdown';
    run.countdownStartedAt = performance.now();
    run.countdownLabel = countdownLabelAt(0);
    scheduleFrame();
    ctx.render();
  }

  function afterCountdownStartStation() {
    if (!run) return;
    const id = STATION_ORDER[stationIndex()];
    if (id === 'signal') startSignalStation();
    else if (id === 'math') startMathStation();
    else if (id === 'simon') startSimonStation();
    else startGeoStation();
    scheduleFrame();
    ctx.render();
  }

  function nextStationOrEnd() {
    if (!run) return;
    cleanupTimers();
    run.station = null;
    if (stationIndex() >= STATION_ORDER.length - 1) {
      finishAll();
      return;
    }
    run.stationIdx += 1;
    beginCountdown();
  }

  function finishAll() {
    if (!run || run._finished) return;
    run._finished = true;
    if (run.station?.type === 'geo') {
      const gs = geo.getState?.();
      if (gs) run.raw.geoTotalKm = gs.totalKm;
      geo.cleanup();
    }
    cleanupTimers();
    const avgMs = signalAvgMsFromRaw({
      sumMs: run.raw.signalSumMs,
      hits: run.raw.signalHits,
      misses: run.raw.signalMisses,
    });
    const payload = {
      signalAvgMs: avgMs,
      mathCorrect: run.raw.mathCorrect,
      simonBestLength: run.raw.simonBestLength,
      geoTotalKm: run.raw.geoTotalKm,
    };
    const stationsPlayed = { ...run.stationsCompleted };
    const scores = computeAllStationScores(payload, run.config, stationsPlayed);
    const total = Object.values(scores).reduce((a, b) => a + (Number(b) || 0), 0);
    const result = {
      dateKey: run.dateKey,
      raw: { ...run.raw, signalAvgMs: avgMs },
      scores,
      total,
      config: run.config,
      stationsPlayed,
      placement: null,
      incomplete: false,
      aborted: Boolean(run._aborted),
    };
    if (isMix) {
      opts.onComplete?.(result);
      cleanup();
      ctx.navigate(endRoute);
      return;
    }
    saveTageschallengeResult(run.dateKey, result);
    ctx.state.tageschallenge = result;
    void (async () => {
      try {
        await submitTageschallengeResult({
          p_challenge_date: run.dateKey,
          p_signal_raw: {
            variant: run.raw.signalVariant,
            sumMs: run.raw.signalSumMs,
            hits: run.raw.signalHits,
            misses: run.raw.signalMisses,
            ignored: run.raw.signalIgnored,
            trials: run.raw.signalTrials,
          },
          p_math_correct: run.raw.mathCorrect,
          p_simon_best: run.raw.simonBestLength,
          p_geo_km: run.raw.geoTotalKm,
          p_math_task_meta: run.config.math.taskDifficultyMeta,
          p_geo_tiers: (run.config.geo.places || []).map((p) => Number(p.tier)),
          p_stations_played: stationsPlayed,
        });
      } catch {
        /* offline ok */
      }
      try {
        const placement = await fetchTageschallengePlacement(run.dateKey);
        if (placement && ctx.state.tageschallenge?.dateKey === run.dateKey) {
          ctx.state.tageschallenge.placement = placement;
          if (ctx.state.route === 'tageschallenge-end') ctx.render();
        }
      } catch {
        /* optional */
      }
      cleanup();
      ctx.navigate(endRoute);
    })();
  }

  function scheduleFrame() {
    if (rafId) cancelAnimationFrame(rafId);
    const tick = () => {
      if (!run) return;
      frameTick();
      if (run && (run.phase === 'countdown' || run.station)) rafId = requestAnimationFrame(tick);
      else rafId = 0;
    };
    rafId = requestAnimationFrame(tick);
  }

  function frameTick() {
    if (!run) return;
    if (run.phase === 'countdown' && run.countdownStartedAt != null) {
      const elapsed = performance.now() - run.countdownStartedAt;
      run.countdownLabel = countdownLabelAt(elapsed);
      if (countdownFinished(elapsed)) {
        run.countdownLabel = null;
        run.countdownStartedAt = null;
        run.phase = 'play';
        afterCountdownStartStation();
      } else if (run._lastCountdownLabel !== run.countdownLabel) {
        run._lastCountdownLabel = run.countdownLabel;
        ctx.render();
      }
      return;
    }
    if (run.station?.type === 'math' && !run.station._levelEnded) {
      /* math timer uses rAF on station */
    }
  }

  /* ——— Signal ——— */

  function tcSignalAvgScored(g) {
    if (g.hits <= 0) return null;
    const sum = g.sumMs + g.misses * SIGNAL_AVG_PENALTY_MS;
    return Math.round(sum / g.hits);
  }

  function tcAvgPill(avg) {
    if (avg != null) {
      return `<span class="signal-pill">Ø <span class="num">${avg}</span> ms</span>`;
    }
    return `<span class="signal-pill signal-pill--muted">Ø <span class="num">–</span> ms</span>`;
  }

  function signalwahlGlowStyle(color) {
    return color ? `--sw-color:${color};--sw-glow:${color}` : '';
  }

  function tcRenderSignalwahlOrb(g) {
    const sig = g.currentSignal ?? g.signals[g.trial];
    const color = sig?.color;
    if (g.phase === 'wait') {
      return { cls: 'signalwahl-orb wait', content: '', glow: false, style: '' };
    }
    if (g.phase === 'active' && sig) {
      return {
        cls: `signalwahl-orb active${g.ripple ? ' signalwahl-orb--ripple' : ''}`,
        content: '',
        glow: true,
        style: signalwahlGlowStyle(color),
      };
    }
    if (g.phase === 'hit' && g.lastMs != null) {
      return {
        cls: `signalwahl-orb active${g.ripple ? ' signalwahl-orb--ripple' : ''}`,
        content: `<span class="sw-hit-check" style="color:${color}">✓</span><span class="time-ms">${g.lastMs} ms</span>`,
        glow: true,
        style: signalwahlGlowStyle(color),
      };
    }
    if (g.phase === 'error' || g.phase === 'early') {
      const label =
        g.feedbackKind === 'slow'
          ? 'Zu langsam'
          : g.feedbackKind === 'early'
            ? 'Zu früh'
            : 'Falsch';
      return {
        cls: 'signalwahl-orb error shake',
        content: `<span class="sw-err-label">${label}</span><span class="sw-err-x">✕</span><span class="sw-err-penalty">+ ${SIGNAL_AVG_PENALTY_MS} ms</span>`,
        glow: true,
        style: '--sw-color:var(--segment-bad);--sw-glow:var(--segment-bad)',
      };
    }
    return { cls: 'signalwahl-orb wait', content: '', glow: false, style: '' };
  }

  function startSignalStation() {
    const cfg = run.config.signal;
    const isWahl = cfg.variant === 'signalwahl';
    run.station = {
      type: isWahl ? 'signalwahl' : 'signal',
      trial: 0,
      count: cfg.count,
      pauses: cfg.pauses.slice(),
      signals: cfg.signals.slice(),
      pauseMin: cfg.pauseMin,
      pauseMax: cfg.pauseMax,
      phase: 'wait',
      segments: [],
      sumMs: 0,
      hits: 0,
      misses: 0,
      ignored: 0,
      lastMs: null,
      ripple: false,
      showPenaltyPill: false,
      feedbackKind: '',
      currentSignal: null,
      fieldLit: null,
      fieldBad: null,
      inputLocked: false,
    };
    run.phase = 'play';
    queueTcSignal();
  }

  function signalDone() {
    run.raw.signalSumMs = run.station.sumMs;
    run.raw.signalHits = run.station.hits;
    run.raw.signalMisses = run.station.misses;
    run.raw.signalIgnored = run.station.ignored;
    run.raw.signalTrials = run.station.trial;
    markStationComplete('signal');
    nextStationOrEnd();
  }

  function clearTcSignalTimers(g) {
    if (g._signalTimeout) clearTimeout(g._signalTimeout);
    if (g._timeout) clearTimeout(g._timeout);
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    if (g._shownTimeout) clearTimeout(g._shownTimeout);
    if (g._earlyTimeout) clearTimeout(g._earlyTimeout);
  }

  function finishTcSignalTrial(g) {
    g.trial += 1;
    g.currentSignal = null;
    queueTcSignal();
  }

  function endTcSignalFeedback(g, ms) {
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    g._feedbackTimeout = setTimeout(() => {
      if (run?.station !== g) return;
      g.fieldLit = null;
      g.fieldBad = null;
      g.showPenaltyPill = false;
      g.ripple = false;
      g.inputLocked = false;
      finishTcSignalTrial(g);
    }, ms);
  }

  function queueTcSignal() {
    const g = run?.station;
    if (!g || g.trial >= g.count) {
      signalDone();
      return;
    }
    clearTcSignalTimers(g);
    g.phase = 'wait';
    g.lastMs = null;
    g.ripple = false;
    g.currentSignal = null;
    g.fieldLit = null;
    g.fieldBad = null;
    g.inputLocked = false;
    ctx.render();
    const pause = g.pauses[g.trial] ?? g.pauseMin;
    g._timeout = setTimeout(() => {
      if (run?.station !== g) return;
      beginTcActiveSignal();
    }, pause);
  }

  function beginTcActiveSignal() {
    const g = run.station;
    if (g.type === 'signalwahl') {
      const sig = g.signals[g.trial];
      g.currentSignal = sig;
      g.phase = 'active';
      g._activatedAt = performance.now();
      ctx.render();
      const dur = sig?.kind === KIND_DISTRACT ? TC_SIGNAL_DISTRACT_MS : TC_SIGNAL_REACTION_MS;
      if (g._signalTimeout) clearTimeout(g._signalTimeout);
      g._signalTimeout = setTimeout(() => {
        if (run?.station !== g || g.phase !== 'active') return;
        if (sig?.kind === KIND_DISTRACT) {
          g.ignored += 1;
          finishTcSignalTrial(g);
          return;
        }
        handleTcSignalSlow();
      }, dur);
      return;
    }
    g.phase = 'active';
    g._activatedAt = performance.now();
    ctx.render();
    if (g._signalTimeout) clearTimeout(g._signalTimeout);
    g._signalTimeout = setTimeout(() => {
      if (run?.station !== g || g.phase !== 'active') return;
      handleTcSignalSlow();
    }, TC_SIGNAL_REACTION_MS);
  }

  function handleTcSignalSlow() {
    const g = run.station;
    clearTcSignalTimers(g);
    g.misses += 1;
    g.segments.push('bad');
    g.showPenaltyPill = true;
    g.phase = 'error';
    g.feedbackKind = 'slow';
    g.inputLocked = true;
    ctx.render();
    endTcSignalFeedback(g, TC_SIGNAL_FEEDBACK_ERR_MS);
  }

  function handleTcSignalEarly(side) {
    const g = run.station;
    clearTcSignalTimers(g);
    g.misses += 1;
    g.segments.push('bad');
    g.showPenaltyPill = true;
    g.phase = 'early';
    g.feedbackKind = 'early';
    g.currentSignal = null;
    g.inputLocked = true;
    if (g.type === 'signalwahl') g.fieldBad = side;
    ctx.render();
    endTcSignalFeedback(g, TC_SIGNAL_FEEDBACK_ERR_MS);
  }

  function handleTcSignalWrong(side) {
    const g = run.station;
    clearTcSignalTimers(g);
    g.misses += 1;
    g.segments.push('bad');
    g.showPenaltyPill = true;
    g.phase = 'error';
    g.feedbackKind = 'wrong';
    g.inputLocked = true;
    g.fieldBad = side;
    ctx.render();
    endTcSignalFeedback(g, TC_SIGNAL_FEEDBACK_ERR_MS);
  }

  function handleTcSignalHit(side) {
    const g = run.station;
    clearTcSignalTimers(g);
    const ms = Math.round(performance.now() - g._activatedAt);
    g.lastMs = ms;
    g.sumMs += ms;
    g.hits += 1;
    g.segments.push('ok');
    g.phase = g.type === 'signalwahl' ? 'hit' : 'shown';
    if (g.type === 'signalwahl') g.fieldLit = side;
    g.ripple = true;
    g.inputLocked = true;
    ctx.render();
    const fbMs = g.type === 'signalwahl' ? TC_SIGNAL_FEEDBACK_HIT_MS : 350;
    endTcSignalFeedback(g, fbMs);
  }

  function onSignalTap(side) {
    const g = run?.station;
    if (!g || (g.type !== 'signal' && g.type !== 'signalwahl')) return;
    if (g.inputLocked) return;
    if (g.phase === 'hit' || g.phase === 'error' || g.phase === 'early' || g.phase === 'shown') return;

    if (g.phase === 'wait') {
      if (g.type === 'signalwahl') handleTcSignalEarly(side);
      else handleTcSignalEarly('tap');
      return;
    }

    if (g.phase !== 'active') return;

    if (g.type === 'signal') {
      handleTcSignalHit('tap');
      return;
    }

    const sig = g.currentSignal ?? g.signals[g.trial];
    if (!sig) return;
    if (sig.kind === KIND_DISTRACT) {
      handleTcSignalWrong(side);
      return;
    }
    if (sig.kind === side) {
      handleTcSignalHit(side);
      return;
    }
    handleTcSignalWrong(side);
  }

  function renderSignalBody() {
    const g = run.station;
    const avgScored = tcSignalAvgScored(g);
    const avgPill = tcAvgPill(avgScored);
    const penaltyPillCls = g.showPenaltyPill
      ? 'signal-pill signal-pill--penalty'
      : 'signal-pill signal-pill--muted';
    const penaltyLabel = `+ ${SIGNAL_AVG_PENALTY_MS} ms`;

    if (g.type === 'signalwahl') return renderSignalwahlBody(g, avgPill, penaltyPillCls, penaltyLabel);

    let circleCls = 'signal-circle wait';
    let content = 'Warte …';
    if (g.phase === 'active') {
      circleCls = `signal-circle active${g.ripple ? ' ripple' : ''}`;
      content = '';
    } else if ((g.phase === 'shown' || g.phase === 'hit') && g.lastMs != null) {
      circleCls = 'signal-circle active';
      content = `<span class="time-ms">${g.lastMs} ms</span>`;
    } else if (g.phase === 'early' || g.phase === 'error') {
      circleCls = 'signal-circle wait shake';
      const label =
        g.feedbackKind === 'slow'
          ? 'Zu langsam'
          : g.feedbackKind === 'early'
            ? 'Zu früh'
            : 'Falsch';
      content = `<span class="sw-err-label">${label}</span><span class="sw-err-x">✕</span><span class="sw-err-penalty">+ ${SIGNAL_AVG_PENALTY_MS} ms</span>`;
    }

  return `
      <div class="tc-signal-wrap signal-screen" id="tc-signal-screen">
        <div class="signal-pills tc-signal-pills">${avgPill}<span class="${penaltyPillCls}">${penaltyLabel}</span></div>
        <div class="game-progress-row">${renderSegmentBar(g.segments, g.count)}</div>
        <div class="${circleCls}" id="tc-signal-circle">${content}</div>
      </div>`;
  }

  function renderSignalwahlBody(g, avgPill, penaltyPillCls, penaltyLabel) {
    const orb = tcRenderSignalwahlOrb(g);
    const screenGlow = orb.glow ? ' signalwahl-screen--glow' : '';
    const leftCls = ['signalwahl-field', 'signalwahl-field--left'];
    const rightCls = ['signalwahl-field', 'signalwahl-field--right'];
    if (g.fieldLit === TARGET_LEFT) leftCls.push('signalwahl-field--lit');
    if (g.fieldLit === TARGET_RIGHT) rightCls.push('signalwahl-field--lit');
    if (g.fieldBad === TARGET_LEFT) leftCls.push('signalwahl-field--bad');
    if (g.fieldBad === TARGET_RIGHT) rightCls.push('signalwahl-field--bad');
    const litStyle = (side) => {
      const sig = g.currentSignal ?? g.signals[g.trial];
      if (g.fieldLit !== side || !sig) return '';
      return `style="${signalwahlGlowStyle(sig.color)}"`;
    };
    const badStyle = (side) => (g.fieldBad === side ? 'style="--sw-color:var(--segment-bad)"' : '');

    return `
      <div class="tc-signal-wrap signalwahl-screen${screenGlow}" id="tc-signalwahl-screen" style="${orb.style}">
        <div class="signalwahl-edge-glow" aria-hidden="true"></div>
        <div class="signal-pills tc-signal-pills">${avgPill}<span class="${penaltyPillCls}">${penaltyLabel}</span></div>
        <div class="game-progress-row">${renderSegmentBar(g.segments, g.count)}</div>
        <div class="${orb.cls}" style="${orb.style}">${orb.content}</div>
        <div class="signalwahl-fields">
          <button type="button" class="${leftCls.join(' ')}" data-tc-signal-side="left" aria-label="Links" ${litStyle(TARGET_LEFT)} ${badStyle(TARGET_LEFT)}>‹</button>
          <button type="button" class="${rightCls.join(' ')}" data-tc-signal-side="right" aria-label="Rechts" ${litStyle(TARGET_RIGHT)} ${badStyle(TARGET_RIGHT)}>›</button>
        </div>
      </div>`;
  }

  /* ——— Math ——— */

  function startMathStation() {
    const cfg = run.config.math;
    run.station = {
      type: 'math',
      tasks: cfg.tasks.slice(),
      taskIdx: 0,
      correct: 0,
      wrong: 0,
      input: '',
      feedback: null,
      showingWrong: false,
      timerPct: 100,
      timerSec: cfg.timeSec,
      timeSec: cfg.timeSec,
      _levelEnded: false,
      _showOverlay: false,
    };
    run.phase = 'play';
    beginMathTimer();
    ctx.render();
  }

  function beginMathTimer() {
    const g = run.station;
    const duration = g.timeSec * 1000;
    g.levelEndsAt = performance.now() + duration;
    const tick = () => {
      if (!run || run.station !== g || g._levelEnded) return;
      const left = g.levelEndsAt - performance.now();
      g.timerPct = Math.max(0, (left / duration) * 100);
      g.timerSec = Math.max(0, Math.ceil(left / 1000));
      const fill = ctx.app.querySelector('#tc-math-timer-fill');
      const label = ctx.app.querySelector('#tc-math-timer-label');
      if (fill) fill.style.transform = `scaleX(${g.timerPct / 100})`;
      if (label) label.textContent = `${g.timerSec} s`;
      const bar = ctx.app.querySelector('.tc-math .timer-bar');
      if (bar) bar.classList.toggle('timer-bar--low', g.timerSec <= 5);
      if (left <= 0) endMathStation({ timedOut: true });
      else g._timerRaf = requestAnimationFrame(tick);
    };
    g._timerRaf = requestAnimationFrame(tick);
  }

  function endMathStation({ timedOut = true } = {}) {
    const g = run.station;
    if (g._levelEnded) return;
    g._levelEnded = true;
    if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
    run.raw.mathCorrect = g.correct;
    markStationComplete('math');
    if (!timedOut) {
      nextStationOrEnd();
      return;
    }
    g._showOverlay = true;
    ctx.render();
    g._mathOverlayTimer = setTimeout(() => {
      g._showOverlay = false;
      nextStationOrEnd();
    }, 1600);
  }

  function mathTask() {
    return run.station.tasks[run.station.taskIdx];
  }

  function checkMathAnswer() {
    const g = run.station;
    if (g._levelEnded || g.showingWrong) return;
    const task = mathTask();
    if (!task) return;
    const ok = g.input === task.answerStr;
    if (ok) {
      g.correct += 1;
      g.feedback = 'ok';
      g.taskIdx += 1;
      g.input = '';
      if (g.taskIdx >= g.tasks.length) {
        endMathStation({ timedOut: false });
      } else {
        setTimeout(() => {
          g.feedback = null;
          ctx.render();
        }, 500);
      }
    } else {
      g.wrong += 1;
      g.showingWrong = true;
      g.feedback = 'bad';
      setTimeout(() => {
        if (run?.station !== g || g._levelEnded) return;
        g.showingWrong = false;
        g.feedback = null;
        g.input = '';
        g.taskIdx += 1;
        if (g.taskIdx >= g.tasks.length) {
          endMathStation({ timedOut: false });
        } else {
          ctx.render();
        }
      }, 800);
    }
    ctx.render();
  }

  function renderMathBody() {
    const g = run.station;
    const task = mathTask() ?? g.tasks[0];
    const digits = task?.answerStr?.length ?? 3;
    const boxes = Array.from({ length: digits }, (_, i) => {
      const ch = g.input[i] ?? '';
      let cls = 'answer-box';
      if (g.showingWrong) cls += ' wrong';
      else if (g.feedback === 'ok') cls += ' correct';
      return `<div class="${cls}">${ch}</div>`;
    }).join('');
    const overlay = g._showOverlay
      ? `<div class="gr-zeit-overlay tc-math-overlay" data-testid="tc-math-overlay">
          <div class="gr-zeit-overlay__scrim"></div>
          <div class="gr-zeit-overlay__card progress-card progress-card--glass">
            <p class="gr-zeit-overlay__title">Zeit abgelaufen · ${g.correct} richtig</p>
          </div>
        </div>`
      : '';
    const timerLowCls = g.timerSec <= 5 ? ' timer-bar--low' : '';
    return `
      <div class="tc-math grundrechnen-screen">
        <div class="math-area">
          <div class="math-problem">${escapeHtml(task?.text ?? '')}</div>
          <div class="answer-boxes">${boxes}</div>
          <div class="numpad" id="tc-math-numpad">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9]
              .map((n) => `<button type="button" data-digit="${n}">${n}</button>`)
              .join('')}
            <button type="button" data-digit=",">,</button>
            <button type="button" data-digit="0">0</button>
            <button type="button" class="backspace" data-action="back" aria-label="Löschen">⌫</button>
          </div>
        </div>
        <div class="timer-bar timer-bar--grundrechnen${timerLowCls}" aria-hidden="true">
          <div class="timer-bar__fill" id="tc-math-timer-fill" style="transform: scaleX(${g.timerPct / 100})"></div>
          <span class="timer-bar__label" id="tc-math-timer-label">${g.timerSec} s</span>
        </div>
        ${overlay}
      </div>`;
  }

  /* ——— Simon ——— */

  function startSimonStation() {
    const cfg = run.config.simon;
    run.station = {
      type: 'simon',
      fullSequence: cfg.fullSequence,
      currentLength: TAGESCHALLENGE_SIMON_START,
      bestLength: 0,
      phase: 'playback',
      inputIndex: 0,
      litMs: cfg.litMs,
      gapMs: cfg.gapMs,
      _timeouts: [],
      _playbackGen: 0,
    };
    run.phase = 'play';
    ctx.render();
    simonBeginPlayback();
  }

  function simonSeq() {
    return run.station.fullSequence.slice(0, run.station.currentLength);
  }

  function simonSchedule(g, fn, ms) {
    const id = setTimeout(() => {
      if (run?.station !== g) return;
      fn();
    }, ms);
    g._timeouts.push(id);
    return id;
  }

  function simonClearCellTimeouts(g) {
    g._timeouts.forEach((id) => clearTimeout(id));
    g._timeouts = [];
    g._playbackGen = (g._playbackGen ?? 0) + 1;
  }

  function simonBeginPlayback() {
    const g = run.station;
    simonClearCellTimeouts(g);
    g.phase = 'playback';
    g.inputIndex = 0;
    const gen = g._playbackGen;
    const seq = simonSeq();
    let delay = SIMON_PLAYBACK_PAUSE_MS;
    seq.forEach((cell) => {
      simonSchedule(
        g,
        () => {
          if (g._playbackGen !== gen) return;
          flashCell(cell, true);
          simonSchedule(g, () => flashCell(cell, false), g.litMs);
        },
        delay,
      );
      delay += g.litMs + g.gapMs;
    });
    simonSchedule(
      g,
      () => {
        if (g._playbackGen !== gen) return;
        g.phase = 'input';
      },
      delay - g.gapMs + 80,
    );
  }

  function flashCell(idx, on) {
    const el = ctx.app.querySelector(`[data-simon-cell="${idx}"]`);
    if (!el) return;
    el.classList.toggle('is-lit', on);
  }

  function clearSimonCellMarks() {
    ctx.app.querySelectorAll('[data-simon-cell]').forEach((el) => {
      el.classList.remove('is-wrong', 'is-expected');
    });
  }

  function onSimonCell(idx) {
    const g = run.station;
    if (!g || g.phase !== 'input') return;
    const seq = simonSeq();
    const tapAt = performance.now();
    if (
      g.lastTapCell === idx &&
      tapAt - (g.lastTapAt ?? 0) < SIMON_DOUBLE_TAP_MS &&
      seq[g.inputIndex] !== idx
    ) {
      return;
    }
    g.lastTapCell = idx;
    g.lastTapAt = tapAt;

    if (seq[g.inputIndex] === idx) {
      flashCell(idx, true);
      simonSchedule(g, () => flashCell(idx, false), SIMON_TAP_LIT_MS);
      g.inputIndex += 1;
      if (g.inputIndex >= seq.length) {
        g.bestLength = g.currentLength;
        g.currentLength = nextSimonLength(g.currentLength);
        const lenEl = ctx.app.querySelector('#simon-tc-length');
        if (lenEl) lenEl.textContent = String(g.currentLength);
        simonSchedule(g, () => simonBeginPlayback(), SIMON_AFTER_OK_MS);
      }
      return;
    }

    const expected = seq[g.inputIndex];
    g.phase = 'wrong';
    clearSimonCellMarks();
    const wrongEl = ctx.app.querySelector(`[data-simon-cell="${idx}"]`);
    const expEl = ctx.app.querySelector(`[data-simon-cell="${expected}"]`);
    wrongEl?.classList.add('is-wrong');
    expEl?.classList.add('is-expected');
    simonSchedule(g, () => {
      clearSimonCellMarks();
      run.raw.simonBestLength = g.bestLength;
      markStationComplete('simon');
      nextStationOrEnd();
    }, SIMON_WRONG_SHOW_MS);
  }

  function renderSimonBody() {
    const g = run.station;
    const cells = Array.from({ length: 9 }, (_, i) =>
      `<button type="button" class="cell" data-simon-cell="${i}" aria-label="Feld ${i + 1}"></button>`,
    ).join('');
    return `
      <div class="tc-simon simon-screen">
        <div class="game-progress-row">
          <div class="game-stats">
            <div class="simon-count" id="simon-tc-length" data-testid="simon-tc-length">${g.currentLength}</div>
          </div>
        </div>
        <div class="simon-stage">
          <div class="board-frame" id="simon-frame">
            <div class="cell-grid" id="simon-grid">${cells}</div>
          </div>
        </div>
      </div>`;
  }

  /* ——— Geo ——— */

  function startGeoStation() {
    geo.start(run.config.geo.places);
    run.station = { type: 'geo' };
    run.phase = 'play';
    ctx.render();
    geo.mount(ctx.app);
  }

  function renderPlay() {
    if (!run) return '<div class="screen tc-screen" data-screen="tageschallenge-play"></div>';
    let body = '';
    const stId = STATION_ORDER[stationIndex()];
    if (run.phase === 'countdown' || run.station) {
      if (run.station?.type === 'signal' || run.station?.type === 'signalwahl') body = renderSignalBody();
      else if (run.station?.type === 'math') body = renderMathBody();
      else if (run.station?.type === 'simon') body = renderSimonBody();
      else if (run.station?.type === 'geo') body = geo.renderHtml();
    }
    return renderTageschallengePlayShell({
      gameName: gameNameForStation(stId),
      badge,
      progress: progressLabel(),
      countdownLabel: run.phase === 'countdown' ? run.countdownLabel : null,
      bodyHtml: body,
      screen: playShell.screen,
      testId: playShell.testId,
      closeId: playShell.closeId,
      progressTestId: playShell.progressTestId,
    });
  }

  function bind(root) {
    if (!run) return;
    const closeSel = playShell.closeId ? `#${playShell.closeId}` : '#tc-close';
    root.querySelector(closeSel)?.addEventListener('click', () => {
      if (!leaveConfirm) {
        leaveConfirm = true;
        ctx.showAppToast('Nochmal tippen zum Verlassen');
        setTimeout(() => {
          leaveConfirm = false;
        }, 2500);
        return;
      }
      if (isMix) {
        cleanup();
        ctx.navigate(exitRoute);
        return;
      }
      run._aborted = true;
      finishAll();
    });
    if (run.station?.type === 'signal') {
      root.querySelector('#tc-signal-screen')?.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        onSignalTap('tap');
      });
    }
    if (run.station?.type === 'signalwahl') {
      root.querySelector('[data-tc-signal-side="left"]')?.addEventListener('click', () => onSignalTap(TARGET_LEFT));
      root.querySelector('[data-tc-signal-side="right"]')?.addEventListener('click', () => onSignalTap(TARGET_RIGHT));
    }
    if (run.station?.type === 'math') {
      root.querySelector('#tc-math-numpad')?.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const g = run.station;
        if (g._levelEnded || g.showingWrong) return;
        if (btn.dataset.action === 'back') {
          g.input = g.input.slice(0, -1);
          ctx.render();
          bind(root);
          return;
        }
        const d = btn.dataset.digit;
        if (!d) return;
        const task = mathTask();
        if (d === ',' && !task.answerStr.includes(',')) return;
        if (g.input.length >= task.answerStr.length) return;
        g.input += d;
        if (g.input.length === task.answerStr.length) checkMathAnswer();
        else ctx.render();
      });
    }
    if (run.station?.type === 'simon') {
      const grid = root.querySelector('#simon-grid');
      if (grid && grid.dataset.tcSimonBound !== '1') {
        grid.dataset.tcSimonBound = '1';
        grid.addEventListener('click', (e) => {
          const cell = e.target.closest('[data-simon-cell]');
          if (!cell || !grid.contains(cell)) return;
          onSimonCell(Number(cell.dataset.simonCell));
        });
      }
    }
    if (run.station?.type === 'geo') geo.mount(root);
    if (run.phase === 'countdown') scheduleFrame();
  }

  function restore(mockRun) {
    run = mockRun;
    ctx.state[stateRunKey] = run;
  }

  return {
    startNew,
    renderPlay,
    bind,
    cleanup,
    restore,
    getRun: () => run,
    getGeo: () => geo,
    _test: { onSimonCell, simonBeginPlayback, simonSeq },
  };
}