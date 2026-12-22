const EARTH_RADIUS_KM = 6371.0088;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function toDeg(rad) {
  return (rad * 180) / Math.PI;
}

/**
 * @param {[number, number]} lonLat
 */
function lonLatToUnit(lonLat) {
  const [lon, lat] = lonLat;
  const λ = toRad(lon);
  const φ = toRad(lat);
  const cosφ = Math.cos(φ);
  return [cosφ * Math.cos(λ), cosφ * Math.sin(λ), Math.sin(φ)];
}

/**
 * @param {[number, number, number]} v
 * @returns {[number, number]}
 */
function unitToLonLat(v) {
  const [x, y, z] = v;
  const lon = toDeg(Math.atan2(y, x));
  const lat = toDeg(Math.asin(Math.max(-1, Math.min(1, z))));
  return [lon, lat];
}

/**
 * @param {[number, number]} a
 * @param {[number, number]} b
 * @param {number} t
 * @returns {[number, number]}
 */
export function slerpLonLat(a, b, t) {
  const va = lonLatToUnit(a);
  const vb = lonLatToUnit(b);
  let dot = va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2];
  dot = Math.max(-1, Math.min(1, dot));
  if (dot > 0.999995) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
    ];
  }
  const omega = Math.acos(dot);
  const sinΩ = Math.sin(omega);
  const wa = Math.sin((1 - t) * omega) / sinΩ;
  const wb = Math.sin(t * omega) / sinΩ;
  const vx = va[0] * wa + vb[0] * wb;
  const vy = va[1] * wa + vb[1] * wb;
  const vz = va[2] * wa + vb[2] * wb;
  return unitToLonLat([vx, vy, vz]);
}

/**
 * @param {[number, number]} a [lon, lat]
 * @param {[number, number]} b [lon, lat]
 */
export function haversineKm(a, b) {
  const [lon1, lat1] = a;
  const [lon2, lat2] = b;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const sinHalf =
    Math.sin(dLat / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(sinHalf)));
}

/**
 * @param {number} km
 */
export function formatDistanceKm(km) {
  const n = Math.round(km);
  if (n < 1000) return `${n} km`;
  const digits = String(n);
  const withDots = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${withDots} km`;
}

/**
 * @param {number} lon
 */
export function normalizeLon(lon) {
  return ((lon + 180) % 360 + 360) % 360 - 180;
}

/**
 * @param {number} lat
 * @param {number} [maxLat]
 */
export function clampLat(lat, maxLat = 82) {
  return Math.max(-maxLat, Math.min(maxLat, lat));
}

/**
 * @param {[number, number, number]} a [lon, lat, gamma]
 * @param {[number, number, number]} b
 * @param {number} t
 */
export function interpolateRotation(a, b, t) {
  const [lonA, latA, gammaA] = a;
  const [lonB, latB, gammaB] = b;
  let dLon = normalizeLon(lonB - lonA);
  const lon = normalizeLon(lonA + dLon * t);
  const lat = latA + (latB - latA) * t;
  const gamma = gammaA + (gammaB - gammaA) * t;
  return [lon, lat, gamma];
}

/**
 * @param {[number, number]} fromLonLat
 * @param {[number, number]} toLonLat
 * @param {number} [steps]
 */
export function greatCirclePoints(fromLonLat, toLonLat, steps = 48) {
  const n = Math.max(2, Math.floor(steps));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    pts.push(slerpLonLat(fromLonLat, toLonLat, i / n));
  }
  return pts;
}

/**
 * @param {[number, number]} a
 * @param {[number, number]} b
 */
function angularDistanceRad(a, b) {
  const va = lonLatToUnit(a);
  const vb = lonLatToUnit(b);
  const dot = va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2];
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

/**
 * Orbital-Spirale des Ziel-Pins: Bildschirm-Offset (px) zum Zielpunkt.
 * t = 0 außen auf dem Startradius, t = 1 exakt im Ziel.
 * @param {number} t
 * @param {number} radiusPx
 * @param {{ sweepDeg?: number, startDeg?: number }} [opts]
 * @returns {[number, number]}
 */
export function spiralOffset(t, radiusPx, opts = {}) {
  const sweepDeg = opts.sweepDeg ?? 270;
  const startDeg = opts.startDeg ?? -135;
  const k = Math.max(0, Math.min(1, t));
  if (k >= 1) return [0, 0];
  const r = radiusPx * (1 - k);
  const a = toRad(startDeg + sweepDeg * k);
  return [Math.cos(a) * r, Math.sin(a) * r];
}

/**
 * @param {[number, number]} pinA
 * @param {[number, number]} pinB
 * @param {number} baseScale
 * @param {{ minZoom?: number, maxZoom?: number, viewportRadiusPx?: number, padding?: number }} [opts]
 */
export function computeFitView(pinA, pinB, baseScale, opts = {}) {
  const minZoom = opts.minZoom ?? 1;
  const maxZoom = opts.maxZoom ?? 6;
  const viewportRadiusPx = opts.viewportRadiusPx ?? 150;
  const padding = opts.padding ?? 1.22;

  const center = slerpLonLat(pinA, pinB, 0.5);
  const spread = angularDistanceRad(pinA, pinB);
  const halfSpan = spread / 2 + toRad(8);
  const sinHalf = Math.sin(Math.min(Math.PI / 2 - 0.05, halfSpan)) * padding;
  const desiredScale = (viewportRadiusPx * 0.92) / Math.max(0.15, sinHalf);
  const zoom = Math.max(minZoom, Math.min(maxZoom, desiredScale / baseScale));

  return {
    rotate: [center[0], center[1], 0],
    zoom,
  };
}