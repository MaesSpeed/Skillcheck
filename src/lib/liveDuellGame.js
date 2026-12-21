/**
 * Live-Duell Spielscreen: reine Zustandslogik (Paket L3).
 * Timing-Anker: Server-`started_at`, danach `resolved_at` je Runde.
 */
import { parseSeed } from './parseSeed.js';
import {
  classifyLiveReaction,
  LIVE_DUEL_ROUNDS,
  LIVE_MS_MAX,
  liveDuelHasDecisiveScore,
  liveWinsNeeded,
  resolveLiveRound,
} from './liveDuellRules.js';
import { waitsForDuelSeed } from '../games/remoteDuellRun.js';

export const LIVE_VERSUS_HOLD_MS = 2200;
export const LIVE_COUNTDOWN_STEPS = ['3', '2', '1', 'Go'];
export const LIVE_COUNTDOWN_STEP_MS = 750;
export const LIVE_COUNTDOWN_TOTAL_MS = LIVE_COUNTDOWN_STEPS.length * LIVE_COUNTDOWN_STEP_MS;
export const LIVE_ROUND_FREEZE_MS = 2000;
export const LIVE_DUST_MS = 900;
export const LIVE_SIGNAL_TIMEOUT_MS = 3000;
export const LIVE_POST_START_BUFFER_MS = 120;

/** Deterministische Wartezeiten pro Runde aus Duel-Seed (wie Online-Duell). */
export function liveRoundWaits(duelSeed, stufe = 'mittel') {
  return waitsForDuelSeed(duelSeed, stufe);
}

/** @param {string | number} duelSeed @param {number} roundNo 1..5 */
export function liveRoundSeedDerivation(duelSeed, roundNo) {
  const base = parseSeed(duelSeed).rngSeed;
  return (base + roundNo * 0x9e3779b1) >>> 0;
}

/** @param {string | number | Date} serverTimeIso @param {number} [localMs] */
export function computeServerOffsetMs(serverTimeIso, localMs = Date.now()) {
  const serverMs = Date.parse(String(serverTimeIso));
  if (!Number.isFinite(serverMs)) return 0;
  return serverMs - localMs;
}

/** @param {number} localMs @param {number} offsetMs */
export function toServerMs(localMs, offsetMs) {
  return localMs + offsetMs;
}

/**
 * Signalzeit (Server-ms) für Runde 1 nach automatischem Countdown im Spielscreen.
 * @param {number} startedAtMs
 * @param {number} waitMs
 */
export function computeFirstSignalAtServerMs(startedAtMs, waitMs) {
  return (
    startedAtMs +
    LIVE_VERSUS_HOLD_MS +
    LIVE_POST_START_BUFFER_MS +
    LIVE_COUNTDOWN_TOTAL_MS +
    waitMs
  );
}

/** @param {number} resolvedAtMs @param {number} waitMs */
export function computeNextSignalAtServerMs(resolvedAtMs, waitMs) {
  return resolvedAtMs + LIVE_ROUND_FREEZE_MS + LIVE_DUST_MS + waitMs;
}

/** @param {number} elapsedMs Zeit seit Countdown-Start */
export function countdownStepIndex(elapsedMs) {
  if (elapsedMs < 0) return -1;
  const idx = Math.floor(elapsedMs / LIVE_COUNTDOWN_STEP_MS);
  if (idx >= LIVE_COUNTDOWN_STEPS.length) return LIVE_COUNTDOWN_STEPS.length;
  return idx;
}

/** @param {number} elapsedMs */
export function countdownLabelAt(elapsedMs) {
  const idx = countdownStepIndex(elapsedMs);
  if (idx < 0 || idx >= LIVE_COUNTDOWN_STEPS.length) return null;
  return LIVE_COUNTDOWN_STEPS[idx];
}

export function countdownFinished(elapsedMs) {
  return elapsedMs >= LIVE_COUNTDOWN_TOTAL_MS;
}

/**
 * @typedef {'idle' | 'countdown' | 'wait' | 'signal' | 'freeze' | 'dust' | 'ended'} LivePlayPhase
 */

/**
 * @param {{
 *   roundNo: number,
 *   phase: LivePlayPhase,
 *   nowServerMs: number,
 *   startedAtMs: number | null,
 *   signalAtServerMs: number | null,
 *   freezeUntilServerMs: number | null,
 *   dustUntilServerMs: number | null,
 *   countdownStartedAtServerMs: number | null,
 *   roundsComplete: number,
 * }} s
 */
