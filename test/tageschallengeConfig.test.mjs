import assert from 'node:assert/strict';
import {
  buildChallengeConfigFromSeed,
  buildDailyChallengeConfig,
} from '../src/lib/tageschallengeConfig.js';
import { dateSeedFromKey } from '../src/lib/tageschallengeDate.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const a = buildDailyChallengeConfig('2026-12-27');
const b = buildDailyChallengeConfig('2026-12-27');
const c = buildDailyChallengeConfig('2026-12-28');

record('gleiches Datum → gleiche Konfiguration', JSON.stringify(a) === JSON.stringify(b));
record('anderes Datum → anderer Seed', a.seed !== c.seed);
record('Signal-Anzahl fest', a.signal.count === 8 && b.signal.count === 8);
record('Math Tasks 40', a.math.taskCount === 40);
record('Simon Sequenz gleich lang', a.simon.fullSequence.length === b.simon.fullSequence.length);
record('Geo drei Orte', a.geo.places.length === 3 && c.geo.places.length === 3);
record(
  'Geo nur leicht/mittel (keine Stufe 7–9)',
  a.geo.places.every((p) => p.tier >= 1 && p.tier <= 6),
);
record(
  'Geo-Erwartung 1850 oder 2200 km',
  a.geo.expectedKm === 1850 || a.geo.expectedKm === 2200,
);

const key = '2026-12-27';
const fromSeed = buildChallengeConfigFromSeed(dateSeedFromKey(key), key);
record('buildChallengeConfigFromSeed ≡ daily', JSON.stringify(fromSeed) === JSON.stringify(a));

console.log('tageschallengeConfig tests passed');