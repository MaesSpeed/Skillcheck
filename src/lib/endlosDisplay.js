/** UI-Metadaten für Endlos-Endergebnisse (Simon Says, Rechenketten, …). */
export const ENDLESS_GAME_META = {
  simon: {
    accent: '#8bf3ff',
    streakLabel: 'Folgen am Stück',
    scoreUnit: 'Folgen',
  },
  rechenketten: {
    accent: '#c7a6ff',
    streakLabel: 'Schritte am Stück',
    scoreUnit: 'Schritte',
  },
};

export function endlessMeta(gameId) {
  return ENDLESS_GAME_META[gameId] ?? {
    accent: '#8bf3ff',
    streakLabel: 'am Stück',
    scoreUnit: '',
  };
}

/** Datum wie im Draft: „Heute“ oder „12.12.“ */
export function formatEndlessRunWhen(at, now = Date.now()) {
  const d = new Date(at);
  const n = new Date(now);
  if (
    d.getDate() === n.getDate() &&
    d.getMonth() === n.getMonth() &&
    d.getFullYear() === n.getFullYear()
  ) {
    return 'Heute';
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.`;
}

function renderPlacementBadge(result) {
  if (result.isNewBest) {
    return `<p class="endlos-result-badge">Neuer Highscore</p>`;
  }
  if (result.rank === 2) {
    return `<p class="endlos-result-badge endlos-result-badge--rank">Platz&nbsp;2</p>`;
  }
  if (result.rank === 3) {
    return `<p class="endlos-result-badge endlos-result-badge--rank">Platz&nbsp;3</p>`;
  }
  if (result.rank == null && (result.highscore ?? 0) > 0) {
    return `<p class="endlos-result-note">Highscore: ${result.highscore}</p>`;
  }
  return '';
}

function renderTop3Row(rank, entry, meta, runAt) {
  const isCurrent = entry && runAt != null && entry.at === runAt;
  const rowClass = isCurrent ? ' endlos-top3-row--current' : '';
  if (!entry) {
    return `
      <li class="endlos-top3-row${rowClass}">
        <span class="endlos-top3-rank">${rank}</span>
        <span class="endlos-top3-score">—</span>
        <span class="endlos-top3-when" aria-hidden="true"></span>
      </li>`;
  }
  const unit = meta.scoreUnit ? ` ${meta.scoreUnit}` : '';
  const when = formatEndlessRunWhen(entry.at);
  return `
    <li class="endlos-top3-row${rowClass}">
      <span class="endlos-top3-rank">${rank}</span>
      <span class="endlos-top3-score"><b>${entry.score}</b>${unit}</span>
      <span class="endlos-top3-when">${when}</span>
    </li>`;
}

/**
 * @param {object} result — state.result nach Endlos-Lauf
 * @param {Array<{score:number,at:number}>} runs — Top-3 aus highscores
 */
export function renderEndlessResultScreen(result, runs, gameTitle) {
  const meta = endlessMeta(result.gameId);
  const slots = [];
  for (let i = 0; i < 3; i++) {
    slots.push(renderTop3Row(i + 1, runs[i], meta, result.runAt));
  }
  const badge = renderPlacementBadge(result);
  const title = gameTitle ?? result.gameId;

  return `
    <div
      class="screen result-screen result-screen--endlos"
      data-screen="ergebnis"
      data-endlos-game="${result.gameId}"
      style="--endlos-accent:${meta.accent}"
    >
      <p class="result-label">ENDLOS · ${title.toUpperCase()}</p>
      <p class="result-big endlos-result-score">${result.score}</p>
      <p class="result-sub endlos-result-streak">${meta.streakLabel}</p>
      ${badge}
      <section class="endlos-top3-card" aria-labelledby="endlos-top3-heading">
        <h2 class="endlos-top3-card__title" id="endlos-top3-heading">Deine besten Läufe</h2>
        <ol class="endlos-top3-list">${slots.join('')}</ol>
      </section>
      <button type="button" class="btn-primary btn-primary--endlos" id="btn-retry">Nochmal</button>
      <button type="button" class="btn-link" id="btn-auswahl">Zurück</button>
    </div>`;
}