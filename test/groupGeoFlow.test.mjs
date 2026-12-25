/**
 * Gruppen-Geo-Guess: kompletter Ablauf mit gemocktem Server, Globus und Uhr.
 * Deckt ab: keine Wiederholung der vorigen Auflösung, alle Pins bei Timeout, synchrone Übergänge,
 * volle 25 s in Runde 1, Wiedereinstieg ohne Replay, kein Hängenbleiben bei Fehlern, Spieler verlässt.
 */
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { geoGroupPlaces } from '../src/games/geoGroup.js';
import {
  GROUP_COUNTDOWN_TOTAL_MS,
  GROUP_GEO_DUST_MS,
  GROUP_TRANSITION_MARGIN_MS,
  planGroupTransition,
} from '../src/lib/groupRoomGame.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const { document, window } = parseHTML('<!doctype html><html class="no-anim"><body><div id="app"></div></body></html>');
globalThis.document = document;
globalThis.window = window;
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
const { createGroupRoomRun } = await import('../src/games/groupRoomRun.js');

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.parse('2026-12-23T18:00:00Z');
const SEED = '987654321';
const places = geoGroupPlaces(SEED, 'leicht', 16);

const players = [
  { user_id: 'u1', display_name: 'Dominik', seat_order: 0, color_index: 0, score: 0 },
  { user_id: 'u2', display_name: 'Julia', seat_order: 1, color_index: 1, score: 0 },
  { user_id: 'u3', display_name: 'Lena', seat_order: 2, color_index: 2, score: 0 },
];

function roundState(no, startedMs, extra = {}) {
  return {
    round_number: no,
    started_at: iso(startedMs),
    guess_ms: 25000,
    active_player_ids: ['u1', 'u2', 'u3'],
    submissions: {},
    resolved_at: null,
    ...extra,
  };
}

