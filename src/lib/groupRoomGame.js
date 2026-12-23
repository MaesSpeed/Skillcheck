/**
 * Gruppen-Live-Spielscreen: Zustandslogik (Paket M2).
 * Timing-Anker: Server-round_state (started_at, signal_delay_ms, resolved_at).
 */
import {
  GROUP_POINTS_ROUNDS,
  GROUP_ROUND_TIMEOUT_MS,
  GROUP_REACTION_MS_MAX,
  GROUP_TIMEOUT_SORT_MS,
  classifyGroupReaction,
  sortSubmissionsForPoints,
} from './groupRoomRules.js';
import { GEO_GROUP_TIMEOUT_MS, geoGroupResultLabel } from '../games/geoGroup.js';
import {
  computeServerOffsetMs,
  toServerMs,
  countdownFinished,
  countdownLabelAt,
  LIVE_COUNTDOWN_STEP_MS,
} from './liveDuellGame.js';

export const GROUP_COUNTDOWN_STEPS = ['3', '2', '1'];
export const GROUP_COUNTDOWN_TOTAL_MS = GROUP_COUNTDOWN_STEPS.length * LIVE_COUNTDOWN_STEP_MS;
export const GROUP_ROUND_FREEZE_MS = 2000;
export const GROUP_DUST_MS = 900;
/** Geo-Guess-Auflösung: Pins ~1 s, Orbital-Spirale B, Zoom & Ranking (~8 s gesamt). */
export const GROUP_GEO_ROUND_FREEZE_MS = 8_000;
export const GROUP_GEO_DUST_MS = 600;
export const GROUP_POST_START_BUFFER_MS = 80;

/** @typedef {'idle' | 'countdown' | 'wait' | 'signal' | 'freeze' | 'dust' | 'ended'} GroupPlayPhase */

/**
 * @param {number} roundStartedAtMs
 * @param {number} signalDelayMs
 * @param {boolean} withGameCountdown
 */
export function computeGroupSignalAtServerMs(roundStartedAtMs, signalDelayMs, withGameCountdown) {
  let t = roundStartedAtMs + GROUP_POST_START_BUFFER_MS;
  if (withGameCountdown) t += GROUP_COUNTDOWN_TOTAL_MS;
  return t + (Number(signalDelayMs) || 0);
}

/** @param {number} elapsedMs */
export function groupCountdownLabelAt(elapsedMs) {
  if (elapsedMs < 0) return null;
  const idx = Math.floor(elapsedMs / LIVE_COUNTDOWN_STEP_MS);
  if (idx >= GROUP_COUNTDOWN_STEPS.length) return null;
  return GROUP_COUNTDOWN_STEPS[idx];
}

export function groupCountdownFinished(elapsedMs) {
  return elapsedMs >= GROUP_COUNTDOWN_TOTAL_MS;
}

/**
 * Beim Fortsetzen eines laufenden Gruppenmatches: kein erneutes 3-2-1 ab Runde 2
 * oder wenn Runde 1 bereits über den Spiele-Countdown hinaus ist.
 * @param {number} roundNo
 * @param {number | null} roundStartedAtMs
 * @param {number} serverNowMs
 */
export function initialGroupGameCountdownDone(roundNo, roundStartedAtMs, serverNowMs) {
  if (roundNo >= 2) return true;
  if (roundStartedAtMs == null || !Number.isFinite(roundStartedAtMs)) return false;
  return serverNowMs >= roundStartedAtMs + GROUP_POST_START_BUFFER_MS + GROUP_COUNTDOWN_TOTAL_MS;
}

/**
 * @param {{ ms: number | null, falseStart?: boolean, timedOut?: boolean }} sub
 * @param {{ hidden?: boolean }} [opts]
 */
export function formatGroupResultLabel(sub, opts = {}) {
  if (opts.gameId === 'geoguess') {
    if (opts.hidden) return '– km';
    if (!sub) return '– km';
    if (sub.timedOut) return 'Kein Tipp';
    if (sub.distKm == null) return '– km';
    return geoGroupResultLabel(sub.distKm);
  }
  if (opts.hidden) return '– ms';
  if (!sub) return '– ms';
  if (sub.falseStart) return 'zu früh';
  if (sub.timedOut || sub.ms == null || sub.ms >= GROUP_TIMEOUT_SORT_MS) return '– ms';
  if (sub.ms > GROUP_REACTION_MS_MAX) return '– ms';
  return `${Math.round(sub.ms)} ms`;
}

