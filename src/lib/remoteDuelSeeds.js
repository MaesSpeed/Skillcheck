import { parseSeed } from './parseSeed.js';
import { normalizeGame, normalizeStufe } from '../games/remoteGames.js';

const STORAGE_KEY = 'skillcheck-remote-duel-seeds-v1';

function loadMap() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export function rememberDuelSeed(duelId, seed, opponentName, code, extra = {}) {
  if (!duelId || seed == null) return;
  const map = loadMap();
  const prev = map[duelId] || {};
  map[duelId] = {
    seed: parseSeed(seed).storage,
    opponentName:
      opponentName != null ? String(opponentName).slice(0, 12) : prev.opponentName || '',
    code: code != null ? String(code).toUpperCase().slice(0, 4) : prev.code || '',
    stufe: extra.stufe != null ? normalizeStufe(extra.stufe) : prev.stufe || 'mittel',
    game: extra.game != null ? normalizeGame(extra.game) : prev.game || 'signal',
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
}

export function loadDuelSeedMeta(duelId) {
  if (!duelId) return null;
  const row = loadMap()[duelId];
  if (!row?.seed) return null;
  return {
    seed: row.seed,
    opponentName: row.opponentName || '',
    code: row.code ? String(row.code).toUpperCase() : '',
    stufe: normalizeStufe(row.stufe),
    game: normalizeGame(row.game),
  };
}

export function forgetDuelSeed(duelId) {
  if (!duelId) return;
  const map = loadMap();
  if (!map[duelId]) return;
  delete map[duelId];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
}