/**
 * Geo Guess im 1v1-Live-Duell: Orte aus dem Duell-Seed, Abgabe und Rundenwertung.
 * Die Wertung spiegelt `_live_round_winner` für `game = 'geoguess'`
 * (supabase/migrations/20261223010000_geoguess_live_and_group_duel.sql).
 */
import { parseSeed } from '../lib/parseSeed.js';
import { mulberry32 } from './duell.js';
import { GEO_PLACES } from './geoPlaces.js';
import { formatDistanceKm, haversineKm, normalizeLon } from './geoMath.js';

export const GEO_DUEL_GAME = 'geoguess';
export const GEO_DUEL_ROUND_MS = 25_000;
export const GEO_DUEL_STUFE_TIERS = { leicht: [1, 2, 3], mittel: [4, 5, 6], schwer: [7, 8, 9] };
/** Eigener Zweig des Duell-Seeds, damit die Orte nicht mit den Signal-Wartezeiten korrelieren. */
const PLACE_SEED_SALT = 0x47e0d0e1;

/**
 * Gleiche Orte für beide Spieler: ohne Wiederholung aus den Tiers der Stufe.
 * @param {string | number | bigint | null | undefined} seed
 * @param {string} [stufe]
 * @param {number} [count]
 */
export function geoDuelPlaces(seed, stufe = 'mittel', count = 5) {
  const tiers = GEO_DUEL_STUFE_TIERS[stufe] ?? GEO_DUEL_STUFE_TIERS.mittel;
  const pool = GEO_PLACES.filter((p) => tiers.includes(p.tier));
  const rng = mulberry32((parseSeed(seed).rngSeed ^ PLACE_SEED_SALT) >>> 0);
  const n = Math.min(count, pool.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rng() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

/**
 * Abgabe-Payload wie vom Server gespeichert (lat/lon 5, km 1 Nachkommastelle).
 * @param {[number, number]} pin [lon, lat]
 * @param {[number, number]} target [lon, lat]
 */
export function geoDuelPayload(pin, target) {
  const lon = normalizeLon(pin[0]);
  const lat = Math.max(-90, Math.min(90, pin[1]));
  return {
    lat: Math.round(lat * 1e5) / 1e5,
    lon: Math.round(lon * 1e5) / 1e5,
    dist_km: Math.round(haversineKm([lon, lat], target) * 10) / 10,
  };
}

/**
 * Eine Seite einer Rundenzeile (`creator_*` / `opponent_*`) als Tipp.
 * @param {Record<string, any> | null | undefined} row
 * @param {'creator' | 'opponent'} side
 * @returns {{ outcome: string | null, distKm: number | null, lat: number | null, lon: number | null }}
 */
export function geoDuelSide(row, side) {
  const outcome = row?.[`${side}_outcome`] ?? null;
  const p = row?.[`${side}_payload`];
  const valid = outcome === 'valid' && p && Number.isFinite(Number(p.dist_km));
  return {
    outcome,
    distKm: valid ? Number(p.dist_km) : null,
    lat: valid ? Number(p.lat) : null,
    lon: valid ? Number(p.lon) : null,
  };
}

/**
 * Kleinere Distanz gewinnt. Kein Tipp verliert gegen jeden Tipp; beide ohne Tipp oder gleiche km → kein Punkt.
 * @returns {'creator' | 'opponent' | 'none' | null} null, solange eine Abgabe fehlt
 */
export function resolveGeoDuelRound(creator, opponent) {
  const c = creator?.outcome ?? null;
  const o = opponent?.outcome ?? null;
  if (c == null || o == null) return null;
  const cPin = c === 'valid' && Number.isFinite(creator.distKm);
  const oPin = o === 'valid' && Number.isFinite(opponent.distKm);
  if (!cPin && !oPin) return 'none';
  if (!cPin) return 'opponent';
  if (!oPin) return 'creator';
  if (creator.distKm === opponent.distKm) return 'none';
  return creator.distKm < opponent.distKm ? 'creator' : 'opponent';
}

/** @param {number | null | undefined} distKm */
export function geoDuelResultLabel(distKm) {
  return Number.isFinite(distKm) ? formatDistanceKm(distKm) : 'Kein Tipp';
}

/**
 * Pins für `globe.setGuessPins` aus einer aufgelösten Runde.
 * @param {Record<string, any>} row
 * @param {{ mySide: 'creator' | 'opponent', names: { creator: string, opponent: string }, colors: { creator: string, opponent: string } }} opts
 */
export function geoDuelRevealPins(row, { mySide, names, colors }) {
  const pins = [];
  for (const side of ['creator', 'opponent']) {
    const s = geoDuelSide(row, side);
    if (s.distKm == null) continue;
    pins.push({
      id: side,
      lat: s.lat,
      lon: s.lon,
      label: names[side],
      color: colors[side],
      distKm: s.distKm,
      isSelf: side === mySide,
      isWinner: row?.winner_side === side,
    });
  }
  return pins;
}

/**
 * Bester Tipp und Ø-Distanz je Seite über aufgelöste Runden (nur Runden mit Pin).
 * @param {Array<Record<string, any>>} rounds
 */
export function geoDuelDistanceStats(rounds) {
  const stats = {};
  for (const side of ['creator', 'opponent']) {
    const km = (rounds || [])
      .filter((r) => r?.resolved_at)
      .map((r) => geoDuelSide(r, side).distKm)
      .filter((v) => v != null);
    stats[side] = {
      best: km.length ? Math.min(...km) : null,
      average: km.length ? km.reduce((a, b) => a + b, 0) / km.length : null,
    };
  }
  return stats;
}
