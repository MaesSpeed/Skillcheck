import { GEO_GUESS_LEVELS } from '../config/levels.js';
import { GEO_PLACES } from './geoPlaces.js';
import { mulberry32 } from './duell.js';
import { GEO_DUEL_STUFE_TIERS } from './geoDuel.js';

const PLACE_SALT = 0x7a9e41c3;

/**
 * Drei Orte für die Tageschallenge: je einer aus leicht / mittel / schwer (Geo-Duell-Tiers).
 * @param {number} seed mulberry32-Seed (z. B. dateSeedFromKey)
 */
export function tageschallengeGeoPlaces(seed) {
  const rng = mulberry32((Number(seed) ^ PLACE_SALT) >>> 0);
  const stufen = ['leicht', 'mittel', 'schwer'];
  const picked = [];
  const used = new Set();

  for (const stufe of stufen) {
    const tiers = GEO_DUEL_STUFE_TIERS[stufe];
    let pool = GEO_PLACES.filter((p) => tiers.includes(p.tier) && !used.has(p.id));
    if (!pool.length) {
      pool = GEO_PLACES.filter((p) => tiers.includes(p.tier));
    }
    const idx = Math.floor(rng() * pool.length);
    const place = pool[idx];
    picked.push(place);
    used.add(place.id);
  }

  return picked;
}

/** Erwartete Gesamt-km für die Wertung (Summe der Level-Limits / 5 pro Ort). */
export function expectedGeoKmFromPlaces(places) {
  if (!Array.isArray(places) || !places.length) return 0;
  return places.reduce((sum, p) => {
    const tier = Number(p.tier);
    const row = GEO_GUESS_LEVELS[Math.max(1, Math.min(9, tier)) - 1];
    return sum + (row?.limitKm ?? 1500) / 5;
  }, 0);
}