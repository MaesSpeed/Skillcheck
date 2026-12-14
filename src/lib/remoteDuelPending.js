import { REMOTE_DUEL_ROUNDS, validateRoundMsArray } from '../games/remoteDuellRun.js';
import { normalizeStufe } from '../games/remoteGames.js';
import { parseSeed } from './parseSeed.js';

export const REMOTE_DUEL_PENDING_KEY = 'skillcheck-remote-duel-pending-v1';

export function loadRemoteDuelPending() {
  try {
    const raw = localStorage.getItem(REMOTE_DUEL_PENDING_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    const roundMs = validateRoundMsArray(p?.roundMs);
    if (!p?.duelId || p?.seed == null || !roundMs) return null;
    return {
      duelId: p.duelId,
      code: p.code ? String(p.code) : null,
      seed: parseSeed(p.seed).storage,
      roundMs,
      opponentName: p.opponentName ? String(p.opponentName).slice(0, 12) : null,
      stufe: normalizeStufe(p.stufe),
    };
  } catch {
    return null;
  }
}

export function saveRemoteDuelPending(partial) {
  const roundMs = validateRoundMsArray(partial?.roundMs);
  if (!partial?.duelId || partial?.seed == null || !roundMs) return;
  localStorage.setItem(
    REMOTE_DUEL_PENDING_KEY,
    JSON.stringify({
      duelId: partial.duelId,
      code: partial.code ? String(partial.code) : null,
      seed: parseSeed(partial.seed).storage,
      roundMs,
      opponentName: partial.opponentName ? String(partial.opponentName).slice(0, 12) : null,
      stufe: partial.stufe != null ? normalizeStufe(partial.stufe) : undefined,
    })
  );
}

export function clearRemoteDuelPending() {
  localStorage.removeItem(REMOTE_DUEL_PENDING_KEY);
}