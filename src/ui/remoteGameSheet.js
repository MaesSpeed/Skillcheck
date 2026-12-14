import {
  REMOTE_GAME_LIST,
  REMOTE_STUFEN,
  checkIcon,
  gameDisplayName,
  normalizeGame,
  normalizeStufe,
  signalInfoText,
  stufeLabel,
} from '../games/remoteGames.js';

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

export function renderRemoteGameSheet({
  title = 'Neues Duell',
  ctaLabel = 'Duell starten',
  game = 'signal',
  stufe = 'mittel',
  busy = false,
}) {
  const selGame = normalizeGame(game);
  const selStufe = normalizeStufe(stufe);
  const infoName = gameDisplayName(selGame);
  const infoScope = signalInfoText(selStufe);

  const rows = REMOTE_GAME_LIST.map((g) => {
    const on = g.id === selGame && g.online;
    const disabled = !g.online;
    const soon = disabled
      ? '<span class="mk-li__soon">Bald</span>'
      : `<span class="rd" aria-hidden="true">${checkIcon}</span>`;
    return `<button type="button" class="mk-li${on ? ' on' : ''}${disabled ? ' mk-li--off' : ''}" data-remote-pick-game="${g.id}" data-testid="remote-pick-game-${g.id}"${disabled ? ' disabled' : ''}>
      <span class="ic" aria-hidden="true">${g.icon}</span>
      <span class="t"><b>${escapeHtml(g.name)}</b><small>${escapeHtml(g.bereich)}</small></span>
      ${soon}
    </button>`;
  }).join('');

  const seg = REMOTE_STUFEN.map((s) => {
    const on = s === selStufe ? ' on' : '';
    const cls = s === 'leicht' ? 'lt' : s === 'schwer' ? 'sc' : 'md';
    return `<button type="button" class="${cls}${on}" data-remote-pick-stufe="${s}" data-testid="remote-pick-stufe-${s}"><i aria-hidden="true"></i>${escapeHtml(stufeLabel(s))}</button>`;
  }).join('');

  const busyAttr = busy ? ' disabled aria-busy="true"' : '';

  return `
    <div class="remote-sheet-overlay" data-testid="remote-game-sheet"${busy ? ' aria-busy="true"' : ''}>
      <div class="modal-sheet name-sheet-sheet" role="dialog" aria-labelledby="remote-game-sheet-title">
        <div class="sheet-grab" aria-hidden="true"></div>
        <div class="name-sheet-sheet__body remote-game-sheet__body">
          <div class="remote-game-sheet__main">
            <h2 class="modal-title" id="remote-game-sheet-title">${escapeHtml(title)}</h2>
            <div class="mk-lbl">SPIEL</div>
            <div class="mk-list" data-testid="remote-game-list">${rows}</div>
            <div class="mk-lbl">STUFE</div>
            <div class="mk-seg" data-testid="remote-stufe-seg">${seg}</div>
            <p class="mk-info" data-testid="remote-game-info"><b>${escapeHtml(infoName)}</b><span>· ${escapeHtml(infoScope)}</span></p>
          </div>
          <div class="remote-game-sheet__cta">
            <button type="button" class="btn-primary name-sheet-sheet__go" id="remote-game-sheet-go" data-testid="remote-game-sheet-go"${busyAttr}>${busy ? '…' : escapeHtml(ctaLabel)}</button>
          </div>
        </div>
      </div>
    </div>`;
}