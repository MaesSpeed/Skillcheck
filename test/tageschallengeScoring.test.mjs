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
  expectedMathCorrectForRun,
  scoreMathStation,
  scoreSimonStation,
  scoreGeoStation,
  computeAllStationScores,
} from '../src/lib/tageschallengeScoring.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

function inRange(n, lo, hi) {
  return n >= lo && n <= hi;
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

record('Signal 300 ms ≈ 194', Math.abs(scoreSignalStation({ variant: 'signal', avgMs: 300 }) - 194) < 1.5);
record('Signal 450 ms ≈ 30', Math.abs(scoreSignalStation({ variant: 'signal', avgMs: 450 }) - 30) < 1.5);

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

const mathRunE = expectedMathCorrectForRun(uniformTasks, 45);
record('Math Erwartung 45 s ≈ 11–12', mathRunE >= 10.5 && mathRunE <= 12.5);

const mathMid = scoreMathStation({
  correct: 11,
  tasks: 10,
  taskConfigs: uniformTasks,
  timeSec: 45,
});
record('Math bei Erwartung ≈ 125', Math.abs(mathMid - 125) < 12);

const math8 = scoreMathStation({
  correct: 8,
  taskConfigs: uniformTasks,
  tasks: 10,
  timeSec: 45,
});
const math14 = scoreMathStation({
  correct: 14,
  taskConfigs: uniformTasks,
  tasks: 10,
  timeSec: 45,
});
record('Math 8 richtige 50–70', inRange(math8, 50, 70));
record('Math 14 richtige 165–200', inRange(math14, 165, 200));

const simonE = scoreSimonStation({ bestLength: E_SIMON });
record('Simon Länge 8 ≈ 125', Math.abs(simonE - 125) < 0.5);
record(
  'Simon Schritt-z',
  Math.abs(
    scoreSimonStation({ bestLength: E_SIMON + 2 }) -
      pointsFromZ(2 * SIMON_Z_PER_STEP),
  ) < 0.5,
);

record('Simon Folge 6 ≈ 50–70', inRange(scoreSimonStation({ bestLength: 6 }), 50, 70));
record('Simon Folge 9 ≈ 160–180', inRange(scoreSimonStation({ bestLength: 9 }), 160, 180));
record('Simon Folge 11 ≥ 210', scoreSimonStation({ bestLength: 11 }) >= 210);

const GEO_E_MIX = 1850;
const GEO_E_ALT = 2200;
record(
  'Geo E=1850 km bei Summe 1850 ≈ 125',
  Math.abs(scoreGeoStation({ totalKm: GEO_E_MIX, expectedKm: GEO_E_MIX }) - 125) < 1,
);
record(
  'Geo 2×leicht+1×mittel: 250 km ≈ 246–250',
  inRange(scoreGeoStation({ totalKm: 250, expectedKm: GEO_E_MIX }), 246, 250),
);
record(
  'Geo 2×leicht+1×mittel: 1200 km ≈ 200–206',
  inRange(scoreGeoStation({ totalKm: 1200, expectedKm: GEO_E_MIX }), 200, 206),
);
record(
  'Geo 2×leicht+1×mittel: 4000 km ≈ 15',
  inRange(scoreGeoStation({ totalKm: 4000, expectedKm: GEO_E_MIX }), 13, 17),
);
record(
  'Geo 2×mittel+1×leicht: 1500 km ≈ 192–202',
  inRange(scoreGeoStation({ totalKm: 1500, expectedKm: GEO_E_ALT }), 192, 202),
);
record(
  'Geo 5000 km bei E=2200 ≈ 12–16',
  inRange(scoreGeoStation({ totalKm: 5000, expectedKm: GEO_E_ALT }), 12, 16),
);
record('Geo 300 km ≥ 240', scoreGeoStation({ totalKm: 300, expectedKm: GEO_E_MIX }) >= 240);
record('Geo 25.000 km ≈ 0', scoreGeoStation({ totalKm: 25000, expectedKm: GEO_E_ALT }) < 2);

const geoE = scoreGeoStation({ totalKm: 1000, expectedKm: 1000 });
record('Geo bei Erwartung ≈ 125', Math.abs(geoE - 125) < 0.5);
const geoBetter = scoreGeoStation({ totalKm: 500, expectedKm: 1000 });
record(
  'Geo z = ln(E/km)/sigma',
  Math.abs(geoBetter - pointsFromZ(Math.log(2) / GEO_Z_SIGMA)) < 0.5,
);

record('Geo 0 km = 0 Punkte', scoreGeoStation({ totalKm: 0, expectedKm: GEO_E_MIX }) === 0);
record(
  'Geo nicht gespielt = 0',
  scoreGeoStation({ totalKm: 0, expectedKm: GEO_E_MIX, played: false }) === 0,
);

const all = computeAllStationScores(
  {
    signalAvgMs: E_SIGNAL_SIMPLE,
    mathCorrect: 11,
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

const aborted = computeAllStationScores(
  {
    signalAvgMs: 400,
    mathCorrect: 0,
    simonBestLength: 0,
    geoTotalKm: 0,
  },
  {
    signal: { variant: 'signal' },
    math: { taskDifficultyMeta: uniformTasks, taskCount: 10 },
    geo: { expectedKm: GEO_E_MIX },
  },
  { signal: false, math: false, simon: false, geo: false },
);
record('Abbruch: alle nicht gespielt → 0', Object.values(aborted).every((p) => p === 0));

console.log('tageschallengeScoring tests passed');