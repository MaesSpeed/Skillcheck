import assert from 'node:assert/strict';
import { buildDailyChallengeConfig } from '../src/lib/tageschallengeConfig.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const a = buildDailyChallengeConfig('2026-12-27');
const b = buildDailyChallengeConfig('2026-12-27');
const c = buildDailyChallengeConfig('2026-12-28');

record('gleiches Datum → gleiche Konfiguration', JSON.stringify(a) === JSON.stringify(b));
record('anderes Datum → anderer Seed', a.seed !== c.seed);
record('Signal-Anzahl fest', a.signal.count === 10 && b.signal.count === 10);
record('Math Tasks 40', a.math.taskCount === 40);
record('Simon Sequenz gleich lang', a.simon.fullSequence.length === b.simon.fullSequence.length);
record('Geo drei Orte', a.geo.places.length === 3 && c.geo.places.length === 3);

console.log('tageschallengeConfig tests passed');