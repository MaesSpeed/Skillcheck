const KEY = 'skillcheck-mix-best-v1';

/** @returns {number | null} */
export function loadMixBest() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw == null) return null;
    const n = Number(JSON.parse(raw));
    return Number.isFinite(n) ? Math.round(n) : null;
  } catch {
    return null;
  }
}

/** @param {number} total */
export function saveMixBest(total) {
  const n = Math.round(Number(total));
  if (!Number.isFinite(n) || n < 0) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(n));
  } catch {
    /* Speicher voll oder gesperrt */
  }
}

export function clearMixBest() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}