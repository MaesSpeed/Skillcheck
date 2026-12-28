import { loadMixBest } from './mixStorage.js';

/**
 * Mix-Karte oben im Screen „Auswahl“ (Allgemein).
 * @param {number | null} [best] optional, sonst aus localStorage
 */
export function mixAuswahlCardHtml(best = loadMixBest()) {
  const bestLine =
    best != null && Number.isFinite(best)
      ? `<p class="mix-card__best" data-testid="mix-menu-best">Bestwert: ${Math.round(best)} Pkt.</p>`
      : '';
  return `
    <button type="button" class="mix-card" id="mix-open" data-testid="mix-menu-card" aria-label="Mix starten">
      <span class="mix-card__glow" aria-hidden="true"></span>
      <span class="mix-card__icon" aria-hidden="true">4×</span>
      <span class="mix-card__body">
        <span class="mix-card__title">Mix</span>
        <span class="mix-card__sub">Signal · Rechnen · Merken · Schätzen</span>
        ${bestLine}
      </span>
      <span class="mix-card__play" aria-hidden="true">▶</span>
    </button>`;
}