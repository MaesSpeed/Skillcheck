/** @param {string} raw */
export function isPlausibleEmail(raw) {
  const email = String(raw || '').trim();
  if (email.length < 5 || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** @param {unknown} err */
export function isEmailExistsError(err) {
  const code = String(err?.code || err?.error_code || '').toLowerCase();
  if (code === 'email_exists') return true;
  const msg = String(err?.message || err?.msg || err?.error_description || '').toLowerCase();
  return (
    msg.includes('already been registered') ||
    msg.includes('already registered') ||
    msg.includes('email address has already')
  );
}

/** @param {unknown} err */
export function mapOtpError(err) {
  const code = String(err?.code || '').toLowerCase();
  if (code === 'offline') return 'Keine Netzwerkverbindung. Bitte erneut versuchen.';
  if (code === 'timeout') return 'Zeitüberschreitung. Bitte erneut versuchen.';
  if (code === 'rate') return 'Zu viele Anfragen. Bitte kurz warten und es dann noch einmal versuchen.';

  const msg = String(err?.message || err?.msg || err?.error_description || '').toLowerCase();
  if (!msg) return 'Das hat nicht geklappt. Bitte erneut versuchen.';
  if (msg.includes('invalid') || msg.includes('otp') || msg.includes('token')) {
    return 'Code ungültig oder abgelaufen. Bitte neu eingeben oder erneut senden.';
  }
  if (msg.includes('expired')) return 'Code abgelaufen. Bitte „Erneut senden“ tippen.';
  if (msg.includes('rate') || msg.includes('too many')) {
    return 'Zu viele Versuche. Bitte kurz warten.';
  }
  return 'Das hat nicht geklappt. Bitte erneut versuchen.';
}

/** @param {string} text */
export function parseOtpPaste(text) {
  const digits = String(text || '').replace(/\D/g, '').slice(0, 6);
  return digits.length === 6 ? digits.split('') : null;
}

/** @param {string[]} cells */
export function otpCodeFromCells(cells) {
  return cells.map((c) => String(c || '').replace(/\D/g, '').slice(-1)).join('');
}

export const OTP_RESEND_COOLDOWN_SEC = 30;

/** Initialen aus Spielername (1–2 Buchstaben). */
export function initialsFromName(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}