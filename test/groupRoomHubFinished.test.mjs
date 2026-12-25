/**
 * Gruppen-Hub: bei Spielende nicht vorzeitig vom Spielscreen wegnavigieren.
 */
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { geoGroupPlaces } from '../src/games/geoGroup.js';
import { createGroupRoomHub } from '../src/games/groupRoomHub.js';

const { document, window } = parseHTML('<!doctype html><html class="no-anim"><body><div id="app"></div></body></html>');
globalThis.document = document;
globalThis.window = window;
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

const { createGroupRoomRun } = await import('../src/games/groupRoomRun.js');

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.parse('2026-12-24T12:00:00Z');
const SEED = '112233445';
const places = geoGroupPlaces(SEED, 'leicht', 8);

const players = [
  { user_id: 'u1', display_name: 'A', seat_order: 0, color_index: 0, score: 0 },
  { user_id: 'u2', display_name: 'B', seat_order: 1, color_index: 1, score: 0 },
];

function hubHarness({ route, json, getGroupRoomState }) {
  let clock = T0 + 5000;
  const navigations = [];
  const syncCalls = [];
  const timers = [];
  const state = { route };
  state.groupRoom = {
    roomId: 'room-fin',
    stateJson: json,
    status: json.room.status,
    gameId: 'geoguess',
    mode: json.room.mode,
  };

  const fakeGlobe = {
    setView() {},
    getView: () => ({ rotate: [0, 0, 0], zoom: 1, shiftY: 0 }),
    animateTo: async () => {},
    cancelAnimation() {},
    setUserPin() {},
    setTargetPin() {},
    setGuessPins() {},
    setDistanceArc() {},
    setLabels() {},
    setLabelOpacity() {},
    setInteractive() {},
    getSize: () => ({ width: 360, height: 720, baseScale: 170, center: [180, 360] }),
    setLayout() {},
    project: () => [180, 300],
    countryLabelsNear: () => [],
    resize() {},
    destroy() {},
  };

  const app = document.getElementById('app');
  const runCtl = createGroupRoomRun({
    state,
    render: () => {
      app.innerHTML = runCtl.renderPlay();
      runCtl.bind(app);
    },
    navigate: (r) => navigations.push(r),
    supabase: { getAuthUserId: () => 'u1' },
    showAppToast: () => {},
    armUiClickShield: () => {},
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
      createGeoGlobe: () => fakeGlobe,
    }),
    api: {
      submitGroupRoundResult: async () => json,
      getGroupRoomState: async () => json,
      advanceGroupRoundTimeout: async () => json,
    },
  });

  const hub = createGroupRoomHub({
    state,
    supabase: { getAuthUserId: () => 'u1' },
    render: () => {},
    navigate: (r) => navigations.push(r),
    loadRemotePlayer: () => 'A',
    isRemoteConnError: () => false,
    showAppToast: () => {},
    armUiClickShield: () => {},
    onGameStateSync: (j) => {
      syncCalls.push(j);
      runCtl.onStatePushed(j);
    },
    getGroupRoomState,
  });

  async function setClock(ms) {
    clock = ms;
    for (const t of timers) {
      if (!t.done && t.at <= clock) {
        t.done = true;
        t.fn();
      }
    }
    runCtl.tick();
    await wait(1);
  }

  return { state, hub, runCtl, navigations, syncCalls, setClock, app };
}

/* Hub-Sync bei finished auf dem Spielscreen: keine vorzeitige Navigation */
{
  const startedFinal = T0 + 8000;
  const resolvedFinal = startedFinal + 11_000;
  const r3Results = [
    { user_id: 'u1', lat: places[2].coord[1], lon: places[2].coord[0], dist_km: 5, timeout: false },
    { user_id: 'u2', lat: 0, lon: 0, dist_km: 9000, timeout: false },
  ];
  let json = {
    server_time: iso(resolvedFinal),
    room: {
      id: 'room-fin',
      game_id: 'geoguess',
      stufe: 'leicht',
      seed: SEED,
      mode: 'lms',
      status: 'finished',
      current_round: 3,
      total_rounds: 3,
      rounds_history: [
        { round: 1, results: [] },
        { round: 2, results: [] },
        { round: 3, results: r3Results, winner_id: 'u1', eliminated_id: 'u2' },
      ],
      round_state: {
        round_number: 3,
        started_at: iso(startedFinal),
        guess_ms: 25000,
        active_player_ids: ['u1', 'u2'],
        submissions: { u1: {}, u2: {} },
        resolved_at: iso(resolvedFinal),
      },
    },
    players,
    my_submission: null,
  };

  const playingJson = {
    ...json,
    server_time: iso(startedFinal),
    room: { ...json.room, status: 'playing', rounds_history: json.room.rounds_history.slice(0, 2) },
  };

  const h = hubHarness({
    route: 'group-live-spiel',
    json: playingJson,
    getGroupRoomState: async () => json,
  });

  h.runCtl.start();
  h.app.innerHTML = h.runCtl.renderPlay();
  h.runCtl.bind(h.app);
  await wait(5);
  await h.setClock(resolvedFinal);
  h.runCtl.onStatePushed({
    ...playingJson,
    room: {
      ...playingJson.room,
      rounds_history: [{ round: 1 }, { round: 2 }, { round: 3, results: r3Results }],
      round_state: { ...playingJson.room.round_state, resolved_at: iso(resolvedFinal) },
    },
  });
  const run = h.runCtl.getRun();
  record('Finale: Freeze für letzte Runde aktiv', run.freezeScheduled === true);
  record(
    'Hub finished auf Spielscreen: noch nicht zum Endscreen',
    !h.navigations.includes('group-live-ergebnis'),
  );

  await h.hub.syncRoomState('room-fin');
  record('Hub finished: Spielzustand synchronisiert', h.syncCalls.length >= 1);
  record(
    'syncRoomState finished: weiterhin kein Sprung weg vom Spiel',
    !h.navigations.includes('group-live-ergebnis'),
  );

  await h.setClock(run.dustUntilServerMs + 10);
  record('nach letzter Auflösung: Wechsel zum Endscreen', h.navigations.includes('group-live-ergebnis'));
  record(
    'Ziel der letzten Runde war sichtbar',
    document.getElementById('group-geo-target-name')?.textContent === places[2].name,
  );
}

/* Reload/Lobby: direkter Sprung zum Endscreen bleibt */
{
  const navigations = [];
  const json = {
    server_time: iso(T0),
    room: {
      id: 'room-fin',
      game_id: 'geoguess',
      mode: 'lms',
      status: 'finished',
      current_round: 3,
      total_rounds: 3,
      rounds_history: [],
      round_state: { round_number: 3 },
    },
    players,
  };
  const state = { route: 'live-duell', groupRoom: null };
  const hub = createGroupRoomHub({
    state,
    supabase: { getAuthUserId: () => 'u1' },
    render: () => {},
    navigate: (r) => navigations.push(r),
    loadRemotePlayer: () => 'A',
    isRemoteConnError: () => false,
    showAppToast: () => {},
    getGroupRoomState: async () => json,
    onGameStateSync: () => {},
  });
  state.groupRoom = {
    roomId: 'room-fin',
    stateJson: json,
    status: 'playing',
    gameId: 'geoguess',
    mode: 'lms',
  };
  await hub.syncRoomState('room-fin');
  record('finished außerhalb group-live-spiel: direkt Endscreen', navigations.includes('group-live-ergebnis'));
}

console.log('groupRoomHubFinished tests passed');
process.exit(0);