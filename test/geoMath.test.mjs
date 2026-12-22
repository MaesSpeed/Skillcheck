import assert from 'node:assert/strict';
import {
  clampLat,
  computeFitView,
  formatDistanceKm,
  greatCirclePoints,
  haversineKm,
  interpolateRotation,
  normalizeLon,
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

const fit = computeFitView([2.3376, 48.8606], [4.95, 47.45], 140, {
  minZoom: 1,
  maxZoom: 6,
  viewportRadiusPx: 150,
});
record('computeFitView zoom clamp unten', fit.zoom >= 1);
record('computeFitView zoom clamp oben', fit.zoom <= 6);
record('computeFitView rotation', Array.isArray(fit.rotate) && fit.rotate.length === 3);

console.log('geoMath tests passed');