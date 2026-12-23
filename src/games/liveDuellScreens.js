import { formatLastDuelSubtitle } from './remoteDuellJoin.js';
import {
  buildVersusDisplay,
  liveCodeValidityLabel,
  normalizeLiveCodeInput,
} from '../lib/liveDuellDisplay.js';
import { renderLiveCountdown } from '../lib/liveCountdown.js';
import { renderInlineSignalCircle } from '../ui/inlineSignalCircle.js';
import { normalizeLiveGame } from '../lib/liveDuellRules.js';
import { stufeLabel } from './remoteGames.js';


function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
}

function liveOpponentRow(o, { challengeBusyId = null, actionsBlocked = false } = {}) {
  const initial = escapeHtml(String(o.name || 'G').trim().charAt(0).toUpperCase() || 'G');
  const sub = formatLastDuelSubtitle(o.last_duel_at);
  const onlineDot = o.is_online
    ? '<span class="live-opponent__online" aria-label="Online"></span>'
    : '<span class="live-opponent__online live-opponent__online--off" aria-hidden="true"></span>';
  const busy = challengeBusyId === o.id ? ' disabled aria-busy="true"' : '';
  const blocked = actionsBlocked ? ' disabled' : '';
  return `
    <div class="live-opponent-card" data-testid="live-opponent-row">
      <div class="live-opponent-card__main">
        <span class="live-opponent-card__avatar" aria-hidden="true">${initial}</span>
        <div class="live-opponent-card__text">
          <p class="live-opponent-card__name">${onlineDot}${escapeHtml(o.name || 'Gegner')}</p>
          <p class="live-opponent-card__sub">${escapeHtml(sub)}</p>
        </div>
      </div>
      <button type="button" class="live-opponent-card__challenge" data-live-challenge-id="${o.id}" data-testid="live-challenge"${busy}${blocked}>Herausfordern</button>
    </div>`;
}

/** Kurzbeschreibung des Live-Spiels, z. B. „Geo Guess · Mittel“. */
export function liveGameLabel(game, stufe) {
  return normalizeLiveGame(game) === 'geoguess' ? `Geo Guess · ${stufeLabel(stufe)}` : 'Signal';
}

export function renderLiveInviteBanner(invite) {
  if (!invite?.duelId) return '';
  const name = escapeHtml(invite.creatorName || 'Gegner');
  const mmr = escapeHtml(invite.mmrLabel || '');
  const game =
    normalizeLiveGame(invite.game) === 'geoguess'
      ? `<span class="live-invite-banner__game" data-testid="live-invite-game">${escapeHtml(liveGameLabel(invite.game, invite.stufe))}</span>`
      : '';
  return `
    <div class="live-invite-banner" data-testid="live-invite-banner" role="region" aria-label="Eingehende Live-Einladung">
      <p class="live-invite-banner__text"><strong>${name}</strong> fordert dich heraus${mmr ? ` · ${mmr}` : ''}${game}</p>
      <div class="live-invite-banner__actions">
        <button type="button" class="btn-secondary btn-secondary--compact" id="live-invite-decline" data-testid="live-invite-decline">Ablehnen</button>
        <button type="button" class="btn-primary btn-primary--compact" id="live-invite-accept" data-testid="live-invite-accept">Annehmen</button>
      </div>
    </div>`;
}

