import assert from 'node:assert/strict';
import {
  createLiveDuellClient,
  LiveDisconnectTracker,
} from '../src/lib/liveDuellClient.js';
import { LIVE_DISCONNECT_GRACE_MS } from '../src/lib/liveDuellRules.js';
import { createLiveDuellRun } from '../src/games/liveDuellRun.js';
import { toServerMs } from '../src/lib/liveDuellGame.js';

const PRESENCE_RECENT_MS = 5_000;
const HEARTBEAT_INTERVAL_MS = 4_000;

function minimalStateJson(duelId, startedAtMs, lastSeenAt) {
  const iso = new Date(startedAtMs).toISOString();
  const seen = lastSeenAt != null ? new Date(lastSeenAt).toISOString() : iso;
  return {
    server_time: iso,
    my_side: 'creator',
    creator: { name: 'A' },
    opponent: { name: 'B' },
    duel: {
      id: duelId,
      seed: 42,
      stufe: 'mittel',
      started_at: iso,
      creator_score: 0,
      opponent_score: 0,
      status: 'active',
      opponent_last_seen_at: seen,
      creator_last_seen_at: seen,
    },
    rounds: [],
  };
}

function makeRunHarness(overrides = {}) {
  const state = { liveDuel: null };
  const heartbeats = [];
  const noopSub = { unsubscribe() {} };
  const defaults = {
    state,
    render: () => {},
    navigate: () => {},
    loadRemotePlayer: () => 'Spieler',
    armUiClickShield: () => {},
    showAppToast: () => {},
    subscribeLiveDuel: () => noopSub,
    startLivePresenceHeartbeat: (opts) => {
      heartbeats.push({ event: 'start', ...opts });
      const handle = { stopped: false, stop() { handle.stopped = true; heartbeats.push({ event: 'stop', duelId: opts.duelId }); } };
      return handle;
    },
    ...overrides,
  };
  return { state, heartbeats, ctl: createLiveDuellRun(defaults) };
}

// Duel-scoped heartbeat: correct args, immediate start, stop on cleanup
{
  const duelId = 'duel-hb-1';
  const t0 = 1_700_000_000_000;
  const { state, heartbeats, ctl } = makeRunHarness({ now: () => t0 });
  state.liveDuel = { duelId, stateJson: minimalStateJson(duelId, t0) };
  ctl.start();
  const run = ctl._getRun();
  assert.ok(run?.presenceHb, 'presence handle on run');
  assert.equal(heartbeats.length, 1);
  assert.equal(heartbeats[0].event, 'start');
  assert.equal(heartbeats[0].duelId, duelId);
  assert.equal(heartbeats[0].intervalMs, HEARTBEAT_INTERVAL_MS);

  ctl.cleanup();
  assert.ok(heartbeats.some((h) => h.event === 'stop'), 'heartbeat stopped on cleanup');
  assert.equal(run.presenceHb, null);
}

// Immediate touch on heartbeat start (client implementation)
{
  const touches = [];
  const sb = {
    rpc: async (name, params) => {
      if (name === 'touch_live_presence') {
        touches.push(params);
        return 'ok';
      }
      throw new Error(name);
    },
    ensureSession: async () => ({ access_token: 't' }),
  };
  const client = createLiveDuellClient(sb, { WebSocket: null, getDocument: () => ({ hidden: false, addEventListener() {}, removeEventListener() {} }) });
  const hb = client.startLivePresenceHeartbeat({ duelId: 'd-immediate', intervalMs: HEARTBEAT_INTERVAL_MS });
  assert.equal(touches.length, 1, 'immediate ping on start');
  assert.equal(touches[0].p_duel_id, 'd-immediate');
  hb.stop();
}

// Server-offset clock keeps opponent online with 4s heartbeats over 30s+ (client clock skew)
{
  const CLIENT_BEHIND_MS = 90_000;
  const offsetMs = -CLIENT_BEHIND_MS;
  let localNow = 2_000_000_000_000;
  const tracker = new LiveDisconnectTracker({
    now: () => toServerMs(localNow, offsetMs),
    graceMs: LIVE_DISCONNECT_GRACE_MS,
    recentMs: PRESENCE_RECENT_MS,
  });

  for (let step = 0; step < 9; step += 1) {
    const serverNow = toServerMs(localNow, offsetMs);
    tracker.setOpponentLastSeen(serverNow - 1_500);
    assert.equal(tracker.evaluate().phase, 'connected', `step ${step} still connected`);
    localNow += HEARTBEAT_INTERVAL_MS;
  }
  assert.ok(localNow - 2_000_000_000_000 > 30_000, 'simulated >30s elapsed');

  const frozenServerSeen = toServerMs(localNow, offsetMs) - 8_000;
  tracker.setOpponentLastSeen(frozenServerSeen);
  assert.equal(tracker.evaluate().phase, 'grace');

  localNow += 10_000;
  const claim = tracker.evaluate();
  assert.equal(claim.phase, 'claimable');
  assert.equal(claim.canClaim, true);
}

// claimLiveDisconnectWin at most once per duel
{
  const duelId = 'duel-claim-once';
  const t0 = 1_700_000_000_000;
  let claimCalls = 0;
  const { state, ctl } = makeRunHarness({
    now: () => t0 + 30_000,
    claimLiveDisconnectWin: async () => {
      claimCalls += 1;
      return { id: duelId };
    },
  });
  state.liveDuel = {
    duelId,
    stateJson: minimalStateJson(duelId, t0, t0 - 25_000),
  };
  ctl.start();
  for (let i = 0; i < 20; i += 1) ctl._tick();
  assert.equal(claimCalls, 1, 'single disconnect claim despite repeated ticks');
  ctl.cleanup();
}

// createLiveDuellRun disconnect tracker uses server-adjusted now (integration via tick phase)
{
  const duelId = 'duel-offset';
  const t0 = 3_000_000_000_000;
  const offsetMs = 120_000;
  let localNow = t0;
  const { state, ctl } = makeRunHarness({ now: () => localNow });
  state.liveDuel = { duelId, stateJson: minimalStateJson(duelId, t0, t0 + offsetMs + 2_000) };
  ctl.start();
  const run = ctl._getRun();
  run.offsetMs = offsetMs;
  ctl._tick();
  assert.equal(run.view.disconnectRemainingMs, null, 'no false offline with skewed clock');
  ctl.cleanup();
}

console.log('liveDuellRunPresence tests passed');