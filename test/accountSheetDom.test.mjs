import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import {
  mountAccountSheet,
  updateAccountSheet,
  updateAccountResendButton,
} from '../src/ui/accountSheet.js';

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