export function renderLiveDuellLobby({
  code = '',
  codeExpiresAt = null,
  joinCode = '',
  joinError = '',
  waiting = false,
  waitingLabel = 'Warte auf Gegner …',
  busy = false,
  lobbyError = '',
  opponents = [],
  challengeBusyId = null,
  blockActions = false,
  entrySegment = '',
  slideIn = false,
  game = 'signal',
  stufe = 'mittel',
}) {
  const norm = normalizeLiveCodeInput(joinCode);
  const isGeo = normalizeLiveGame(game) === 'geoguess';
  const pickLocked = busy || waiting ? ' disabled' : '';
  const pickBtn = (attr, value, label, active, testId) =>
    `<button type="button" class="group-mode-toggle__btn${active ? ' group-mode-toggle__btn--active' : ''}" ${attr}="${value}" data-testid="${testId}"${active ? ' aria-pressed="true"' : ' aria-pressed="false"'}${pickLocked}>${label}</button>`;
  const gamePick = `
      <div class="group-mode-toggle live-game-pick" role="group" aria-label="Spiel" data-testid="live-game-pick">
        ${pickBtn('data-live-game', 'signal', 'Signal', !isGeo, 'live-game-signal')}
        ${pickBtn('data-live-game', 'geoguess', 'Geo Guess', isGeo, 'live-game-geoguess')}
      </div>
      ${
        isGeo
          ? `<div class="group-mode-toggle live-stufe-pick" role="group" aria-label="Stufe" data-testid="live-stufe-pick">
        ${['leicht', 'mittel', 'schwer'].map((s) => pickBtn('data-live-stufe', s, stufeLabel(s), stufe === s, `live-stufe-${s}`)).join('')}
      </div>`
          : ''
      }`;
  const validity = code ? liveCodeValidityLabel(codeExpiresAt) : null;
  const codeBlock = code
    ? `<div class="live-lobby-code" data-testid="live-lobby-code">
        <p class="live-lobby-code__label">Dein Code</p>
        <div class="live-lobby-code__row">
          <span class="live-lobby-code__value" data-testid="live-code-value">${escapeHtml(code)}</span>
          <button type="button" class="btn-secondary btn-secondary--compact" id="live-code-copy" data-testid="live-code-copy">Kopieren</button>
        </div>
        ${validity ? `<p class="live-lobby-code__valid" data-testid="live-code-validity">${escapeHtml(validity)}</p>` : ''}
      </div>`
    : `<button type="button" class="btn-secondary live-lobby-create-code" id="live-create-code" data-testid="live-create-code"${busy || waiting ? ' disabled' : ''}>Code erstellen</button>`;

  const joinErr = joinError
    ? `<p class="live-lobby-error" data-testid="live-join-error" role="status">${escapeHtml(joinError)}</p>`
    : '';
  const lobbyErr = lobbyError
    ? `<p class="live-lobby-error" data-testid="live-lobby-error" role="status">${escapeHtml(lobbyError)}</p>`
    : '';

  const joinDisabled = busy || waiting || norm.length !== 4 ? ' disabled' : '';
  const busyAttr = busy ? ' aria-busy="true"' : '';

  const opponentRows =
    opponents.length > 0
      ? opponents.map((o) => liveOpponentRow(o, { challengeBusyId, actionsBlocked: blockActions || waiting })).join('')
      : '<p class="live-opponents-empty" data-testid="live-opponents-empty">Noch keine Gegner</p>';

  const waitingBlock = waiting
    ? `<div class="live-lobby-wait" data-testid="live-lobby-wait">
        <p class="live-lobby-wait__msg">${escapeHtml(waitingLabel)}</p>
        <button type="button" class="btn-link" id="live-wait-cancel" data-testid="live-wait-cancel">Abbrechen</button>
      </div>`
    : '';

  const slideCls = slideIn ? ' slide-in' : '';
  return `
    <div class="screen live-duell-screen${slideCls}" data-screen="live-duell">
      <header class="nav-header">
        <button type="button" class="nav-back" id="live-duell-back" data-testid="live-duell-back">&lt; SPIELMODUS</button>
      </header>
      ${entrySegment}
      <h1 class="screen-title">Gegner einladen</h1>
      <p class="live-lobby-kicker" data-testid="live-lobby-game">${escapeHtml(liveGameLabel(game, stufe))} · Best of 5</p>
      ${gamePick}
      ${lobbyErr}
      ${codeBlock}
      <div class="live-lobby-join" data-testid="live-lobby-join">
        <label class="live-lobby-join__label" for="live-join-code-input">Mit Code beitreten</label>
        <div class="live-lobby-join__row">
          <input type="text" class="live-lobby-join__input" id="live-join-code-input" data-testid="live-join-code-input"
            value="${escapeHtml(norm)}"
            autocapitalize="characters" autocomplete="off" inputmode="text" maxlength="4"
            placeholder="XXXX" aria-label="4-stelliger Code für 1v1 oder Gruppe"${waiting || busy ? ' disabled' : ''} />
          <button type="button" class="btn-primary live-lobby-join__go" id="live-join-go" data-testid="live-join-go"${joinDisabled}${busyAttr}>Beitreten</button>
        </div>
        ${joinErr}
      </div>
      <div class="section-label live-lobby-section"><span>Oder direkt fordern</span></div>
      <div class="live-opponents" data-testid="live-opponents-list">${opponentRows}</div>
      ${waitingBlock}
    </div>`;
}

