function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function fmtAvg(v) {
  if (v == null || !Number.isFinite(Number(v))) return '–';
  return `${Math.round(Number(v))}`;
}

export function renderRemoteDuellResult(view) {
  const opp = escapeHtml(view.opponentName || 'Gegner');
  const myName = escapeHtml(view.myName || 'Du');
  const myAvg = fmtAvg(view.myAvg);
  const oppAvg = fmtAvg(view.oppAvg);
  const loading = view.loading
    ? '<p class="remote-result-loading" data-testid="remote-result-loading">Lade Ergebnis …</p>'
    : '';
  const err = view.error
    ? `<p class="remote-result-error" data-testid="remote-result-error">${escapeHtml(view.error)}</p>`
    : '';
  let headline = 'Duell';
  if (!view.loading && !view.error && myAvg !== '–' && oppAvg !== '–') {
    const myN = Number(view.myAvg);
    const oppN = Number(view.oppAvg);
    if (myN < oppN) headline = 'Du hast gewonnen!';
    else if (myN > oppN) headline = 'Du hast verloren';
    else headline = 'Unentschieden';
  }

  return `
    <div class="screen remote-duell-result-screen slide-in" data-screen="remote-duell-ergebnis">
      <header class="nav-header">
        <button type="button" class="nav-back" id="remote-result-back" data-testid="remote-result-back">&lt; ONLINE-DUELL</button>
      </header>
      <h1 class="screen-title">${escapeHtml(headline)}</h1>
      <p class="remote-result-sub" data-testid="remote-result-sub">Signal · 5 Runden · Ø Reaktionszeit</p>
      ${loading}
      ${err}
      <div class="remote-result-cards" data-testid="remote-result-cards">
        <div class="progress-card remote-result-card remote-result-card--me">
          <div class="remote-run-card__row">
            <div class="remote-run-card__avatar" aria-hidden="true">${myName.charAt(0).toUpperCase()}</div>
            <div class="remote-run-card__text">
              <div class="remote-run-card__title">${myName}</div>
              <div class="remote-run-card__sub">Du</div>
            </div>
            <div class="remote-run-card__avg"><span class="remote-run-card__avg-label">Ø</span><span class="remote-run-card__avg-val">${myAvg}</span><span class="remote-run-card__avg-unit"> ms</span></div>
          </div>
        </div>
        <div class="progress-card remote-result-card">
          <div class="remote-run-card__row">
            <div class="remote-run-card__avatar remote-run-card__avatar--opp" aria-hidden="true">${opp.charAt(0).toUpperCase()}</div>
            <div class="remote-run-card__text">
              <div class="remote-run-card__title">${opp}</div>
              <div class="remote-run-card__sub">Gegner</div>
            </div>
            <div class="remote-run-card__avg"><span class="remote-run-card__avg-label">Ø</span><span class="remote-run-card__avg-val">${oppAvg}</span><span class="remote-run-card__avg-unit"> ms</span></div>
          </div>
        </div>
      </div>
    </div>`;
}