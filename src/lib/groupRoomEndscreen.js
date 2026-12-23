import {
  GROUP_POINTS_ROUNDS,
  computeReactionStats,
  sortPodium,
} from './groupRoomRules.js';
import { groupPlayerColorHex, sortGroupPlayers } from './groupRoomDisplay.js';
import { formatEndscreenStatMs } from './liveDuellEndscreen.js';
import { geoGroupDistanceStats, geoGroupResultLabel } from '../games/geoGroup.js';
import { formatDistanceKm } from '../games/geoMath.js';

/**
 * @param {number | null | undefined} roundNo
 * @param {'points' | 'lms'} mode
 * @param {number | null | undefined} eliminatedRound
 * @param {boolean} isWinner
 */
export function formatLmsEliminationLine(roundNo, mode, eliminatedRound, isWinner) {
  if (mode !== 'lms') return '';
  if (isWinner) return 'Sieger';
  if (eliminatedRound == null) return '';
  const maxRound = roundNo ?? eliminatedRound;
  if (eliminatedRound >= maxRound && maxRound > 1) return 'Raus im Finale';
  return `Raus in Runde ${eliminatedRound}`;
}

/**
 * @param {Record<string, unknown> | null | undefined} stateJson
 * @param {string} myUserId
 * @param {{ selectedRoundNo?: number | null }} [opts]
 */
export function buildGroupEndscreenView(stateJson, myUserId, opts = {}) {
  if (!stateJson?.room) return null;
  const room = stateJson.room;
  const mode = room.mode === 'lms' ? 'lms' : 'points';
  const players = sortGroupPlayers(
    /** @type {Array<Record<string, unknown>>} */ (stateJson.players || []),
  ).filter((p) => !p.left_at);
  const history = /** @type {Array<Record<string, unknown>>} */ (room.rounds_history || []);
  const isGeo = room.game_id === 'geoguess';
  const geoStats = isGeo ? geoGroupDistanceStats(players, history) : null;
  const stats = isGeo ? {} : computeReactionStats(players, history);
  const podium = sortPodium(players, history, mode);
  const winnerId = room.winner_id != null ? String(room.winner_id) : null;
  const winner = podium.find((p) => String(p.user_id) === winnerId) ?? podium[0] ?? null;

  const myStats = isGeo
    ? geoStats?.[myUserId] ?? { best: null, average: null }
    : stats[myUserId] ?? { avgMs: null, bestMs: null };
  const roundCount =
    mode === 'points' ? Number(room.total_rounds) || GROUP_POINTS_ROUNDS : history.length;

  const bubbles = Array.from({ length: Math.max(1, roundCount) }, (_, i) => {
    const no = i + 1;
    const entry = history.find((h) => Number(h.round) === no);
    return { no, resolved: Boolean(entry) };
  });

  const selectedRoundNo = opts.selectedRoundNo ?? null;
  const selectedRound =
    selectedRoundNo != null
      ? buildGroupRoundDetail(selectedRoundNo, history, players, mode, room.game_id)
      : null;

  const title =
    mode === 'lms'
      ? winner
        ? `Last Man Standing!`
        : 'Last Man Standing!'
      : winner
        ? `${String(winner.display_name || 'Sieger').trim()} gewinnt`
        : 'Punkte-Runde';

  const lmsSubtitle =
    mode === 'lms' && winner
      ? String(winner.display_name || 'Sieger').trim()
      : null;

  return {
    mode,
    title,
    lmsSubtitle,
    winnerId,
    myUserId,
    podium,
    players,
    history,
    stats: {
      fastest: isGeo
        ? myStats.best != null
          ? formatDistanceKm(myStats.best)
          : '– km'
        : formatEndscreenStatMs(myStats.bestMs),
      average: isGeo
        ? myStats.average != null
          ? formatDistanceKm(myStats.average)
          : '– km'
        : formatEndscreenStatMs(myStats.avgMs),
    },
    isGeo,
    bubbles,
    selectedRoundNo,
    selectedRound,
    roomId: room.id != null ? String(room.id) : null,
  };
}

/**
 * @param {Array<{ msLabel: string, msVal: number | null, pointsAwarded: number | null }>} rows
 * @param {'points' | 'lms'} mode
 */
export function sortGroupRoundDetailRows(rows, mode) {
  const tailRank = (r) => {
    if (r.msLabel === 'zu früh') return 1_000_000;
    if (r.msLabel === '– ms') return 1_000_001;
    return r.msVal != null ? r.msVal : 1_000_002;
  };
  return [...rows].sort((a, b) => {
    if (mode === 'points') {
      const pa = a.pointsAwarded ?? -1;
      const pb = b.pointsAwarded ?? -1;
      if (pa !== pb) return pb - pa;
    }
    return tailRank(a) - tailRank(b);
  });
}

export function toggleGroupEndscreenRound(selectedRoundNo, tappedNo) {
  if (tappedNo == null || !Number.isFinite(Number(tappedNo))) return null;
  const no = Number(tappedNo);
  if (selectedRoundNo === no) return null;
  return no;
}

/**
 * @param {number} roundNo
 * @param {Array<Record<string, unknown>>} history
 * @param {Array<Record<string, unknown>>} players
 * @param {'points' | 'lms'} mode
 */
export function buildGroupRoundDetail(roundNo, history, players, mode, gameId = 'reaktion') {
  const entry = history.find((h) => Number(h.round) === roundNo);
  if (!entry) return null;
  const byId = new Map(players.map((p) => [String(p.user_id), p]));
  const results = /** @type {Array<Record<string, unknown>>} */ (entry.results || []);
  const rows = sortGroupRoundDetailRows(
    results.map((r) => {
      const uid = String(r.user_id);
      const p = byId.get(uid);
      const name = String(p?.display_name || 'Spieler').trim() || 'Spieler';
      const falseStart = r.false_start === true;
      let msVal =
        !falseStart && r.ms != null && Number(r.ms) < 9999 ? Math.round(Number(r.ms)) : null;
      let msLabel =
        falseStart ? 'zu früh' : msVal != null ? `${msVal} ms` : '– ms';
      if (gameId === 'geoguess') {
        msVal =
          r.dist_km != null && r.timeout !== true ? Math.round(Number(r.dist_km) * 10) / 10 : null;
        msLabel =
          r.timeout === true || r.dist_km == null ? 'Kein Tipp' : geoGroupResultLabel(msVal);
      }
      const pointsAwarded =
        mode === 'points' && r.points_awarded != null ? Number(r.points_awarded) : null;
      const pts = pointsAwarded != null ? `+${pointsAwarded}` : null;
      const elim = mode === 'lms' && r.eliminated === true;
      return { uid, name, msLabel, pts, elim, msVal, pointsAwarded };
    }),
    mode,
  );

  const elimName =
    mode === 'lms' && entry.eliminated_id
      ? String(byId.get(String(entry.eliminated_id))?.display_name || 'Spieler')
      : null;

  return {
    roundNo,
    rows,
    elimName,
    mode,
  };
}

/** @param {Array<Record<string, unknown>>} podium */
export function splitPodiumLayout(podium) {
  const p1 = podium.find((p) => p.place === 1) ?? null;
  const p2 = podium.find((p) => p.place === 2) ?? null;
  const p3 = podium.find((p) => p.place === 3) ?? null;
  const rest = podium.filter((p) => (p.place ?? 99) > 3);
  return { p1, p2, p3, rest };
}

export function playerInitial(name) {
  const n = String(name || 'S').trim();
  return (n.charAt(0) || 'S').toUpperCase();
}

export { groupPlayerColorHex };