/** @param {Record<string, unknown> | null | undefined} raw @param {string} [gameId] */
export function parseGroupRoundSubmissions(raw, gameId) {
  /** @type {Record<string, { ms: number | null, falseStart: boolean, timedOut: boolean, distKm?: number | null }>} */
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [uid, val] of Object.entries(raw)) {
    const v = /** @type {Record<string, unknown>} */ (val);
    const falseStart = Boolean(v.false_start);
    if (gameId === 'geoguess') {
      if (v.submitted === true && v.timeout !== true) {
        out[uid] = { ms: null, falseStart: false, timedOut: false };
        continue;
      }
      if (v.timeout === true) {
        out[uid] = { ms: null, falseStart: false, timedOut: true };
        continue;
      }
    }
    const msRaw = v.ms != null ? Number(v.ms) : null;
    const timedOut = msRaw === GROUP_TIMEOUT_SORT_MS;
    out[uid] = {
      ms: falseStart ? null : timedOut ? null : msRaw,
      falseStart,
      timedOut: timedOut || (!falseStart && msRaw == null && gameId !== 'geoguess'),
    };
  }
  return out;
}

/**
 * Freeze- und Dust-Dauer nach Spiel (Geo Guess braucht längere Reveal-Phase).
 * @param {string} gameId
 */
export function groupRoundTransitionMs(gameId) {
  if (gameId === 'geoguess') {
    return { freezeMs: GROUP_GEO_ROUND_FREEZE_MS, dustMs: GROUP_GEO_DUST_MS };
  }
  return { freezeMs: GROUP_ROUND_FREEZE_MS, dustMs: GROUP_DUST_MS };
}

/**
 * @param {Array<{ user_id: string, ms: number | null, false_start?: boolean }>} results
 * @returns {string | null}
 */
export function fastestUserIdFromResults(results) {
  let bestId = null;
  let bestMs = Infinity;
  for (const r of results || []) {
    if (r.false_start || r.ms == null || r.ms < 100 || r.ms > GROUP_REACTION_MS_MAX) continue;
    const ms = Number(r.ms);
    if (ms < bestMs) {
      bestMs = ms;
      bestId = String(r.user_id);
    }
  }
  return bestId;
}

/**
 * Kleinste Distanz in einer aufgelösten Geo-Gruppenrunde.
 * @param {Array<Record<string, unknown>>} results
 * @returns {string | null}
 */
export function bestGeoUserIdFromResults(results) {
  let bestId = null;
  let bestKm = Infinity;
  for (const r of results || []) {
    if (r.timeout === true || r.dist_km == null) continue;
    const km = Number(r.dist_km);
    if (!Number.isFinite(km) || km >= 1e8) continue;
    if (km < bestKm) {
      bestKm = km;
      bestId = String(r.user_id);
    }
  }
  return bestId;
}

/**
 * @param {Array<Record<string, unknown>>} players
 * @param {'points' | 'lms'} mode
 */
export function sortPlayersForTopBar(players, mode) {
  const list = (players || []).filter((p) => !p.left_at);
  if (mode === 'points') {
    return [...list].sort((a, b) => {
      const ds = (Number(b.score) || 0) - (Number(a.score) || 0);
      if (ds !== 0) return ds;
      return (Number(a.seat_order) || 0) - (Number(b.seat_order) || 0);
    });
  }
  return [...list].sort(
    (a, b) => (Number(a.seat_order) || 0) - (Number(b.seat_order) || 0),
  );
}

/**
 * @param {number} roundNo
 * @param {number} remaining
 */
export function formatLmsStatusPill(roundNo, remaining) {
  if (remaining <= 2) return `FINALE · ${remaining} ÜBRIG`;
  return `RUNDE ${roundNo} · ${remaining} ÜBRIG`;
}

