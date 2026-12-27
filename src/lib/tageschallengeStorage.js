const KEY = 'skillcheck-tageschallenge-v1';

function loadStore() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function saveStore(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* Speicher voll oder gesperrt */
  }
}

/** @param {string} dateKey */
export function loadTageschallengeResult(dateKey) {
  if (!dateKey) return null;
  const row = loadStore()[dateKey];
  return row && typeof row === 'object' ? row : null;
}

/** @param {string} dateKey */
export function saveTageschallengeResult(dateKey, result) {
  if (!dateKey || !result || typeof result !== 'object') return;
  const store = loadStore();
  store[dateKey] = { ...result, dateKey, savedAt: Date.now() };
  saveStore(store);
}

export function clearTageschallengeStorage() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}