export function deriveLivePlayPhase(s) {
  if (s.phase === 'ended') return 'ended';
  const now = s.nowServerMs;
  if (s.roundNo <= 1 && s.countdownStartedAtServerMs != null && !countdownFinished(now - s.countdownStartedAtServerMs)) {
    return 'countdown';
  }
  if (s.freezeUntilServerMs != null && now < s.freezeUntilServerMs) return 'freeze';
  if (s.dustUntilServerMs != null && now < s.dustUntilServerMs) return 'dust';
  if (s.signalAtServerMs != null) {
    if (now < s.signalAtServerMs) return 'wait';
    return 'signal';
  }
  if (s.roundNo <= 1 && s.startedAtMs != null) return 'countdown';
  return 'wait';
}

/**
 * @param {'valid' | 'false_start' | 'timeout' | null} outcome
 * @param {number | null} ms
 * @param {{ hidden?: boolean }} [opts]
 */
export function formatLiveResultLabel(outcome, ms, opts = {}) {
  if (opts.hidden) return '– ms';
  if (outcome === 'false_start') return 'zu früh';
  if (outcome === 'timeout') return '– ms';
  if (outcome === 'valid' && ms != null) return `${ms} ms`;
  return '– ms';
}

/** Layout C: Gewinner-Seite oder null bei Unentschieden / kein Punkt. */
export function winnerHighlightSide(winnerSide) {
  if (winnerSide === 'creator' || winnerSide === 'opponent') return winnerSide;
  return null;
}

/** Staub G2 (Gewinner) / V2 (Verlierer oder neutral). */
export function dustKindForSide(side, winnerSide) {
  if (!winnerSide || winnerSide === 'none') return 'v2';
  if (side === winnerSide) return 'g2';
  return 'v2';
}

/**
 * @param {Array<{ round_no?: number, winner_side?: string | null, resolved_at?: string | null }>} rounds
 * @param {number} activeRoundNo
 */
export function buildLiveRoundPips(rounds, activeRoundNo) {
  const byNo = new Map((rounds || []).map((r) => [Number(r.round_no), r]));
  return Array.from({ length: LIVE_DUEL_ROUNDS }, (_, i) => {
    const no = i + 1;
    const row = byNo.get(no);
    if (row?.resolved_at) {
      const w = row.winner_side;
      if (w === 'creator') return { state: 'creator' };
      if (w === 'opponent') return { state: 'opponent' };
      return { state: 'tie' };
    }
    if (no === activeRoundNo) return { state: 'active' };
    return { state: 'pending' };
  });
}

export function localReactionFromTap(signalAtPerf, tapPerf) {
  if (signalAtPerf == null) return classifyLiveReaction(null);
  const ms = Math.round(tapPerf - signalAtPerf);
  return classifyLiveReaction(ms);
}

export function shouldAutoTimeout(signalAtPerf, nowPerf) {
  if (signalAtPerf == null) return false;
  return nowPerf - signalAtPerf >= LIVE_SIGNAL_TIMEOUT_MS;
}

/**
 * @param {import('./liveDuellRules.js').LiveSubmission | null} creator
 * @param {import('./liveDuellRules.js').LiveSubmission | null} opponent
 */
export function liveRoundWinnerSide(creator, opponent) {
  return resolveLiveRound(creator, opponent);
}

export function duelFinishedAfterRound(
  roundNo,
  duelStatus,
  creatorScore = 0,
  opponentScore = 0,
  maxRounds = LIVE_DUEL_ROUNDS
) {
  if (duelStatus === 'finished') return true;
  if (liveDuelHasDecisiveScore(creatorScore, opponentScore, maxRounds)) return true;
  return roundNo >= maxRounds && duelStatus !== 'active';
}

/** @param {number} resolvedRoundNo @param {number} creatorScore @param {number} opponentScore */
export function liveDuelShouldEndAfterRound(
  resolvedRoundNo,
  creatorScore,
  opponentScore,
  maxRounds = LIVE_DUEL_ROUNDS
) {
  if (liveDuelHasDecisiveScore(creatorScore, opponentScore, maxRounds)) return true;
  return resolvedRoundNo >= maxRounds;
}

export { liveWinsNeeded };

