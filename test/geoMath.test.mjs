import assert from 'node:assert/strict';
import {
  clampLat,
  formatDistanceKm,
  greatCirclePoints,
  haversineKm,
  interpolateRotation,
  normalizeLon,
  revealCameraView,
  revealZoomForKm,
} from '../src/games/geoMath.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const dLouvreDijon = haversineKm([2.3376, 48.8606], [4.95, 47.45]);
record('Louvre ↔ Dijon ≈ 249 km', Math.abs(dLouvreDijon - 249) < 2);

record('identische Punkte = 0 km', haversineKm([10, 50], [10, 50]) === 0);

const dateline = haversineKm([179, 0], [-179, 0]);
record('Datumsgrenze kurze Distanz', dateline < 250);

record('formatDistanceKm <1000', formatDistanceKm(249) === '249 km');
record('formatDistanceKm Tausenderpunkt', formatDistanceKm(1420) === '1.420 km');

record('normalizeLon', normalizeLon(190) === -170);
record('clampLat', clampLat(90, 82) === 82);

const rotMid = interpolateRotation([-170, 10, 0], [170, 20, 5], 0.5);
record(
  'interpolateRotation über ±180°',
  Math.abs(rotMid[0]) === 180 || Math.abs(rotMid[0]) < 5,
);
record('interpolateRotation lat', Math.abs(rotMid[1] - 15) < 0.01);

const arc = greatCirclePoints([2.3376, 48.8606], [4.95, 47.45], 4);
record('greatCirclePoints Endpunkte', arc.length === 5);
record('greatCircle Start', Math.abs(arc[0][0] - 2.3376) < 0.001);

record('Reveal-Zoom sehr nah 4,5–6,5×', revealZoomForKm(50) <= 6.5 && revealZoomForKm(250) >= 4.5 && revealZoomForKm(250) <= 6.5);
record('Reveal-Zoom mittel ~2,8–4,0×', revealZoomForKm(1000) >= 2.8 && revealZoomForKm(1500) <= 4.0 && revealZoomForKm(1500) >= 2.8);
record('Reveal-Zoom fällt monoton', [100, 300, 700, 1500, 3000, 8000, 20000].every((km, i, a) => i === 0 || revealZoomForKm(km) <= revealZoomForKm(a[i - 1])));
record('Reveal-Zoom weit nicht winzig (≥ 1,8×)', revealZoomForKm(15000) >= 1.8);

const camOpts = { baseScale: 170, focusRadiusPx: 150 };
const louvre = [2.3376, 48.8606];
const dijon = [4.95, 47.45];
const near = revealCameraView(louvre, dijon, camOpts);
const mid = [(louvre[0] + dijon[0]) / 2, (louvre[1] + dijon[1]) / 2];
record('Reveal nah: Mitte zwischen Tipp und Ziel', haversineKm(near.rotate, mid) < 20 && near.zoom > 4.5);
const sydney = [151.2153, -33.8568];
const far = revealCameraView(sydney, louvre, camOpts);
record('Reveal weit: Mitte nahe am Ziel, nicht am Tipp', haversineKm(far.rotate, louvre) < 2500 && haversineKm(far.rotate, sydney) > 12000);
record('Reveal weit: Zoom ≥ 1,8×', far.zoom >= 1.8);
const visibleRad = Math.asin((150 * 0.85) / (170 * far.zoom));
record('Reveal weit: Ziel im sichtbaren Bereich', haversineKm(far.rotate, louvre) / 6371 < visibleRad);
const noGuess = revealCameraView(null, louvre, camOpts);
record('Reveal ohne Tipp: Ziel mittig', noGuess.rotate[0] === louvre[0] && noGuess.zoom >= 3);

console.log('geoMath tests passed');