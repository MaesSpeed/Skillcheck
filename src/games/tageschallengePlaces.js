import { GEO_PLACES } from './geoPlaces.js';
import { mulberry32 } from './duell.js';
import { GEO_DUEL_STUFE_TIERS } from './geoDuel.js';

const PLACE_SALT = 0x7a9e41c3;

/**
 * Erwartungs-km pro Orts-Stufe (Kalibrierung Geo-Wertung).
 * @param {number} tier
 */
export function tierExpectedKm(tier) {
  const t = Number(tier);
  if (t >= 1 && t <= 3) return 500;
  if (t >= 4 && t <= 6) return 850;
  return 1500;
}

/**
 * Drei Orte: 2× leicht + 1× mittel oder 2× mittel + 1× leicht (50/50), ohne Stufe 7–9.
 * @param {number} seed mulberry32-Seed (z. B. dateSeedFromKey)
 */
export function tageschallengeGeoPlaces(seed) {
  const rng = mulberry32((Number(seed) ^ PLACE_SALT) >>> 0);
  const twoEasy = rng() < 0.5;
  const easyCount = twoEasy ? 2 : 1;
  const medCount = 3 - easyCount;
  const used = new Set();
  const picked = [];

  const pickFromTiers = (tiers, count) => {
    for (let i = 0; i < count; i += 1) {
      let pool = GEO_PLACES.filter((p) => tiers.includes(p.tier) && !used.has(p.id));
      if (!pool.length) {
        pool = GEO_PLACES.filter((p) => tiers.includes(p.tier));
      }
      const idx = Math.floor(rng() * pool.length);
      const place = pool[idx];
      picked.push(place);
      used.add(place.id);
    }
  };

  pickFromTiers(GEO_DUEL_STUFE_TIERS.leicht, easyCount);
  pickFromTiers(GEO_DUEL_STUFE_TIERS.mittel, medCount);

  for (let i = picked.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }

  return picked;
}

/** @param {object[]} places */
export function expectedGeoKmFromPlaces(places) {
  if (!Array.isArray(places) || places.length !== 3) return 0;
  return places.reduce((sum, p) => sum + tierExpectedKm(p.tier), 0);
}