/**
 * Live-Duell: Rundenwertung und Elo-MMR. Spiegelt 1:1 die SQL-Funktionen
 * `_live_round_winner`, `_live_elo_delta` und `_live_finish`
 * (supabase/migrations/20261218120000_live_duel.sql).
 */

export const LIVE_DUEL_ROUNDS = 5;
/** Im 1v1-Live-Duell spielbare Spiele (Spalte `live_duels.game`). */
export const LIVE_GAMES = ['signal', 'geoguess'];

export function normalizeLiveGame(raw) {
  const g = String(raw ?? '').toLowerCase();
  return LIVE_GAMES.includes(g) ? g : 'signal';
}
/** Best-of-5: 3 Punkte zum Sieg (wie lokales Duell `winsNeeded`). */
export const LIVE_WINS_NEEDED = Math.floor(LIVE_DUEL_ROUNDS / 2) + 1;

export function liveWinsNeeded(rounds = LIVE_DUEL_ROUNDS) {
  return Math.floor(rounds / 2) + 1;
}

/**
 * Duell beendet nach letzter Runde oder sobald ein Spieler die Mehrheit hat.
 * @param {number} creatorScore
 * @param {number} opponentScore
 * @param {number} [maxRounds]
 */
export function liveDuelHasDecisiveScore(creatorScore, opponentScore, maxRounds = LIVE_DUEL_ROUNDS) {
  const needed = liveWinsNeeded(maxRounds);
  return creatorScore >= needed || opponentScore >= needed;
}
export const LIVE_MS_MIN = 100;
export const LIVE_MS_MAX = 3000;
export const LIVE_CODE_TTL_MS = 10 * 60 * 1000;
export const LIVE_DISCONNECT_GRACE_MS = 15 * 1000;
export const LIVE_ONLINE_WINDOW_MS = 45 * 1000;
export const MMR_START = 1000;
export const ELO_K = 32;

/** @typedef {'valid' | 'false_start' | 'timeout'} LiveOutcome */
/** @typedef {{ outcome: LiveOutcome, ms: number | null }} LiveSubmission */

/**
 * Ordnet eine lokal gemessene Reaktion einer Abgabe zu.
 * Tipp vor dem Signal oder schneller als 100 ms = Frühstart, keine Reaktion bis 3000 ms = Timeout.
 * @param {number | null} reactionMs Zeit seit Signal, negativ = vor dem Signal, null = kein Tipp
 * @returns {LiveSubmission}
 */
export function classifyLiveReaction(reactionMs) {
  if (reactionMs == null || !Number.isFinite(reactionMs)) return { outcome: 'timeout', ms: null };
  const ms = Math.round(reactionMs);
  if (ms < LIVE_MS_MIN) return { outcome: 'false_start', ms: null };
  if (ms > LIVE_MS_MAX) return { outcome: 'timeout', ms: null };
  return { outcome: 'valid', ms };
}

/** Gleiche Prüfung wie `submit_live_round`: valid nur mit ganzzahligen 100–3000 ms. */
export function isValidLiveSubmission(outcome, ms) {
  if (outcome === 'valid') {
    return Number.isInteger(ms) && ms >= LIVE_MS_MIN && ms <= LIVE_MS_MAX;
  }
  return outcome === 'false_start' || outcome === 'timeout';
}

/**
 * Rundensieger aus beiden Abgaben.
 * @param {LiveSubmission | null} creator
 * @param {LiveSubmission | null} opponent
 * @returns {'creator' | 'opponent' | 'none' | null} null, solange eine Abgabe fehlt
 */
export function resolveLiveRound(creator, opponent) {
  const c = creator?.outcome ?? null;
  const o = opponent?.outcome ?? null;
  if (c == null || o == null) return null;
  if (c === 'false_start' && o === 'false_start') return 'none';
  if (c === 'false_start') return 'opponent';
  if (o === 'false_start') return 'creator';
  if (c === 'timeout' && o === 'timeout') return 'none';
  if (c === 'timeout') return 'opponent';
  if (o === 'timeout') return 'creator';
  if (creator.ms === opponent.ms) return 'none';
  return creator.ms < opponent.ms ? 'creator' : 'opponent';
}

/** Erwartete Gewinnwahrscheinlichkeit E_A = 1 / (1 + 10^((R_B - R_A) / 400)). */
export function expectedScore(mmr, oppMmr) {
  return 1 / (1 + 10 ** ((oppMmr - mmr) / 400));
}

/**
 * Gerundetes Elo-Delta (ohne Boden).
 * @param {number} mmr eigene MMR
 * @param {number} oppMmr MMR des Gegners
 * @param {0 | 0.5 | 1} score 1 = Sieg, 0.5 = Unentschieden, 0 = Niederlage
 */
export function computeEloDelta(mmr, oppMmr, score) {
  return Math.round(ELO_K * (score - expectedScore(mmr, oppMmr)));
}

/** Neue MMR mit Boden 0. */
export function applyMmrDelta(mmr, delta) {
  return Math.max(0, mmr + delta);
}

/**
 * Abrechnung eines Duells wie `_live_finish`: gespeicherte Deltas sind die tatsächlichen
 * Änderungen nach dem Boden 0 (before + delta = after).
 * @param {number} creatorMmr
 * @param {number} opponentMmr
 * @param {'creator' | 'opponent' | null} winnerSide null = Unentschieden
 */
export function computeEloUpdate(creatorMmr, opponentMmr, winnerSide) {
  const creatorScore = winnerSide === 'creator' ? 1 : winnerSide === 'opponent' ? 0 : 0.5;
  const creatorAfter = applyMmrDelta(creatorMmr, computeEloDelta(creatorMmr, opponentMmr, creatorScore));
  const opponentAfter = applyMmrDelta(opponentMmr, computeEloDelta(opponentMmr, creatorMmr, 1 - creatorScore));
  return {
    creatorAfter,
    creatorDelta: creatorAfter - creatorMmr,
    opponentAfter,
    opponentDelta: opponentAfter - opponentMmr,
  };
}

/** Laufender Durchschnitt der gültigen Reaktionszeiten wie in `live_player_stats`. */
export function updateReactionAverage(avgMs, samples, newValidMs) {
  const n = newValidMs.length;
  if (n === 0) return { avgMs: avgMs ?? null, samples };
  const sum = newValidMs.reduce((a, b) => a + b, 0);
  return {
    avgMs: Math.round(((avgMs ?? 0) * samples + sum) / (samples + n)),
    samples: samples + n,
  };
}

/**
 * Stand und Sieger aus Rundensiegern.
 * @param {Array<'creator' | 'opponent' | 'none' | null>} winnerSides
 */
export function summarizeLiveDuel(winnerSides) {
  let creatorScore = 0;
  let opponentScore = 0;
  for (const side of winnerSides) {
    if (side === 'creator') creatorScore += 1;
    else if (side === 'opponent') opponentScore += 1;
  }
  let winnerSide = null;
  if (creatorScore > opponentScore) winnerSide = 'creator';
  else if (opponentScore > creatorScore) winnerSide = 'opponent';
  return { creatorScore, opponentScore, winnerSide };
}
