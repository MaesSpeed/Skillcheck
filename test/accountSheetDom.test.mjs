import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import {
  mountAccountSheet,
  renderAccountSheetMarkup,
  updateAccountSheet,
  updateAccountResendButton,
} from '../src/ui/accountSheet.js';

const REMOVED_GUEST_HINT =
  'E-Mail verknüpfen — MMR, Gegnerliste und Highscores bleiben erhalten und sind auf jedem Gerät synchron.';
const REMOVED_FINE = 'Ohne Passwort · Code kommt per E-Mail';

const { document } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.document = document;

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const noopHandlers = {
  onDismiss: () => {},
  onEmailInput: () => {},
  onAuthMode: () => {},
  onSendCode: () => {},
  onBackEmail: () => {},
  onResend: () => {},
  onOtpCells: () => {},
  onOtpComplete: () => {},
  onSignOut: () => {},
  onRenameStart: () => {},
  onRenameSave: () => {},
};

const baseOtpVm = {
  phase: 'otp',
  connected: false,
  playerName: 'Test',
  mmrLabel: '1.000 MMR',
  otpEmail: 'test@beispiel.de',
  resendSec: 5,
  busy: false,
  error: '',
};

const baseGuestVm = {
  phase: 'guest',
  connected: false,
  playerName: 'Test',
  mmrLabel: '1.000 MMR',
  emailInput: '',
  authMode: 'upgrade',
  busy: false,
  error: '',
  infoHint: null,
};

{
  const html = renderAccountSheetMarkup(baseGuestVm);
  record('Gast: kein Standard-Hinweistext', !html.includes(REMOVED_GUEST_HINT));
  record('Gast: kein Hinweis-Inset ohne infoHint', !html.includes('account-sheet__inset-card--hint'));
  record('Gast: kein Fine-Print', !html.includes(REMOVED_FINE));
  record('Gast: kein account-sheet__fine', !html.includes('account-sheet__fine'));

  const withHint = renderAccountSheetMarkup({
    ...baseGuestVm,
    infoHint: 'Test-Hinweis für Anmeldung',
  });
  record('Gast: infoHint rendert Inset', withHint.includes('account-sheet__inset-card--hint'));
  record('Gast: infoHint sichtbar', withHint.includes('data-testid="account-info-hint"'));
  record(
    'Gast: infoHint Inhalt',
    withHint.includes('Test-Hinweis für Anmeldung') && withHint.includes('account-sheet__info--highlight')
  );
}

{
  const connectedHtml = renderAccountSheetMarkup({
    phase: 'guest',
    connected: true,
    playerName: 'Verbunden',
    mmrLabel: '1.234 MMR',
    email: 'user@beispiel.de',
    renaming: false,
    error: '',
  });
  record('Verbunden: E-Mail-Zeile', connectedHtml.includes('data-testid="account-email-display"'));
  record('Verbunden: kein Status-Testid', !connectedHtml.includes('data-testid="account-status-line"'));
  record('Verbunden: kein Status-Dt', !/<dt>Status<\/dt>/.test(connectedHtml));
  record('Verbunden: kein Daten synchron', !connectedHtml.includes('Daten synchron'));
}

{
  const app = document.createElement('div');
  document.body.appendChild(app);
  const root = mountAccountSheet(app, baseOtpVm, noopHandlers);
  const overlay = root.querySelector('#account-sheet');
  const sheet = root.querySelector('.modal-sheet');
  const resend = root.querySelector('[data-account-resend]');

  record('OTP-Mount: Overlay vorhanden', !!overlay);
  record('OTP-Mount: modal-sheet vorhanden', !!sheet);
  record('OTP-Mount: data-account-resend', !!resend);
  record('OTP-Mount: Resend-Label mit 5s', resend?.textContent === 'Erneut senden (5s)');
  record('OTP-Mount: Resend disabled bei Cooldown', resend?.disabled === true);

  const sheetRef = sheet;
  const overlayRef = overlay;

  updateAccountSheet(root, { ...baseOtpVm, resendSec: 4, error: 'Code ungültig.' }, noopHandlers);

  record('updateAccountSheet: gleiche .modal-sheet-Node', root.querySelector('.modal-sheet') === sheetRef);
  record('updateAccountSheet: gleiche #account-sheet-Node', root.querySelector('#account-sheet') === overlayRef);
  record(
    'updateAccountSheet: Fehler nach Update sichtbar',
    root.querySelector('[data-testid="account-error"]')?.textContent?.includes('ungültig')
  );

  updateAccountResendButton(root, 3, false);
  const btn = root.querySelector('[data-account-resend]');
  record('Cooldown-Tick: Label 3s ohne Remount', btn?.textContent === 'Erneut senden (3s)' && btn?.disabled);
  record(
    'Cooldown-Tick: modal-sheet unverändert',
    root.querySelector('.modal-sheet') === sheetRef
  );

  updateAccountResendButton(root, 0, false);
  record('Cooldown Ende: Erneut senden aktiv', btn?.textContent === 'Erneut senden' && btn?.disabled === false);

  app.remove();
}

const failed = results.filter((r) => !r.ok).length;
assert.equal(failed, 0, `${failed} test(s) failed`);
console.log(`\n${results.length} checks, ${failed} failed`);