export function renderLiveDuellVersus(stateJson, myNameFallback) {
  const view = buildVersusDisplay({
    creator: stateJson?.creator,
    opponent: stateJson?.opponent,
    mySide: stateJson?.my_side,
    myNameFallback,
  });
  const cColor = escapeHtml(view.creator.color);
  const oColor = escapeHtml(view.opponent.color);
  const geo = normalizeLiveGame(stateJson?.duel?.game) === 'geoguess';

  function playerCol(side, p, testId) {
    const color = side === 'creator' ? cColor : oColor;
    const stat = geo
      ? `<span class="live-versus__reaktion">GEO GUESS · ${escapeHtml(stufeLabel(stateJson?.duel?.stufe).toUpperCase())}</span>`
      : `<span class="live-versus__avg" data-testid="live-versus-${side}-avg">${escapeHtml(p.avgLabel)}</span>
      <span class="live-versus__reaktion">REAKTION</span>`;
    return `<div class="live-versus__player live-versus__player--${side}" data-testid="${testId}">
      <span class="live-versus__avatar live-versus__avatar--${side}" aria-hidden="true">${escapeHtml(p.initial)}</span>
      <span class="live-versus__name" style="color:${color}">${escapeHtml(p.name)}</span>
      <span class="live-versus__mmr" style="color:${color}" data-testid="live-versus-${side}-mmr">${escapeHtml(p.mmrLabel)}</span>
      ${stat}
    </div>`;
  }

  return `
    <div class="screen live-versus-screen" data-screen="live-duell-versus" data-testid="live-versus-screen">
      <div class="live-versus">
        <div class="live-versus__header">
          <span class="live-versus__line live-versus__line--creator" aria-hidden="true"></span>
          <h1 class="live-versus__title">${escapeHtml(view.bestOfLabel)}</h1>
          <span class="live-versus__line live-versus__line--opponent" aria-hidden="true"></span>
        </div>
        <div class="live-versus__players">
          ${playerCol('creator', view.creator, 'live-versus-creator')}
          <span class="live-versus__vs" aria-hidden="true">vs</span>
          ${playerCol('opponent', view.opponent, 'live-versus-opponent')}
        </div>
      </div>
    </div>`;
}

