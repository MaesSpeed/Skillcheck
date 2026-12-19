/**
 * Gruppen-Live-Räume (3–6 Spieler): Punkte-Runde & Last Man Standing.
 * Spiegelt die Auswertung in supabase/migrations/*group_live_rooms*.sql.
 */

export const GROUP_MAX_PLAYERS = 6;
export const GROUP_MIN_PLAYERS = 2;
export const GROUP_POINTS_ROUNDS = 5;
export const GROUP_CODE_TTL_MS = 10 * 60 * 1000;
export const GROUP_SIGNAL_DELAY_MIN_MS = 1500;
export const GROUP_SIGNAL_DELAY_MAX_MS = 4200;
export const GROUP_ROUND_TIMEOUT_MS = 12_000;
export const GROUP_REACTION_MS_MIN = 100;
export const GROUP_REACTION_MS_MAX = 3000;
/** Sortierwert für Timeout-Abgaben (langsamer als jede gültige Zeit). */
export const GROUP_TIMEOUT_SORT_MS = 9999;

/** Feste Spielerfarben (color_index 0..5). */
export const GROUP_PLAYER_COLORS = [
  { index: 0, id: 'turkis', label: 'Türkis' },
  { index: 1, id: 'lila', label: 'Lila' },
  { index: 2, id: 'amber', label: 'Amber' },
  { index: 3, id: 'koralle', label: 'Koralle' },
  { index: 4, id: 'blau', label: 'Blau' },
  { index: 5, id: 'smaragd', label: 'Smaragd' },
];

/**
 * Deterministische Signalverzögerung 1500–4200 ms (wie SQL hashtext).
 * @param {string} roomId
 * @param {number} roundNumber
 */
