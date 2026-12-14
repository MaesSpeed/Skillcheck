import { SIGNAL_LEVELS, STUFEN } from '../config/levels.js';
import { checkIcon, gameIcon } from '../lib/icons.js';

export const REMOTE_STUFEN = ['leicht', 'mittel', 'schwer'];

export const STUFE_TO_LEVEL = {
  leicht: 2,
  mittel: 5,
  schwer: 8,
};

const GAME_ICONS = {
  signalwahl:
    '<path d="M10 8l-3 4 3 4M14 8l3 4-3 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  grundrechnen: '<path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  rechenketten:
    '<rect x="4" y="9.5" width="7" height="5" rx="2.5" stroke="currentColor" stroke-width="1.8" fill="none"/><rect x="13" y="9.5" width="7" height="5" rx="2.5" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M11 12h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  trinkgeld:
    '<circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M14.5 9.5A3.5 3.5 0 0 0 11 9H8v6h3a3.5 3.5 0 0 0 3.5-3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/><path d="M6 10.5h2M6 13.5h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  simon:
    '<rect x="5" y="5" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45"/><rect x="10.5" y="5" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45"/><rect x="16" y="5" width="3" height="4.5" rx="1" fill="currentColor" opacity="0.45"/><rect x="5" y="10.5" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45"/><rect x="10.5" y="10.5" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45"/><rect x="16" y="10.5" width="3" height="4.5" rx="1" fill="currentColor" opacity="0.45"/><rect x="5" y="16" width="4.5" height="3" rx="1" fill="currentColor" opacity="0.45"/><rect x="10.5" y="16" width="4.5" height="3" rx="1" fill="currentColor" opacity="0.45"/><rect x="16" y="16" width="3" height="3" rx="1" fill="currentColor" opacity="0.45"/>',
};

function remoteGameIconSvg(id) {
  if (id === 'signal') return gameIcon('signal');
  const inner = GAME_ICONS[id];
  if (!inner) return gameIcon('default');
  return `<svg viewBox="0 0 24 24" fill="none">${inner}</svg>`;
}

export const REMOTE_GAME_LIST = [
  { id: 'signal', name: 'Signal', bereich: 'Reaktion', icon: remoteGameIconSvg('signal'), online: true },
  { id: 'signalwahl', name: 'Signalwahl', bereich: 'Reaktion', icon: remoteGameIconSvg('signalwahl'), online: false },
  { id: 'grundrechnen', name: 'Grundrechnen', bereich: 'Rechnen', icon: remoteGameIconSvg('grundrechnen'), online: false },
  { id: 'rechenketten', name: 'Rechenketten', bereich: 'Rechnen', icon: remoteGameIconSvg('rechenketten'), online: false },
  { id: 'trinkgeld', name: 'Trinkgeld', bereich: 'Rechnen', icon: remoteGameIconSvg('trinkgeld'), online: false },
  { id: 'simon', name: 'Simon Says', bereich: 'Merken', icon: remoteGameIconSvg('simon'), online: false },
];

export function normalizeStufe(raw) {
  const s = String(raw ?? '').toLowerCase();
  return REMOTE_STUFEN.includes(s) ? s : 'mittel';
}

export function normalizeGame(raw) {
  const g = String(raw ?? '').toLowerCase();
  const known = REMOTE_GAME_LIST.some((x) => x.id === g);
  return known ? g : 'signal';
}

export function stufeLabel(stufe) {
  const key = normalizeStufe(stufe);
  return STUFEN[key]?.label || 'Mittel';
}

export function gameDisplayName(game) {
  const g = normalizeGame(game);
  const hit = REMOTE_GAME_LIST.find((x) => x.id === g);
  return hit?.name || 'Signal';
}

export function signalPauseRange(stufe) {
  const level = STUFE_TO_LEVEL[normalizeStufe(stufe)];
  const row = SIGNAL_LEVELS[level - 1];
  return { pauseMin: row.pauseMin, pauseMax: row.pauseMax };
}

function fmtPauseSec(ms) {
  return (ms / 1000).toFixed(1).replace('.', ',');
}

export function signalScopeText(stufe) {
  const { pauseMin, pauseMax } = signalPauseRange(stufe);
  return `5 Runden · Pausen ${fmtPauseSec(pauseMin)}–${fmtPauseSec(pauseMax)} s`;
}

export function signalInfoText(stufe) {
  return signalScopeText(stufe);
}

export function gameStufeTag(game, stufe) {
  return `${gameDisplayName(game)} · ${stufeLabel(stufe)}`;
}

export { checkIcon };