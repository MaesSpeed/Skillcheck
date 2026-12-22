const KEY = 'skillcheck-progress-v1';

const defaultProgress = () => ({
  signal: { passed: [], current: 1 },
  grundrechnen: { passed: [], current: 1 },
  rechenketten: { passed: [], current: 1 },
  trinkgeld: { passed: [], current: 1 },
  signalwahl: { passed: [], current: 1 },
  simon: { passed: [], current: 1 },
  geoguess: { passed: [], current: 1 },
});

function normalizeGameProgress(entry) {
  if (!entry || typeof entry !== 'object') return { passed: [], current: 1 };
  const passed = Array.isArray(entry.passed)
    ? [...new Set(entry.passed.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 9))].sort(
        (a, b) => a - b,
      )
    : [];
  const cur = Number(entry.current);
  const current = Number.isInteger(cur) && cur >= 1 && cur <= 9 ? cur : 1;
  return { ...entry, passed, current };
}

/** Ergänzt fehlende Spiele (z. B. neue Kategorien) in älteren Speicherständen. */
export function normalizeProgress(data) {
  const base = defaultProgress();
  const src = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const out = { ...src };
  for (const id of Object.keys(base)) {
    out[id] = src[id] ? normalizeGameProgress(src[id]) : base[id];
  }
  return out;
}

export function loadProgress() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultProgress();
    return normalizeProgress(JSON.parse(raw));
  } catch {
    return defaultProgress();
  }
}

export function saveProgress(progress) {
  localStorage.setItem(KEY, JSON.stringify(progress));
}

export function highestPlayableLevel(gameId, progress) {
  const g = progress[gameId];
  if (!g) return 1;
  return g.current;
}

export function markLevelPassed(gameId, level, progress) {
  const g = progress[gameId];
  if (!g.passed.includes(level)) {
    g.passed.push(level);
    g.passed.sort((a, b) => a - b);
  }
  if (level >= g.current && level < 9) {
    g.current = level + 1;
  }
  saveProgress(progress);
  return progress;
}

export function passedCount(gameId, progress) {
  return progress[gameId]?.passed?.length ?? 0;
}

export function isLevelPassed(gameId, level, progress) {
  return progress[gameId]?.passed?.includes(level) ?? false;
}