/**
 * @param {number} roundNo
 * @param {number} totalRounds
 * @param {number} activeRoundNo
 */
export function buildPointsRoundSegments(roundNo, totalRounds = GROUP_POINTS_ROUNDS, activeRoundNo) {
  return Array.from({ length: totalRounds }, (_, i) => {
    const no = i + 1;
    if (no < roundNo) return { state: 'done' };
    if (no === activeRoundNo) return { state: 'active' };
    return { state: 'pending' };
  });
}

export function localGroupReactionFromTap(signalAtPerf, tapPerf) {
  if (signalAtPerf == null) return classifyGroupReaction(null);
  const ms = Math.round(tapPerf - signalAtPerf);
  return classifyGroupReaction(ms);
}

export function createGroupGameViewModel() {
  return {
    phase: /** @type {GroupPlayPhase} */ ('idle'),
    mode: /** @type {'points' | 'lms'} */ ('points'),
    roundNo: 1,
    totalRounds: GROUP_POINTS_ROUNDS,
    lmsStatusPill: '',
    pointsSegments: buildPointsRoundSegments(1, GROUP_POINTS_ROUNDS, 1),
    topPlayers: [],
    bottomPlayers: [],
    centerMode: 'wait',
    centerBallText: '',
    signalActive: false,
    countdownLabel: null,
    leaveSheetOpen: false,
    myUserId: '',
    canTap: false,
    showOwnBallResult: false,
  };
}

/** Kompakter Schlüssel für bedingtes Re-Rendering. */
export function buildGroupSpielRenderKey(view) {
  if (!view) return '';
  const seg = (view.pointsSegments || []).map((s) => s.state).join('');
  const top = (view.topPlayers || [])
    .map((p) => `${p.userId}:${p.score ?? 0}:${p.eliminatedX ? 1 : 0}`)
    .join('|');
  const bottom = (view.bottomPlayers || [])
    .map(
      (p) =>
        `${p.userId}:${p.label}:${p.hidden ? 1 : 0}:${p.crown ? 1 : 0}:${p.dust ?? ''}:${p.pointBadge ?? ''}`,
    )
    .join('|');
  return [
    view.phase,
    view.mode,
    view.roundNo,
    view.lmsStatusPill,
    seg,
    top,
    bottom,
    view.countdownLabel ?? '',
    view.centerMode,
    view.centerBallText ?? '',
    view.signalActive ? 1 : 0,
    view.leaveSheetOpen ? 1 : 0,
    view.canTap ? 1 : 0,
    view.showOwnBallResult ? 1 : 0,
    view.gameId ?? '',
  ].join('§');
}

/**
 * @param {Array<Record<string, unknown>>} players
 * @param {string[]} activeIds
 * @param {'points' | 'lms'} mode
 */
export function countLmsRemaining(players, activeIds, mode) {
  if (mode !== 'lms') return activeIds.length;
  const active = new Set(activeIds.map(String));
  return (players || []).filter(
    (p) => active.has(String(p.user_id)) && p.eliminated_round == null,
  ).length;
}

/** @param {number} signalAtPerf @param {number} nowPerf */
export function shouldScheduleRoundTimeout(roundStartedServerMs, nowServerMs, gameId = 'reaktion') {
  const ms = gameId === 'geoguess' ? GEO_GROUP_TIMEOUT_MS : GROUP_ROUND_TIMEOUT_MS;
  return nowServerMs - roundStartedServerMs >= ms;
}

/**
 * Nächste in rounds_history, für die noch kein Freeze lief (Server setzt resolved_at oft schon null).
 * @param {Array<{ round?: number }>} history
 * @param {number | null | undefined} lastFreezeRound
 */
export function findPendingFreezeHistoryEntry(history, lastFreezeRound) {
  const last = Number(lastFreezeRound) || 0;
  let best = null;
  for (const h of history || []) {
    const r = Number(h.round) || 0;
    if (r <= last) continue;
    if (!best || r < Number(best.round)) best = h;
  }
  return best;
}

export { computeServerOffsetMs, toServerMs, GROUP_ROUND_TIMEOUT_MS };