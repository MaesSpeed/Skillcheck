/**
 * Zentrale Konfiguration: Level-Schwellen und Spielparameter.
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

/** Signal: 30-s-Fenster, Pausen (ms), Mindest-Treffer, Ø-Schwelle (ms inkl. Strafen), Frühstart-Strafe */
export const SIGNAL_LEVELS = [
  { level: 1, windowSec: 30, pauseMin: 1400, pauseMax: 3000, minHits: 6, maxAvgMs: 650, penaltyMs: 700 },
  { level: 2, windowSec: 30, pauseMin: 1400, pauseMax: 2800, minHits: 6, maxAvgMs: 580, penaltyMs: 700 },
  { level: 3, windowSec: 30, pauseMin: 1300, pauseMax: 2700, minHits: 7, maxAvgMs: 520, penaltyMs: 700 },
  { level: 4, windowSec: 30, pauseMin: 1200, pauseMax: 2600, minHits: 7, maxAvgMs: 470, penaltyMs: 700 },
  { level: 5, windowSec: 30, pauseMin: 1200, pauseMax: 2400, minHits: 8, maxAvgMs: 430, penaltyMs: 700 },
  { level: 6, windowSec: 30, pauseMin: 1100, pauseMax: 2300, minHits: 8, maxAvgMs: 400, penaltyMs: 700 },
  { level: 7, windowSec: 30, pauseMin: 1000, pauseMax: 2200, minHits: 9, maxAvgMs: 370, penaltyMs: 700 },
  { level: 8, windowSec: 30, pauseMin: 1000, pauseMax: 2000, minHits: 9, maxAvgMs: 345, penaltyMs: 700 },
  { level: 9, windowSec: 30, pauseMin: 900, pauseMax: 1900, minHits: 10, maxAvgMs: 325, penaltyMs: 700 },
];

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