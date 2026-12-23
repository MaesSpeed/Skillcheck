import {
  OTP_RESEND_COOLDOWN_SEC,
  initialsFromName,
  isPlausibleEmail,
  mapOtpError,
  otpCodeFromCells,
  parseOtpPaste,
} from '../lib/accountAuth.js';

const PERSON_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/></svg>`;
const MAIL_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>`;

import { attachSwipeDismiss } from './attachSwipeDismiss.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');

/** Avatar mit Initiale für Spielmodus (Draft: blauer Kreis, kein Status-Punkt). */
export function spielmodusAccountButtonHtml(playerName) {
  const letter = initialsFromName(playerName);
  return `<button type="button" class="account-fab account-fab--spielmodus" id="account-fab" data-testid="account-fab" aria-label="Konto">
    <svg class="account-fab__initial" width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
      <circle cx="22" cy="22" r="20.25" fill="rgba(10, 18, 40, 0.94)" stroke="#5b9dff" stroke-width="1.5"/>
      <text x="12.5" y="31.5" fill="#7eb0ff" font-family="Sora, system-ui, sans-serif" font-weight="700" font-size="26">${esc(letter)}</text>
    </svg>
    <span class="visually-hidden">Konto</span>
  </button>`;
}

/** @param {{ connected: boolean }} auth */
export function accountButtonHtml(auth) {
  const dotCls = auth?.connected
    ? 'account-fab__dot account-fab__dot--connected'
    : 'account-fab__dot account-fab__dot--guest';
  const dotLabel = auth?.connected ? 'Konto verbunden' : 'Gast-Konto';
  return `<button type="button" class="account-fab" id="account-fab" data-testid="account-fab" aria-label="Konto">
    <span class="${dotCls}" data-testid="account-fab-dot" aria-hidden="true">${auth?.connected ? '✓' : ''}</span>
    <span class="account-fab__icon">${PERSON_ICON}</span>
    <span class="visually-hidden">${esc(dotLabel)}</span>
  </button>`;
}

function modeTabsHtml(active) {
  const up = active === 'upgrade' ? ' account-sheet__tab--active' : '';
  const signInCls = active === 'signin' ? ' account-sheet__tab--active' : '';
  return `<div class="account-sheet__tabs" role="tablist" aria-label="Anmeldemodus">
    <button type="button" class="account-sheet__tab${up}" data-account-mode="upgrade" role="tab" aria-selected="${active === 'upgrade'}">Konto sichern</button>
    <button type="button" class="account-sheet__tab${signInCls}" data-account-mode="signin" role="tab" aria-selected="${active === 'signin'}">Schon ein Konto? Anmelden</button>
  </div>`;
}

function otpInputsHtml() {
  return Array.from({ length: 6 }, (_, i) => {
    const ac = i === 0 ? ' autocomplete="one-time-code"' : '';
    return `<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" class="account-sheet__otp-cell" data-otp-idx="${i}" data-testid="account-otp-${i}"${ac} aria-label="Ziffer ${i + 1}" />`;
  }).join('');
}

/** @param {number} sec */
export function resendButtonLabel(sec) {
  const n = Math.max(0, Number(sec) || 0);
  return n > 0 ? `Erneut senden (${n}s)` : 'Erneut senden';
}

/** @param {HTMLElement | null | undefined} root @param {number} resendSec @param {boolean} busy */
export function updateAccountResendButton(root, resendSec = 0, busy = false) {
  const btn = root?.querySelector?.('[data-account-resend]');
  if (!btn) return;
  const sec = Math.max(0, Number(resendSec) || 0);
  btn.disabled = busy || sec > 0;
  btn.textContent = resendButtonLabel(sec);
}

function profileCardHtml({ playerName, mmrLabel, pill, pillClass }) {
  return `<div class="account-sheet__profile">
    <div class="account-sheet__avatar" aria-hidden="true">${esc(initialsFromName(playerName))}</div>
    <div class="account-sheet__profile-main">
      <p class="account-sheet__name" data-testid="account-player-name">${esc(playerName)}</p>
      <span class="account-sheet__pill ${pillClass}" data-testid="account-pill">${esc(pill)}</span>
    </div>
    <div class="account-sheet__mmr" data-testid="account-mmr">${esc(mmrLabel)}</div>
  </div>`;
}

