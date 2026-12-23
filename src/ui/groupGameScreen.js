import { renderLiveCrownE } from '../games/liveDuellScreens.js';
import { renderInlineSignalCircle } from './inlineSignalCircle.js';
import { renderLiveCountdown } from '../lib/liveCountdown.js';
import { groupPlayerColorHex } from '../lib/groupRoomDisplay.js';
import {
  buildGroupRoundDetail,
  formatLmsEliminationLine,
  playerInitial,
  splitPodiumLayout,
} from '../lib/groupRoomEndscreen.js';

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, '&#39;');
}

export function renderGroupEliminatedX() {
  return `<svg class="group-top-chip__elim-x" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true" data-testid="group-elim-x">
    <path d="M8 8 L24 24 M24 8 L8 24" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
  </svg>`;
}

function pointsSegmentMarkup(segments) {
  return (segments || [])
    .map((s) => {
      const cls =
        s.state === 'active'
          ? 'group-round-seg__part group-round-seg__part--active'
          : s.state === 'done'
            ? 'group-round-seg__part group-round-seg__part--done'
            : 'group-round-seg__part';
      return `<span class="${cls}"></span>`;
    })
    .join('');
}

function topChip(player, mode) {
  const name = escapeHtml(String(player.name || 'Spieler'));
  const color = escapeAttr(player.color || groupPlayerColorHex(0));
  const score =
    mode === 'points'
      ? `<span class="group-top-chip__score" data-testid="group-top-score">${escapeHtml(String(player.score ?? 0))}</span>`
      : '';
  const dim = player.eliminatedX ? ' group-top-chip--elim' : '';
  const x = player.eliminatedX ? `<span class="group-top-chip__x">${renderGroupEliminatedX()}</span>` : '';
  return `
    <div class="group-top-chip${dim}" data-testid="group-top-chip" data-user-id="${escapeAttr(player.userId)}" style="--player-color:${color}">
      ${x}
      <span class="group-top-chip__inner">
        <span class="group-top-chip__dot" aria-hidden="true"></span>
        <span class="group-top-chip__name">${name}</span>
        ${score}
      </span>
    </div>`;
}

function bottomCard(player) {
  const name = escapeHtml(String(player.name || 'Spieler'));
  const color = escapeAttr(player.color || groupPlayerColorHex(0));
  const hidden = player.hidden ? ' group-player-result--hidden' : '';
  const win = player.crown ? ' group-player-result--winner' : '';
  const dust =
    player.dust === 'g2'
      ? ' group-player-result--dust-g2'
      : player.dust === 'v2'
        ? ' group-player-result--dust-v2'
        : player.dust === 'elim'
          ? ' group-player-result--dust-elim'
          : '';
  const crown = player.crown ? `<div class="group-player-result__crown">${renderLiveCrownE()}</div>` : '';
  const badge = player.pointBadge
    ? `<span class="group-player-result__points" data-testid="group-point-badge">${escapeHtml(player.pointBadge)}</span>`
    : '';
  return `
    <div class="group-player-result${hidden}${win}${dust}" data-testid="group-player-result" data-user-id="${escapeAttr(player.userId)}" style="--player-color:${color}">
      ${crown}
      <span class="group-player-result__dot" aria-hidden="true"></span>
      <span class="group-player-result__name">${name}</span>
      <span class="group-player-result__ms-row">
        <span class="group-player-result__ms">${escapeHtml(player.label || '– ms')}</span>
        ${badge}
      </span>
    </div>`;
}

/**
 * @param {ReturnType<import('../lib/groupRoomGame.js').createGroupGameViewModel>} view
 */
/**
 * Geo Guess in der Gruppe: Globus im Zentrum, Spieler-Chips wie beim Signal-Spiel.
 * @param {ReturnType<import('../lib/groupRoomGame.js').createGroupGameViewModel> & { geoStageHtml?: string, geoMeta?: string }} view
 */