export function computeSignalDelayMs(roomId, roundNumber) {
  const key = `${roomId}:${roundNumber}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const span = GROUP_SIGNAL_DELAY_MAX_MS - GROUP_SIGNAL_DELAY_MIN_MS + 1;
  return GROUP_SIGNAL_DELAY_MIN_MS + (Math.abs(hash) % span);
}

/**
 * @param {number | null} reactionMs
 * @returns {{ ms: number | null, falseStart: boolean, timedOut: boolean }}
 */
export function classifyGroupReaction(reactionMs) {
  if (reactionMs == null || !Number.isFinite(reactionMs)) {
    return { ms: GROUP_TIMEOUT_SORT_MS, falseStart: false, timedOut: true };
  }
  const ms = Math.round(reactionMs);
  if (ms < GROUP_REACTION_MS_MIN) {
    return { ms: null, falseStart: true, timedOut: false };
  }
  if (ms > GROUP_REACTION_MS_MAX) {
    return { ms: GROUP_TIMEOUT_SORT_MS, falseStart: false, timedOut: true };
  }
  return { ms, falseStart: false, timedOut: false };
}

/**
 * @typedef {{ userId: string, seatOrder: number, displayName?: string, colorIndex?: number }} GroupPlayerRef
 * @typedef {{ ms: number | null, falseStart: boolean }} GroupStoredSubmission
 * @typedef {GroupStoredSubmission & { userId: string, seatOrder: number }} RankedEntry
 */

/**
 * @param {Record<string, GroupStoredSubmission>} submissions
 * @param {string[]} activePlayerIds
 */
export function allActiveSubmitted(submissions, activePlayerIds) {
  return activePlayerIds.every((id) => {
    const s = submissions[id];
    return s != null && (s.falseStart || (s.ms != null && Number.isFinite(s.ms)));
  });
}

/**
 * Sortierung für Punkte-Modus: gültige Zeiten aufsteigend, Fehlstart am Ende.
 * @param {GroupPlayerRef[]} players
 * @param {Record<string, GroupStoredSubmission>} submissions
 * @returns {RankedEntry[]}
 */
export function sortSubmissionsForPoints(players, submissions) {
  const entries = players.map((p) => ({
    userId: p.userId,
    seatOrder: p.seatOrder,
    ...(submissions[p.userId] ?? { ms: GROUP_TIMEOUT_SORT_MS, falseStart: false }),
  }));
  const valid = entries.filter((e) => !e.falseStart);
  const falseStarts = entries.filter((e) => e.falseStart);
  valid.sort((a, b) => {
    const d = (a.ms ?? GROUP_TIMEOUT_SORT_MS) - (b.ms ?? GROUP_TIMEOUT_SORT_MS);
    if (d !== 0) return d;
    return a.seatOrder - b.seatOrder;
  });
  falseStarts.sort((a, b) => a.seatOrder - b.seatOrder);
  return [...valid, ...falseStarts];
}

/**
 * Dense-Ränge mit Gleichstand; Punkte = max(0, N - Rang).
 * @param {GroupPlayerRef[]} activePlayers
 * @param {Record<string, GroupStoredSubmission>} submissions
 */
export function awardPointsForRound(activePlayers, submissions) {
  const n = activePlayers.length;
  const sorted = sortSubmissionsForPoints(activePlayers, submissions);
  /** @type {Array<{ user_id: string, ms: number | null, false_start: boolean, points_awarded: number, rank: number, eliminated: boolean }>} */
  const results = [];
  let i = 0;
  let nextRank = 1;
  while (i < sorted.length) {
    if (sorted[i].falseStart) {
      while (i < sorted.length && sorted[i].falseStart) {
        const f = sorted[i];
        results.push({
          user_id: f.userId,
          ms: f.ms,
          false_start: true,
          points_awarded: 0,
          rank: n,
          eliminated: false,
        });
        i++;
      }
      continue;
    }
    const start = i;
    const msKey = sorted[i].ms;
    while (i < sorted.length && !sorted[i].falseStart && sorted[i].ms === msKey) {
      i++;
    }
    const points = Math.max(0, n - nextRank);
    for (let j = start; j < i; j++) {
      const v = sorted[j];
      results.push({
        user_id: v.userId,
        ms: v.ms,
        false_start: false,
        points_awarded: points,
        rank: nextRank,
        eliminated: false,
      });
    }
    nextRank = i + 1;
  }
  return results;
}

/**
 * Genau ein Ausgeschiedener pro LMS-Runde.
 * @param {GroupPlayerRef[]} activePlayers
 * @param {Record<string, GroupStoredSubmission>} submissions
 */
export function pickLmsEliminee(activePlayers, submissions) {
  const entries = activePlayers.map((p) => ({
    userId: p.userId,
    seatOrder: p.seatOrder,
    ...(submissions[p.userId] ?? { ms: GROUP_TIMEOUT_SORT_MS, falseStart: false }),
  }));
  const falseStarts = entries.filter((e) => e.falseStart);
  if (falseStarts.length > 0) {
    falseStarts.sort((a, b) => b.seatOrder - a.seatOrder);
    return falseStarts[0].userId;
  }
  entries.sort((a, b) => {
    const d = (b.ms ?? GROUP_TIMEOUT_SORT_MS) - (a.ms ?? GROUP_TIMEOUT_SORT_MS);
    if (d !== 0) return d;
    return b.seatOrder - a.seatOrder;
  });
  return entries[0].userId;
}

/**
 * @param {GroupPlayerRef[]} activePlayers
 * @param {Record<string, GroupStoredSubmission>} submissions
 * @param {'points' | 'lms'} mode
 * @param {number} roundNumber
 */
export function resolveGroupRound(activePlayers, submissions, mode, roundNumber) {
  if (mode === 'points') {
    const results = awardPointsForRound(activePlayers, submissions);
    return {
      round: roundNumber,
      results,
      winner_id: null,
      eliminated_id: null,
    };
  }
  const eliminatedId = pickLmsEliminee(activePlayers, submissions);
  const results = activePlayers.map((p) => {
    const sub = submissions[p.userId] ?? { ms: GROUP_TIMEOUT_SORT_MS, falseStart: false };
    return {
      user_id: p.userId,
      ms: sub.ms,
      false_start: sub.falseStart,
      points_awarded: 0,
      eliminated: p.userId === eliminatedId,
    };
  });
  const survivors = activePlayers.filter((p) => p.userId !== eliminatedId);
  return {
    round: roundNumber,
    results,
    winner_id: survivors.length === 1 ? survivors[0].userId : null,
    eliminated_id: eliminatedId,
  };
}

/**
 * @typedef {{ user_id: string, score?: number, seat_order?: number, color_index?: number, display_name?: string, eliminated_round?: number | null }} StandingsPlayer
 * @typedef {{ round: number, results: Array<{ user_id: string, ms: number | null, false_start: boolean }> }} HistoryRound
 */

/**
 * @param {StandingsPlayer[]} players
 * @param {HistoryRound[]} roundsHistory
 */
export function computeReactionStats(players, roundsHistory) {
  /** @type {Record<string, { sum: number, count: number, best: number | null }>} */
  const acc = {};
  for (const p of players) {
    acc[p.user_id] = { sum: 0, count: 0, best: null };
  }
  for (const round of roundsHistory) {
    for (const r of round.results) {
      if (r.false_start || r.ms == null || r.ms > GROUP_REACTION_MS_MAX) continue;
      const a = acc[r.user_id];
      if (!a) continue;
      a.sum += r.ms;
      a.count += 1;
      a.best = a.best == null ? r.ms : Math.min(a.best, r.ms);
    }
  }
  /** @type {Record<string, { avgMs: number | null, bestMs: number | null }>} */
  const out = {};
  for (const [id, a] of Object.entries(acc)) {
    out[id] = {
      avgMs: a.count === 0 ? null : Math.round(a.sum / a.count),
      bestMs: a.best,
    };
  }
  return out;
}

/**
 * Sieger im Punkte-Modus: höchste Punktzahl, Tie-Break schnellster Schnitt.
 * @param {StandingsPlayer[]} players
 * @param {HistoryRound[]} roundsHistory
 */
export function pickPointsModeWinner(players, roundsHistory) {
  const stats = computeReactionStats(players, roundsHistory);
  const ranked = [...players].sort((a, b) => {
    const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    const avgA = stats[a.user_id]?.avgMs ?? Number.POSITIVE_INFINITY;
    const avgB = stats[b.user_id]?.avgMs ?? Number.POSITIVE_INFINITY;
    if (avgA !== avgB) return avgA - avgB;
    return (a.seat_order ?? 0) - (b.seat_order ?? 0);
  });
  return ranked[0]?.user_id ?? null;
}

/**
 * Podium / Rangliste für Endscreen.
 * @param {StandingsPlayer[]} players
 * @param {HistoryRound[]} roundsHistory
 * @param {'points' | 'lms'} mode
 */
export function sortPodium(players, roundsHistory, mode) {
  const stats = computeReactionStats(players, roundsHistory);
  if (mode === 'points') {
    return [...players]
      .sort((a, b) => {
        const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
        if (scoreDiff !== 0) return scoreDiff;
        const avgA = stats[a.user_id]?.avgMs ?? Number.POSITIVE_INFINITY;
        const avgB = stats[b.user_id]?.avgMs ?? Number.POSITIVE_INFINITY;
        if (avgA !== avgB) return avgA - avgB;
        return (a.seat_order ?? 0) - (b.seat_order ?? 0);
      })
      .map((p, idx) => ({
        ...p,
        place: idx + 1,
        avgMs: stats[p.user_id]?.avgMs ?? null,
        bestMs: stats[p.user_id]?.bestMs ?? null,
      }));
  }
  const maxRound = Math.max(
    0,
    ...players.map((p) => p.eliminated_round ?? (roundsHistory.length ? roundsHistory.length + 1 : 0)),
  );
  return [...players]
    .sort((a, b) => {
      const erA = a.eliminated_round == null ? maxRound + 1 : a.eliminated_round;
      const erB = b.eliminated_round == null ? maxRound + 1 : b.eliminated_round;
      if (erA !== erB) return erB - erA;
      return (a.seat_order ?? 0) - (b.seat_order ?? 0);
    })
    .map((p, idx) => ({
      ...p,
      place: idx + 1,
      avgMs: stats[p.user_id]?.avgMs ?? null,
      bestMs: stats[p.user_id]?.bestMs ?? null,
    }));
}

/**
 * LMS-Simulation bis Sieger (für Tests).
 * @param {GroupPlayerRef[]} initialPlayers
 * @param {Array<Record<string, GroupStoredSubmission>>} roundSubmissionsList
 */
export function simulateLmsBracket(initialPlayers, roundSubmissionsList) {
  let active = [...initialPlayers];
  const history = [];
  let winnerId = null;
  for (let i = 0; i < roundSubmissionsList.length && active.length > 1; i++) {
    const submissions = roundSubmissionsList[i];
    const resolved = resolveGroupRound(active, submissions, 'lms', i + 1);
    history.push(resolved);
    if (resolved.winner_id) {
      winnerId = resolved.winner_id;
      break;
    }
    active = active.filter((p) => p.userId !== resolved.eliminated_id);
  }
  if (!winnerId && active.length === 1) winnerId = active[0].userId;
  return { winnerId, history, remaining: active };
}