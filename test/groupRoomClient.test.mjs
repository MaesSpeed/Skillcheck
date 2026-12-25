import assert from 'node:assert/strict';

if (typeof globalThis.sessionStorage === 'undefined') {
  /** @type {Map<string, string>} */
  const bag = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (bag.has(k) ? bag.get(k) : null),
    setItem: (k, v) => bag.set(k, String(v)),
    removeItem: (k) => bag.delete(k),
  };
}
import {
  createGroupRoomClient,
  mapGroupRoomRpcError,
  isGroupWrongRoundError,
  saveGroupRoomPersistence,
  loadGroupRoomPersistence,
  clearGroupRoomPersistence,
  groupRoomSessionShouldPersist,
} from '../src/lib/groupRoomClient.js';
import {
  groupModeLabel,
  groupPlayerColorHex,
  isValidGroupJoinCode,
  normalizeGroupCodeInput,
} from '../src/lib/groupRoomDisplay.js';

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
assert.equal(mapGroupRoomRpcError({ code: 'offline' }), 'Keine Verbindung, nochmal versuchen');
assert.equal(mapGroupRoomRpcError({ message: 'Raum ist voll' }), 'Raum ist voll');
assert.equal(mapGroupRoomRpcError({ message: 'Nur der Gastgeber kann starten' }), 'Nur der Gastgeber kann starten');
assert.equal(mapGroupRoomRpcError({ message: 'Unexpected' }), 'Aktion fehlgeschlagen, nochmal versuchen');
assert.equal(isGroupWrongRoundError({ message: 'Falsche Runde' }), true);
assert.equal(isGroupWrongRoundError({ code: 'wrong_round' }), true);
assert.equal(isGroupWrongRoundError({ message: 'offline' }), false);

// Code / Modus
assert.equal(normalizeGroupCodeInput(' abcd '), 'ABCD');
assert.equal(isValidGroupJoinCode('ABCD'), true);
assert.equal(isValidGroupJoinCode('AB'), false);
assert.equal(groupModeLabel('points'), 'Punkte (5 Runden)');
assert.equal(groupModeLabel('lms'), 'Last Man Standing');
assert.equal(groupPlayerColorHex(1), '#a78bfa');

// Persistenz
clearGroupRoomPersistence();
saveGroupRoomPersistence({ roomId: 'room-1', userId: 'user-a' });
assert.deepEqual(loadGroupRoomPersistence('user-a'), { roomId: 'room-1', userId: 'user-a' });
assert.equal(loadGroupRoomPersistence('user-b'), null);
clearGroupRoomPersistence();
assert.equal(groupRoomSessionShouldPersist('lobby'), true);
assert.equal(groupRoomSessionShouldPersist('playing'), true);
assert.equal(groupRoomSessionShouldPersist('finished'), false);
assert.equal(groupRoomSessionShouldPersist('cancelled'), false);

// RPC-Wrapper
{
  const sb = mockSupabase((name, params) => {
    if (name === 'create_group_room') return { room: { id: 'r1', mode: params.p_mode }, players: [] };
    if (name === 'join_group_room') return { room: { id: 'r2' }, players: [] };
    if (name === 'set_group_room_mode') return { room: { id: params.p_room_id, mode: params.p_mode } };
    if (name === 'leave_group_room') return { left: true };
    if (name === 'start_group_room') return { room: { id: params.p_room_id, status: 'playing' } };
    if (name === 'submit_group_round_result') {
      return { room: { id: params.p_room_id, current_round: params.p_round } };
    }
    if (name === 'advance_group_round_timeout') return { room: { id: params.p_room_id } };
    if (name === 'rematch_group_room') return { room: { id: 'r-new' } };
    if (name === 'get_group_room_state') return { room: { id: params.p_room_id, status: 'lobby' } };
    throw new Error(`unexpected ${name}`);
  });
  const client = createGroupRoomClient(sb, { WebSocket: null });

  await client.createGroupRoom({ mode: 'lms', displayName: 'Max' });
  assert.equal(sb.calls[0].params.p_mode, 'lms');
  assert.equal(sb.calls[0].params.p_display_name, 'Max');

  await client.joinGroupRoom('abcd', { displayName: 'Lee' });
  assert.equal(sb.calls[1].params.p_code, 'ABCD');

  await client.setGroupRoomMode('r1', 'points');
  assert.equal(sb.calls[2].params.p_mode, 'points');

  await client.leaveGroupRoom('r1');
  await client.startGroupRoom('r1');
  await client.submitGroupRoundResult('r1', 2, { ms: 250 });
  const submitCall = sb.calls.find((c) => c.name === 'submit_group_round_result');
  assert.equal(submitCall.params.p_ms, 250);
  await client.submitGroupRoundResult('r1', 3, { falseStart: true });
  const fsCall = sb.calls.filter((c) => c.name === 'submit_group_round_result').pop();
  assert.equal(fsCall.params.p_false_start, true);
  assert.equal('p_ms' in fsCall.params, false);

  await client.advanceGroupRoundTimeout('r1', 2);
  assert.equal(sb.calls.find((c) => c.name === 'advance_group_round_timeout').params.p_round, 2);

  await client.rematchGroupRoom('r1');
  const state = await client.getGroupRoomState('r1');
  assert.equal(state.room.id, 'r1');
}