export function renderGroupLiveGeoSpiel(view) {
  const mode = view.mode === 'lms' ? 'lms' : 'points';
  const topBar =
    mode === 'points'
      ? `<div class="group-round-seg" data-testid="group-round-segments" aria-hidden="true">${pointsSegmentMarkup(view.pointsSegments)}</div>`
      : `<p class="group-lms-pill" data-testid="group-lms-pill">${escapeHtml(view.lmsStatusPill || '')}</p>`;
  const topCount = (view.topPlayers || []).length;
  const topBarCountCls =
    topCount >= 4 && topCount <= 6 ? ` group-top-bar--n${topCount}` : topCount === 2 ? ' group-top-bar--n2' : '';
  const topChips = (view.topPlayers || []).map((p) => topChip(p, mode)).join('');
  const gridCount = (view.bottomPlayers || []).length;
  const gridCls =
    gridCount <= 2
      ? 'group-player-results group-player-results--row group-player-results--geo'
      : gridCount === 3
        ? 'group-player-results group-player-results--three group-player-results--geo'
        : 'group-player-results group-player-results--geo';

  const leaveSheet = view.leaveSheetOpen
    ? `<div class="live-leave-scrim" id="group-spiel-leave-scrim" data-testid="group-leave-scrim"></div>
    <div class="live-leave-sheet modal-sheet" role="dialog" aria-labelledby="group-leave-title" data-testid="group-leave-sheet">
      <div class="live-leave-sheet__handle" aria-hidden="true"></div>
      <h2 class="live-leave-sheet__title" id="group-leave-title">Gruppe verlassen?</h2>
      <p class="live-leave-sheet__sub">Das laufende Spiel wird beendet.</p>
      <button type="button" class="btn-primary live-leave-sheet__primary" id="group-spiel-continue" data-testid="group-spiel-continue">Weiterspielen</button>
      <button type="button" class="btn-secondary live-leave-sheet__forfeit" id="group-spiel-leave" data-testid="group-spiel-leave">Verlassen</button>
    </div>`
    : '';

  return `
    <div class="screen group-live-spiel-screen group-live-spiel-screen--geo live-spiel-screen" data-screen="group-live-spiel" data-testid="group-live-spiel-geo" style="touch-action:manipulation">
      <header class="live-spiel-head group-spiel-head group-spiel-head--geo" data-testid="group-spiel-head">
        <button type="button" class="icon-btn live-spiel-close" id="close-game" data-testid="close-game" aria-label="Verlassen">×</button>
        <div class="group-spiel-head__meta">${topBar}<p class="group-geo-meta" data-testid="group-geo-meta">${escapeHtml(view.geoMeta || '')}</p></div>
        <span class="live-spiel-head__balance" aria-hidden="true"></span>
      </header>
      <div class="group-top-bar${topBarCountCls}" data-testid="group-top-bar">${topChips}</div>
      <div class="group-spiel-center group-spiel-center--geo" data-testid="group-spiel-center">${view.geoStageHtml || ''}</div>
      <div class="${gridCls}" data-testid="group-player-results">
        ${(view.bottomPlayers || []).map((p) => bottomCard(p)).join('')}
      </div>
      ${leaveSheet}
    </div>`;
}

export function renderGroupLiveSpiel(view) {
  const mode = view.mode === 'lms' ? 'lms' : 'points';
  const topBar =
    mode === 'points'
      ? `<div class="group-round-seg" data-testid="group-round-segments" aria-hidden="true">${pointsSegmentMarkup(view.pointsSegments)}</div>`
      : `<p class="group-lms-pill" data-testid="group-lms-pill">${escapeHtml(view.lmsStatusPill || '')}</p>`;

  const topCount = (view.topPlayers || []).length;
  const topBarCountCls =
    topCount >= 4 && topCount <= 6 ? ` group-top-bar--n${topCount}` : topCount === 2 ? ' group-top-bar--n2' : '';
  const topChips = (view.topPlayers || []).map((p) => topChip(p, mode)).join('');
  const gridCount = (view.bottomPlayers || []).length;
  const gridCls =
    gridCount <= 2
      ? 'group-player-results group-player-results--row'
      : gridCount === 3
        ? 'group-player-results group-player-results--three'
        : 'group-player-results';

  let centerCls = 'live-spiel-center group-spiel-center';
  let centerInner = '';

  if (view.phase === 'countdown' && view.countdownLabel) {
    centerCls += ' live-spiel-center--countdown';
    centerInner = renderLiveCountdown(view.countdownLabel, { testId: 'group-countdown' });
  } else {
    const signal = renderInlineSignalCircle(view, {
      signalTestId: 'group-signal',
      resultTestId: 'group-signal-result',
      size: 'group',
    });
    if (signal) {
      centerCls += ' live-spiel-center--signal';
      if (signal.locked) centerCls += ' live-spiel-center--locked';
      centerInner = signal.html;
    }
  }

  const leaveSheet = view.leaveSheetOpen
    ? `<div class="live-leave-scrim" id="group-spiel-leave-scrim" data-testid="group-leave-scrim"></div>
    <div class="live-leave-sheet modal-sheet" role="dialog" aria-labelledby="group-leave-title" data-testid="group-leave-sheet">
      <div class="live-leave-sheet__handle" aria-hidden="true"></div>
      <h2 class="live-leave-sheet__title" id="group-leave-title">Gruppe verlassen?</h2>
      <p class="live-leave-sheet__sub">Das laufende Spiel wird beendet.</p>
      <button type="button" class="btn-primary live-leave-sheet__primary" id="group-spiel-continue" data-testid="group-spiel-continue">Weiterspielen</button>
      <button type="button" class="btn-secondary live-leave-sheet__forfeit" id="group-spiel-leave" data-testid="group-spiel-leave">Verlassen</button>
    </div>`
    : '';

  return `
    <div class="screen group-live-spiel-screen live-spiel-screen" data-screen="group-live-spiel" data-testid="group-live-spiel" style="touch-action:manipulation">
      <header class="live-spiel-head group-spiel-head" data-testid="group-spiel-head">
        <button type="button" class="icon-btn live-spiel-close" id="close-game" data-testid="close-game" aria-label="Verlassen">×</button>
        <div class="group-spiel-head__meta">${topBar}</div>
        <span class="live-spiel-head__balance" aria-hidden="true"></span>
      </header>
      <div class="group-top-bar${topBarCountCls}" data-testid="group-top-bar">${topChips}</div>
      <div class="${centerCls}" data-testid="group-spiel-center">${centerInner}</div>
      <div class="${gridCls}" data-testid="group-player-results">
        ${(view.bottomPlayers || []).map((p) => bottomCard(p)).join('')}
      </div>
      ${leaveSheet}
    </div>`;
}

