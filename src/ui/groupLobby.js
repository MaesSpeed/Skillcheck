import { GROUP_MAX_PLAYERS, GROUP_MIN_PLAYERS } from '../lib/groupRoomRules.js';
import {
  groupCodeValidityLabel,
  groupGameLabel,
  groupModeLabel,
  groupPlayerColorHex,
  normalizeGroupCodeInput,
  sortGroupPlayers,
} from '../lib/groupRoomDisplay.js';
import { stufeLabel } from '../games/remoteGames.js';

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
}

/**
 * Segment-Switch zwischen 1v1 und Gruppe (oben in der Live-Lobby).
 * @param {'duel' | 'group'} active
 * @param {{ locked?: boolean }} [opts]
 */
export function renderLiveEntrySegment(active, opts = {}) {
  const locked = opts.locked ? ' disabled' : '';
  const duelSel = active === 'duel' ? ' aria-selected="true"' : '';
  const groupSel = active === 'group' ? ' aria-selected="true"' : '';
  const duelCls = active === 'duel' ? 'live-entry-segment__btn live-entry-segment__btn--active' : 'live-entry-segment__btn';
  const groupCls =
    active === 'group' ? 'live-entry-segment__btn live-entry-segment__btn--active' : 'live-entry-segment__btn';
  return `
    <div class="live-entry-segment" data-testid="live-entry-segment" role="tablist" aria-label="Live-Modus">
      <button type="button" class="${duelCls}" id="live-entry-duel" data-live-entry="duel" role="tab"${duelSel}${locked} data-testid="live-entry-duel">1 gegen 1</button>
      <button type="button" class="${groupCls}" id="live-entry-group" data-live-entry="group" role="tab"${groupSel}${locked} data-testid="live-entry-group">Gruppe (3–6)</button>
    </div>`;
}

function gamePickMarkup({ gameId, stufe, isHost, busy, testIdPrefix = 'group' }) {
  const isGeo = gameId === 'geoguess';
  const disabled = busy ? ' disabled' : '';
  const pickBtn = (attr, value, label, active, testId) =>
    `<button type="button" class="group-mode-toggle__btn${active ? ' group-mode-toggle__btn--active' : ''}" ${attr}="${value}" data-testid="${testId}"${active ? ' aria-pressed="true"' : ' aria-pressed="false"'}${disabled}>${label}</button>`;
  if (isHost) {
    return `
      <div class="group-mode-toggle live-game-pick" role="group" aria-label="Spiel" data-testid="${testIdPrefix}-game-pick">
        ${pickBtn('data-group-game', 'reaktion', 'Reaktion (Signal)', !isGeo, `${testIdPrefix}-game-reaktion`)}
        ${pickBtn('data-group-game', 'geoguess', 'Geo Guess', isGeo, `${testIdPrefix}-game-geoguess`)}
      </div>
      ${
        isGeo
          ? `<div class="group-mode-toggle live-stufe-pick" role="group" aria-label="Stufe" data-testid="${testIdPrefix}-stufe-pick">
        ${['leicht', 'mittel', 'schwer'].map((s) => pickBtn('data-group-stufe', s, stufeLabel(s), stufe === s, `${testIdPrefix}-stufe-${s}`)).join('')}
      </div>`
          : ''
      }`;
  }
  return `
    <div class="group-game-status" data-testid="${testIdPrefix}-game-status">
      <span class="group-mode-status__label">Spiel</span>
      <span class="group-mode-status__value">${escapeHtml(groupGameLabel(gameId, stufe))}</span>
    </div>`;
}

function modeToggleMarkup({ mode, isHost, busy }) {
  const pointsActive = mode !== 'lms';
  const lmsActive = mode === 'lms';
  const disabled = busy ? ' disabled' : '';
  if (isHost) {
    return `
      <div class="group-mode-toggle" data-testid="group-mode-toggle" role="group" aria-label="Spielmodus">
        <button type="button" class="group-mode-toggle__btn${pointsActive ? ' group-mode-toggle__btn--active' : ''}" data-group-mode="points" data-testid="group-mode-points"${disabled}${pointsActive ? ' aria-pressed="true"' : ''}>Punkte (5 Runden)</button>
        <button type="button" class="group-mode-toggle__btn${lmsActive ? ' group-mode-toggle__btn--active' : ''}" data-group-mode="lms" data-testid="group-mode-lms"${disabled}${lmsActive ? ' aria-pressed="true"' : ''}>Last Man Standing</button>
      </div>`;
  }
  return `
    <div class="group-mode-status" data-testid="group-mode-status">
      <span class="group-mode-status__label">Modus</span>
      <span class="group-mode-status__value">${escapeHtml(groupModeLabel(mode))}</span>
    </div>`;
}

