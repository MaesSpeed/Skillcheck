import { formatLiveResultLabel } from './liveDuellGame.js';
import { MMR_START } from './liveDuellRules.js';
import {
  GEO_DUEL_GAME,
  geoDuelDistanceStats,
  geoDuelResultLabel,
  geoDuelSide,
} from '../games/geoDuel.js';
import { formatDistanceKm } from '../games/geoMath.js';
import {
  LIVE_VS_CREATOR_COLOR,
  LIVE_VS_OPPONENT_COLOR,
  buildVersusDisplay,
} from './liveDuellDisplay.js';

/** @typedef {'win' | 'lose' | 'draw'} LiveEndscreenOutcome */
/** @typedef {'creator' | 'opponent' | 'tie' | 'pending'} LiveBubbleTone */

/**
 * @param {number | null | undefined} delta
 * @returns {{ text: string, tone: 'pos' | 'neg' | 'neutral' }}
 */
export function formatLiveMmrDelta(delta) {
  const n = Number(delta);
  if (!Number.isFinite(n) || n === 0) return { text: '+0', tone: 'neutral' };
  if (n > 0) return { text: `+${n}`, tone: 'pos' };
  return { text: `−${Math.abs(n)}`, tone: 'neg' };
}

/**
 * @param {number | null | undefined} before
 * @param {number | null | undefined} delta
 */
export function formatLiveMmrAfterLine(before, delta) {
  const b = Number.isFinite(Number(before)) ? Number(before) : MMR_START;
  const d = Number.isFinite(Number(delta)) ? Number(delta) : 0;
  const after = Math.max(0, b + d);
  const deltaFmt = formatLiveMmrDelta(d);
  return {
    mmrText: after.toLocaleString('de-DE'),
    deltaText: deltaFmt.text,
    deltaTone: deltaFmt.tone,
  };
}

/**
 * @param {'valid' | 'false_start' | 'timeout' | null | undefined} outcome
 * @param {number | null | undefined} ms
 */
export function formatEndscreenReaction(outcome, ms) {
  if (outcome === 'false_start') return 'zu früh';
  if (outcome === 'timeout') return 'Zeit abgelaufen';
  if (outcome === 'valid' && ms != null && Number.isFinite(Number(ms))) return `${Math.round(Number(ms))} ms`;
  return '—';
}

/** @param {number | null | undefined} ms */
export function formatEndscreenStatMs(ms) {
  if (ms == null || !Number.isFinite(Number(ms))) return '—';
  return `${Math.round(Number(ms))} ms`;
}

/**
 * @param {Array<Record<string, unknown>>} rounds
 * @param {'creator' | 'opponent'} side
 */
export function collectValidReactionMs(rounds, side) {
  const prefix = side === 'creator' ? 'creator' : 'opponent';
  const out = [];
  for (const r of rounds || []) {
    if (!r?.resolved_at) continue;
    if (r[`${prefix}_outcome`] !== 'valid') continue;
    const ms = Number(r[`${prefix}_ms`]);
    if (Number.isFinite(ms)) out.push(ms);
  }
  return out;
}

/**
 * @param {Array<Record<string, unknown>>} rounds
 */
export function computeLiveDuelReactionStats(rounds) {
  const cMs = collectValidReactionMs(rounds, 'creator');
  const oMs = collectValidReactionMs(rounds, 'opponent');
  const fastest = (list) => (list.length ? Math.min(...list) : null);
  const average = (list) =>
    list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null;
  return {
    creatorFastest: fastest(cMs),
    opponentFastest: fastest(oMs),
    creatorAverage: average(cMs),
    opponentAverage: average(oMs),
  };
}

/**
 * @param {'creator' | 'opponent' | 'none' | null | undefined} winnerSide
 * @param {boolean} resolved
 * @returns {LiveBubbleTone}
 */
export function liveEndscreenBubbleTone(winnerSide, resolved) {
  if (!resolved) return 'pending';
  if (winnerSide === 'creator') return 'creator';
  if (winnerSide === 'opponent') return 'opponent';
  return 'tie';
}

/**
 * @param {Record<string, unknown>} round
 * @param {string} creatorName
 * @param {string} opponentName
 */