function bubbleMarkup(bubbles, selectedNo) {
  return (bubbles || [])
    .map((b) => {
      const sel = selectedNo === b.no ? ' group-ergebnis-bubble--selected' : '';
      return `<button type="button" class="group-ergebnis-bubble${sel}" data-group-round-bubble="${b.no}" data-testid="group-result-bubble-${b.no}" aria-pressed="${selectedNo === b.no ? 'true' : 'false'}">${b.no}</button>`;
    })
    .join(' · ');
}

function roundDetailHtml(detail) {
  if (!detail) return '';
  const rows = (detail.rows || [])
    .map((r) => {
      const elim =
        detail.mode === 'lms' && r.elim
          ? ' <span class="group-round-detail__elim">raus</span>'
          : '';
      const pts = r.pts ? ` <span class="group-round-detail__pts">${escapeHtml(r.pts)}</span>` : '';
      return `<li><span class="group-round-detail__name">${escapeHtml(r.name)}</span> ${escapeHtml(r.msLabel)}${pts}${elim}</li>`;
    })
    .join('');
  const elimLine =
    detail.mode === 'lms' && detail.elimName
      ? `<p class="group-round-detail__footnote" data-testid="group-round-elim">Ausgeschieden: ${escapeHtml(detail.elimName)}</p>`
      : '';
  return `
    <div class="group-round-detail" data-testid="group-result-round-detail">
      <p class="group-round-detail__title">RUNDE ${detail.roundNo}</p>
      <ul class="group-round-detail__list">${rows}</ul>
      ${elimLine}
    </div>`;
}

function podiumBlock(view) {
  if (view.mode !== 'points') return '';
  const { p1, p2, p3, rest } = splitPodiumLayout(view.podium || []);
  const slot = (p, place, raised) => {
    if (!p) return '<div class="group-podium__slot group-podium__slot--empty"></div>';
    const name = escapeHtml(String(p.display_name || 'Spieler'));
    const score = escapeHtml(String(p.score ?? 0));
    const color = groupPlayerColorHex(p.color_index);
    const crown = place === 1 ? `<div class="group-podium__crown">${renderLiveCrownE()}</div>` : '';
    const raisedCls = raised ? ' group-podium__slot--first' : '';
    return `
      <div class="group-podium__slot${raisedCls}" data-testid="group-podium-${place}" style="--player-color:${escapeAttr(color)}">
        ${crown}
        <span class="group-podium__avatar" aria-hidden="true">${escapeHtml(playerInitial(name))}</span>
        <span class="group-podium__name">${name}</span>
        <span class="group-podium__score">${score}</span>
      </div>`;
  };
  const restList = rest
    .map(
      (p) =>
        `<li><span class="group-podium-rest__place">${p.place}.</span> ${escapeHtml(String(p.display_name || 'Spieler'))} · ${escapeHtml(String(p.score ?? 0))}</li>`,
    )
    .join('');
  return `
    <div class="group-podium" data-testid="group-podium">
      ${slot(p2, 2, false)}
      ${slot(p1, 1, true)}
      ${slot(p3, 3, false)}
    </div>
    ${restList ? `<ol class="group-podium-rest" data-testid="group-podium-rest">${restList}</ol>` : ''}`;
}

