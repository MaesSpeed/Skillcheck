/**
 * Spielmodus-Menükarte „Tageschallenge“ (Variante C: Offen vs. Fertig).
 * @param {Record<string, unknown> | null | undefined} saved loadTageschallengeResult(...)
 */
export function tageschallengeMenuStatusText(saved) {
  if (!saved) return null;
  if (saved.aborted || saved.incomplete) return 'Erledigt';
  const total = Number(saved.total);
  if (Number.isFinite(total)) return `${Math.round(total)} Pkt.`;
  return 'Erledigt';
}

/**
 * @param {Record<string, unknown> | null | undefined} saved
 */
export function tageschallengeMenuCardHtml(saved) {
  const open = !saved;
  const mod = open ? 'mode-card--tageschallenge-open' : 'mode-card--tageschallenge-done';
  const statusText = open ? null : tageschallengeMenuStatusText(saved);
  const statusHtml = open
    ? `<span class="mode-card__tc-pill" data-testid="tc-menu-status"><span class="mode-card__tc-play" aria-hidden="true">▶</span> Offen</span>`
    : `<span class="mode-card__tc-pill mode-card__tc-pill--done" data-testid="tc-menu-status"><span class="mode-card__tc-check" aria-hidden="true">✓</span> ${statusText}</span>`;
  return `<button type="button" class="mode-card mode-card--active mode-card--tageschallenge ${mod}" id="card-tageschallenge" data-testid="card-tageschallenge">
          <span class="mode-card__label">Tageschallenge</span>
          ${statusHtml}
        </button>`;
}