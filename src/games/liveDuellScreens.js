import { formatLastDuelSubtitle } from './remoteDuellJoin.js';
import {
  buildVersusDisplay,
  liveCodeValidityLabel,
  normalizeLiveCodeInput,
} from '../lib/liveDuellDisplay.js';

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

export function renderLiveInviteBanner(invite) {
  if (!invite?.duelId) return '';
  const name = escapeHtml(invite.creatorName || 'Gegner');
  const mmr = escapeHtml(invite.mmrLabel || '');
  return `
    <div class="live-invite-banner" data-testid="live-invite-banner" role="region" aria-label="Eingehende Live-Einladung">
      <p class="live-invite-banner__text"><strong>${name}</strong> fordert dich heraus${mmr ? ` · ${mmr}` : ''}</p>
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
}) {
  const norm = normalizeLiveCodeInput(joinCode);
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

  return `
    <div class="screen live-duell-screen slide-in" data-screen="live-duell">
      <header class="nav-header">
        <button type="button" class="nav-back" id="live-duell-back" data-testid="live-duell-back">&lt; SPIELMODUS</button>
      </header>
      <h1 class="screen-title">Gegner einladen</h1>
      <p class="live-lobby-kicker" data-testid="live-lobby-game">Signal · Best of 5</p>
      ${lobbyErr}
      ${codeBlock}
      <div class="live-lobby-join" data-testid="live-lobby-join">
        <label class="live-lobby-join__label" for="live-join-code-input">Gegner-Code</label>
        <div class="live-lobby-join__row">
          <input type="text" class="live-lobby-join__input" id="live-join-code-input" data-testid="live-join-code-input"
            value="${escapeHtml(norm)}"
            autocapitalize="characters" autocomplete="off" inputmode="text" maxlength="4"
            placeholder="XXXX" aria-label="4-stelliger Live-Code"${waiting || busy ? ' disabled' : ''} />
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

  function playerCol(side, p, testId) {
    const color = side === 'creator' ? cColor : oColor;
    return `<div class="live-versus__player live-versus__player--${side}" data-testid="${testId}">
      <span class="live-versus__avatar live-versus__avatar--${side}" aria-hidden="true">${escapeHtml(p.initial)}</span>
      <span class="live-versus__name" style="color:${color}">${escapeHtml(p.name)}</span>
      <span class="live-versus__mmr" style="color:${color}" data-testid="live-versus-${side}-mmr">${escapeHtml(p.mmrLabel)}</span>
      <span class="live-versus__avg" data-testid="live-versus-${side}-avg">${escapeHtml(p.avgLabel)}</span>
      <span class="live-versus__reaktion">REAKTION</span>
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

export function renderLiveDuellSpielPlaceholder() {
  return `
    <div class="screen live-spiel-screen" data-screen="live-duell-spiel" data-testid="live-spiel-placeholder">
      <header class="live-spiel-top">
        <button type="button" class="icon-btn live-spiel-close" id="close-game" data-testid="close-game" aria-label="Live-Duell schließen">×</button>
      </header>
      <div class="live-spiel-placeholder">
        <p class="live-spiel-placeholder__title">Live-Duell</p>
        <p class="live-spiel-placeholder__sub">Spielstart folgt im nächsten Paket.</p>
      </div>
    </div>`;
}