export function buildLiveRoundDetail(round, creatorName, opponentName, game = 'signal') {
  if (game === GEO_DUEL_GAME) return buildGeoRoundDetail(round, creatorName, opponentName);
  const no = Number(round?.round_no) || 0;
  const winner = round?.winner_side;
  const creatorLabel = formatEndscreenReaction(round?.creator_outcome, round?.creator_ms);
  const opponentLabel = formatEndscreenReaction(round?.opponent_outcome, round?.opponent_ms);
  let pointLabel = null;
  let pointTone = 'neutral';
  if (winner === 'creator') {
    pointLabel = `Punkt ${creatorName}`;
    pointTone = 'creator';
  } else if (winner === 'opponent') {
    pointLabel = `Punkt ${opponentName}`;
    pointTone = 'opponent';
  } else if (round?.resolved_at) {
    pointLabel = 'Kein Punkt';
    pointTone = 'neutral';
  }

  let deltaLabel = null;
  if (
    round?.creator_outcome === 'valid' &&
    round?.opponent_outcome === 'valid' &&
    round?.creator_ms != null &&
    round?.opponent_ms != null
  ) {
    const d = Number(round.opponent_ms) - Number(round.creator_ms);
    if (d !== 0) {
      const sign = d > 0 ? '+' : '−';
      deltaLabel = `${sign}${Math.abs(Math.round(d))} ms`;
    }
  }

  return {
    roundNo: no,
    creatorName,
    opponentName,
    creatorLabel,
    opponentLabel,
    creatorWin: winner === 'creator',
    opponentWin: winner === 'opponent',
    pointLabel,
    pointTone,
    deltaLabel,
  };
}

function buildGeoRoundDetail(round, creatorName, opponentName) {
  const c = geoDuelSide(round, 'creator');
  const o = geoDuelSide(round, 'opponent');
  const winner = round?.winner_side;
  const point =
    winner === 'creator' || winner === 'opponent'
      ? { pointLabel: `Punkt ${winner === 'creator' ? creatorName : opponentName}`, pointTone: winner }
      : { pointLabel: round?.resolved_at ? 'Kein Punkt' : null, pointTone: 'neutral' };
  const d = c.distKm != null && o.distKm != null ? o.distKm - c.distKm : 0;
  return {
    roundNo: Number(round?.round_no) || 0,
    creatorName,
    opponentName,
    creatorLabel: geoDuelResultLabel(c.distKm),
    opponentLabel: geoDuelResultLabel(o.distKm),
    creatorWin: winner === 'creator',
    opponentWin: winner === 'opponent',
    ...point,
    deltaLabel: Math.round(d) !== 0 ? `${d > 0 ? '+' : '−'}${formatDistanceKm(Math.abs(d))}` : null,
  };
}

function formatStatKm(km) {
  return km == null ? '—' : formatDistanceKm(km);
}

/**
 * @param {{
 *   finishReason?: string | null,
 *   winnerId?: string | null,
 *   myPlayerId?: string | null,
 * }} params
 */
export function liveEndscreenSubtitle({ finishReason, winnerId, myPlayerId }) {
  const reason = finishReason || 'completed';
  if (reason === 'completed') return null;
  const iWon = Boolean(winnerId && myPlayerId && winnerId === myPlayerId);
  const iLost = Boolean(winnerId && myPlayerId && winnerId !== myPlayerId);
  if (reason === 'forfeit') {
    if (iLost) return 'Aufgegeben';
    if (iWon) return 'Gegner hat aufgegeben';
    return 'Aufgegeben';
  }
  if (reason === 'disconnect') {
    if (iWon) return 'Gegner getrennt';
    if (iLost) return 'Getrennt';
    return 'Gegner getrennt';
  }
  return null;
}

/**
 * @param {'creator' | 'opponent'} mySide
 * @param {number} creatorScore
 * @param {number} opponentScore
 * @param {string | null | undefined} winnerId
 * @param {string | null | undefined} myPlayerId
 * @returns {{ title: string, outcome: LiveEndscreenOutcome }}
 */
export function liveEndscreenHeadline(mySide, creatorScore, opponentScore, winnerId, myPlayerId) {
  let outcome /** @type {LiveEndscreenOutcome} */;
  if (winnerId && myPlayerId) {
    outcome = winnerId === myPlayerId ? 'win' : 'lose';
  } else if (creatorScore === opponentScore) {
    outcome = 'draw';
  } else {
    const iCreator = mySide === 'creator';
    const myScore = iCreator ? creatorScore : opponentScore;
    const oppScore = iCreator ? opponentScore : creatorScore;
    outcome = myScore > oppScore ? 'win' : myScore < oppScore ? 'lose' : 'draw';
  }
  const title = outcome === 'win' ? 'Sieg!' : outcome === 'lose' ? 'Niederlage!' : 'Unentschieden';
  return { title, outcome };
}