const ACCOUNT_SHEET_HEAD_INNER = `<div class="sheet-grab" aria-hidden="true"></div>
      <div class="account-sheet__head">
        <p class="account-sheet__kicker" id="account-sheet-title">KONTO</p>
        <button type="button" class="account-sheet__close" data-account-close aria-label="Schließen">×</button>
      </div>`;

/** @param {Record<string, unknown>} vm */
function accountSheetLayout(vm) {
  const phase = vm.phase || 'guest';
  const connected = !!vm.connected;

  if (phase === 'success') {
    return {
      sheetClass: 'modal-sheet account-sheet',
      bodyHtml: `<div class="account-sheet__body account-sheet__body--success" data-testid="account-success">
          <p class="account-sheet__success-title">${esc(vm.successTitle || 'E-Mail verknüpft!')}</p>
          <p class="account-sheet__success-sub">${esc(vm.successSub || 'Dein Fortschritt ist gesichert.')}</p>
        </div>`,
    };
  }

  const guestBody = () => {
    const mode = vm.authMode === 'signin' ? 'signin' : 'upgrade';
    const email = escAttr(vm.emailInput || '');
    const canSend = isPlausibleEmail(vm.emailInput);
    const sendDisabled = vm.busy || !canSend ? ' disabled' : '';
    const hint =
      vm.infoHint != null
        ? `<div class="account-sheet__inset-card account-sheet__inset-card--hint"><p class="account-sheet__info account-sheet__info--highlight" data-testid="account-info-hint">${esc(vm.infoHint)}</p></div>`
        : '';
    return `${profileCardHtml({
      playerName: vm.playerName || 'Spieler',
      mmrLabel: vm.mmrLabel || '1.000 MMR',
      pill: 'Gast-Konto',
      pillClass: 'account-sheet__pill--guest',
    })}
    ${hint}
    ${modeTabsHtml(mode)}
    <label class="account-sheet__label" for="account-email-input">E-Mail</label>
    <input type="email" class="account-sheet__input" id="account-email-input" data-testid="account-email-input"
      autocomplete="email" inputmode="email" placeholder="name@beispiel.de" value="${email}" />
    <button type="button" class="btn-primary account-sheet__primary" data-account-send-code data-testid="account-send-code"${sendDisabled}>Code senden</button>
    <p class="account-sheet__error" data-testid="account-error" ${vm.error ? '' : 'hidden'}>${esc(vm.error || '')}</p>`;
  };

  const otpBody = () => {
    const resendSec = vm.resendSec ?? 0;
    const resendDisabled = vm.busy || resendSec > 0;
    const resendLabel = resendButtonLabel(resendSec);
    const status = vm.busy ? 'Wird geprüft …' : '6-stelliger Code';
    return `<div class="account-sheet__inset-card account-sheet__inset-card--otp-banner" data-testid="account-otp-banner"><p class="account-sheet__otp-banner">${MAIL_ICON}<span>Code an <strong>${esc(vm.otpEmail || '')}</strong> gesendet · <button type="button" class="account-sheet__link" data-account-back-email>Zurück</button></span></p></div>
    <div class="account-sheet__otp-row" data-testid="account-otp-row">${otpInputsHtml()}</div>
    <div class="account-sheet__otp-meta">
      <span data-testid="account-otp-status">${esc(status)}</span>
      <button type="button" class="account-sheet__link" data-account-resend data-testid="account-resend"${resendDisabled ? ' disabled' : ''}>${esc(resendLabel)}</button>
    </div>
    <p class="account-sheet__error" data-testid="account-error" ${vm.error ? '' : 'hidden'}>${esc(vm.error || '')}</p>`;
  };

  const connectedBody = () => {
    return `${profileCardHtml({
      playerName: vm.playerName || 'Spieler',
      mmrLabel: vm.mmrLabel || '1.000 MMR',
      pill: '✓ Verbunden',
      pillClass: 'account-sheet__pill--connected',
    })}
    <div class="account-sheet__inset-card account-sheet__inset-card--meta">
      <dl class="account-sheet__meta">
        <div><dt>E-Mail</dt><dd data-testid="account-email-display">${esc(vm.email || '')}</dd></div>
      </dl>
    </div>
    <div class="account-sheet__rename" data-testid="account-rename-wrap" ${vm.renaming ? '' : 'hidden'}>
      <input type="text" class="account-sheet__input" id="account-rename-input" data-testid="account-rename-input" maxlength="12" autocomplete="nickname" value="${escAttr(vm.renameValue || vm.playerName || '')}" />
      <button type="button" class="btn-primary account-sheet__primary" data-account-rename-save data-testid="account-rename-save">Speichern</button>
    </div>
    <div class="account-sheet__actions">
      <button type="button" class="btn-secondary account-sheet__action" data-account-rename data-testid="account-rename-btn">Name ändern</button>
      <button type="button" class="btn-secondary account-sheet__action account-sheet__action--danger" data-account-signout data-testid="account-signout">Abmelden</button>
    </div>
    <p class="account-sheet__error" data-testid="account-error" ${vm.error ? '' : 'hidden'}>${esc(vm.error || '')}</p>`;
  };

  let body = '';
  let sheetMod = 'modal-sheet account-sheet';
  if (connected) body = connectedBody();
  else if (phase === 'otp') body = otpBody();
  else {
    body = guestBody();
    sheetMod += ' account-sheet--guest-fit';
  }

  return {
    sheetClass: sheetMod,
    bodyHtml: `<div class="account-sheet__body">${body}</div>`,
  };
}