function makeHarness({ clockStart, json, api = {}, showAppToast = () => {} }) {
  let clock = clockStart;
  json.server_time = iso(clockStart);
  const timers = [];
  const navigations = [];
  const globe = { pins: [], targets: [], userPins: [], interactive: [] };
  const fakeGlobe = {
    setView() {},
    getView: () => ({ rotate: [0, 0, 0], zoom: 1, shiftY: 0 }),
    animateTo: async () => {},
    cancelAnimation() {},
    setUserPin: (p) => globe.userPins.push(p),
    setTargetPin: (p) => globe.targets.push(p),
    setGuessPins: (pins, opts) => globe.pins.push({ pins, opts }),
    setDistanceArc() {},
    setLabels() {},
    setLabelOpacity() {},
    setInteractive: (v) => globe.interactive.push(v),
    getSize: () => ({ width: 360, height: 720, baseScale: 170, center: [180, 360] }),
    setLayout() {},
    project: () => [180, 300],
    countryLabelsNear: () => [],
    resize() {},
    destroy() {},
  };
  let tap = null;
  const state = { groupRoom: { roomId: 'room-1', stateJson: json, run: null } };
  const app = document.getElementById('app');
  const calls = { submit: [], state: 0, advance: 0 };
  const runCtl = createGroupRoomRun({
    state,
    render: () => {
      app.innerHTML = runCtl.renderPlay();
      const screen = app.querySelector('[data-screen="group-live-spiel"]');
      if (screen?.dataset) delete screen.dataset.geoActionBound;
      runCtl.bind(screen ?? app);
    },
    navigate: (r) => navigations.push(r),
    supabase: { getAuthUserId: () => 'u1' },
    showAppToast,
    armUiClickShield() {},
    groupHub: { leaveRoom: async () => {} },
    now: () => clock,
    perfNow: () => clock,
    setTimeout: (fn, ms) => {
      const id = timers.length + 1;
      timers.push({ id, at: clock + ms, fn, done: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.done = true;
    },
    loadGlobe: async () => ({
      worldData: {},
      createGeoGlobe: (_c, _w, opts) => {
        tap = opts.onTap;
        return fakeGlobe;
      },
    }),
    api: {
      submitGroupRoundResult: async (...args) => {
        calls.submit.push(args);
        return api.submit ? api.submit(...args) : state.groupRoom.stateJson;
      },
      getGroupRoomState: async () => {
        calls.state += 1;
        return api.getState ? api.getState() : state.groupRoom.stateJson;
      },
      advanceGroupRoundTimeout: async (...args) => {
        calls.advance += 1;
        return api.advance ? api.advance(...args) : state.groupRoom.stateJson;
      },
    },
  });
  const h = {
    state,
    runCtl,
    globe,
    calls,
    navigations,
    app,
    get clock() {
      return clock;
    },
    async setClock(ms) {
      clock = ms;
      for (const t of timers) {
        if (!t.done && t.at <= clock) {
          t.done = true;
          t.fn();
        }
      }
      runCtl.tick();
      await wait(1);
    },
    tap: (lonLat) => tap(lonLat),
    run: () => runCtl.getRun(),
    revealPinCalls: () => globe.pins.filter((c) => c.pins.length > 0),
  };
  return h;
}

/* ——— Reiner Zeitplan ——— */
{
  const resolvedAt = T0;
  const plan = planGroupTransition({
    gameId: 'geoguess',
    entryRound: 1,
    roundState: roundState(2, resolvedAt + 10_000),
    serverMs: resolvedAt + 400,
  });
  record(
    'Übergang endet für alle gleich: kurz vor Start der nächsten Runde (nicht ab Empfang)',
    !plan.skip && plan.dustUntilMs === resolvedAt + 10_000 - GROUP_TRANSITION_MARGIN_MS &&
      plan.freezeUntilMs === plan.dustUntilMs - GROUP_GEO_DUST_MS,
  );
  const late = planGroupTransition({
    gameId: 'geoguess',
    entryRound: 1,
    roundState: roundState(2, resolvedAt + 10_000),
    serverMs: resolvedAt + 9_500,
  });
  record('zu spät angekommene Auflösung wird übersprungen (keine verlorene Ratezeit)', late.skip === true);
  const reaktionOld = planGroupTransition({
    gameId: 'reaktion',
    entryRound: 1,
    roundState: { round_number: 2, started_at: iso(resolvedAt), resolved_at: null },
    serverMs: resolvedAt + 200,
  });
  record('Reaktion ohne Vorlauf: bisherige lokale Übergangszeiten', !reaktionOld.skip && reaktionOld.dustUntilMs === resolvedAt + 200 + 2000 + 900);
}

/* ——— Kompletter Ablauf ——— */
const startedR1 = T0 + 4000;
let json = {
  server_time: iso(T0 + 300),
  room: {
    id: 'room-1',
    game_id: 'geoguess',
    stufe: 'leicht',
    seed: SEED,
    mode: 'points',
    status: 'playing',
    current_round: 1,
    total_rounds: 5,
    rounds_history: [],
    round_state: roundState(1, startedR1),
  },
  players,
  my_submission: null,
};
const h = makeHarness({
  clockStart: T0 + 300,
  json,
  api: {
    submit: (_room, round, body) => {
      const rs = h.state.groupRoom.stateJson.room.round_state;
      const next = structuredClone(h.state.groupRoom.stateJson);
      next.server_time = iso(h.clock);
      next.room.round_state = { ...rs, submissions: { ...rs.submissions, u1: { submitted: true } } };
      next.my_submission = body.payload ? { lat: body.payload.lat, lon: body.payload.lon } : null;
      return next;
    },
  },
});
h.runCtl.start();
h.app.innerHTML = h.runCtl.renderPlay();
h.runCtl.bind(h.app);
await wait(5);
const run = h.run();
record(
  'Runde 1: Countdown endet genau mit Beginn der Ratezeit',
  run.countdownStartedAtServerMs === startedR1 - GROUP_COUNTDOWN_TOTAL_MS,
);
await h.setClock(startedR1 - 1000);
record('Runde 1: Countdown läuft vor started_at', run.geo.geoPhase === 'countdown');
await h.setClock(startedR1 + 1000);
record('Runde 1: Ratezeit läuft ab started_at', run.geo.geoPhase === 'guess');
record(
  'Runde 1: volle 25 s Ratezeit (nach 1 s noch 0:24)',
  document.getElementById('group-geo-timer-value').textContent === '0:24',
);

const target1 = places[0].coord;
h.tap([target1[0] + 0.5, target1[1]]);
document.getElementById('group-geo-confirm').click();
await wait(2);
record('eigene Abgabe Runde 1', h.calls.submit.length === 1 && h.calls.submit[0][1] === 1);
record('Runde 1: warten auf Mitspieler', run.geo.geoPhase === 'waiting');

// Runde 1 aufgelöst: Lena hat keinen Pin gesetzt (Timeout).
const resolved1 = startedR1 + 12_000;
await h.setClock(resolved1);
const r1Results = [
  { user_id: 'u1', lat: target1[1], lon: target1[0] + 0.5, dist_km: 40, timeout: false, points_awarded: 2 },
  { user_id: 'u2', lat: target1[1] + 3, lon: target1[0], dist_km: 330, timeout: false, points_awarded: 1 },
  { user_id: 'u3', lat: null, lon: null, dist_km: null, timeout: true, points_awarded: 0 },
];
const startedR2 = resolved1 + 10_000;
json = structuredClone(h.state.groupRoom.stateJson);
json.server_time = iso(resolved1);
json.room.current_round = 2;
json.room.rounds_history = [{ round: 1, results: r1Results, winner_id: null, eliminated_id: null }];
json.room.round_state = roundState(2, startedR2);
json.my_submission = null;
h.runCtl.onStatePushed(json);
const reveal1 = h.revealPinCalls();
record(
  'Auflösung Runde 1: alle gesetzten Pins sichtbar, auch wenn jemand keinen Tipp hatte',
  reveal1.length > 0 && reveal1.every((c) => c.pins.length === 2) &&
    reveal1.at(-1).pins.map((p) => p.label).sort().join() === 'Dominik,Julia',
);
record('Freeze bis kurz vor Start der nächsten Runde', run.dustUntilServerMs === startedR2 - GROUP_TRANSITION_MARGIN_MS);
await h.setClock(resolved1 + 3000);
const ranking = document.getElementById('group-geo-rank').textContent;
record('Ranking: „Kein Tipp“ mit +0', ranking.includes('Lena · Kein Tipp +0'));
record('Zielname während der Auflösung = Ort von Runde 1', document.getElementById('group-geo-target-name').textContent === places[0].name);

const fetchesBefore = h.calls.state;
await h.setClock(startedR2 - GROUP_TRANSITION_MARGIN_MS + 10);
record('nach dem Übergang: Runde 2 ohne erneuten Abruf (Zustand liegt schon vor)', run.roundNo === 2 && h.calls.state === fetchesBefore);
record('Runde 2: Pins weg, kurz warten bis started_at', h.globe.pins.at(-1).pins.length === 0 && run.geo.geoPhase === 'prewait');
await h.setClock(startedR2 + 500);
record('Runde 2: Ratezeit läuft', run.geo.geoPhase === 'guess');

// Abgabe in Runde 2: darf die Auflösung von Runde 1 nicht nochmal zeigen.
const revealCallsBefore = h.revealPinCalls().length;
h.tap(places[1].coord);
document.getElementById('group-geo-confirm').click();
await wait(2);
record('eigene Abgabe Runde 2 zeigt nicht nochmal die Auflösung von Runde 1', h.revealPinCalls().length === revealCallsBefore && run.geo.geoPhase === 'waiting');
const pushR2 = structuredClone(h.state.groupRoom.stateJson);
pushR2.room.round_state.submissions.u2 = { submitted: true };
h.runCtl.onStatePushed(pushR2);
record('Realtime-Push in Runde 2 zeigt ebenfalls kein Replay', h.revealPinCalls().length === revealCallsBefore && run.geo.geoPhase === 'waiting');
await h.setClock(h.clock + 50);
record('Wartetext zählt nur offene Mitspieler', document.querySelector('[data-testid="group-geo-wait"]')?.textContent.includes('Warte auf 1 Mitspieler'));

// Lena verlässt mitten in der Runde: Wartetext zählt sie nicht mehr.
const leftPush = structuredClone(pushR2);
leftPush.players = players.map((p) => (p.user_id === 'u3' ? { ...p, left_at: iso(h.clock) } : p));
h.runCtl.onStatePushed(leftPush);
await h.setClock(h.clock + 100);
record('verlassener Spieler wird nicht mehr abgewartet (Anzeige)', document.querySelector('[data-testid="group-geo-wait"]')?.textContent.includes('Warte auf Auflösung'));

// Runde 2 aufgelöst
const resolved2 = h.clock + 1000;
await h.setClock(resolved2);
const r2Results = [
  { user_id: 'u1', lat: places[1].coord[1], lon: places[1].coord[0], dist_km: 0, timeout: false, points_awarded: 2 },
  { user_id: 'u2', lat: 10, lon: 10, dist_km: 900, timeout: false, points_awarded: 1 },
];
const startedR3 = resolved2 + 10_000;
json = structuredClone(leftPush);
json.server_time = iso(resolved2);
json.room.current_round = 3;
json.room.rounds_history = [
  { round: 1, results: r1Results },
  { round: 2, results: r2Results },
];
json.room.round_state = { ...roundState(3, startedR3), active_player_ids: ['u1', 'u2'] };
h.runCtl.onStatePushed(json);
const reveal2 = h.revealPinCalls().slice(revealCallsBefore);
record(
  'Auflösung Runde 2 zeigt die Pins von Runde 2',
  reveal2.length > 0 && reveal2.at(-1).pins.some((p) => p.label === 'Julia' && p.lat === 10),
);
record('Zielname während der Auflösung = Ort von Runde 2', document.getElementById('group-geo-target-name').textContent === places[1].name);

h.runCtl.cleanup();

/* ——— Fehlerfall nach dem Übergang: Abruf wird wiederholt ——— */
{
  let attempts = 0;
  const nextJson = structuredClone(json);
  const hx = makeHarness({
    clockStart: resolved2 + 200,
    json: structuredClone(leftPush),
    api: {
      getState: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('offline');
        return nextJson;
      },
    },
  });
  hx.runCtl.start();
  hx.app.innerHTML = hx.runCtl.renderPlay();
  hx.runCtl.bind(hx.app);
  await wait(5);
  const rx = hx.run();
  // Freeze von Runde 2 lokal starten, ohne die nächste Runde im Zustand.
  rx.lastFreezeRound = 1;
  const resolvedOnly = structuredClone(leftPush);
  resolvedOnly.room.rounds_history = nextJson.room.rounds_history;
  resolvedOnly.room.round_state = { ...leftPush.room.round_state, resolved_at: iso(resolved2) };
  hx.runCtl.onStatePushed(resolvedOnly);
  record('Fehlerfall: Freeze läuft', rx.freezeScheduled === true);
  await hx.setClock(rx.dustUntilServerMs + 10);
  await wait(2);
  record('erster Abruf scheitert → kein Hängenbleiben, Wiederholung geplant', attempts === 1 && rx.roundNo === 2);
  await hx.setClock(hx.clock + 1600);
  await wait(2);
  record('Wiederholung holt die nächste Runde', attempts >= 2 && rx.roundNo === 3);
  hx.runCtl.cleanup();
}

/* ——— Wiedereinstieg (Reload) in Runde 3: keine alte Auflösung ——— */
{
  const reloadJson = structuredClone(json);
  reloadJson.server_time = iso(startedR3 + 2000);
  const hr = makeHarness({ clockStart: startedR3 + 2000, json: reloadJson });
  hr.runCtl.start();
  hr.app.innerHTML = hr.runCtl.renderPlay();
  hr.runCtl.bind(hr.app);
  await wait(5);
  await hr.setClock(startedR3 + 2100);
  const rr = hr.run();
  record('Reload in Runde 3: keine Auflösung von Runde 2', hr.revealPinCalls().length === 0 && !rr.freezeScheduled);
  record('Reload in Runde 3: direkt raten', rr.roundNo === 3 && rr.geo.geoPhase === 'guess');
  record('Reload: kein 3-2-1 ab Runde 2', rr.gameCountdownDone === true);
  hr.runCtl.cleanup();
}

/* ——— Wiedereinstieg nach eigener Abgabe: Wartezustand statt erneutem Raten ——— */
{
  const subJson = structuredClone(json);
  subJson.server_time = iso(startedR3 + 3000);
  subJson.room.round_state.submissions = { u1: { submitted: true } };
  subJson.my_submission = { lat: 1, lon: 2 };
  const hs = makeHarness({ clockStart: startedR3 + 3000, json: subJson });
  hs.runCtl.start();
  hs.app.innerHTML = hs.runCtl.renderPlay();
  hs.runCtl.bind(hs.app);
  await wait(5);
  await hs.setClock(startedR3 + 3100);
  const rs = hs.run();
  record('Reload nach Abgabe: eigener Pin, warten', rs.geo.submitted === true && rs.geo.geoPhase === 'waiting' && rs.geo.pin?.[0] === 2);
  hs.runCtl.cleanup();
}

/* ——— Falsche Runde: still verwerfen, kein störender Toast ——— */
{
  const started = T0 + 70_000;
  let submitCalls = 0;
  const toasts = [];
  const j2 = {
    server_time: iso(started),
    room: {
      id: 'room-1',
      game_id: 'geoguess',
      stufe: 'leicht',
      seed: SEED,
      mode: 'points',
      status: 'playing',
      current_round: 2,
      total_rounds: 5,
      rounds_history: [{ round: 1, results: [] }],
      round_state: roundState(2, started),
    },
    players,
    my_submission: null,
  };
  const hx = makeHarness({
    clockStart: started + 300,
    json: j2,
    showAppToast: (m) => toasts.push(String(m)),
    api: {
      submit: async (_room, round) => {
        submitCalls += 1;
        record('sendet Server-Runde trotz veraltetem run.roundNo', round === 2);
        throw Object.assign(new Error('Falsche Runde'), { code: 'rpc' });
      },
      getState: async () => j2,
    },
  });
  hx.runCtl.start();
  await wait(15);
  await hx.setClock(started + 2000);
  hx.run().roundNo = 1;
  hx.tap(places[1].coord);
  document.getElementById('group-geo-confirm')?.click();
  await wait(40);
  const after = hx.run();
  record(
    'Falsche Runde: Abgabe verworfen, kein Toast',
    submitCalls === 1 && after.geo.submitting === false && toasts.length === 0,
  );
  record('Falsche Runde: Resync angefordert', hx.calls.state >= 1);
  hx.runCtl.cleanup();
}

console.log('groupGeoFlow tests passed');
process.exit(0);
