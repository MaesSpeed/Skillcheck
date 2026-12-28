/**
 * Kalendertag der Tageschallenge in Europe/Berlin (YYYY-MM-DD).
 */

/** @param {Date} [now] */
export function berlinDateKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Alias für Menü- und Hub-Logik (Kalendertag Europe/Berlin). */
export const getTageschallengeDateKey = berlinDateKey;

/**
 * Deterministischer 32-Bit-Seed für mulberry32 aus einem Datums-Key.
 * @param {string} dateKey YYYY-MM-DD
 */
export function dateSeedFromKey(dateKey) {
  const s = String(dateKey || '').trim();
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}