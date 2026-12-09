/**
 * Simon Says: wachsende Folgen auf Feldern 0–8, kein Feld direkt hinter sich selbst.
 */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickCell(rng, exclude) {
  let cell;
  do {
    cell = Math.floor(rng() * 9);
  } while (exclude != null && cell === exclude);
  return cell;
}

/**
 * Erzeugt die volle Folge bis goalLength (Präfix für kürzere Runden ist der Anfang).
 * @param {number} goalLength
 * @param {number} [seed]
 */
export function buildSimonSequence(goalLength, seed) {
  const rng = seed != null ? mulberry32(seed) : () => Math.random();
  const seq = [];
  for (let i = 0; i < goalLength; i++) {
    seq.push(pickCell(rng, i > 0 ? seq[i - 1] : null));
  }
  return seq;
}

export function sequencePrefix(seq, length) {
  return seq.slice(0, length);
}

export function validateSimonSequence(seq) {
  if (!Array.isArray(seq) || !seq.length) return false;
  for (const c of seq) {
    if (!Number.isInteger(c) || c < 0 || c > 8) return false;
  }
  for (let i = 1; i < seq.length; i++) {
    if (seq[i] === seq[i - 1]) return false;
  }
  return true;
}

/** Prüft, dass Folge n+1 mit Folge n beginnt (gleicher Seed, wachsende Länge). */
/** Ms vom Start der Wiedergabe (erstes Aufleuchten) bis is-turn, ohne Pause nach dem letzten Feld. */
export function simonInputReadyDelayMs(
  sequenceLength,
  litMs,
  gapMs,
  playbackPauseMs = 350,
  turnDelayMs = 150
) {
  const delay = playbackPauseMs + sequenceLength * (litMs + gapMs);
  return delay - gapMs + turnDelayMs;
}

export function checkPrefixProperty(goalLength, seed, runs = 40) {
  const full = buildSimonSequence(goalLength, seed);
  for (let len = 1; len < goalLength; len++) {
    const shorter = buildSimonSequence(len, seed);
    const prefix = full.slice(0, len);
    if (shorter.length !== prefix.length || shorter.some((v, i) => v !== prefix[i])) {
      return false;
    }
  }
  return true;
}