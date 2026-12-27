import assert from 'node:assert/strict';
import { verifyTageschallengeStationsPlayed } from '../src/lib/tageschallengeSubmitPlayed.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const fullRun = {
  signal: true,
  math: true,
  simon: true,
  geo: true,
};

record(
  'Signal 9 Treffer + 1 Fehler gilt als gespielt (Kette bleibt)',
  (() => {
    const p = verifyTageschallengeStationsPlayed({
      stationsPlayed: fullRun,
      signalRaw: { hits: 9, misses: 1 },
      geoKm: 2100,
    });
    return p.signal && p.math && p.simon && p.geo;
  })(),
);

record(
  'Signalwahl 5 Treffer + 5 Fehler gilt als gespielt',
  (() => {
    const p = verifyTageschallengeStationsPlayed({
      stationsPlayed: fullRun,
      signalRaw: { hits: 5, misses: 5 },
      geoKm: 1800,
    });
    return p.signal && p.math && p.simon && p.geo;
  })(),
);

record(
  'Nur 9 Versuche (ohne 10.) → Signal nicht gespielt',
  (() => {
    const p = verifyTageschallengeStationsPlayed({
      stationsPlayed: fullRun,
      signalRaw: { hits: 8, misses: 1 },
      geoKm: 1000,
    });
    return !p.signal && !p.math && !p.simon && !p.geo;
  })(),
);

console.log('tageschallengeSubmitPlayed tests passed');