function lmsWinnerBlock(view) {
  if (view.mode !== 'lms') return '';
  const winner = (view.podium || []).find((p) => String(p.user_id) === String(view.winnerId)) ?? view.podium?.[0];
  if (!winner) return '';
  const name = escapeHtml(String(winner.display_name || 'Sieger'));
  const color = groupPlayerColorHex(winner.color_index);
  return `
    <div class="group-lms-winner" data-testid="group-lms-winner" style="--player-color:${escapeAttr(color)}">
      <div class="group-lms-winner__crown">${renderLiveCrownE()}</div>
      <span class="group-lms-winner__avatar" aria-hidden="true">${escapeHtml(playerInitial(name))}</span>
      <p class="group-lms-winner__name">${name}</p>
    </div>`;
}

function lmsRankList(view) {
  if (view.mode !== 'lms') return '';
  const maxRound = Math.max(
    1,
    ...(view.history || []).map((h) => Number(h.round) || 0),
  );
  const items = (view.podium || [])
    .map((p) => {
      const name = escapeHtml(String(p.display_name || 'Spieler'));
      const place = p.place ?? 0;
      const isWinner = String(p.user_id) === String(view.winnerId);
      const tag = formatLmsEliminationLine(
        maxRound,
        'lms',
        p.eliminated_round != null ? Number(p.eliminated_round) : null,
        isWinner,
      );
      const avg =
        p.avgMs != null ? `Ø ${Math.round(Number(p.avgMs))} ms` : 'Ø —';
      return `<li data-testid="group-lms-rank-${place}"><span class="group-lms-rank__place">${place}.</span> ${name} · ${escapeHtml(tag)} · ${escapeHtml(avg)}</li>`;
    })
    .join('');
  return `<ol class="group-lms-rank" data-testid="group-lms-rank">${items}</ol>`;
}

/**
 * @param {ReturnType<import('../lib/groupRoomEndscreen.js').buildGroupEndscreenView>} view
 * @param {{ rematchBusy?: boolean }} [opts]
 */
export function renderGroupLiveErgebnis(view, opts = {}) {
  if (!view) {
    return `<div class="screen group-ergebnis-screen" data-testid="group-ergebnis-screen"><p class="live-ergebnis-loading">Laden …</p></div>`;
  }
  const rematchBusy = opts.rematchBusy ? ' disabled aria-busy="true"' : '';
  const fastLabel = view.isGeo ? 'Beste Distanz' : 'Schnellste Zeit';
  const avgLabel = view.isGeo ? 'Ø Distanz' : 'Durchschnitt';
  const stats = `
    <div class="group-ergebnis-stats" data-testid="group-ergebnis-stats">
      <div class="group-ergebnis-stat">
        <span class="group-ergebnis-stat__label">${fastLabel}</span>
        <span class="group-ergebnis-stat__value" data-testid="group-stat-fastest">${escapeHtml(view.stats.fastest)}</span>
      </div>
      <div class="group-ergebnis-stat">
        <span class="group-ergebnis-stat__label">${avgLabel}</span>
        <span class="group-ergebnis-stat__value" data-testid="group-stat-avg">${escapeHtml(view.stats.average)}</span>
      </div>
    </div>`;
  return `
    <div class="screen group-ergebnis-screen" data-screen="group-live-ergebnis" data-testid="group-ergebnis-screen">
      <header class="live-ergebnis-top">
        <button type="button" class="icon-btn live-ergebnis-close" id="group-ergebnis-close" data-testid="group-ergebnis-close" aria-label="Schließen">×</button>
      </header>
      <div class="group-ergebnis-scroll">
        <h1 class="group-ergebnis-title" data-testid="group-ergebnis-title">${escapeHtml(view.title)}</h1>
        ${podiumBlock(view)}
        ${lmsWinnerBlock(view)}
        ${lmsRankList(view)}
        <p class="group-ergebnis-bubbles" data-testid="group-ergebnis-bubbles">${bubbleMarkup(view.bubbles, view.selectedRoundNo)}</p>
        ${roundDetailHtml(view.selectedRound)}
        ${stats}
        <button type="button" class="btn-primary group-ergebnis-rematch" id="group-ergebnis-rematch" data-testid="group-ergebnis-rematch"${rematchBusy}>Nochmal</button>
        <button type="button" class="btn-secondary group-ergebnis-back" id="group-ergebnis-back" data-testid="group-ergebnis-back">Zurück</button>
      </div>
    </div>`;
}

/** @type {typeof buildGroupRoundDetail} */
export { buildGroupRoundDetail };