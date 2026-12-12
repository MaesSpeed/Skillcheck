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
  const err = error ? `<p class="remote-code-error" data-testid="remote-code-error">${escapeHtml(error)}</p>` : '';
  const busyAttr = busy ? ' aria-busy="true"' : '';
  return `
    <div class="remote-sheet-overlay" data-testid="remote-code-sheet"${busyAttr}>
      <div class="modal-sheet remote-join-sheet" role="dialog" aria-labelledby="remote-code-title">
        <div class="sheet-grab" aria-hidden="true"></div>
        <h2 class="modal-title" id="remote-code-title">Code eingeben</h2>
        <p class="remote-join-sheet__sub">4 Zeichen vom Einladenden</p>
        ${renderRemoteCodeBoxes(code)}
        ${err}
        <button type="button" class="btn-link" id="remote-code-cancel" data-testid="remote-code-cancel">Abbrechen</button>
      </div>
    </div>`;
}

export function renderRemoteAcceptSheet({
  creatorName,
  playerName = '',
  hasStoredName = false,
  nameError = '',
  busy = false,
}) {
  const title = `${escapeHtml(creatorName || 'Gegner')} fordert dich heraus`;
  const nameBlock = hasStoredName
    ? ''
    : `<input type="text" class="name-sheet-sheet__input" id="remote-accept-name" data-testid="remote-accept-name" maxlength="12" autocomplete="nickname" enterkeyhint="go" value="${escapeHtml(playerName)}" />
       <p class="name-sheet-sheet__error" id="remote-accept-name-error" data-testid="remote-accept-name-error"${nameError ? '' : ' hidden'}>${escapeHtml(nameError)}</p>`;
  const goDisabled = !hasStoredName && !normalizePlayerNameLocal(playerName) ? ' disabled' : '';
  const busyAttr = busy ? ' disabled aria-busy="true"' : '';
  return `
    <div class="remote-sheet-overlay" data-testid="remote-accept-sheet">
      <div class="modal-sheet remote-join-sheet" role="dialog" aria-labelledby="remote-accept-title">
        <div class="sheet-grab" aria-hidden="true"></div>
        <h2 class="modal-title" id="remote-accept-title">${title}</h2>
        <p class="remote-join-sheet__sub">Signal · 5 Runden</p>
        ${nameBlock}
        <button type="button" class="btn-primary" id="remote-accept-go" data-testid="remote-accept-go"${goDisabled}${busyAttr}>${busy ? '…' : 'Los'}</button>
        <button type="button" class="btn-link" id="remote-accept-cancel" data-testid="remote-accept-cancel">Abbrechen</button>
      </div>
    </div>`;
}

function normalizePlayerNameLocal(raw) {
  const trimmed = String(raw ?? '').trim();
  return trimmed.length >= 1 && trimmed.length <= 12 ? trimmed : null;
}

export function renderRemoteOpponentsList(opponents, { compact = false, challengeAsk = null } = {}) {
  if (!opponents?.length) {
    return '<p class="remote-opponents-empty" data-testid="remote-opponents-empty">Noch keine Gegner</p>';
  }
  const cls = compact ? 'remote-opponents remote-opponents--compact' : 'remote-opponents';
  const rows = opponents
    .map(
      (o) => `
      <div class="remote-opponent-row" data-testid="remote-opponent-row">
        <span class="remote-opponent-row__name">${escapeHtml(o.name || 'Gegner')}</span>
        <button type="button" class="btn-link remote-opponent-challenge" data-remote-challenge-id="${o.id}" data-testid="remote-challenge">Herausfordern</button>
      </div>`
    )
    .join('');
  const ask =
    challengeAsk && opponents.some((o) => o.id === challengeAsk.id)
      ? `<p class="remote-challenge-ask" data-testid="remote-challenge-ask">Neues Duell gegen ${escapeHtml(challengeAsk.name)}? Du spielst 5 neue Runden</p>
         <button type="button" class="btn-primary" id="remote-challenge-go" data-testid="remote-challenge-go">Los</button>`
      : '';
  return `<div class="${cls}" data-testid="remote-opponents-list">${rows}</div>${ask}`;
}

export function renderRemoteTurnRow({ duelId, opponentName }) {
  return `<button type="button" class="remote-turn-row btn-secondary" data-remote-turn-id="${duelId}" data-testid="remote-turn-row">
    Du bist dran: ${escapeHtml(opponentName || 'Gegner')} · Spielen
  </button>`;
}