import { liveCodeValidityLabel, normalizeLiveCodeInput } from './liveDuellDisplay.js';
import { stufeLabel } from '../games/remoteGames.js';

/** @type {readonly string[]} color_index 0..5 */
export const GROUP_PLAYER_COLOR_HEX = Object.freeze([
  '#2ed3c6',
  '#a78bfa',
  '#f59e0b',
  '#fb7185',
  '#60a5fa',
  '#34d399',
]);

export function normalizeGroupCodeInput(raw) {
  return normalizeLiveCodeInput(raw);
}

export { liveCodeValidityLabel as groupCodeValidityLabel };

/** @param {'points' | 'lms' | string | null | undefined} mode */
export function groupModeLabel(mode) {
  if (mode === 'lms') return 'Last Man Standing';
  return 'Punkte (5 Runden)';
}

/** @param {string | null | undefined} gameId @param {string | null | undefined} stufe */
export function groupGameLabel(gameId, stufe) {
  if (gameId === 'geoguess') return `Geo Guess · ${stufeLabel(stufe || 'mittel')}`;
  return 'Reaktion (Signal)';
}

/** @param {string | null | undefined} code */
export function isValidGroupJoinCode(code) {
  return normalizeGroupCodeInput(code).length === 4;
}

/**
 * @param {number | null | undefined} colorIndex
 * @returns {string}
 */
export function groupPlayerColorHex(colorIndex) {
  const idx = Number(colorIndex);
  if (!Number.isFinite(idx) || idx < 0) return GROUP_PLAYER_COLOR_HEX[0];
  return GROUP_PLAYER_COLOR_HEX[Math.min(5, Math.floor(idx))] ?? GROUP_PLAYER_COLOR_HEX[0];
}

/**
 * @param {Array<Record<string, unknown>> | null | undefined} players
 */
export function sortGroupPlayers(players) {
  return [...(players || [])].sort((a, b) => (Number(a.seat_order) || 0) - (Number(b.seat_order) || 0));
}