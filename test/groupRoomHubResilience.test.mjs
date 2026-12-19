import assert from 'node:assert/strict';
import { createGroupLobbyResilience } from '../src/games/groupRoomHub.js';
import { initialGroupGameCountdownDone, GROUP_COUNTDOWN_TOTAL_MS, GROUP_POST_START_BUFFER_MS } from '../src/lib/groupRoomGame.js';
import { createGroupRoomRun } from '../src/games/groupRoomRun.js';
import { createGroupGameViewModel } from '../src/lib/groupRoomGame.js';

// initialGroupGameCountdownDone
{
  const started = 1_700_000_000_000;
  assert.equal(initialGroupGameCountdownDone(2, started, started + 1), true);
  assert.equal(
    initialGroupGameCountdownDone(1, started, started + GROUP_POST_START_BUFFER_MS + GROUP_COUNTDOWN_TOTAL_MS),
    true,
  );
  assert.equal(
    initialGroupGameCountdownDone(1, started, started + GROUP_POST_START_BUFFER_MS),
    false,
  );
  assert.equal(initialGroupGameCountdownDone(1, null, started), false);
}

// Lobby resilience: polling, overlap guard, cleanup
await (async () => {
  let resyncCalls = 0;
  let visibility = 'visible';
  const docListeners = new Map();
  const winListeners = new Map();
  const fakeDoc = {
    get visibilityState() {
      return visibility;
    },
    addEventListener(type, fn) {
      docListeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (docListeners.get(type) === fn) docListeners.delete(type);
    },
  };
  const fakeWin = {
    addEventListener(type, fn) {
      winListeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (winListeners.get(type) === fn) winListeners.delete(type);
    },
  };

  let lobbyOpen = true;
  const resilience = createGroupLobbyResilience({
    getRoomId: () => 'room-a',
    isLobbyOpen: () => lobbyOpen,
    resync: () => {
      resyncCalls += 1;
      return new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    },
    setInterval: () => /** @type {ReturnType<typeof setInterval>} */ ({}),
    clearInterval: () => {},
    document: fakeDoc,
    window: fakeWin,
  });

  resilience.start();
  assert.ok(docListeners.has('visibilitychange'));
  assert.ok(winListeners.has('online'));

  resilience.pollTick();
  assert.equal(resyncCalls, 1);
  resilience.pollTick();
  assert.equal(resyncCalls, 1, 'second tick while in-flight is skipped');

  await new Promise((r) => setTimeout(r, 25));
  resilience.pollTick();
  assert.equal(resyncCalls, 2, 'after in-flight completes, next tick resyncs');

  visibility = 'hidden';
  const beforeHidden = resyncCalls;
  resilience.pollTick();
  assert.equal(resyncCalls, beforeHidden, 'hidden tab skips poll');

  visibility = 'visible';
  const beforeVis = resyncCalls;
  docListeners.get('visibilitychange')?.();
  assert.equal(resyncCalls, beforeVis + 1, 'visibilitychange resyncs');

  const beforeOnline = resyncCalls;
  winListeners.get('online')?.();
  assert.equal(resyncCalls, beforeOnline + 1, 'online resyncs');

  resilience.stop();
  assert.equal(docListeners.has('visibilitychange'), false);
  assert.equal(winListeners.has('online'), false);

  lobbyOpen = false;
  const afterStop = resyncCalls;
  resilience.pollTick();
  assert.equal(resyncCalls, afterStop, 'pollTick noop after stop');
})();

// Round >= 2 reload skips game countdown
{
  const started = Date.now() - 60_000;
  const stateJson = {
    server_time: new Date().toISOString(),
    room: {
      id: 'room-r2',
      mode: 'points',
      status: 'playing',
      round_state: {
        round_number: 2,
        started_at: new Date(started).toISOString(),
        signal_delay_ms: 1500,
        submissions: {},
        active_player_ids: ['u1', 'u2'],
      },
      rounds_history: [{ round: 1, results: [] }],
    },
    players: [
      { user_id: 'u1', display_name: 'A', seat_order: 0 },
      { user_id: 'u2', display_name: 'B', seat_order: 1 },
    ],
  };

  const harnessState = {
    groupRoom: {
      roomId: 'room-r2',
      status: 'playing',
      stateJson,
      run: null,
    },
  };

  const runCtl = createGroupRoomRun({
    state: harnessState,
    render: () => {},
    navigate: () => {},
    supabase: { getAuthUserId: () => 'u1' },
    showAppToast: () => {},
    armUiClickShield: () => {},
    groupHub: { leaveRoom: async () => {}, syncRoomState: async () => {}, attachRoomSubscription: () => {} },
    now: () => Date.now(),
  });

  runCtl.start();
  const run = runCtl.getRun();
  assert.ok(run);
  assert.equal(run.gameCountdownDone, true);
  assert.equal(run.roundNo, 2);
  assert.equal(run.view.phase !== 'countdown' || run.gameCountdownDone, true);
  runCtl.cleanup();
}

console.log('groupRoomHubResilience tests passed');