// Realtime: Join group_rooms + group_room_players
{
  const messages = [];
  const sockets = [];
  class FakeWS {
    static OPEN = 1;
    constructor() {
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
  const client = createGroupRoomClient(sb, { WebSocket: FakeWS, supabaseUrl: 'https://example.supabase.co' });

  const roomChanges = [];
  const playerChanges = [];
  const sub = client.subscribeGroupRoom('uuid-room', {
    onRoomChange: (r) => roomChanges.push(r),
    onPlayerChange: (r) => playerChanges.push(r),
    onStatusChange: (s) => roomChanges.push({ status: s }),
    onResync: () => roomChanges.push({ resync: true }),
  });

  await new Promise((r) => queueMicrotask(r));
  const joinMsgs = messages.filter((m) => m.event === 'phx_join');
  assert.equal(joinMsgs.length, 2, 'group_rooms und group_room_players');
  const roomJoin = joinMsgs.find((m) => m.topic.includes('group_rooms'));
  assert.ok(roomJoin.payload.config.postgres_changes[0].filter.includes('uuid-room'));

  sockets[0].onmessage?.({
    data: JSON.stringify({
      event: 'postgres_changes',
      payload: { data: { type: 'UPDATE', record: { id: 'uuid-room', status: 'lobby' } } },
    }),
  });
  assert.equal(roomChanges[0].status, 'lobby');

  sockets[1]?.onmessage?.({
    data: JSON.stringify({
      event: 'postgres_changes',
      payload: {
        data: { type: 'INSERT', record: { room_id: 'uuid-room', user_id: 'p1', display_name: 'A' } },
      },
    }),
  });
  assert.equal(playerChanges[0].display_name, 'A');

  const roomSocket = sockets[0];
  roomSocket.onmessage?.({
    data: JSON.stringify({
      event: 'phx_reply',
      topic: 'realtime:public:group_rooms',
      payload: { status: 'ok' },
    }),
  });
  sub.refreshState?.();
  assert.ok(roomChanges.some((x) => x.resync === true));

  sub.unsubscribe();
  const leave = messages.find((m) => m.event === 'phx_leave');
  assert.ok(leave);
}

// playersSub reconnected -> onResync
{
  const resyncs = [];
  const sockets = [];
  class FakeWS {
    static OPEN = 1;
    constructor() {
      this.readyState = 0;
      sockets.push(this);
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

  const sb = mockSupabase(() => ({}));
  const client = createGroupRoomClient(sb, { WebSocket: FakeWS, reconnectDelaysMs: [0] });

  const sub = client.subscribeGroupRoom('uuid-room-2', {
    onResync: () => resyncs.push(true),
  });

  await new Promise((r) => queueMicrotask(r));
  const playersSocket = sockets[1];
  assert.ok(playersSocket, 'players websocket exists');

  playersSocket.close();
  await new Promise((r) => setTimeout(r, 20));
  const playersSocketAfter = sockets.filter((s, i) => i >= 2).pop() ?? sockets[sockets.length - 1];
  playersSocketAfter.onmessage?.({
    data: JSON.stringify({
      event: 'phx_reply',
      topic: 'realtime:public:group_room_players',
      payload: { status: 'ok' },
    }),
  });
  assert.ok(resyncs.length >= 1, 'players channel reconnect triggers onResync');
  sub.unsubscribe();
}

// Unsubscribe-Race während ensureSession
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
  const client = createGroupRoomClient(sb, { WebSocket: FakeWS, reconnectDelaysMs: [0] });
  const sub = client.subscribePostgresChanges('group_rooms', 'id=eq.abort', () => {});
  await new Promise((r) => queueMicrotask(r));
  assert.equal(socketCount, 0);

  sub.unsubscribe();
  finishSession({ access_token: 'late' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(socketCount, 0);
}

// phx_reply Fehler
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
  const client = createGroupRoomClient(sb, { WebSocket: FakeWS });
  const sub = client.subscribePostgresChanges('group_rooms', 'id=eq.y', () => {}, {
    onConnectionStatus: (s, d) => statuses.push({ s, d }),
  });
  await new Promise((r) => queueMicrotask(r));
  socket.onmessage?.({
    data: JSON.stringify({
      event: 'phx_reply',
      topic: 'realtime:public:group_rooms',
      payload: { status: 'error', response: { reason: 'Unauthorized' } },
    }),
  });
  assert.ok(statuses.some((x) => x.s === 'error' && x.d?.status === 'error'));
  sub.unsubscribe();
}

// Reconnect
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
  const client = createGroupRoomClient(sb, { WebSocket: FakeWS, reconnectDelaysMs: [0] });
  const sub = client.subscribePostgresChanges('group_rooms', 'id=eq.z', () => {}, {
    onConnectionStatus: (s, d) => statuses.push({ s, d }),
  });
  await new Promise((r) => queueMicrotask(r));
  sockets[0].close();
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(statuses.some((x) => x.s === 'reconnecting'));
  assert.ok(socketCount >= 2);
  sub.unsubscribe();
}

console.log('groupRoomClient tests passed');