export function createLiveGameViewModel() {
  return {
    phase: /** @type {LivePlayPhase} */ ('idle'),
    roundNo: 1,
    creatorScore: 0,
    opponentScore: 0,
    creatorName: 'Spieler 1',
    opponentName: 'Spieler 2',
    mySide: /** @type {'creator' | 'opponent'} */ ('creator'),
    centerMode: 'wait',
    centerText: 'Warte …',
    countdownLabel: null,
    creatorResult: { label: '– ms', hidden: false, outcome: null, ms: null },
    opponentResult: { label: '– ms', hidden: false, outcome: null, ms: null },
    winnerSide: null,
    highlightSide: null,
    dust: { creator: null, opponent: null },
    pips: buildLiveRoundPips([], 1),
    leaveSheetOpen: false,
    signalActive: false,
    disconnectRemainingMs: null,
    roundNo: 1,
  };
}

/** Kompakter Schlüssel für bedingtes Re-Rendering des Live-Spielscreens. */
export function buildLiveSpielRenderKey(view) {
  if (!view) return '';
  const disconnectSec =
    view.disconnectRemainingMs != null ? Math.ceil(view.disconnectRemainingMs / 1000) : '';
  const pipKey = (view.pips || []).map((p) => p.state).join('');
  const cr = view.creatorResult || {};
  const or = view.opponentResult || {};
  return [
    view.phase,
    view.roundNo ?? 0,
    view.countdownLabel ?? '',
    view.centerMode ?? '',
    view.centerText ?? '',
    view.signalActive ? 1 : 0,
    view.creatorScore ?? 0,
    view.opponentScore ?? 0,
    view.leaveSheetOpen ? 1 : 0,
    view.highlightSide ?? '',
    view.winnerSide ?? '',
    view.dust?.creator ?? '',
    view.dust?.opponent ?? '',
    cr.label ?? '',
    cr.hidden ? 1 : 0,
    or.label ?? '',
    or.hidden ? 1 : 0,
    pipKey,
    disconnectSec,
  ].join('|');
}

/**
 * Reine Zustandsmaschine für Tests.
 * @param {object} state
 * @param {{ type: string, [key: string]: unknown }} action
 */
export function reduceLiveGameState(state, action) {
  const s = { ...state };
  switch (action.type) {
    case 'SET_PHASE':
      s.phase = action.phase;
      return s;
    case 'SET_ROUND':
      s.roundNo = action.roundNo;
      return s;
    case 'SET_SCORES':
      s.creatorScore = action.creatorScore;
      s.opponentScore = action.opponentScore;
      return s;
    case 'COUNTDOWN':
      s.countdownLabel = action.label;
      s.centerMode = 'countdown';
      s.centerText = action.label ?? '';
      return s;
    case 'WAIT':
      s.centerMode = 'wait';
      s.centerText = 'Warte …';
      s.signalActive = false;
      return s;
    case 'SIGNAL':
      s.centerMode = 'signal';
      s.centerText = '';
      s.signalActive = true;
      return s;
    case 'OWN_RESULT':
      s.centerMode = 'result';
      s.centerText = action.label;
      s.signalActive = false;
      if (action.side === 'creator') s.creatorResult = { ...s.creatorResult, ...action.card };
      else s.opponentResult = { ...s.opponentResult, ...action.card };
      return s;
    case 'OPP_HIDDEN':
      if (action.side === 'creator') {
        s.creatorResult = { ...s.creatorResult, hidden: true, label: '– ms' };
      } else {
        s.opponentResult = { ...s.opponentResult, hidden: true, label: '– ms' };
      }
      return s;
    case 'REVEAL_OPP':
      if (action.side === 'creator') {
        s.creatorResult = { ...s.creatorResult, hidden: false, ...action.card };
      } else {
        s.opponentResult = { ...s.opponentResult, hidden: false, ...action.card };
      }
      return s;
    case 'FREEZE':
      s.phase = 'freeze';
      s.winnerSide = action.winnerSide ?? null;
      s.highlightSide = winnerHighlightSide(action.winnerSide);
      s.signalActive = false;
      if (s.centerMode === 'signal' || !s.centerText) {
        s.centerMode = 'result';
      }
      return s;
    case 'DUST':
      s.phase = 'dust';
      s.dust = {
        creator: dustKindForSide('creator', action.winnerSide),
        opponent: dustKindForSide('opponent', action.winnerSide),
      };
      return s;
    case 'CLEAR_DUST':
      s.dust = { creator: null, opponent: null };
      s.winnerSide = null;
      s.highlightSide = null;
      return s;
    case 'PIPS':
      s.pips = action.pips;
      return s;
    case 'LEAVE_SHEET':
      s.leaveSheetOpen = !!action.open;
      return s;
    case 'ENDED':
      s.phase = 'ended';
      return s;
    default:
      return s;
  }
}