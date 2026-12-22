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

/** Reveal-Zoom nach Distanz Tipp ↔ Ziel (km → Zoom), log-interpoliert. */
const REVEAL_ZOOM_STOPS = [
  [100, 6.5],
  [300, 5.5],
  [600, 4.5],
  [900, 4.0],
  [1500, 2.8],
  [3000, 2.2],
  [6000, 1.9],
  [12000, 1.8],
];

/** @param {number} km */
export function revealZoomForKm(km) {
  const stops = REVEAL_ZOOM_STOPS;
  if (!(km > stops[0][0])) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [k1, z1] = stops[i];
    if (km <= k1) {
      const [k0, z0] = stops[i - 1];
      const t = Math.log(km / k0) / Math.log(k1 / k0);
      return z0 + (z1 - z0) * t;
    }
  }
  return stops[stops.length - 1][1];
}

/**
 * Reveal-Kamera: Ziel-Pin und Zielland klar erkennbar. Der Tipp bleibt im Bild,
 * solange der Zoom es zulässt; sonst rückt die Mitte Richtung Ziel.
 * @param {[number, number] | null} guess
 * @param {[number, number]} target
 * @param {{ baseScale: number, focusRadiusPx: number, noGuessZoom?: number }} opts
 */
export function revealCameraView(guess, target, opts) {
  if (!guess) {
    return { rotate: [target[0], target[1], 0], zoom: opts.noGuessZoom ?? 4 };
  }
  const d = angularDistanceRad(guess, target);
  const zoom = revealZoomForKm(d * EARTH_RADIUS_KM);
  const visible = Math.asin(Math.min(1, (opts.focusRadiusPx * 0.85) / (opts.baseScale * zoom)));
  let s = 0.5;
  if (d / 2 > visible * 0.92) s = Math.min(0.5, (visible * 0.55) / d);
  const center = d > 1e-9 && d < Math.PI - 0.01 ? slerpLonLat(target, guess, s) : target;
  return { rotate: [center[0], center[1], 0], zoom };
}