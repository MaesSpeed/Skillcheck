/**
 * Anzeige „Top X % heute“: X = Anteil der Spieler, die mindestens so gut sind (Rang 1 ≈ Top 1 %).
 * @param {number} rank
 * @param {number} playerCount
 */
export function tageschallengeTopPercent(rank, playerCount) {
  const r = Number(rank);
  const n = Number(playerCount);
  if (!Number.isFinite(r) || !Number.isFinite(n) || n < 1 || r < 1) return null;
  if (n === 1) return null;
  return Math.max(1, Math.min(99, Math.round((100 * r) / n)));
}

/** @param {object | null | undefined} placement */
export function formatTageschallengePlacement(placement) {
  if (!placement || typeof placement !== 'object') return '';
  const rank = Number(placement.rank);
  const count = Number(placement.player_count);
  const top =
    placement.top_percent != null
      ? Number(placement.top_percent)
      : tageschallengeTopPercent(rank, count);
  if (Number.isFinite(top) && top >= 1 && top <= 99) return `Top ${top} % heute`;
  if (Number.isFinite(rank) && rank >= 1 && Number.isFinite(count) && count >= 1) {
    return `${rank}. bestes Ergebnis von ${count}`;
  }
  return '';
}