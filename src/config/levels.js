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
  rechenketten: {
    id: 'rechenketten',
    name: 'Rechenketten',
    subtitle: 'Aufgaben hintereinander',
    section: 'rechnen',
  },
  trinkgeld: {
    id: 'trinkgeld',
    name: 'Trinkgeld',
    subtitle: 'Rechnung plus etwa 10 %',
    section: 'rechnen',
  },
  signalwahl: {
    id: 'signalwahl',
    name: 'Signalwahl',
    subtitle: 'Links, rechts oder nicht',
    section: 'reaktion',
  },
  simon: {
    id: 'simon',
    name: 'Simon Says',
    subtitle: 'Felder nachtippen',
    section: 'merken',
  },
  geoguess: {
    id: 'geoguess',
    name: 'Geo Guess',
    subtitle: 'Orte auf dem 3D-Globus finden',
    section: 'schaetzen',
  },
};

export const GEO_GUESS_PLACES_PER_LEVEL = 5;
export const GEO_GUESS_ROUND_SEC = 60;
export const GEO_GUESS_JOKERS = 2;
export const GEO_GUESS_TIMEOUT_PENALTY_KM = 5000;

/** Geo Guess: kumulatives km-Limit über alle 5 Orte eines Levels */
export const GEO_GUESS_LEVELS = [
  { level: 1, limitKm: 3500 },
  { level: 2, limitKm: 3000 },
  { level: 3, limitKm: 2500 },
  { level: 4, limitKm: 2000 },
  { level: 5, limitKm: 1600 },
  { level: 6, limitKm: 1300 },
  { level: 7, limitKm: 1000 },
  { level: 8, limitKm: 750 },
  { level: 9, limitKm: 500 },
];

export const SIMON_START_LENGTH = 3;

/** Simon Says: Ziellänge der Folge, Tempo (ms) */
export const SIMON_LEVELS = [
  { level: 1, goalLength: 4, litMs: 650, gapMs: 250 },
  { level: 2, goalLength: 5, litMs: 620, gapMs: 240 },
  { level: 3, goalLength: 6, litMs: 600, gapMs: 230 },
  { level: 4, goalLength: 7, litMs: 540, gapMs: 210 },
  { level: 5, goalLength: 8, litMs: 500, gapMs: 200 },
  { level: 6, goalLength: 9, litMs: 470, gapMs: 190 },
  { level: 7, goalLength: 10, litMs: 420, gapMs: 170 },
  { level: 8, goalLength: 11, litMs: 380, gapMs: 150 },
  { level: 9, goalLength: 12, litMs: 340, gapMs: 140 },
];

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

