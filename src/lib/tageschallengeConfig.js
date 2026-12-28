import {
  GRUNDRECHNEN_LEVELS,
  SIGNAL_LEVELS,
  SIGNALWAHL_LEVELS,
  SIMON_LEVELS,
} from '../config/levels.js';
import { mulberry32 } from '../games/duell.js';
import { pickNextSignal, noteSignal } from '../games/signalwahlGen.js';
import { buildSimonSequence } from '../games/simonGen.js';
import { generateTaskSeeded } from '../games/mathGen.js';
import { dateSeedFromKey } from './tageschallengeDate.js';
import {
  expectedGeoKmFromPlaces,
  tageschallengeGeoPlaces,
} from '../games/tageschallengePlaces.js';

export const TAGESCHALLENGE_SIGNAL_COUNT = 8;
/** Pausen zwischen Signalen in der Tageschallenge (~25 s Gesamtdauer). */
export const TAGESCHALLENGE_SIGNAL_PAUSE_MIN = 1100;
export const TAGESCHALLENGE_SIGNAL_PAUSE_MAX = 2000;
export const TAGESCHALLENGE_MATH_TASKS = 40;
export const TAGESCHALLENGE_MATH_TIME_SEC = 45;
export const TAGESCHALLENGE_SIMON_SEQ_LEN = 64;

const SIGNAL_RNG_SALT = 0xa1c3e91d;
const MATH_RNG_SALT = 0xb2d4f02e;
const SIMON_RNG_SALT = 0xc3e5a13f;
const VARIANT_RNG_SALT = 0xd4f6b240;

function buildSignalPauses(rng, pauseMin, pauseMax, count) {
  return Array.from({ length: count }, () => pauseMin + rng() * (pauseMax - pauseMin));
}

function buildSignalSequence(rng, distractShare, count) {
  const state = { lastTargets: [], rng };
  const signals = [];
  for (let i = 0; i < count; i += 1) {
    const sig = pickNextSignal(distractShare, state);
    noteSignal(state, sig);
    signals.push(sig);
  }
  return signals;
}

/**
 * Vier-Stationen-Konfiguration aus numerischem Seed (Tageschallenge & Mix).
 * @param {number} seed
 * @param {string} [dateKey] YYYY-MM-DD (Europe/Berlin), leer bei Mix
 */
export function buildChallengeConfigFromSeed(seed, dateKey = '') {
  const variantRng = mulberry32((seed ^ VARIANT_RNG_SALT) >>> 0);
  const mehrfarbig = variantRng() < 0.5;
  const variant = mehrfarbig ? 'signalwahl' : 'signal';

  const signalLvl = mehrfarbig ? SIGNALWAHL_LEVELS[4] : SIGNAL_LEVELS[4];
  const signalRng = mulberry32((seed ^ SIGNAL_RNG_SALT) >>> 0);
  const distractShare = mehrfarbig ? 0.35 : 0;
  const pauses = buildSignalPauses(
    signalRng,
    TAGESCHALLENGE_SIGNAL_PAUSE_MIN,
    TAGESCHALLENGE_SIGNAL_PAUSE_MAX,
    TAGESCHALLENGE_SIGNAL_COUNT,
  );
  const signals =
    variant === 'signalwahl'
      ? buildSignalSequence(signalRng, distractShare, TAGESCHALLENGE_SIGNAL_COUNT)
      : [];

  const mathLvl = GRUNDRECHNEN_LEVELS[4];
  const mathRng = mulberry32((seed ^ MATH_RNG_SALT) >>> 0);
  const tasks = [];
  const taskDifficultyMeta = [];
  for (let i = 0; i < TAGESCHALLENGE_MATH_TASKS; i += 1) {
    const task = generateTaskSeeded(mathLvl, mathRng);
    tasks.push(task);
    taskDifficultyMeta.push({
      ops: mathLvl.ops,
      digits: mathLvl.digits,
      op: task.op,
    });
  }

  const simonLvl = SIMON_LEVELS[4];
  const simonSeed = (seed ^ SIMON_RNG_SALT) >>> 0;
  const fullSequence = buildSimonSequence(TAGESCHALLENGE_SIMON_SEQ_LEN, simonSeed);

  const places = tageschallengeGeoPlaces(seed);
  const expectedKm = expectedGeoKmFromPlaces(places);

  return {
    dateKey,
    seed,
    signal: {
      variant,
      mehrfarbig,
      distractShare,
      level: 5,
      pauseMin: TAGESCHALLENGE_SIGNAL_PAUSE_MIN,
      pauseMax: TAGESCHALLENGE_SIGNAL_PAUSE_MAX,
      signals,
      pauses,
      count: TAGESCHALLENGE_SIGNAL_COUNT,
    },
    math: {
      level: 5,
      timeSec: TAGESCHALLENGE_MATH_TIME_SEC,
      taskCount: TAGESCHALLENGE_MATH_TASKS,
      cfg: mathLvl,
      tasks,
      taskDifficultyMeta,
    },
    simon: {
      level: 5,
      litMs: simonLvl.litMs,
      gapMs: simonLvl.gapMs,
      goalLength: simonLvl.goalLength,
      fullSequence,
      sequenceLength: TAGESCHALLENGE_SIMON_SEQ_LEN,
    },
    geo: {
      places,
      expectedKm,
    },
  };
}

/**
 * Vollständige Tageskonfiguration für ein Datum (deterministisch).
 * @param {string} dateKey YYYY-MM-DD (Europe/Berlin)
 */
export function buildDailyChallengeConfig(dateKey) {
  const seed = dateSeedFromKey(dateKey);
  return buildChallengeConfigFromSeed(seed, dateKey);
}

/** Zufalls-Seed für eine Mix-Runde (32-Bit). */
export function randomMixSeed() {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] >>> 0;
  }
  return (Math.random() * 0x1_0000_0000) >>> 0;
}

/**
 * Mix-Runde: gleiche Stationslogik wie Tageschallenge, eigener Zufalls-Seed.
 * @param {number} [seed]
 */
export function buildMixConfig(seed = randomMixSeed()) {
  const s = Number(seed) >>> 0;
  return { ...buildChallengeConfigFromSeed(s, ''), seed: s, mix: true };
}