function playerCard(player, { hostId }) {
  const name = escapeHtml(String(player.display_name || 'Spieler').trim() || 'Spieler');
  const initial = escapeHtml(name.charAt(0).toUpperCase() || 'S');
  const color = groupPlayerColorHex(player.color_index);
  const isHost = String(player.user_id) === String(hostId);
  const hostBadge = isHost ? '<span class="group-player-card__host">Gastgeber</span>' : '';
  return `
    <div class="group-player-card" data-testid="group-player-card" data-seat="${Number(player.seat_order) || 0}">
      <span class="group-player-card__dot" style="--player-color:${escapeHtml(color)}" aria-hidden="true"></span>
      <span class="group-player-card__avatar" aria-hidden="true">${initial}</span>
      <div class="group-player-card__text">
        <p class="group-player-card__name">${name}</p>
        ${hostBadge}
      </div>
    </div>`;
}

function emptySlot(seatIndex) {
  return `
    <div class="group-player-card group-player-card--empty" data-testid="group-player-empty" aria-label="Freier Platz">
      <span class="group-player-card__avatar group-player-card__avatar--empty" aria-hidden="true">${seatIndex + 1}</span>
      <p class="group-player-card__name group-player-card__name--empty">Frei</p>
    </div>`;
}

/**
 * Vor dem Raum: Modus wählen, erstellen, per Code beitreten.
 */
export function renderGroupLobbyPreRoom({
  modePref = 'points',
  gamePref = 'reaktion',
  stufePref = 'mittel',
  joinCode = '',
  joinError = '',
  lobbyError = '',
  busy = false,
}) {
  const norm = normalizeGroupCodeInput(joinCode);
  const joinDisabled = busy || norm.length !== 4 ? ' disabled' : '';
  const busyAttr = busy ? ' aria-busy="true"' : '';
  const pointsActive = modePref !== 'lms';
  const lmsActive = modePref === 'lms';

  const err =
    joinError || lobbyError
      ? `<p class="live-lobby-error group-lobby-error" data-testid="group-lobby-error" role="status">${escapeHtml(joinError || lobbyError)}</p>`
      : '';

  return `
    <div class="group-lobby-pre" data-testid="group-lobby-pre">
      <p class="live-lobby-kicker" data-testid="group-lobby-kicker">${escapeHtml(groupGameLabel(gamePref, stufePref))} · Gruppe</p>
      ${err}
      ${gamePickMarkup({ gameId: gamePref, stufe: stufePref, isHost: true, busy, testIdPrefix: 'group-pref' })}
      <div class="group-mode-toggle group-mode-toggle--pre" data-testid="group-mode-pref" role="group" aria-label="Spielmodus">
        <button type="button" class="group-mode-toggle__btn${pointsActive ? ' group-mode-toggle__btn--active' : ''}" data-group-pref-mode="points" data-testid="group-pref-points"${busy ? ' disabled' : ''}${pointsActive ? ' aria-pressed="true"' : ''}>Punkte (5 Runden)</button>
        <button type="button" class="group-mode-toggle__btn${lmsActive ? ' group-mode-toggle__btn--active' : ''}" data-group-pref-mode="lms" data-testid="group-pref-lms"${busy ? ' disabled' : ''}${lmsActive ? ' aria-pressed="true"' : ''}>Last Man Standing</button>
      </div>
      <button type="button" class="btn-primary group-lobby-create" id="group-create-room" data-testid="group-create-room"${busy ? ' disabled' : ''}${busyAttr}>Gruppe erstellen</button>
      <div class="live-lobby-join group-lobby-join" data-testid="group-lobby-join">
        <label class="live-lobby-join__label" for="group-join-code-input">Mit Code beitreten</label>
        <div class="live-lobby-join__row">
          <input type="text" class="live-lobby-join__input" id="group-join-code-input" data-testid="group-join-code-input"
            value="${escapeHtml(norm)}"
            autocapitalize="characters" autocomplete="off" inputmode="text" maxlength="4"
            placeholder="XXXX" aria-label="4-stelliger Code für 1v1 oder Gruppe"${busy ? ' disabled' : ''} />
          <button type="button" class="btn-primary live-lobby-join__go" id="group-join-go" data-testid="group-join-go"${joinDisabled}${busyAttr}>Beitreten</button>
        </div>
      </div>
    </div>`;
}

