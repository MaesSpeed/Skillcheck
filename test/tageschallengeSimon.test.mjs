import assert from 'node:assert/strict';
import {
  TAGESCHALLENGE_SIMON_START,
  nextSimonLength,
} from '../src/lib/tageschallengeSimon.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

record('Start 5', TAGESCHALLENGE_SIMON_START === 5);
record('5→6', nextSimonLength(5) === 6);
record('8→9', nextSimonLength(8) === 9);
record('9→11 (+2)', nextSimonLength(9) === 11);
record('11→13', nextSimonLength(11) === 13);

console.log('tageschallengeSimon tests passed');