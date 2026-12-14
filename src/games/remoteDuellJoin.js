import {
  REMOTE_GAME_LIST,
  gameDisplayName,
  normalizeGame,
  normalizeStufe,
  signalScopeText,
  stufeLabel,
} from './remoteGames.js';

export const REMOTE_DUEL_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeRemoteCodeInput(raw) {
  let out = '';
  const upper = String(raw ?? '').toUpperCase();
  for (let i = 0; i < upper.length && out.length < 4; i += 1) {
    const ch = upper[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') continue;
    if (REMOTE_DUEL_CODE_CHARS.includes(ch)) out += ch;
  }
  return out;
}

export function classifyJoinByCodeError(e) {
  const msg = String(e?.message || '');
  if (msg.includes('Zu viele Fehlversuche')) return 'rate_limit';
  if (e?.code === 'offline' || e?.code === 'timeout') return 'network';
  return 'unknown';
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

export function formatLastDuelSubtitle(lastAt) {
  if (!lastAt) return 'Schon mal gespielt';
  const ms = Date.now() - new Date(lastAt).getTime();
  const days = Math.max(0, Math.floor(ms / 86400000));
  if (days <= 0) return 'letztes Duell heute';
  if (days === 1) return 'letztes Duell gestern';
  return `letztes Duell vor ${days} Tagen`;
}

export function renderRemoteCodeBoxes(code, { inputId = 'remote-code-input', testId = 'remote-code-entry' } = {}) {
  const norm = normalizeRemoteCodeInput(code).padEnd(4, ' ').slice(0, 4);
  const boxes = norm
    .split('')
    .map(
      (ch, i) =>
        `<span class="remote-code-box remote-code-box--entry" data-remote-code-slot="${i}" aria-hidden="true">${
          ch.trim() ? escapeHtml(ch) : '·'
        }</span>`
    )
    .join('');
  return `<div class="remote-code-wrap">
    <div class="remote-code-row" data-testid="${testId}">${boxes}</div>
    <input type="text" class="remote-code-input" id="${inputId}" data-testid="${inputId}"
      autocapitalize="characters" autocomplete="off" inputmode="text" maxlength="8" aria-label="Duellcode" />
  </div>`;
}

export function renderRemoteCodeEntrySheet({ code = '', error = '', busy = false }) {
  const err = error ? `<p class="name-sheet-sheet__error" data-testid="remote-code-error">${escapeHtml(error)}</p>` : '<p class="name-sheet-sheet__error" data-testid="remote-code-error" hidden></p>';
  const busyAttr = busy ? ' aria-busy="true"' : '';
  return `
    <div class="remote-sheet-overlay" data-testid="remote-code-sheet"${busyAttr}>
      <div class="modal-sheet name-sheet-sheet" role="dialog" aria-labelledby="remote-code-title">
        <div class="sheet-grab" aria-hidden="true"></div>
        <div class="name-sheet-sheet__body">
          <h2 class="modal-title" id="remote-code-title">Code eingeben</h2>
          <p class="name-sheet-sheet__sub">4 Zeichen vom Einladenden</p>
          ${renderRemoteCodeBoxes(code)}
          ${err}
          <button type="button" class="btn-link" id="remote-code-cancel" data-testid="remote-code-cancel">Abbrechen</button>
        </div>
      </div>
    </div>`;
}

export function renderRemoteAcceptSheet({
  creatorName,
  playerName = '',
  hasStoredName = false,
  nameError = '',
  busy = false,
  game = 'signal',
  stufe = 'mittel',
}) {
  const title = `${escapeHtml(creatorName || 'Gegner')} fordert dich heraus`;
  const g = normalizeGame(game);
  const s = normalizeStufe(stufe);
  const gameRow = REMOTE_GAME_LIST.find((x) => x.id === g) || REMOTE_GAME_LIST[0];
  const badgeCls = s;
  const gameCard = `<div class="mk-gcard" data-testid="remote-accept-game-card">
    <span class="ic" aria-hidden="true">${gameRow.icon}</span>
    <div class="mk-gcard__text">
      <b>${escapeHtml(gameDisplayName(g))}<span class="mk-badge badge-stufe ${badgeCls}">${escapeHtml(stufeLabel(s).toUpperCase())}</span></b>
      <small>${escapeHtml(signalScopeText(s))}</small>
    </div>
  </div>`;
  const nameBlock = hasStoredName
    ? ''
    : `<input type="text" class="name-sheet-sheet__input" id="remote-accept-name" data-testid="remote-accept-name" maxlength="12" autocomplete="nickname" enterkeyhint="go" placeholder="Dein Name" value="${escapeHtml(playerName)}" />
       <p class="name-sheet-sheet__error" id="remote-accept-name-error" data-testid="remote-accept-name-error"${nameError ? '' : ' hidden'}>${escapeHtml(nameError)}</p>`;
  const goDisabled = !hasStoredName && !normalizePlayerNameLocal(playerName) ? ' disabled' : '';
  const busyAttr = busy ? ' disabled aria-busy="true"' : '';
  return `
    <div class="remote-sheet-overlay" data-testid="remote-accept-sheet">
      <div class="modal-sheet name-sheet-sheet" role="dialog" aria-labelledby="remote-accept-title">
        <div class="sheet-grab" aria-hidden="true"></div>
        <div class="name-sheet-sheet__body">
          <h2 class="modal-title" id="remote-accept-title">${title}</h2>
          <p class="name-sheet-sheet__sub">Gleiche Aufgaben für dich und ${escapeHtml(creatorName || 'Gegner')}.</p>
          ${gameCard}
          ${nameBlock}
          <button type="button" class="btn-primary name-sheet-sheet__go" id="remote-accept-go" data-testid="remote-accept-go"${goDisabled}${busyAttr}>${busy ? '…' : 'Annehmen'}</button>
          <button type="button" class="btn-link" id="remote-accept-cancel" data-testid="remote-accept-cancel">Abbrechen</button>
        </div>
      </div>
    </div>`;
}

function normalizePlayerNameLocal(raw) {
  const trimmed = String(raw ?? '').trim();
  return trimmed.length >= 1 && trimmed.length <= 12 ? trimmed : null;
}

function opponentCard(o, { challengeAsk = null, actionsBlocked = false } = {}) {
  const initial = escapeHtml(String(o.name || 'G').trim().charAt(0).toUpperCase() || 'G');
  const sub = formatLastDuelSubtitle(o.last_duel_at);
  const askInline =
    challengeAsk?.id === o.id
      ? `<div class="remote-opponent-row__ask" data-testid="remote-challenge-ask">
           <span class="remote-opponent-row__ask-text">Gegen ${escapeHtml(challengeAsk.name || 'Gegner')}? 5 neue Runden</span>
           <button type="button" class="btn-secondary btn-secondary--compact" id="remote-challenge-go" data-testid="remote-challenge-go">Los</button>
         </div>`
      : '';
  const chDisabled = actionsBlocked ? ' disabled' : '';
  return `
    <div class="progress-card remote-opponent-card" data-testid="remote-opponent-row">
      <div class="remote-run-card__row">
        <div class="remote-run-card__avatar" aria-hidden="true">${initial}</div>
        <div class="remote-run-card__text">
          <div class="remote-run-card__title">${escapeHtml(o.name || 'Gegner')}</div>
          <div class="remote-run-card__sub">${escapeHtml(sub)}</div>
        </div>
        <button type="button" class="btn-secondary remote-opponent-pill" data-remote-challenge-id="${o.id}" data-testid="remote-challenge"${chDisabled}>Herausfordern</button>
      </div>
      ${askInline}
    </div>`;
}

export function renderRemoteOpponentsList(
  opponents,
  { compact = false, challengeAsk = null, limit = 0, actionsBlocked = false, showSection = false } = {}
) {
  const list = limit > 0 ? opponents.slice(0, limit) : opponents;
  if (!list?.length) {
    return '<p class="remote-opponents-empty" data-testid="remote-opponents-empty">Noch keine Gegner</p>';
  }
  const section = showSection
    ? '<div class="section-label remote-invite-section"><span>LETZTE GEGNER</span></div>'
    : '';
  const cls = compact ? 'remote-opponents remote-opponents--compact' : 'remote-opponents';
  const rows = list.map((o) => opponentCard(o, { challengeAsk, actionsBlocked })).join('');
  return `${section}<div class="${cls}" data-testid="remote-opponents-list">${rows}</div>`;
}

export function inviteOpponentLimit() {
  if (typeof globalThis.window === 'undefined') return 3;
  return globalThis.window.innerHeight < 540 ? 2 : 3;
}
