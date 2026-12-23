/**
 * Gemeinsame Server-Uhr für Live-Spiele.
 * Jede RPC-Antwort mit Serverzeit liefert eine Messung; als Versatz zählt die Mitte der Anfrage
 * (Fehler höchstens eine halbe Laufzeit). Unter den letzten Messungen gewinnt die mit der kürzesten Laufzeit,
 * damit ein später ausgewerteter oder langsam übertragener Zustand die Uhr nicht verschiebt.
 */

const MAX_SAMPLES = 12;
/** Messungen älter als das zählen nicht mehr (Uhr des Geräts kann driften oder springen). */
const SAMPLE_TTL_MS = 5 * 60_000;

/** @type {Array<{ offsetMs: number, rttMs: number, atMs: number }>} */
let samples = [];

/**
 * @param {string | number | Date | null | undefined} serverTime
 * @param {number} sentAtMs lokale Zeit beim Absenden
 * @param {number} receivedAtMs lokale Zeit beim Empfang
 */
export function recordServerTimeSample(serverTime, sentAtMs, receivedAtMs) {
  if (serverTime == null) return false;
  const serverMs = serverTime instanceof Date ? serverTime.getTime() : Date.parse(String(serverTime));
  if (!Number.isFinite(serverMs) || !Number.isFinite(sentAtMs) || !Number.isFinite(receivedAtMs)) return false;
  const rttMs = Math.max(0, receivedAtMs - sentAtMs);
  samples.push({ offsetMs: serverMs - (sentAtMs + rttMs / 2), rttMs, atMs: receivedAtMs });
  if (samples.length > MAX_SAMPLES) samples = samples.slice(-MAX_SAMPLES);
  return true;
}

/**
 * Bester bekannter Versatz (Server − lokal) oder null ohne frische Messung.
 * @param {number} [nowMs]
 */
export function serverClockOffsetMs(nowMs = Date.now()) {
  let best = null;
  for (const s of samples) {
    if (nowMs - s.atMs > SAMPLE_TTL_MS || s.atMs - nowMs > 1000) continue;
    if (!best || s.rttMs < best.rttMs) best = s;
  }
  return best ? Math.round(best.offsetMs) : null;
}

/**
 * Versatz für einen Spielstart: gemessene Uhr, sonst Rückfall auf die Serverzeit aus dem Zustand.
 * @param {string | null | undefined} fallbackServerTime
 * @param {number} [nowMs]
 */
export function resolveServerOffsetMs(fallbackServerTime, nowMs = Date.now()) {
  const measured = serverClockOffsetMs(nowMs);
  if (measured != null) return measured;
  const serverMs = Date.parse(String(fallbackServerTime));
  return Number.isFinite(serverMs) ? serverMs - nowMs : 0;
}

/** Serverzeit aus einer RPC-Antwort (Zustands-JSON oder nackter Zeitstempel). */
export function serverTimeFromRpcBody(body) {
  if (body == null) return null;
  if (typeof body === 'string') return /^\d{4}-\d{2}-\d{2}T/.test(body) ? body : null;
  if (typeof body === 'object' && !Array.isArray(body) && typeof body.server_time === 'string') {
    return body.server_time;
  }
  return null;
}

/** @internal Tests */
export function _resetServerClock() {
  samples = [];
}
