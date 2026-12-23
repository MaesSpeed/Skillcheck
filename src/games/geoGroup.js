/**
 * Geo Guess in Gruppen-Räumen (3–6 Spieler): Orte, Payload, Auflösung.
 * Server-Vertrag: supabase/migrations/20261223010000_geoguess_live_and_group_duel.sql
 */
import {
  GEO_DUEL_ROUND_MS,
  geoDuelPayload,
  geoDuelPlaces,
  geoDuelResultLabel,
} from './geoDuel.js';
import { groupPlayerColorHex } from '../lib/groupRoomDisplay.js';

export const GEO_GROUP_ROUND_MS = GEO_DUEL_ROUND_MS;
export const GEO_GROUP_TIMEOUT_MS = 30_000;
export const GEO_GROUP_GAME_ID = 'geoguess';

/**
 * Deterministische Orte für alle Spieler; genug Einträge für LMS und Punkte ohne Wiederholung.
 * @param {string | number | bigint | null | undefined} seed
 * @param {string} [stufe]
 * @param {number} [maxRounds]
 */
export function geoGroupPlaces(seed, stufe = 'mittel', maxRounds = 12) {
  return geoDuelPlaces(seed, stufe, maxRounds);
}

/** @param {ReturnType<typeof geoGroupPlaces>} places @param {number} roundNo */
export function geoGroupPlaceAt(places, roundNo) {
  return places[Math.max(0, (Number(roundNo) || 1) - 1)] ?? null;
}

export { geoDuelPayload as geoGroupPayload, geoDuelResultLabel as geoGroupResultLabel };

/**
 * @param {Record<string, unknown> | null | undefined} raw submissions in round_state
 * @returns {Record<string, { submitted: boolean, timeout?: boolean }>}
 */
export function parseGroupGeoLiveSubmissions(raw) {
  /** @type {Record<string, { submitted: boolean, timeout?: boolean }>} */
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [uid, val] of Object.entries(raw)) {
    const v = /** @type {Record<string, unknown>} */ (val);
    out[uid] = {
      submitted: Boolean(v.submitted),
      timeout: v.timeout === true,
    };
  }
  return out;
}

/**
 * Ergebniszeile aus rounds_history für Anzeige / Ranking.
 * @param {Record<string, unknown>} row
 */
export function geoGroupResultRow(row) {
  const timeout = row.timeout === true || row.dist_km == null;
  const distKm = !timeout && row.dist_km != null ? Number(row.dist_km) : null;
  return {
    userId: String(row.user_id),
    distKm,
    timeout,
    lat: distKm != null && row.lat != null ? Number(row.lat) : null,
    lon: distKm != null && row.lon != null ? Number(row.lon) : null,
    pointsAwarded: row.points_awarded != null ? Number(row.points_awarded) : null,
    eliminated: row.eliminated === true,
  };
}

/**
 * @param {Array<Record<string, unknown>>} results
 * @param {Array<Record<string, unknown>>} players
 * @param {string} myUserId
 */
export function geoGroupRevealPins(results, players, myUserId) {
  const byId = new Map((players || []).map((p) => [String(p.user_id), p]));
  /** @type {Array<{ id: string, lat: number, lon: number, label: string, color: string, distKm: number, isSelf: boolean }>} */
  const pins = [];
  for (const raw of results || []) {
    const r = geoGroupResultRow(raw);
    if (r.distKm == null) continue;
    const p = byId.get(r.userId);
    const name = String(p?.display_name || 'Spieler').trim() || 'Spieler';
    pins.push({
      id: r.userId,
      lat: r.lat,
      lon: r.lon,
      label: name,
      color: groupPlayerColorHex(p?.color_index),
      distKm: r.distKm,
      isSelf: r.userId === String(myUserId),
    });
  }
  return pins;
}

/**
 * Sortiert nach kleinster Distanz (Timeouts ans Ende).
 * @param {Array<Record<string, unknown>>} results
 */
export function sortGeoGroupRoundResults(results) {
  return [...(results || [])].map(geoGroupResultRow).sort((a, b) => {
    const ak = a.distKm ?? 1e15;
    const bk = b.distKm ?? 1e15;
    if (ak !== bk) return ak - bk;
    return String(a.userId).localeCompare(String(b.userId));
  });
}

/**
 * @param {Array<Record<string, unknown>>} players
 * @param {Array<Record<string, unknown>>} history
 */
export function geoGroupDistanceStats(players, history) {
  const ids = (players || []).map((p) => String(p.user_id));
  /** @type {Record<string, { best: number | null, average: number | null }>} */
  const stats = {};
  for (const uid of ids) {
    const km = [];
    for (const h of history || []) {
      const results = /** @type {Array<Record<string, unknown>>} */ (h.results || []);
      const r = results.find((x) => String(x.user_id) === uid);
      if (!r) continue;
      const row = geoGroupResultRow(r);
      if (row.distKm != null) km.push(row.distKm);
    }
    stats[uid] = {
      best: km.length ? Math.min(...km) : null,
      average: km.length ? km.reduce((a, b) => a + b, 0) / km.length : null,
    };
  }
  return stats;
}