/** @param {Record<string, unknown>} vm */
export function modalSheetClassName(vm) {
  return accountSheetLayout(vm).sheetClass;
}

/** @param {Record<string, unknown>} vm */
export function renderModalSheetInner(vm) {
  const { bodyHtml } = accountSheetLayout(vm);
  return `${ACCOUNT_SHEET_HEAD_INNER}${bodyHtml}`;
}

/** @param {Record<string, unknown>} vm */
export function renderAccountSheetMarkup(vm) {
  const { sheetClass } = accountSheetLayout(vm);
  return `<div class="account-sheet-overlay" id="account-sheet" data-testid="account-sheet">
    <div class="account-sheet-scrim" data-account-scrim></div>
    <div class="${sheetClass}" role="dialog" aria-labelledby="account-sheet-title">
      ${renderModalSheetInner(vm)}
    </div>
  </div>`;
}

export function mountAccountSheet(container, vm, handlers) {
  let root = container.querySelector('#account-sheet-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'account-sheet-root';
    container.appendChild(root);
  }
  root.innerHTML = renderAccountSheetMarkup(vm);
  bindAccountSheet(root, vm, handlers);
  return root;
}

export function updateAccountSheet(root, vm, handlers) {
  if (!root) return;
  const emailEl = root.querySelector('#account-email-input');
  const emailFocused = document.activeElement === emailEl;
  const emailSel = emailFocused ? [emailEl.selectionStart, emailEl.selectionEnd] : null;
  const otpFocus = document.activeElement?.matches?.('[data-otp-idx]')
    ? Number(document.activeElement.dataset.otpIdx)
    : -1;

  const overlay = root.querySelector('#account-sheet');
  const sheet = root.querySelector('.modal-sheet');
  const mounted = !!(overlay && sheet);

  if (mounted) {
    sheet.className = modalSheetClassName(vm);
    sheet.innerHTML = renderModalSheetInner(vm);
    bindAccountSheet(root, vm, handlers, { skipOverlay: true });
  } else {
    root.innerHTML = renderAccountSheetMarkup(vm);
    bindAccountSheet(root, vm, handlers);
  }

  if (vm.phase === 'otp' && otpFocus >= 0) {
    const cell = root.querySelector(`[data-otp-idx="${otpFocus}"]`);
    cell?.focus({ preventScroll: true });
  } else if (emailFocused && vm.phase === 'guest') {
    const next = root.querySelector('#account-email-input');
    next?.focus({ preventScroll: true });
    if (next && emailSel) {
      try {
        next.setSelectionRange(emailSel[0], emailSel[1]);
      } catch {
        /* ignore */
      }
    }
  }
}

