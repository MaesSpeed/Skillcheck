/** Startlänge Simon in der Tageschallenge. */
export const TAGESCHALLENGE_SIMON_START = 5;

/**
 * Nächste Folgenlänge nach erfolgreicher Runde (Paket-Regel).
 * @param {number} n aktuelle Länge
 */
export function nextSimonLength(n) {
  const len = Math.floor(Number(n)) || TAGESCHALLENGE_SIMON_START;
  if (len < 9) return len + 1;
  return len + 2;
}

/** Nur für Entwicklung / Screenshots. */
export function formatSimonLengths(start = TAGESCHALLENGE_SIMON_START, steps = 6) {
  const out = [];
  let n = start;
  for (let i = 0; i < steps; i += 1) {
    out.push(n);
    n = nextSimonLength(n);
  }
  return out.join(' → ');
}