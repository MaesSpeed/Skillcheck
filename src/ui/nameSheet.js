export function renderNameSheet(opts = {}) {
  const title = opts.title || 'Dein Name';
  const value = typeof opts.defaultName === 'string' ? opts.defaultName : '';
  const error = opts.error || '';
  const busy = !!opts.busy;

  return `
    <div class="modal-overlay name-sheet-overlay" id="name-sheet" data-testid="name-sheet">
      <div class="name-sheet" role="dialog" aria-labelledby="name-sheet-title">
        <h2 class="name-sheet__title" id="name-sheet-title">${title}</h2>
        <p class="name-sheet__hint">1–12 Zeichen, für das Online-Duell sichtbar.</p>
        <label class="name-sheet__label" for="name-sheet-input">Name</label>
        <input
          type="text"
          class="name-sheet__input"
          id="name-sheet-input"
          data-testid="name-sheet-input"
          maxlength="12"
          autocomplete="nickname"
          enterkeyhint="go"
          value="${escapeAttr(value)}"
          ${busy ? 'disabled' : ''}
        />
        ${error ? `<p class="name-sheet__error" data-testid="name-sheet-error">${error}</p>` : ''}
        <button type="button" class="btn-primary name-sheet__go" id="name-sheet-go" data-testid="name-sheet-go" ${busy ? 'disabled' : ''}>
          Los
        </button>
      </div>
    </div>`;
}

function escapeAttr(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

export function bindNameSheet(root, { onSubmit, onDismiss }) {
  const input = root.querySelector('#name-sheet-input');
  const go = root.querySelector('#name-sheet-go');
  const overlay = root.querySelector('#name-sheet');

  input?.addEventListener('focus', () => input.select());

  const submit = () => {
    if (go?.disabled) return;
    onSubmit?.(input?.value ?? '');
  };

  go?.addEventListener('click', submit);
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  });

  overlay?.addEventListener('click', (e) => {
    if (e.target === overlay) onDismiss?.();
  });
}