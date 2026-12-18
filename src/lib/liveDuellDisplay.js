import { REMOTE_DUEL_CODE_CHARS, normalizeRemoteCodeInput } from '../games/remoteDuellJoin.js';

/** Live-Duell-Codes nutzen dieselben Zeichen wie das Online-Duell. */
export function normalizeLiveCodeInput(raw) {
  return normalizeRemoteCodeInput(raw);
}

export { REMOTE_DUEL_CODE_CHARS };

/** @param {Array<{ is_online?: boolean, last_duel_at?: string | null }>} opponents */
export function sortLiveOpponents(opponents) {
  return [...(opponents || [])].sort((a, b) => {
    const ao = a.is_online ? 1 : 0;
    const bo = b.is_online ? 1 : 0;
    if (bo !== ao) return bo - ao;
    const ta = a.last_duel_at ? Date.parse(a.last_duel_at) : 0;
    const tb = b.last_duel_at ? Date.parse(b.last_duel_at) : 0;
    return tb - ta;
  });
}

/** @param {number | null | undefined} mmr */
export function formatLiveMmr(mmr) {
  if (mmr == null || mmr === '') return '1.000 MMR';
  const n = Number(mmr);
  const value = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 1000;
  return `${value.toLocaleString('de-DE')} MMR`;
}

/**
 * @param {number | null | undefined} avgMs
 * @param {number} [gamesPlayed]
 */
export function formatLiveAvgReaction(avgMs, gamesPlayed = 0) {
  const gp = Number(gamesPlayed) || 0;
  if (gp <= 0 || avgMs == null || !Number.isFinite(Number(avgMs))) return '—';
  return `Ø ${Math.round(Number(avgMs))} ms`;
}

/**
 * @param {string | null | undefined} expiresAtIso
 * @param {number} [nowMs]
 * @returns {string | null}
 */
export function liveCodeValidityLabel(expiresAtIso, nowMs = Date.now()) {
  if (!expiresAtIso) return null;
  const exp = Date.parse(expiresAtIso);
  if (!Number.isFinite(exp)) return null;
  const left = exp - nowMs;
  if (left <= 0) return 'Code abgelaufen';
  const min = Math.ceil(left / 60_000);
  if (min <= 1) return 'Noch unter 1 Minute gültig';
  return `Noch ${min} Min. gültig`;
}

export function liveDuelReadyForVersus(status) {
  return status === 'active' || status === 'versus';
}

export function liveDuelIsWaiting(status) {
  return status === 'open' || status === 'invited';
}

/** Draft C: Türkis / Lila (nicht Online-Duell-Blau). */
export const LIVE_VS_CREATOR_COLOR = '#2ed3c6';
export const LIVE_VS_OPPONENT_COLOR = '#a78bfa';

function playerInitial(name, fallback = '?') {
  const ch = String(name ?? '').trim().charAt(0).toUpperCase();
  return ch || fallback;
}

/**
 * Daten für den Versus-Screen (Variante C): Creator links (Türkis), Gegner rechts (Lila).
 * @param {{
 *   creator?: Record<string, unknown> | null,
 *   opponent?: Record<string, unknown> | null,
 *   mySide?: 'creator' | 'opponent',
 *   myNameFallback?: string,
 * }} params
 */
export function buildVersusDisplay(params = {}) {
  const creator = params.creator || {};
  const opponent = params.opponent || {};
  const mySide = params.mySide === 'opponent' ? 'opponent' : 'creator';
  const myName =
    mySide === 'creator'
      ? String(creator.name || params.myNameFallback || 'Spieler').trim()
      : String(opponent.name || params.myNameFallback || 'Spieler').trim();

  const creatorName = String(creator.name || (mySide === 'creator' ? myName : 'Gegner')).trim();
  const opponentName = String(opponent.name || (mySide === 'opponent' ? myName : 'Gegner')).trim();

  return {
    mySide,
    bestOfLabel: 'Best of 5',
    creator: {
      name: creatorName,
      initial: playerInitial(creatorName, 'D'),
      color: LIVE_VS_CREATOR_COLOR,
      mmrLabel: formatLiveMmr(creator.mmr),
      avgLabel: formatLiveAvgReaction(creator.avg_reaction_ms, creator.games_played),
    },
    opponent: {
      name: opponentName,
      initial: playerInitial(opponentName, 'G'),
      color: LIVE_VS_OPPONENT_COLOR,
      mmrLabel: formatLiveMmr(opponent.mmr),
      avgLabel: formatLiveAvgReaction(opponent.avg_reaction_ms, opponent.games_played),
    },
  };
}