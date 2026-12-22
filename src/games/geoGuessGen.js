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

export const GEO_SEEN_STORAGE_KEY = 'skillcheck-geoguess-seen-v1';

function shuffled(list, rng) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Bereits gespielte Orts-IDs je Level: `{ [level]: { seen: string[], last: string[] } }`. */
export function loadSeenPlaces(storage = defaultStorage()) {
  try {
    const raw = storage?.getItem(GEO_SEEN_STORAGE_KEY);
    const data = raw ? JSON.parse(raw) : null;
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function saveSeenPlaces(data, storage) {
  try {
    storage?.setItem(GEO_SEEN_STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* Speicher voll oder gesperrt: Anti-Repeat greift dann nur in dieser Sitzung nicht. */
  }
}

/**
 * Anti-Repeat-Kern: zuerst ungespielte Orte; reichen sie nicht, beginnt ein neuer Zyklus,
 * der die Orte der unmittelbar vorigen Runde möglichst meidet.
 * @param {Array<{ id: string }>} pool
 * @param {{ seen?: string[], last?: string[] }} history
 * @returns {{ places: Array<object>, history: { seen: string[], last: string[] } }}
 */
export function pickWithHistory(pool, history, rng = Math.random, count = GEO_GUESS_PLACES_PER_LEVEL) {
  const ids = new Set(pool.map((p) => p.id));
  const seen = new Set((Array.isArray(history?.seen) ? history.seen : []).filter((id) => ids.has(id)));
  const last = new Set((Array.isArray(history?.last) ? history.last : []).filter((id) => ids.has(id)));
  const unseen = shuffled(
    pool.filter((p) => !seen.has(p.id)),
    rng,
  );
  if (unseen.length >= count) {
    const places = unseen.slice(0, count);
    return {
      places,
      history: { seen: [...seen, ...places.map((p) => p.id)], last: places.map((p) => p.id) },
    };
  }
  const taken = new Set(unseen.map((p) => p.id));
  const rest = shuffled(
    pool.filter((p) => !taken.has(p.id)),
    rng,
  );
  const fill = [...rest.filter((p) => !last.has(p.id)), ...rest.filter((p) => last.has(p.id))];
  const places = shuffled([...unseen, ...fill.slice(0, count - unseen.length)], rng);
  const picked = places.map((p) => p.id);
  return { places, history: { seen: picked, last: picked } };
}

/**
 * Zieht `count` eindeutige Orte des Levels, vorrangig noch nicht gespielte
 * (Verlauf in `localStorage`, abschaltbar mit `storage: null`).
 * @param {number} level
 * @param {() => number} [rng]
 * @param {number} [count]
 * @param {{ storage?: Storage | null }} [opts]
 */
export function pickLevelPlaces(level, rng = Math.random, count = GEO_GUESS_PLACES_PER_LEVEL, opts = {}) {
  const lvl = geoGuessLevelConfig(level).level;
  const pool = placesForTier(lvl);
  if (pool.length < count) {
    throw new Error(`Geo Guess: zu wenige Orte für Level ${level}`);
  }
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const all = loadSeenPlaces(storage);
  const { places, history } = pickWithHistory(pool, all[lvl], rng, count);
  if (storage) saveSeenPlaces({ ...all, [lvl]: history }, storage);
  return places;
}

export function createGeoGuessRun(level, opts = {}) {
  const cfg = geoGuessLevelConfig(level);
  const places =
    opts.places ??
    pickLevelPlaces(cfg.level, opts.rng ?? Math.random, GEO_GUESS_PLACES_PER_LEVEL, { storage: opts.storage });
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
  if (!canUseJoker(run)) return { ok: false, country: null, countryIso: null };
  const place = currentPlace(run);
  run.jokersLeft -= 1;
  run.jokerPlaceIds.push(place.id);
  return { ok: true, country: place.country, countryIso: place.countryIso ?? null };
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