/** Krone E – schräge goldene 3-Zacken-Krone (Variante E). */
export function renderLiveCrownE() {
  return `<svg class="live-result-crown" width="52" height="44" viewBox="0 0 100 88" aria-hidden="true" data-testid="live-winner-crown">
    <defs>
      <linearGradient id="live-crown-gold" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#FEF08A"/>
        <stop offset=".55" stop-color="#FACC15"/>
        <stop offset="1" stop-color="#F59E0B"/>
      </linearGradient>
      <linearGradient id="live-crown-band" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#D97706"/>
        <stop offset=".5" stop-color="#FDE68A"/>
        <stop offset="1" stop-color="#D97706"/>
      </linearGradient>
    </defs>
    <g transform="translate(0,4) rotate(-10 50 44)">
      <path d="M8,62 C6,48 5,34 6,20 C14,30 22,38 30,42 C38,30 45,16 50,4 C55,16 62,30 70,42 C78,38 86,30 94,20 C95,34 94,48 92,62 Z" fill="url(#live-crown-gold)" stroke="#FEF3C7" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M6,60 Q50,52 94,60 L94,74 Q50,66 6,74 Z" fill="url(#live-crown-band)"/>
      <circle cx="50" cy="4" r="4.5" fill="#FEF9C3"/>
      <circle cx="6" cy="20" r="3.5" fill="#FEF9C3"/>
      <circle cx="94" cy="20" r="3.5" fill="#FEF9C3"/>
    </g>
  </svg>`;
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function pipMarkup(pips, creatorColor, opponentColor) {
  return (pips || [])
    .map((p) => {
      let cls = 'live-spiel-pip';
      if (p.state === 'creator') cls += ' live-spiel-pip--creator';
      else if (p.state === 'opponent') cls += ' live-spiel-pip--opponent';
      else if (p.state === 'tie') cls += ' live-spiel-pip--tie';
      else if (p.state === 'active') cls += ' live-spiel-pip--active';
      const style =
        p.state === 'creator'
          ? ` style="--pip-fill:${escapeAttr(creatorColor)}"`
          : p.state === 'opponent'
            ? ` style="--pip-fill:${escapeAttr(opponentColor)}"`
            : '';
      return `<span class="${cls}"${style}></span>`;
    })
    .join('');
}

function resultCard(side, name, card, { highlight, crown, dust, color }) {
  const hidden = card.hidden ? ' live-result-card--hidden' : '';
  const win = highlight ? ' live-result-card--winner' : '';
  const dustCls = dust === 'g2' ? ' live-result-card--dust-g2' : dust === 'v2' ? ' live-result-card--dust-v2' : '';
  const crownBlock = highlight && crown ? `<div class="live-result-card__crown">${renderLiveCrownE()}</div>` : '';
  const nameUp = escapeHtml(String(name || '').toUpperCase());
  const label = escapeHtml(card.label || '– ms');
  return `
    <div class="live-result-card live-result-card--${side}${win}${hidden}${dustCls}" data-testid="live-result-${side}" style="--player-color:${escapeAttr(color)}">
      ${crownBlock}
      <div class="live-result-card__inner">
        <span class="live-result-card__name">${nameUp}</span>
        <span class="live-result-card__ms">${label}</span>
      </div>
    </div>`;
}

/**
 * @param {ReturnType<import('../lib/liveDuellGame.js').createLiveGameViewModel>} view
 * @param {{ creatorColor?: string, opponentColor?: string, opponentNameForLeave?: string }} [opts]
 */
export function renderLiveDuellSpiel(view, opts = {}) {
  const creatorColor = opts.creatorColor || '#2ed3c6';
  const opponentColor = opts.opponentColor || '#a78bfa';
  const creatorScore = escapeHtml(String(view.creatorScore ?? 0));
  const opponentScore = escapeHtml(String(view.opponentScore ?? 0));
  const creatorName = escapeHtml(view.creatorName || 'Spieler 1');
  const opponentName = escapeHtml(view.opponentName || 'Spieler 2');
  const cInit = creatorName.charAt(0).toUpperCase() || 'S';
  const oInit = opponentName.charAt(0).toUpperCase() || 'G';

  let centerCls = 'live-spiel-center';
  let centerInner = '';

  if (view.phase === 'countdown' && view.countdownLabel) {
    centerCls += ' live-spiel-center--countdown';
    centerInner = renderLiveCountdown(view.countdownLabel, { testId: 'live-countdown' });
  } else {
    const signal = renderInlineSignalCircle(view, {
      signalTestId: 'live-signal',
      resultTestId: 'live-signal-result',
      size: 'live',
    });
    if (signal) {
      centerCls += ' live-spiel-center--signal';
      if (signal.locked) centerCls += ' live-spiel-center--locked';
      centerInner = signal.html;
    }
  }

  const highlight = view.highlightSide;
  const showCrown = view.phase === 'freeze' || view.phase === 'dust';

  const leaveName = escapeHtml(opts.opponentNameForLeave || opponentName);

  const leaveSheet = view.leaveSheetOpen
    ? `<div class="live-leave-scrim" id="live-spiel-leave-scrim" data-testid="live-leave-scrim"></div>
    <div class="live-leave-sheet modal-sheet" role="dialog" aria-labelledby="live-leave-title" data-testid="live-leave-sheet">
      <div class="live-leave-sheet__handle" aria-hidden="true"></div>
      <h2 class="live-leave-sheet__title" id="live-leave-title">Duell verlassen?</h2>
      <p class="live-leave-sheet__sub">Dann gewinnt ${leaveName} das Duell.</p>
      <button type="button" class="btn-primary live-leave-sheet__primary" id="live-spiel-continue" data-testid="live-spiel-continue">Weiterspielen</button>
      <button type="button" class="btn-secondary live-leave-sheet__forfeit" id="live-spiel-forfeit" data-testid="live-spiel-forfeit">Aufgeben</button>
    </div>`
    : '';

  const disc =
    view.disconnectRemainingMs != null
      ? `<p class="live-spiel-disc" data-testid="live-disconnect-grace">Gegner offline · ${Math.ceil(view.disconnectRemainingMs / 1000)} s</p>`
      : '';

  return `
    <div class="screen live-spiel-screen" data-screen="live-duell-spiel" data-testid="live-spiel-screen" style="touch-action:manipulation">
      <header class="live-spiel-head" data-testid="live-spiel-head">
        <button type="button" class="icon-btn live-spiel-close" id="close-game" data-testid="close-game" aria-label="Aufgeben">×</button>
        <div class="live-spiel-pips" aria-hidden="true" data-testid="live-round-pips">${pipMarkup(view.pips, creatorColor, opponentColor)}</div>
        <span class="live-spiel-head__balance" aria-hidden="true"></span>
      </header>
      <div class="live-spiel-scoreboard" data-testid="live-scoreboard">
        <div class="live-spiel-player live-spiel-player--creator" style="--player-color:${escapeAttr(creatorColor)}">
          <span class="live-spiel-player__avatar" aria-hidden="true">${escapeHtml(cInit)}</span>
          <span class="live-spiel-player__name">${creatorName}</span>
        </div>
        <div class="live-spiel-score" aria-label="Stand">
          <span class="live-spiel-score__n" style="color:${escapeAttr(creatorColor)}">${creatorScore}</span>
          <span class="live-spiel-score__sep">:</span>
          <span class="live-spiel-score__n" style="color:${escapeAttr(opponentColor)}">${opponentScore}</span>
        </div>
        <div class="live-spiel-player live-spiel-player--opponent" style="--player-color:${escapeAttr(opponentColor)}">
          <span class="live-spiel-player__name">${opponentName}</span>
          <span class="live-spiel-player__avatar" aria-hidden="true">${escapeHtml(oInit)}</span>
        </div>
      </div>
      ${disc}
      <div class="${centerCls}" data-testid="live-spiel-center">${centerInner}</div>
      <div class="live-spiel-results" data-testid="live-spiel-results">
        ${resultCard('creator', view.creatorName, view.creatorResult, {
          highlight: highlight === 'creator',
          crown: showCrown,
          dust: view.dust?.creator,
          color: creatorColor,
        })}
        ${resultCard('opponent', view.opponentName, view.opponentResult, {
          highlight: highlight === 'opponent',
          crown: showCrown,
          dust: view.dust?.opponent,
          color: opponentColor,
        })}
      </div>
      ${leaveSheet}
    </div>`;
}

function mmrLineHtml(mmr, color) {
  const toneCls =
    mmr.deltaTone === 'pos'
      ? ' live-ergebnis-mmr__delta--pos'
      : mmr.deltaTone === 'neg'
        ? ' live-ergebnis-mmr__delta--neg'
        : '';
  return `<span class="live-ergebnis-mmr" style="color:${escapeHtml(color)}"><span class="live-ergebnis-mmr__value">${escapeHtml(mmr.mmrText)}</span> <span class="live-ergebnis-mmr__delta${toneCls}">${escapeHtml(mmr.deltaText)}</span></span>`;
}

function bubbleMarkup(bubbles, selectedNo) {
  return bubbles
    .map((b) => {
      const tone = b.tone;
      const selected = selectedNo === b.no ? ' live-ergebnis-bubble--selected' : '';
      const aria = selectedNo === b.no ? 'true' : 'false';
      return `<button type="button" class="live-ergebnis-bubble live-ergebnis-bubble--${tone}${selected}" data-live-round-bubble="${b.no}" data-testid="live-result-bubble-${b.no}" aria-pressed="${aria}" aria-label="Runde ${b.no}">${b.no}</button>`;
    })
    .join('');
}

function roundDetailHtml(detail) {
  if (!detail) return '';
  const pointCls =
    detail.pointTone === 'creator'
      ? 'live-ergebnis-detail__point--creator'
      : detail.pointTone === 'opponent'
        ? 'live-ergebnis-detail__point--opponent'
        : '';
  const cWin = detail.creatorWin ? ' live-ergebnis-detail__time--win' : '';
  const oWin = detail.opponentWin ? ' live-ergebnis-detail__time--win-opp' : '';
  const point = detail.pointLabel
    ? `<span class="live-ergebnis-detail__point ${pointCls}">${escapeHtml(detail.pointLabel)}</span>`
    : '';
  const delta = detail.deltaLabel
    ? `<span class="live-ergebnis-detail__delta">${escapeHtml(detail.deltaLabel)}</span>`
    : '';
  return `
    <div class="live-ergebnis-detail" data-testid="live-result-round-detail">
      <div class="live-ergebnis-detail__head">
        <span class="live-ergebnis-detail__title">RUNDE ${detail.roundNo}</span>
        ${point}
      </div>
      <div class="live-ergebnis-detail__times">
        <span class="live-ergebnis-detail__time${cWin}">${escapeHtml(detail.creatorLabel)}</span>
        ${delta}
        <span class="live-ergebnis-detail__time${oWin}">${escapeHtml(detail.opponentLabel)}</span>
      </div>
      <div class="live-ergebnis-detail__names">
        <span>${escapeHtml(detail.creatorName)}</span>
        <span>${escapeHtml(detail.opponentName)}</span>
      </div>
    </div>`;
}

/**
 * @param {ReturnType<typeof import('../lib/liveDuellEndscreen.js').buildLiveEndscreenView>} view
 * @param {{ rematchBusy?: boolean, rematchWaiting?: boolean, rematchOpponentName?: string }} [opts]
 */
export function renderLiveDuellErgebnis(view, opts = {}) {
  if (!view) {
    return `<div class="screen live-ergebnis-screen" data-screen="live-duell-ergebnis" data-testid="live-ergebnis-screen"><p class="live-ergebnis-loading">Laden …</p></div>`;
  }
  const c = view.creator;
  const o = view.opponent;
  const sub = view.subtitle
    ? `<p class="live-ergebnis-subtitle" data-testid="live-ergebnis-subtitle">${escapeHtml(view.subtitle)}</p>`
    : '';

  const waitBlock =
    opts.rematchWaiting && opts.rematchOpponentName
      ? `<div class="live-ergebnis-wait" data-testid="live-rematch-wait">
          <p class="live-ergebnis-wait__text">Warte auf ${escapeHtml(opts.rematchOpponentName)} …</p>
          <button type="button" class="btn-link" id="live-rematch-cancel" data-testid="live-rematch-cancel">Abbrechen</button>
        </div>`
      : '';

  const rematchBusy = opts.rematchBusy ? ' disabled aria-busy="true"' : '';
  const rematchDis = opts.rematchBusy || opts.rematchWaiting ? ' disabled' : '';

  const statRow = (key, label, creatorVal, opponentVal) => `
    <div class="live-ergebnis-stat-row" data-testid="live-ergebnis-stat-${key}">
      <span class="live-ergebnis-stat-row__v" style="color:${escapeHtml(c.color)}">${escapeHtml(creatorVal)}</span>
      <span class="live-ergebnis-stat-row__label">${escapeHtml(label)}</span>
      <span class="live-ergebnis-stat-row__v" style="color:${escapeHtml(o.color)}">${escapeHtml(opponentVal)}</span>
    </div>`;

  return `
    <div class="screen live-ergebnis-screen" data-screen="live-duell-ergebnis" data-testid="live-ergebnis-screen">
      <header class="live-ergebnis-top">
        <button type="button" class="icon-btn live-ergebnis-close" id="live-ergebnis-close" data-testid="live-ergebnis-close" aria-label="Schließen">×</button>
      </header>
      <div class="live-ergebnis-scroll">
        <h1 class="live-ergebnis-title" data-testid="live-ergebnis-title">${escapeHtml(view.title)}</h1>
        ${sub}
        <div class="live-ergebnis-scoreboard" data-testid="live-ergebnis-scoreboard">
          <div class="live-ergebnis-player">
            <span class="live-ergebnis-player__avatar" style="--player-color:${escapeHtml(c.color)}" aria-hidden="true">${escapeHtml(c.initial)}</span>
            <span class="live-ergebnis-player__name" style="color:${escapeHtml(c.color)}">${escapeHtml(c.name)}</span>
            ${mmrLineHtml(c.mmr, c.color)}
          </div>
          <div class="live-ergebnis-score" aria-label="Endergebnis">
            <span class="live-ergebnis-score__n" style="color:${escapeHtml(c.color)}">${c.score}</span>
            <span class="live-ergebnis-score__sep">:</span>
            <span class="live-ergebnis-score__n" style="color:${escapeHtml(o.color)}">${o.score}</span>
          </div>
          <div class="live-ergebnis-player live-ergebnis-player--opp">
            <span class="live-ergebnis-player__avatar" style="--player-color:${escapeHtml(o.color)}" aria-hidden="true">${escapeHtml(o.initial)}</span>
            <span class="live-ergebnis-player__name" style="color:${escapeHtml(o.color)}">${escapeHtml(o.name)}</span>
            ${mmrLineHtml(o.mmr, o.color)}
          </div>
        </div>
        <div class="live-ergebnis-bubbles" data-testid="live-ergebnis-bubbles">${bubbleMarkup(view.bubbles, view.selectedRoundNo)}</div>
        ${roundDetailHtml(view.selectedRound)}
        <div class="live-ergebnis-stats" data-testid="live-ergebnis-stats">
          ${statRow('fastest', view.stats.fastestLabel ?? 'Schnellste Zeit', view.stats.fastest.creator, view.stats.fastest.opponent)}
          ${statRow('avg', 'Durchschnitt', view.stats.average.creator, view.stats.average.opponent)}
        </div>
        ${waitBlock}
        <button type="button" class="btn-primary live-ergebnis-rematch" id="live-ergebnis-rematch" data-testid="live-ergebnis-rematch"${rematchDis}${rematchBusy}>Revanche</button>
        <button type="button" class="btn-secondary live-ergebnis-back" id="live-ergebnis-back" data-testid="live-ergebnis-back">Zurück</button>
      </div>
    </div>`;
}

/** @deprecated Nur noch Tests — nutze renderLiveDuellSpiel */
export function renderLiveDuellSpielPlaceholder() {
  return renderLiveDuellSpiel(
    {
      phase: 'wait',
      centerMode: 'wait',
      centerText: 'Platzhalter',
      creatorName: 'Spieler',
      opponentName: 'Gegner',
      creatorScore: 0,
      opponentScore: 0,
      creatorResult: { label: '– ms', hidden: false },
      opponentResult: { label: '– ms', hidden: false },
      pips: [],
      leaveSheetOpen: false,
      signalActive: false,
    },
    {}
  );
}