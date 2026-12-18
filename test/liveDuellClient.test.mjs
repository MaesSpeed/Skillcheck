import assert from 'node:assert/strict';
import {
  createLiveDuellClient,
  mapLiveDuellRpcError,
  prepareLiveRoundForDisplay,
  LiveDisconnectTracker,
} from '../src/lib/liveDuellClient.js';

function mockSupabase(rpcImpl) {
  const calls = [];
  return {
    calls,
    rpc: async (name, params) => {
      calls.push({ name, params });
      return rpcImpl(name, params);
    },
    ensureSession: async () => ({ access_token: 'jwt-test' }),
  };
}

// Fehler-Mapping
assert.equal(mapLiveDuellRpcError({ code: 'offline' }), 'Keine Verbindung, nochmal versuchen');
assert.equal(mapLiveDuellRpcError({ code: 'timeout' }), 'Zeitüberschreitung, nochmal versuchen');
assert.equal(mapLiveDuellRpcError({ message: 'Duell nicht gefunden' }), 'Duell nicht gefunden');
assert.equal(mapLiveDuellRpcError({ message: 'Gegner ist noch verbunden' }), 'Gegner ist noch verbunden');
assert.equal(mapLiveDuellRpcError({ message: 'Unexpected' }), 'Aktion fehlgeschlagen, nochmal versuchen');

// Anti-Spoiler
{
  const open = {
    round_no: 1,
    creator_outcome: 'valid',
    creator_ms: 250,
    opponent_outcome: 'valid',
    opponent_ms: 240,
    resolved_at: null,
  };
  const asCreator = prepareLiveRoundForDisplay(open, 'creator');
  assert.equal(asCreator.opponentRevealed, true);
  assert.equal(asCreator.opponent_ms, 240);

  const onlyOpponentTipped = {
    round_no: 2,
    creator_outcome: null,
    creator_ms: null,
    opponent_outcome: 'valid',
    opponent_ms: 240,
    resolved_at: null,
  };
  const asCreatorWaiting = prepareLiveRoundForDisplay(onlyOpponentTipped, 'creator');
  assert.equal(asCreatorWaiting.opponentRevealed, false);
  assert.equal(asCreatorWaiting.opponent_ms, null);

  const asOpponentAfterOwnTap = prepareLiveRoundForDisplay(onlyOpponentTipped, 'opponent');
  assert.equal(asOpponentAfterOwnTap.opponentRevealed, true, 'nach eigenem Tipp Gegner-Felder freigeben');
  assert.equal(asOpponentAfterOwnTap.creator_outcome, null, 'Gegner hat noch nicht getippt');

  const resolved = prepareLiveRoundForDisplay({ ...open, resolved_at: '2026-01-01T00:00:00Z' }, 'opponent');
  assert.equal(resolved.opponentRevealed, true);
  assert.equal(resolved.creator_ms, 250);
}

// Disconnect-Tracker
{
  let now = 1_000_000;
  const tracker = new LiveDisconnectTracker({ now: () => now, graceMs: 15_000, recentMs: 5_000 });
  tracker.setOpponentLastSeen(now - 2_000);
  assert.equal(tracker.evaluate().phase, 'connected');

  tracker.setOpponentLastSeen(now - 8_000);
  const grace = tracker.evaluate();
  assert.equal(grace.phase, 'grace');
  assert.ok(grace.remainingMs > 0 && grace.remainingMs <= 7_000);

  now += 10_000;
  const claim = tracker.evaluate();
  assert.equal(claim.phase, 'claimable');
  assert.equal(claim.canClaim, true);
}

