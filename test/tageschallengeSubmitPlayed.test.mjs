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
  'Signal 7 Treffer + 1 Fehler gilt als gespielt (Kette bleibt)',
  (() => {
    const p = verifyTageschallengeStationsPlayed({
      stationsPlayed: fullRun,
      signalRaw: { hits: 7, misses: 1 },
      geoKm: 2100,
    });
    return p.signal && p.math && p.simon && p.geo;
  })(),
);

record(
  'Signalwahl 4 Treffer + 4 Fehler gilt als gespielt',
  (() => {
    const p = verifyTageschallengeStationsPlayed({
      stationsPlayed: fullRun,
      signalRaw: { hits: 4, misses: 4 },
      geoKm: 1800,
    });
    return p.signal && p.math && p.simon && p.geo;
  })(),
);

record(
  'Ignorierte Ablenkungen zählen zur Vollständigkeit',
  (() => {
    const p = verifyTageschallengeStationsPlayed({
      stationsPlayed: fullRun,
      signalRaw: { hits: 4, misses: 2, ignored: 2 },
      geoKm: 1800,
    });
    return p.signal && p.math && p.simon && p.geo;
  })(),
);

record(
  'Nur 7 Signale → Signal nicht gespielt',
  (() => {
    const p = verifyTageschallengeStationsPlayed({
      stationsPlayed: fullRun,
      signalRaw: { hits: 6, misses: 1 },
      geoKm: 1000,
    });
    return !p.signal && !p.math && !p.simon && !p.geo;
  })(),
);

record(
  'Keine Signal-Evidence → nicht gespielt',
  (() => {
    const p = verifyTageschallengeStationsPlayed({
      stationsPlayed: fullRun,
      signalRaw: { hits: 0, misses: 0, ignored: 0 },
      geoKm: 1000,
    });
    return !p.signal;
  })(),
);

console.log('tageschallengeSubmitPlayed tests passed');