/**
 * Wartezimmer mit Code, Modus, Spielerliste und Start.
 */
export function renderGroupLobbyInRoom({
  code = '',
  codeExpiresAt = null,
  mode = 'points',
  gameId = 'reaktion',
  stufe = 'mittel',
  hostId = '',
  players = [],
  myUserId = '',
  busy = false,
  lobbyError = '',
}) {
  const validity = code ? groupCodeValidityLabel(codeExpiresAt) : null;
  const isHost = String(hostId) === String(myUserId);
  const sorted = sortGroupPlayers(players);
  const count = sorted.length;
  const canStart = isHost && count >= GROUP_MIN_PLAYERS && !busy;

  const slots = [];
  for (let i = 0; i < GROUP_MAX_PLAYERS; i++) {
    const p = sorted[i];
    slots.push(p ? playerCard(p, { hostId }) : emptySlot(i));
  }

  const startBlock = isHost
    ? `<button type="button" class="btn-primary group-lobby-start" id="group-start-room" data-testid="group-start-room"${canStart ? '' : ' disabled'}${busy ? ' aria-busy="true"' : ''}>Starten</button>
       <p class="group-lobby-start-hint" data-testid="group-start-hint">Am besten zu dritt oder mehr · Start ab ${GROUP_MIN_PLAYERS} Spielern</p>`
  : `<p class="group-lobby-wait-host" data-testid="group-wait-host">Warte auf Gastgeber …</p>`;

  const lobbyErr = lobbyError
    ? `<p class="live-lobby-error group-lobby-error" data-testid="group-lobby-error" role="status">${escapeHtml(lobbyError)}</p>`
    : '';

  return `
    <div class="group-lobby-room" data-testid="group-lobby-room">
      ${lobbyErr}
      <div class="live-lobby-code group-lobby-code" data-testid="group-lobby-code">
        <p class="live-lobby-code__label">Gruppen-Code</p>
        <div class="live-lobby-code__row">
          <span class="live-lobby-code__value group-lobby-code__value" data-testid="group-code-value">${escapeHtml(code)}</span>
          <button type="button" class="btn-secondary btn-secondary--compact" id="group-code-copy" data-testid="group-code-copy">Kopieren</button>
        </div>
        ${validity ? `<p class="live-lobby-code__valid" data-testid="group-code-validity">${escapeHtml(validity)}</p>` : ''}
      </div>
      ${gamePickMarkup({ gameId, stufe, isHost, busy })}
      ${modeToggleMarkup({ mode, isHost, busy })}
      <p class="group-lobby-setup-hint" data-testid="group-lobby-setup-hint">${escapeHtml(groupGameLabel(gameId, stufe))} · ${escapeHtml(groupModeLabel(mode))}</p>
      <div class="group-player-grid" data-testid="group-player-grid">${slots.join('')}</div>
      ${startBlock}
      <button type="button" class="btn-link group-lobby-leave" id="group-leave-room" data-testid="group-leave-room"${busy ? ' disabled' : ''}>Verlassen</button>
    </div>`;
}

export function renderGroupLiveLobbyScreen({
  entrySegment,
  bodyHtml,
  slideIn = false,
}) {
  const slideCls = slideIn ? ' slide-in' : '';
  return `
    <div class="screen live-duell-screen live-duell-screen--group${slideCls}" data-screen="live-duell">
      <header class="nav-header">
        <button type="button" class="nav-back" id="live-duell-back" data-testid="live-duell-back">&lt; SPIELMODUS</button>
      </header>
      ${entrySegment}
      <h1 class="screen-title">Gruppe</h1>
      ${bodyHtml}
    </div>`;
}