/** @param {Record<string, unknown>} vm @param {{ skipOverlay?: boolean }} [opts] */
function bindAccountSheet(root, vm, handlers, opts = {}) {
  if (!opts.skipOverlay) {
    let scrimPointer = false;

    root.querySelector('[data-account-scrim]')?.addEventListener('pointerdown', (e) => {
      scrimPointer = e.target === e.currentTarget;
    });
    root.querySelector('[data-account-scrim]')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget && scrimPointer) handlers.onDismiss?.();
      scrimPointer = false;
    });
  }

  root.querySelector('[data-account-close]')?.addEventListener('click', () => handlers.onDismiss?.());

  root.querySelector('[data-account-send-code]')?.addEventListener('click', () => {
    const input = root.querySelector('#account-email-input');
    handlers.onSendCode?.(input?.value ?? '');
  });

  const emailInput = root.querySelector('#account-email-input');
  emailInput?.addEventListener('input', (e) => handlers.onEmailInput?.(e.target.value));

  root.querySelectorAll('[data-account-mode]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onAuthMode?.(btn.dataset.accountMode));
  });

  root.querySelector('[data-account-back-email]')?.addEventListener('click', () => handlers.onBackEmail?.());
  root.querySelector('[data-account-resend]')?.addEventListener('click', () => handlers.onResend?.());

  root.querySelector('[data-account-signout]')?.addEventListener('click', () => handlers.onSignOut?.());
  root.querySelector('[data-account-rename]')?.addEventListener('click', () => handlers.onRenameStart?.());
  root.querySelector('[data-account-rename-save]')?.addEventListener('click', () => {
    const input = root.querySelector('#account-rename-input');
    handlers.onRenameSave?.(input?.value ?? '');
  });

  bindOtpCells(root, handlers);

  const sheet = root.querySelector('.modal-sheet');
  attachSwipeDismiss(sheet, () => handlers.onDismiss?.(), {
    scrimEl: root.querySelector('[data-account-scrim]'),
    scrollSelector: '.account-sheet__body',
    canDismiss: () => !vm.busy,
  });
}

function bindOtpCells(root, handlers) {
  const cells = [...root.querySelectorAll('[data-otp-idx]')];
  if (!cells.length) return;

  const focusIdx = (i) => {
    const el = cells[Math.max(0, Math.min(5, i))];
    el?.focus({ preventScroll: true });
    el?.select?.();
  };

  cells.forEach((cell, idx) => {
    cell.addEventListener('input', () => {
      const val = cell.value.replace(/\D/g, '').slice(-1);
      cell.value = val;
      const digits = cells.map((c) => c.value.replace(/\D/g, '').slice(-1));
      if (val && idx < 5) focusIdx(idx + 1);
      handlers.onOtpCells?.(digits);
      const code = otpCodeFromCells(digits);
      if (code.length === 6) handlers.onOtpComplete?.(code);
    });
    cell.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !cell.value && idx > 0) {
        e.preventDefault();
        focusIdx(idx - 1);
        cells[idx - 1].value = '';
        handlers.onOtpCells?.(cells.map((c) => c.value));
      }
    });
    cell.addEventListener('paste', (e) => {
      e.preventDefault();
      const parsed = parseOtpPaste(e.clipboardData?.getData('text') || '');
      if (!parsed) return;
      parsed.forEach((d, i) => {
        if (cells[i]) cells[i].value = d;
      });
      handlers.onOtpCells?.(parsed);
      handlers.onOtpComplete?.(parsed.join(''));
      focusIdx(5);
    });
  });
}

export function unmountAccountSheet(container) {
  container.querySelector('#account-sheet-root')?.remove();
}

export { mapOtpError, OTP_RESEND_COOLDOWN_SEC, isPlausibleEmail, parseOtpPaste, otpCodeFromCells };