// RPC-Wrapper
{
  const sb = mockSupabase((name, params) => {
    if (name === 'create_live_duel') return { id: 'd1', code: 'ABCD', game: params.p_game, stufe: params.p_stufe };
    if (name === 'join_live_duel_by_code') return params.p_code === 'GOOD' ? { id: 'd2' } : null;
    if (name === 'challenge_live_opponent') return { id: 'd3', status: 'invited' };
    if (name === 'respond_live_invite') return { id: params.p_duel_id, status: params.p_accept ? 'active' : 'cancelled' };
    if (name === 'submit_live_round') return { my_side: 'creator', rounds: [] };
    if (name === 'forfeit_live_duel') return { id: params.p_duel_id, status: 'cancelled' };
    if (name === 'claim_live_disconnect_win') return { id: params.p_duel_id, status: 'finished' };
    if (name === 'request_live_rematch') return { id: 'd4', status: 'invited' };
    if (name === 'touch_live_presence') return '2026-12-18T12:00:00Z';
    if (name === 'get_live_opponents') return [{ id: 'p1', name: 'A' }];
    if (name === 'get_live_duel_state') return { duel: { id: params.p_duel_id } };
    throw new Error(`unexpected ${name}`);
  });
  const client = createLiveDuellClient(sb, { WebSocket: null });

  const created = await client.createLiveDuel({ game: 'signal', stufe: 'mittel' });
  assert.equal(created.code, 'ABCD');
  assert.equal(sb.calls[0].params.p_stufe, 'mittel');

  assert.equal((await client.joinLiveDuelByCode('GOOD')).id, 'd2');
  assert.equal(await client.joinLiveDuelByCode('BAD'), null);

  await client.challengeLiveOpponent('opp-uuid', { game: 'signal', stufe: 'leicht' });
  assert.equal(sb.calls.find((c) => c.name === 'challenge_live_opponent').params.p_opponent_id, 'opp-uuid');

  const accepted = await client.respondLiveInvite('d3', true);
  assert.equal(accepted.status, 'active');

  await client.submitLiveRound('d1', 1, 'valid', 250);
  const subCall = sb.calls.find((c) => c.name === 'submit_live_round');
  assert.equal(subCall.params.p_ms, 250);

  await client.submitLiveRound('d1', 2, 'false_start');
  const earlyCall = sb.calls.filter((c) => c.name === 'submit_live_round').pop();
  assert.equal(earlyCall.params.p_outcome, 'false_start');
  assert.equal('p_ms' in earlyCall.params, false);

  await client.forfeitLiveDuel('d1');
  await client.claimLiveDisconnectWin('d1');
  await client.requestLiveRematch('d1');
  await client.touchLivePresence();
  assert.ok(
    sb.calls.some((c) => c.name === 'touch_live_presence' && !('p_duel_id' in c.params)),
    'touch ohne Duell-ID'
  );
  await client.touchLivePresence('d1');
  assert.equal(sb.calls.filter((c) => c.name === 'touch_live_presence').at(-1).params.p_duel_id, 'd1');

  const opps = await client.getLiveOpponents();
  assert.equal(opps.length, 1);
  const state = await client.getLiveDuelState('d1');
  assert.equal(state.duel.id, 'd1');
}

// Realtime: Join-Payload und Cleanup
{
  const messages = [];
  const sockets = [];
  class FakeWS {
    static OPEN = 1;
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      sockets.push(this);
      queueMicrotask(() => {
        this.readyState = FakeWS.OPEN;
        this.onopen?.({});
      });
    }
    send(raw) {
      messages.push(JSON.parse(raw));
    }
    close() {
      this.readyState = 3;
    }
  }

  const sb = mockSupabase(() => ({}));
  const client = createLiveDuellClient(sb, { WebSocket: FakeWS, supabaseUrl: 'https://example.supabase.co' });

  const duelChanges = [];
  const sub = client.subscribeLiveDuel('uuid-duel', {
    onDuelChange: (r) => duelChanges.push(r),
    onStatusChange: (s) => duelChanges.push({ status: s }),
  });

  await new Promise((r) => queueMicrotask(r));
  const joinMsgs = messages.filter((m) => m.event === 'phx_join');
  assert.equal(joinMsgs.length, 2, 'live_duels und live_duel_rounds');
  const duelJoin = joinMsgs.find((m) => m.topic.includes('live_duels'));
  assert.ok(duelJoin.payload.config.postgres_changes[0].filter.includes('uuid-duel'));
  assert.equal(duelJoin.payload.access_token, 'jwt-test');

  sockets[0].onmessage?.({
    data: JSON.stringify({
      event: 'postgres_changes',
      payload: {
        data: { type: 'UPDATE', record: { id: 'uuid-duel', status: 'active' } },
      },
    }),
  });
  assert.deepEqual(duelChanges[0], { id: 'uuid-duel', status: 'active' });
  assert.equal(duelChanges[1].status, 'active');

  sub.unsubscribe();
  const leave = messages.find((m) => m.event === 'phx_leave');
  assert.ok(leave);
}

// Einladungs-Abo filtert status
{
  const messages = [];
  class FakeWS2 {
    static OPEN = 1;
    constructor() {
      this.readyState = 0;
      queueMicrotask(() => {
        this.readyState = FakeWS2.OPEN;
        this.onopen?.({});
      });
    }
    send(raw) {
      messages.push(JSON.parse(raw));
    }
    close() {}
  }
  let last;
  class FakeWS2b extends FakeWS2 {
    constructor(...args) {
      super(...args);
      last = this;
    }
  }

  const invites = [];
  const sb = mockSupabase(() => ({}));
  const client = createLiveDuellClient(sb, { WebSocket: FakeWS2b });
  const sub = client.subscribeIncomingLiveInvites('player-1', {
    onInvite: (d) => invites.push(d),
  });
  await new Promise((r) => queueMicrotask(r));

  last.onmessage?.({
    data: JSON.stringify({
      event: 'postgres_changes',
      payload: { data: { record: { id: 'x', status: 'active', opponent_id: 'player-1' } } },
    }),
  });
  assert.equal(invites.length, 0);

  last.onmessage?.({
    data: JSON.stringify({
      event: 'postgres_changes',
      payload: { data: { record: { id: 'y', status: 'invited', opponent_id: 'player-1' } } },
    }),
  });
  assert.equal(invites.length, 1);
  sub.unsubscribe();
}

