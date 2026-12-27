import assert from 'node:assert/strict';
import {
  E_SIGNAL_SIMPLE,
  E_SIGNAL_MULTI,
  E_SIMON,
  SIGNAL_AVG_PENALTY_MS,
  SIGNAL_Z_SIGMA,
  GEO_Z_SIGMA,
  MATH_Z_SIGMA,
  SIMON_Z_PER_STEP,
  pointsFromZ,
  signalAvgMsFromRaw,
  scoreSignalStation,
  expectedMathCorrect,
  scoreMathStation,
  scoreSimonStation,
  scoreGeoStation,
  computeAllStationScores,
} from '../src/lib/tageschallengeScoring.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

record('pointsFromZ(0) = 125', Math.abs(pointsFromZ(0) - 125) < 1e-9);
record('pointsFromZ steigt mit z', pointsFromZ(1) > pointsFromZ(0) && pointsFromZ(2) > pointsFromZ(1));
record(
  'pointsFromZ Formel',
  Math.abs(pointsFromZ(1) - 250 / (1 + Math.exp(-1.2))) < 1e-9,
);

const avgPenalty = signalAvgMsFromRaw({ sumMs: 1000, hits: 2, misses: 1 });
record(
  'Signal-Strafe 500 ms pro Fehler im Ø',
  Math.abs(avgPenalty - (1000 + 500) / 2) < 1e-9,
);

const atSimpleE = scoreSignalStation({ variant: 'signal', avgMs: E_SIGNAL_SIMPLE });
record('Signal bei E einfach ≈ 125', Math.abs(atSimpleE - 125) < 0.5);

const fasterSimple = scoreSignalStation({ variant: 'signal', avgMs: E_SIGNAL_SIMPLE / 2 });
record('Schnelleres Signal mehr Punkte', fasterSimple > atSimpleE);

const atMultiE = scoreSignalStation({ variant: 'signalwahl', avgMs: E_SIGNAL_MULTI });
record('Signalwahl bei E mehrfarbig ≈ 125', Math.abs(atMultiE - 125) < 0.5);

const zSignalCheck =
  scoreSignalStation({ variant: 'signal', avgMs: 280 }) -
  pointsFromZ(Math.log(E_SIGNAL_SIMPLE / 280) / SIGNAL_Z_SIGMA);
record('scoreSignalStation nutzt ln(E/m)/sigma', Math.abs(zSignalCheck) < 0.01);

const uniformTasks = Array.from({ length: 10 }, () => ({ ops: ['+', '-'], digits: 2, op: '+' }));
const expUniform = expectedMathCorrect(uniformTasks);
record('expectedMathCorrect ~ Anzahl bei gleicher Schwierigkeit', Math.abs(expUniform - 10) < 1.5);

const mixedTasks = [
  ...Array(5).fill({ ops: ['+'], digits: 1, op: '+' }),
  ...Array(5).fill({ ops: ['%'], digits: 3, op: '%' }),
];
record(
  'Schwerere Tasks senken Erwartung vs. nur leicht',
  expectedMathCorrect(mixedTasks) < expectedMathCorrect(uniformTasks.map((t) => ({ ...t, digits: 1, op: '+' }))),
);

const mathMid = scoreMathStation({
  correct: expUniform,
  tasks: 10,
  taskConfigs: uniformTasks,
});
record('Math bei Erwartung ≈ 125', Math.abs(mathMid - 125) < 2);

const simonE = scoreSimonStation({ bestLength: E_SIMON });
record('Simon Länge 8 ≈ 125', Math.abs(simonE - 125) < 0.5);
record(
  'Simon Schritt-z',
  Math.abs(
    scoreSimonStation({ bestLength: E_SIMON + 2 }) -
      pointsFromZ(2 * SIMON_Z_PER_STEP),
  ) < 0.5,
);

const geoE = scoreGeoStation({ totalKm: 1000, expectedKm: 1000 });
record('Geo bei Erwartung ≈ 125', Math.abs(geoE - 125) < 0.5);
const geoBetter = scoreGeoStation({ totalKm: 500, expectedKm: 1000 });
record(
  'Geo z = ln(E/km)/sigma',
  Math.abs(geoBetter - pointsFromZ(Math.log(2) / GEO_Z_SIGMA)) < 0.5,
);

const all = computeAllStationScores(
  {
    signalAvgMs: E_SIGNAL_SIMPLE,
    mathCorrect: expUniform,
    simonBestLength: E_SIMON,
    geoTotalKm: 800,
  },
  {
    signal: { variant: 'signal' },
    math: { taskDifficultyMeta: uniformTasks, taskCount: 10 },
    geo: { expectedKm: 800 },
  },
);
record('computeAllStationScores vier Stationen', Object.keys(all).length === 4);
record('computeAllStationScores Geo Treffer', Math.abs(all.geo - 125) < 0.5);
record(
  'computeAllStationScores Math',
  typeof all.math === 'number' && all.math > 100 && all.math < 150,
);

console.log('tageschallengeScoring tests passed');