import assert from 'node:assert/strict';
import {
  _resetServerClock,
  recordServerTimeSample,
  resolveServerOffsetMs,
  serverClockOffsetMs,
  serverTimeFromRpcBody,
} from '../src/lib/serverClock.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const iso = (ms) => new Date(ms).toISOString();
const local = 1_800_000_000_000;

_resetServerClock();
record('ohne Messung: kein Versatz', serverClockOffsetMs(local) === null);
record('ohne Messung: Rückfall auf server_time', resolveServerOffsetMs(iso(local + 500), local) === 500);

// Server geht 2 s vor, Anfrage dauert 200 ms: Mitte der Anfrage zählt.
recordServerTimeSample(iso(local + 100 + 2000), local, local + 200);
record('Versatz aus der Mitte der Anfrage', serverClockOffsetMs(local + 300) === 2000);

// Langsame Antwort (2,5 s) mit ungenauem Versatz verliert gegen die schnelle Messung.
recordServerTimeSample(iso(local + 1000 + 2000 + 900), local + 1000, local + 3500);
record('kürzeste Laufzeit gewinnt', serverClockOffsetMs(local + 3600) === 2000);

record(
  'veralteter Zustand verschiebt die Uhr nicht (2,2 s alter server_time wird ignoriert)',
  resolveServerOffsetMs(iso(local + 2000), local + 2200 + 3600) === 2000,
);

record('alte Messungen verfallen', serverClockOffsetMs(local + 10 * 60_000) === null);

record('server_time aus Zustands-JSON', serverTimeFromRpcBody({ server_time: '2026-12-23T10:00:00+00:00' }) === '2026-12-23T10:00:00+00:00');
record('nackter Zeitstempel (touch_live_presence)', serverTimeFromRpcBody('2026-12-23T10:00:00.123+00:00') !== null);
record('sonstige Antworten ignorieren', serverTimeFromRpcBody({ ok: true }) === null && serverTimeFromRpcBody('ABCD') === null);
record('ungültige Messung wird verworfen', recordServerTimeSample('kaputt', local, local + 10) === false);

console.log('serverClock tests passed');