// Realtime: unsubscribe während ensureSession öffnet keinen WebSocket
{
  let finishSession;
  let socketCount = 0;
  const sb = {
    rpc: async () => ({}),
    ensureSession: () =>
      new Promise((resolve) => {
        finishSession = resolve;
      }),
  };
  class FakeWS {
    static OPEN = 1;
    constructor() {
      socketCount += 1;
      this.readyState = FakeWS.OPEN;
    }
    close() {}
    send() {}
  }
  const client = createLiveDuellClient(sb, { WebSocket: FakeWS, reconnectDelaysMs: [0] });
  const sub = client.subscribePostgresChanges('live_duels', 'id=eq.abort', () => {});
  await new Promise((r) => queueMicrotask(r));
  assert.equal(socketCount, 0, 'noch kein Socket vor Session-Ende');

  sub.unsubscribe();
  finishSession({ access_token: 'late-token' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(socketCount, 0, 'nach unsubscribe kein Socket trotz späterer Session');
}

// Realtime: fehlende Session
{
  const statuses = [];
  const sb = {
    rpc: async () => ({}),
    ensureSession: async () => null,
  };
  class FakeWS {
    static OPEN = 1;
    constructor() {
      this.readyState = FakeWS.OPEN;
    }
    close() {}
    send() {}
  }
  const client = createLiveDuellClient(sb, { WebSocket: FakeWS, reconnectDelaysMs: [0] });
  const sub = client.subscribePostgresChanges('live_duels', 'id=eq.x', () => {}, {
    onConnectionStatus: (s, d) => statuses.push({ s, d }),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(statuses.some((x) => x.s === 'error' && x.d?.reason === 'no_session'));
  sub.unsubscribe();
}

// Realtime: phx_reply Fehler
{
  const statuses = [];
  const sb = mockSupabase(() => ({}));
  let socket;
  class FakeWS {
    static OPEN = 1;
    constructor() {
      socket = this;
      this.readyState = 0;
      queueMicrotask(() => {
        this.readyState = FakeWS.OPEN;
        this.onopen?.({});
      });
    }
    send() {}
    close() {}
  }
  const client = createLiveDuellClient(sb, { WebSocket: FakeWS });
  const sub = client.subscribePostgresChanges('live_duels', 'id=eq.y', () => {}, {
    onConnectionStatus: (s, d) => statuses.push({ s, d }),
  });
  await new Promise((r) => queueMicrotask(r));
  socket.onmessage?.({
    data: JSON.stringify({
      event: 'phx_reply',
      topic: 'realtime:public:live_duels',
      payload: { status: 'error', response: { reason: 'Unauthorized' } },
    }),
  });
  assert.ok(statuses.some((x) => x.s === 'error' && x.d?.status === 'error'));
  sub.unsubscribe();
}

// Realtime: Reconnect und Rejoin
{
  const statuses = [];
  const sockets = [];
  let socketCount = 0;
  const sb = mockSupabase(() => ({}));
  class FakeWS {
    static OPEN = 1;
    constructor() {
      socketCount += 1;
      sockets.push(this);
      this.readyState = 0;
      queueMicrotask(() => {
        this.readyState = FakeWS.OPEN;
        this.onopen?.({});
      });
    }
    send() {}
    close() {
      this.readyState = 3;
      queueMicrotask(() => this.onclose?.({}));
    }
  }
  const client = createLiveDuellClient(sb, { WebSocket: FakeWS, reconnectDelaysMs: [0] });
  const sub = client.subscribePostgresChanges('live_duels', 'id=eq.z', () => {}, {
    onConnectionStatus: (s, d) => statuses.push({ s, d }),
  });
  await new Promise((r) => queueMicrotask(r));
  assert.equal(socketCount, 1);

  sockets[0].close();
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(statuses.some((x) => x.s === 'reconnecting'));
  assert.ok(socketCount >= 2, 'zweite WebSocket-Verbindung');

  const latest = sockets.at(-1);
  latest.onmessage?.({
    data: JSON.stringify({
      event: 'phx_reply',
      topic: 'realtime:public:live_duels',
      payload: { status: 'ok' },
    }),
  });
  assert.ok(statuses.some((x) => x.s === 'reconnected'));
  sub.unsubscribe();
}

// Presence-Heartbeat
{
  const touches = [];
  const sb = mockSupabase((name) => {
    if (name === 'touch_live_presence') {
      touches.push(Date.now());
      return 'ok';
    }
    throw new Error(name);
  });
  let hidden = false;
  const doc = {
    get hidden() {
      return hidden;
    },
    addEventListener(type, fn) {
      this._fn = fn;
    },
    removeEventListener(type, fn) {
      if (this._fn === fn) this._fn = null;
    },
  };
  const client = createLiveDuellClient(sb, { WebSocket: null, getDocument: () => doc });

  const hb = client.startLivePresenceHeartbeat({ intervalMs: 50, duelId: 'd-heart' });
  assert.equal(touches.length, 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(touches.length >= 2);

  hidden = true;
  doc._fn?.();
  const afterHide = touches.length;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(touches.length, afterHide, 'pausiert bei hidden');

  hidden = false;
  doc._fn?.();
  assert.ok(touches.length > afterHide, 'sofort bei visible');
  hb.stop();
}

console.log('liveDuellClient tests passed');