/**
 * @param {Record<string, unknown> | null | undefined} stateJson
 * @param {string} [myNameFallback]
 * @param {{ selectedRoundNo?: number | null }} [opts]
 */
export function buildLiveEndscreenView(stateJson, myNameFallback = 'Spieler', opts = {}) {
  const duel = stateJson?.duel || {};
  const mySide = stateJson?.my_side === 'opponent' ? 'opponent' : 'creator';
  const versus = buildVersusDisplay({
    creator: stateJson?.creator,
    opponent: stateJson?.opponent,
    mySide,
    myNameFallback,
  });
  const creatorScore = Number(duel.creator_score) || 0;
  const opponentScore = Number(duel.opponent_score) || 0;
  const myPlayerId =
    mySide === 'creator' ? stateJson?.creator?.id : stateJson?.opponent?.id;

  const { title, outcome } = liveEndscreenHeadline(
    mySide,
    creatorScore,
    opponentScore,
    duel.winner_id,
    myPlayerId
  );
  const subtitle = liveEndscreenSubtitle({
    finishReason: duel.finish_reason,
    winnerId: duel.winner_id,
    myPlayerId,
  });

  const rounds = /** @type {Array<Record<string, unknown>>} */ (stateJson?.rounds || []);
  const playedRounds = rounds
    .filter((r) => r?.resolved_at)
    .sort((a, b) => Number(a.round_no) - Number(b.round_no));
  const game = duel.game === GEO_DUEL_GAME ? GEO_DUEL_GAME : 'signal';
  const stats = computeLiveDuelReactionStats(playedRounds);
  const geoStats = game === GEO_DUEL_GAME ? geoDuelDistanceStats(playedRounds) : null;

  const byNo = new Map(rounds.map((r) => [Number(r.round_no), r]));
  const bubbles = playedRounds.map((row) => ({
    no: Number(row.round_no) || 0,
    tone: liveEndscreenBubbleTone(row?.winner_side, true),
  }));

  const selectedRoundNo = opts.selectedRoundNo ?? null;
  const selectedRound =
    selectedRoundNo != null && byNo.has(selectedRoundNo)
      ? buildLiveRoundDetail(byNo.get(selectedRoundNo), versus.creator.name, versus.opponent.name, game)
      : null;

  return {
    mySide,
    outcome,
    title,
    subtitle,
    creator: {
      ...versus.creator,
      score: creatorScore,
      mmr: formatLiveMmrAfterLine(duel.creator_mmr_before, duel.creator_mmr_delta),
      color: LIVE_VS_CREATOR_COLOR,
    },
    opponent: {
      ...versus.opponent,
      score: opponentScore,
      mmr: formatLiveMmrAfterLine(duel.opponent_mmr_before, duel.opponent_mmr_delta),
      color: LIVE_VS_OPPONENT_COLOR,
    },
    game,
    stats: geoStats
      ? {
          fastestLabel: 'Bester Tipp',
          fastest: { creator: formatStatKm(geoStats.creator.best), opponent: formatStatKm(geoStats.opponent.best) },
          average: { creator: formatStatKm(geoStats.creator.average), opponent: formatStatKm(geoStats.opponent.average) },
        }
      : {
          fastestLabel: 'Schnellste Zeit',
          fastest: {
            creator: formatEndscreenStatMs(stats.creatorFastest),
            opponent: formatEndscreenStatMs(stats.opponentFastest),
          },
          average: {
            creator: formatEndscreenStatMs(stats.creatorAverage),
            opponent: formatEndscreenStatMs(stats.opponentAverage),
          },
        },
    bubbles,
    selectedRoundNo,
    selectedRound,
    finishedDuelId: duel.id ?? null,
    opponentName:
      mySide === 'creator' ? versus.opponent.name : versus.creator.name,
  };
}

/** Toggle round selection: same bubble closes, different switches. */
export function toggleLiveEndscreenRound(selectedRoundNo, tappedNo) {
  if (tappedNo == null || !Number.isFinite(Number(tappedNo))) return null;
  const no = Number(tappedNo);
  if (selectedRoundNo === no) return null;
  return no;
}

export { formatLiveResultLabel };