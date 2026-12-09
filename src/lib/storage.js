const KEY = 'skillcheck-progress-v1';

const defaultProgress = () => ({
  signal: { passed: [], current: 1 },
  grundrechnen: { passed: [], current: 1 },
  rechenketten: { passed: [], current: 1 },
  trinkgeld: { passed: [], current: 1 },
  signalwahl: { passed: [], current: 1 },
  simon: { passed: [], current: 1 },
});

export function loadProgress() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultProgress();
    const data = JSON.parse(raw);
    return { ...defaultProgress(), ...data };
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