import { attachSwipeDismiss } from './attachSwipeDismiss.js';

const DEFAULT_TITLE = 'Wie heißt du?';
const DEFAULT_SUB = 'So sieht dich dein Gegner.';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');

export function mountNameSheet(container, opts, handlers) {
  let root = container.querySelector('#name-sheet-root');
  if (root) return root;
  root = document.createElement('div');
  root.id = 'name-sheet-root';
  container.appendChild(root);
  const title = opts.title || DEFAULT_TITLE;
  const sub = opts.subtitle || DEFAULT_SUB;
  const value = typeof opts.defaultName === 'string' ? opts.defaultName : '';
  const hint = opts.fromDuell
    ? '<p class="name-sheet-sheet__duell-hint" data-testid="name-sheet-duell-hint">✓ Aus deinem lokalen Duell übernommen</p>'
    : '<p class="name-sheet-sheet__duell-hint" data-testid="name-sheet-duell-hint" hidden></p>';
  root.innerHTML = `
    <div class="name-sheet-overlay" id="name-sheet" data-testid="name-sheet">
      <div class="modal-sheet name-sheet-sheet" role="dialog" aria-labelledby="name-sheet-title">
        <div class="sheet-grab" aria-hidden="true"></div>
        <div class="name-sheet-sheet__body">
          <h2 class="modal-title" id="name-sheet-title">${esc(title)}</h2>
          <p class="name-sheet-sheet__sub">${esc(sub)}</p>
          <input type="text" class="name-sheet-sheet__input" id="name-sheet-input" data-testid="name-sheet-input" maxlength="12" autocomplete="nickname" enterkeyhint="go" value="${escAttr(value)}" />
          ${hint}
          <p class="name-sheet-sheet__error" id="name-sheet-error" data-testid="name-sheet-error" hidden></p>
          <button type="button" class="btn-primary name-sheet-sheet__go" id="name-sheet-go" data-testid="name-sheet-go">Los</button>
        </div>
      </div>
    </div>`;
  const input = root.querySelector('#name-sheet-input');
  const go = root.querySelector('#name-sheet-go');
  const overlay = root.querySelector('#name-sheet');
  input.addEventListener('focus', () => input.select());
  go.addEventListener('click', () => {
    if (!go.disabled) handlers.onSubmit?.(input.value ?? '');
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!go.disabled) handlers.onSubmit?.(input.value ?? '');
    }
  });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.onDismiss?.();
  });
  const sheet = root.querySelector('.modal-sheet');
  attachSwipeDismiss(sheet, () => handlers.onDismiss?.(), {
    scrimEl: overlay,
    scrollSelector: null,
    canDismiss: () => {
      const go = root.querySelector('#name-sheet-go');
      return !go?.disabled && go?.textContent !== '…';
    },
  });
  return root;
}

export function updateNameSheetBusy(root, busy) {
  const input = root.querySelector('#name-sheet-input');
  const go = root.querySelector('#name-sheet-go');
  if (input) input.disabled = busy;
  if (go) {
    go.disabled = busy;
    go.textContent = busy ? '…' : 'Los';
  }
  if (!busy && input) input.focus({ preventScroll: true });
}

export function updateNameSheetError(root, message) {
  const el = root.querySelector('#name-sheet-error');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}

export function unmountNameSheet(container) {
  container.querySelector('#name-sheet-root')?.remove();
}