import {
  GEO_GUESS_JOKERS,
  GEO_GUESS_LEVELS,
  GEO_GUESS_PLACES_PER_LEVEL,
  GEO_GUESS_TIMEOUT_PENALTY_KM,
} from '../config/levels.js';
import { haversineKm } from './geoMath.js';
import { placesForTier } from './geoPlaces.js';

export function geoGuessLevelConfig(level) {
  const n = Math.max(1, Math.min(9, Math.floor(Number(level)) || 1));
  return GEO_GUESS_LEVELS[n - 1];
}

/**
 * Zieht `count` eindeutige Orte aus dem Pool des Levels (Fisher–Yates).
 * @param {number} level
 * @param {() => number} [rng]
 */
export function pickLevelPlaces(level, rng = Math.random, count = GEO_GUESS_PLACES_PER_LEVEL) {
  const pool = placesForTier(geoGuessLevelConfig(level).level).slice();
  if (pool.length < count) {
    throw new Error(`Geo Guess: zu wenige Orte für Level ${level}`);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

export function createGeoGuessRun(level, opts = {}) {
  const cfg = geoGuessLevelConfig(level);
  const places = opts.places ?? pickLevelPlaces(cfg.level, opts.rng ?? Math.random);
  return {
    level: cfg.level,
    limitKm: cfg.limitKm,
    places,
    index: 0,
    rounds: [],
    totalKm: 0,
    jokersLeft: opts.jokers ?? GEO_GUESS_JOKERS,
    jokerPlaceIds: [],
  };
}

export function currentPlace(run) {
  return run.places[run.index] ?? null;
}

export function jokerUsedForCurrent(run) {
  const place = currentPlace(run);
  return !!place && run.jokerPlaceIds.includes(place.id);
}

export function canUseJoker(run) {
  const place = currentPlace(run);
  if (!place || run.jokersLeft <= 0) return false;
  if (run.rounds.length > run.index) return false;
  return !jokerUsedForCurrent(run);
}

/** Verrät das Land des aktuellen Orts; max. 1 Joker pro Ort, begrenzt pro Level. */
export function useJoker(run) {
  if (!canUseJoker(run)) return { ok: false, country: null };
  const place = currentPlace(run);
  run.jokersLeft -= 1;
  run.jokerPlaceIds.push(place.id);
  return { ok: true, country: place.country };
}

/**
 * Wertet den aktuellen Ort. Ohne Pin bei Zeitablauf zählt die Strafdistanz.
 * @param {object} run
 * @param {[number, number] | null} guess [lon, lat]
 * @param {{ timedOut?: boolean }} [opts]
 */
export function scoreGuess(run, guess, opts = {}) {
  const place = currentPlace(run);
  if (!place) throw new Error('Geo Guess: kein offener Ort');
  if (run.rounds.length > run.index) return run.rounds[run.index];
  const timedOut = !!opts.timedOut;
  const penalty = !guess;
  const km = penalty ? GEO_GUESS_TIMEOUT_PENALTY_KM : Math.round(haversineKm(guess, place.coord));
  const round = {
    placeId: place.id,
    guess: guess ? [guess[0], guess[1]] : null,
    km,
    timedOut,
    penalty,
    joker: run.jokerPlaceIds.includes(place.id),
  };
  run.rounds.push(round);
  run.totalKm += km;
  return round;
}

export function isRunComplete(run) {
  return run.rounds.length >= run.places.length;
}

export function isLastPlace(run) {
  return run.index >= run.places.length - 1;
}

/** Zum nächsten Ort; `false`, wenn kein weiterer Ort mehr offen ist. */
export function advanceRun(run) {
  if (run.rounds.length <= run.index) return false;
  if (isLastPlace(run)) return false;
  run.index += 1;
  return true;
}

export function isGeoLevelPassed(run) {
  return isRunComplete(run) && run.totalKm <= run.limitKm;
}

export function geoGuessResult(run) {
  return {
    gameId: 'geoguess',
    level: run.level,
    passed: isGeoLevelPassed(run),
    totalKm: run.totalKm,
    limitKm: run.limitKm,
    places: run.places.length,
    jokersUsed: run.jokerPlaceIds.length,
    timeouts: run.rounds.filter((r) => r.timedOut).length,
  };
}

export function formatKmNumber(km) {
  return String(Math.round(km)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