/** Signalwahl: 30-s-Fenster, Ziel/Ablenkung, Mindest-Treffer, Ø-Schwelle (ms inkl. Strafen) */
export const SIGNALWAHL_LEVELS = [
  {
    level: 1,
    windowSec: 30,
    pauseMin: 1400,
    pauseMax: 3000,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.15,
    minHits: 5,
    maxAvgMs: 750,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
  {
    level: 2,
    windowSec: 30,
    pauseMin: 1400,
    pauseMax: 2800,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.18,
    minHits: 6,
    maxAvgMs: 680,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
  {
    level: 3,
    windowSec: 30,
    pauseMin: 1300,
    pauseMax: 2700,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.2,
    minHits: 6,
    maxAvgMs: 620,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
  {
    level: 4,
    windowSec: 30,
    pauseMin: 1200,
    pauseMax: 2600,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.28,
    minHits: 7,
    maxAvgMs: 560,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
  {
    level: 5,
    windowSec: 30,
    pauseMin: 1200,
    pauseMax: 2400,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.32,
    minHits: 7,
    maxAvgMs: 510,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
  {
    level: 6,
    windowSec: 30,
    pauseMin: 1100,
    pauseMax: 2300,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.35,
    minHits: 8,
    maxAvgMs: 470,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
  {
    level: 7,
    windowSec: 30,
    pauseMin: 1000,
    pauseMax: 2200,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.4,
    minHits: 8,
    maxAvgMs: 430,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
  {
    level: 8,
    windowSec: 30,
    pauseMin: 1000,
    pauseMax: 2000,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.42,
    minHits: 9,
    maxAvgMs: 400,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
  {
    level: 9,
    windowSec: 30,
    pauseMin: 900,
    pauseMax: 1900,
    reactionMs: 1500,
    distractMs: 750,
    distractShare: 0.45,
    minHits: 9,
    maxAvgMs: 375,
    penaltyMs: 700,
    feedbackHitMs: 600,
    feedbackErrMs: 750,
  },
];

/** Grundrechnen: Aufgabenanzahl, min. richtige Antworten, Zeitlimit in Sekunden */
export const GRUNDRECHNEN_LEVELS = [
  { level: 1, tasks: 6, minCorrect: 5, timeSec: 24, ops: ['+', '-'], digits: 1 },
  { level: 2, tasks: 7, minCorrect: 6, timeSec: 26, ops: ['+', '-'], digits: 1 },
  { level: 3, tasks: 8, minCorrect: 7, timeSec: 40, ops: ['+', '-'], digits: 2 },
  { level: 4, tasks: 9, minCorrect: 8, timeSec: 54, ops: ['+', '-', '×', '÷'], digits: 2 },
  { level: 5, tasks: 9, minCorrect: 8, timeSec: 48, ops: ['+', '-', '×', '÷'], digits: 2 },
  { level: 6, tasks: 10, minCorrect: 9, timeSec: 50, ops: ['+', '-', '×', '÷'], digits: 2 },
  { level: 7, tasks: 10, minCorrect: 9, timeSec: 72, ops: ['+', '-', '×', '÷', '%'], digits: 3 },
  { level: 8, tasks: 11, minCorrect: 10, timeSec: 72, ops: ['+', '-', '×', '÷', '%'], digits: 3 },
  { level: 9, tasks: 12, minCorrect: 11, timeSec: 72, ops: ['+', '-', '×', '÷', '%'], digits: 3 },
];

/** Rechenketten: Ziellänge (Kette in dieser Länge richtig = Level geschafft) */
export const RECHENKETTEN_LEVELS = [
  {
    level: 1,
    goalLength: 4,
    ops: ['+', '-'],
    startMin: 2,
    startMax: 9,
    stepMin: 1,
    stepMax: 9,
    maxIntermediate: 20,
  },
  {
    level: 2,
    goalLength: 4,
    ops: ['+', '-'],
    startMin: 2,
    startMax: 9,
    stepMin: 1,
    stepMax: 9,
    maxIntermediate: 25,
  },
  {
    level: 3,
    goalLength: 5,
    ops: ['+', '-'],
    startMin: 2,
    startMax: 9,
    stepMin: 1,
    stepMax: 9,
    maxIntermediate: 25,
  },
  {
    level: 4,
    goalLength: 5,
    ops: ['+', '-', '×'],
    startMin: 2,
    startMax: 12,
    stepMin: 1,
    stepMax: 12,
    mulMin: 2,
    mulMax: 5,
    maxIntermediate: 40,
  },
  {
    level: 5,
    goalLength: 6,
    ops: ['+', '-', '×'],
    startMin: 2,
    startMax: 12,
    stepMin: 1,
    stepMax: 14,
    mulMin: 2,
    mulMax: 5,
    maxIntermediate: 48,
  },
  {
    level: 6,
    goalLength: 6,
    ops: ['+', '-', '×'],
    startMin: 2,
    startMax: 14,
    stepMin: 1,
    stepMax: 16,
    mulMin: 2,
    mulMax: 6,
    maxIntermediate: 55,
  },
  {
    level: 7,
    goalLength: 7,
    ops: ['+', '-', '×', '÷'],
    startMin: 4,
    startMax: 25,
    stepMin: 1,
    stepMax: 20,
    mulMin: 2,
    mulMax: 6,
    divMin: 2,
    divMax: 6,
    maxIntermediate: 80,
  },
  {
    level: 8,
    goalLength: 7,
    ops: ['+', '-', '×', '÷'],
    startMin: 4,
    startMax: 28,
    stepMin: 1,
    stepMax: 22,
    mulMin: 2,
    mulMax: 7,
    divMin: 2,
    divMax: 6,
    maxIntermediate: 90,
  },
  {
    level: 9,
    goalLength: 8,
    ops: ['+', '-', '×', '÷'],
    startMin: 4,
    startMax: 30,
    stepMin: 1,
    stepMax: 24,
    mulMin: 2,
    mulMax: 8,
    divMin: 2,
    divMax: 6,
    maxIntermediate: 100,
  },
];

/** Trinkgeld: 45-s-Runde, min. richtige Antworten, Rechnungsbereich in Euro */
export const TRINKGELD_LEVELS = [
  { level: 1, minCorrect: 6, billMin: 3, billMax: 10.99 },
  { level: 2, minCorrect: 7, billMin: 3, billMax: 10.99 },
  { level: 3, minCorrect: 8, billMin: 3, billMax: 10.99 },
  { level: 4, minCorrect: 8, billMin: 10, billMax: 16.99 },
  { level: 5, minCorrect: 9, billMin: 10, billMax: 16.99 },
  { level: 6, minCorrect: 9, billMin: 10, billMax: 16.99 },
  { level: 7, minCorrect: 9, billMin: 15, billMax: 30.99 },
  { level: 8, minCorrect: 10, billMin: 15, billMax: 30.99 },
  { level: 9, minCorrect: 11, billMin: 15, billMax: 30.99 },
];

export const LEVEL_LIST_HINTS = {
  leicht: {
    signal: '',
    signalwahl: 'Orange links, Blau rechts',
    grundrechnen: 'Einstellig, plus und minus',
    rechenketten: 'Kette wächst, plus und minus',
    trinkgeld: 'Kleine Rechnungen, volle Euro',
    simon: 'Folgen mit 4 bis 6 Schritten',
    geoguess: 'Weltbekannte Wahrzeichen und Metropolen',
  },
  mittel: {
    signal: '',
    signalwahl: 'Dazu Ablenkfarben, nicht tippen',
    grundrechnen: 'Zweistellig, mal und geteilt',
    rechenketten: 'Mal dazu, längere Ketten',
    trinkgeld: 'Mittlere Rechnungsbeträge',
    simon: 'Folgen mit 7 bis 9 Schritten',
    geoguess: 'Städte, Regionen und Naturwunder',
  },
  schwer: {
    signal: '',
    signalwahl: 'Mehr Ablenkung, engeres Tempo',
    grundrechnen: 'Dreistellig und Prozent',
    rechenketten: 'Geteilt, größte Zahlen',
    trinkgeld: 'Große Rechnungen',
    simon: 'Folgen mit 10 bis 12 Schritten, schneller',
    geoguess: 'Abgelegene Orte, Inseln und Naturdenkmäler',
  },
};

export const LOCKED_GAMES = [
  { id: 'uhrzeit', name: 'Uhrzeit', subtitle: 'Uhr, Wochentag und Alter', section: 'rechnen' },
  { id: 'wolke', name: 'Wolke', subtitle: 'Welche ist größer?', section: 'schaetzen' },
];