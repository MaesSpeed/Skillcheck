/**
 * Zentrale Konfiguration: Level-Schwellen und Spielparameter.
 * Werte sind Beispiele und können hier angepasst werden.
 */

export const STUFEN = {
  leicht: { label: 'Leicht', color: '#5EE0A8', levels: [1, 2, 3] },
  mittel: { label: 'Mittel', color: '#FFC857', levels: [4, 5, 6] },
  schwer: { label: 'Schwer', color: '#C084FF', levels: [7, 8, 9] },
};

export function stufeForLevel(level) {
  if (level <= 3) return 'leicht';
  if (level <= 6) return 'mittel';
  return 'schwer';
}

export const GAMES = {
  signal: {
    id: 'signal',
    name: 'Signal',
    subtitle: 'Eine Farbe, überall tippen',
    section: 'reaktion',
  },
  grundrechnen: {
    id: 'grundrechnen',
    name: 'Grundrechnen',
    subtitle: 'Plus, minus, mal, geteilt, Prozent',
    section: 'rechnen',
  },
};

/** Signal: Runden, Mindest-Ø (ms), Pausen min/max (ms), erlaubte Fehlstarts */
export const SIGNAL_LEVELS = [
  { level: 1, rounds: 5, maxAvgMs: 800, pauseMin: 1200, pauseMax: 2800, maxFalse: 2 },
  { level: 2, rounds: 6, maxAvgMs: 650, pauseMin: 1000, pauseMax: 2500, maxFalse: 2 },
  { level: 3, rounds: 7, maxAvgMs: 550, pauseMin: 900, pauseMax: 2200, maxFalse: 1 },
  { level: 4, rounds: 7, maxAvgMs: 500, pauseMin: 800, pauseMax: 2000, maxFalse: 1 },
  { level: 5, rounds: 8, maxAvgMs: 450, pauseMin: 700, pauseMax: 1800, maxFalse: 1 },
  { level: 6, rounds: 8, maxAvgMs: 400, pauseMin: 600, pauseMax: 1600, maxFalse: 0 },
  { level: 7, rounds: 9, maxAvgMs: 380, pauseMin: 500, pauseMax: 1400, maxFalse: 0 },
  { level: 8, rounds: 9, maxAvgMs: 350, pauseMin: 450, pauseMax: 1200, maxFalse: 0 },
  { level: 9, rounds: 10, maxAvgMs: 320, pauseMin: 400, pauseMax: 1000, maxFalse: 0 },
];

export const SIGNAL_PENALTY_MS = 500;

/** Grundrechnen: Aufgabenanzahl, min. richtige Antworten */
export const GRUNDRECHNEN_LEVELS = [
  { level: 1, tasks: 6, minCorrect: 5, ops: ['+', '-'], digits: 1 },
  { level: 2, tasks: 7, minCorrect: 6, ops: ['+', '-'], digits: 1 },
  { level: 3, tasks: 8, minCorrect: 7, ops: ['+', '-'], digits: 2 },
  { level: 4, tasks: 9, minCorrect: 8, ops: ['+', '-', '×', '÷'], digits: 2 },
  { level: 5, tasks: 9, minCorrect: 8, ops: ['+', '-', '×', '÷'], digits: 2 },
  { level: 6, tasks: 10, minCorrect: 9, ops: ['+', '-', '×', '÷'], digits: 2 },
  { level: 7, tasks: 10, minCorrect: 9, ops: ['+', '-', '×', '÷', '%'], digits: 3 },
  { level: 8, tasks: 11, minCorrect: 10, ops: ['+', '-', '×', '÷', '%'], digits: 3 },
  { level: 9, tasks: 12, minCorrect: 11, ops: ['+', '-', '×', '÷', '%'], digits: 3 },
];

export const LEVEL_LIST_HINTS = {
  leicht: { signal: '', grundrechnen: 'Einstellig, plus und minus' },
  mittel: { signal: '', grundrechnen: 'Zweistellig, mal und geteilt' },
  schwer: { signal: '', grundrechnen: 'Dreistellig und Prozent' },
};

export const LOCKED_GAMES = [
  { id: 'signalwahl', name: 'Signalwahl', subtitle: 'Links, rechts oder nicht', section: 'reaktion' },
  { id: 'rechenketten', name: 'Rechenketten', subtitle: 'Aufgaben hintereinander', section: 'rechnen' },
  { id: 'trinkgeld', name: 'Trinkgeld', subtitle: 'Rechnung plus etwa 10 %', section: 'rechnen' },
  { id: 'uhrzeit', name: 'Uhrzeit', subtitle: 'Uhr, Wochentag und Alter', section: 'rechnen' },
  { id: 'simon', name: 'Simon Says', subtitle: 'Farbfolge nachtippen', section: 'merken' },
  { id: 'wolke', name: 'Wolke', subtitle: 'Welche ist größer?', section: 'schaetzen' },
];