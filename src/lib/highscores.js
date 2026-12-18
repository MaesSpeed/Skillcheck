const KEY = 'skillcheck-highscores-v1';

const GAME_IDS = ['simon', 'rechenketten'];

export function defaultHighscores() {
  return {
    simon: [],
    rechenketten: [],
  };
}

function normalizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const score = Number(entry.score);
  const at = Number(entry.at);
  if (!Number.isFinite(score) || score < 0) return null;
  if (!Number.isFinite(at)) return null;
  return { score: Math.floor(score), at: Math.floor(at) };
}

function normalizeList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    const e = normalizeEntry(raw);
    if (e) out.push(e);
  }
  out.sort((a, b) => b.score - a.score || a.at - b.at);
  return out.slice(0, 3);
}

export function loadHighscores() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultHighscores();
    const data = JSON.parse(raw);
    const base = defaultHighscores();
    for (const id of GAME_IDS) {
      base[id] = normalizeList(data[id]);
    }
    return base;
  } catch {
    return defaultHighscores();
  }
}

export function saveHighscores(data) {
  const payload = defaultHighscores();
  for (const id of GAME_IDS) {
    payload[id] = normalizeList(data[id]);
  }
  localStorage.setItem(KEY, JSON.stringify(payload));
  return payload;
}

/** Höchster abgeschlossener Stand (Platz 1). */
export function getHighscore(gameId, data) {
  const list = data?.[gameId];
  return list?.length ? list[0].score : 0;
}

export function topRuns(gameId, data) {
  return data?.[gameId] ? [...data[gameId]] : [];
}

/**
 * Speichert einen Lauf in den Top 3 (score absteigend, bei Gleichstand älterer zuerst).
 * @returns {{ data: object, rank: number|null, isNewBest: boolean }}
 */
export function recordEndlessRun(gameId, score, data, at = Date.now()) {
  const safeScore = Math.max(0, Math.floor(score));
  const prevBest = getHighscore(gameId, data);
  const list = topRuns(gameId, data);
  const next = normalizeList([...list, { score: safeScore, at }]);
  const updated = { ...data, [gameId]: next };
  const saved = saveHighscores(updated);
  const rank = next.findIndex((e) => e.score === safeScore && e.at === at);
  const idx = rank >= 0 ? rank + 1 : null;
  const isNewBest = safeScore > prevBest;
  return { data: saved, rank: idx, isNewBest, at };
}