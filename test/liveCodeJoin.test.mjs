import assert from 'node:assert/strict';
import { joinLiveCodeWith } from '../src/lib/liveCodeJoin.js';
import { createGroupRoomHub, groupRoomStateKey } from '../src/games/groupRoomHub.js';
import { createLiveDuellHub } from '../src/games/liveDuellHub.js';

function fakeSb(handlers) {
  const calls = [];
  return {
    calls,
    async rpc(name, params) {
      calls.push({ name, params });
      const h = handlers[name];
      if (!h) throw Object.assign(new Error('missing'), { code: 'rpc', pgCode: 'PGRST202', status: 404 });
      return h(params);
    },
  };
}

const groupState = { room: { id: 'r1', code: 'QQQQ', status: 'lobby' }, players: [] };
const duelRow = { id: 'd1', status: 'active', creator_id: 'u1', game: 'signal', stufe: 'mittel' };

// Gemeinsames RPC: beide Arten, unbekannter Code
{
  const sb = fakeSb({ join_live_code: () => ({ kind: 'group', state: groupState }) });
  assert.deepEqual(await joinLiveCodeWith(sb, ' qqqq ', { displayName: 'Dominik' }), { kind: 'group', state: groupState });
  assert.deepEqual(sb.calls, [{ name: 'join_live_code', params: { p_code: 'QQQQ', p_display_name: 'Dominik' } }]);
}
{
  const sb = fakeSb({ join_live_code: () => ({ kind: 'duel', duel: duelRow }) });
  assert.deepEqual(await joinLiveCodeWith(sb, 'WWWW'), { kind: 'duel', duel: duelRow });
  assert.deepEqual(sb.calls[0].params, { p_code: 'WWWW' });
}
{
  const sb = fakeSb({ join_live_code: () => null });
  assert.equal(await joinLiveCodeWith(sb, 'ZZZZ'), null);
  assert.equal(sb.calls.length, 1);
}

// Server ohne Migration: Gruppe, dann 1v1
{
  const sb = fakeSb({ join_group_room: () => groupState });
  assert.deepEqual(await joinLiveCodeWith(sb, 'QQQQ'), { kind: 'group', state: groupState });
  assert.deepEqual(sb.calls.map((c) => c.name), ['join_live_code', 'join_group_room']);
}
{
  const sb = fakeSb({
    join_group_room: () => {
      throw Object.assign(new Error('Code ungültig oder abgelaufen'), { code: 'rpc', status: 400 });
    },
    join_live_duel_by_code: () => duelRow,
  });
  assert.deepEqual(await joinLiveCodeWith(sb, 'WWWW'), { kind: 'duel', duel: duelRow });
  assert.deepEqual(sb.calls.map((c) => c.name), ['join_live_code', 'join_group_room', 'join_live_duel_by_code']);
}
{
  const sb = fakeSb({
    join_group_room: () => {
      throw Object.assign(new Error('Code ungültig oder abgelaufen'), { code: 'rpc', status: 400 });
    },
    join_live_duel_by_code: () => ({ id: null }),
  });
  assert.equal(await joinLiveCodeWith(sb, 'ZZZZ'), null);
}

// Andere Fehler (voll, Rate-Limit) werden nicht verschluckt
{
  const sb = fakeSb({
    join_live_code: () => {
      throw Object.assign(new Error('Raum ist voll'), { code: 'rpc', status: 400 });
    },
  });
  await assert.rejects(() => joinLiveCodeWith(sb, 'QQQQ'), /Raum ist voll/);
}

// Hubs leiten an die richtige Seite weiter
function hubCtx(state, extra) {
  let renders = 0;
  return {
    get renders() {
      return renders;
    },
    ctx: {
      state,
      supabase: { getAuthUserId: () => 'u2' },
      render: () => {
        renders += 1;
      },
      navigate: () => {},
      loadRemotePlayer: () => 'Dominik',
      isRemoteConnError: () => false,
      showAppToast: () => {},
      armUiClickShield: () => {},
      armRemoteBackShield: () => {},
      remoteBackShielded: () => false,
      ...extra,
    },
  };
}

{
  const state = { route: 'live-duell', liveEntryMode: 'group', groupJoinCode: 'WWWW' };
  const joined = [];
  const { ctx } = hubCtx(state, {
    joinLiveCode: async () => ({ kind: 'duel', duel: duelRow }),
    onDuelJoined: async (row) => joined.push(row),
  });
  const hub = createGroupRoomHub(ctx);
  await hub.joinByCode('WWWW');
  assert.deepEqual(joined, [duelRow], 'Gruppenfeld mit 1v1-Code startet das Duell');
  assert.equal(state.groupJoinError, '');
}
{
  const state = { route: 'live-duell', liveEntryMode: 'group' };
  const { ctx } = hubCtx(state, { joinLiveCode: async () => null });
  const hub = createGroupRoomHub(ctx);
  await hub.joinByCode('ZZZZ');
  assert.equal(state.groupJoinError, 'Code nicht gefunden oder abgelaufen');
}
{
  const state = { route: 'live-duell', liveEntryMode: 'duel' };
  const joined = [];
  let params = null;
  const { ctx } = hubCtx(state, {
    joinLiveCode: async (code, opts) => {
      params = { code, opts };
      return { kind: 'group', state: groupState };
    },
    onGroupJoined: (json) => joined.push(json),
  });
  const hub = createLiveDuellHub(ctx);
  await hub.joinByCode('qqqq');
  assert.deepEqual(params, { code: 'QQQQ', opts: { displayName: 'Dominik' } });
  assert.deepEqual(joined, [groupState], '1v1-Feld mit Gruppen-Code führt in die Gruppen-Lobby');
  assert.equal(state.liveJoinError, '');
}
{
  const state = { route: 'live-duell', liveEntryMode: 'duel' };
  const { ctx } = hubCtx(state, { joinLiveCode: async () => null });
  const hub = createLiveDuellHub(ctx);
  await hub.joinByCode('ZZZZ');
  assert.equal(state.liveJoinError, 'Code nicht gefunden oder abgelaufen');
}

// Lobby-Poll ohne Änderung: gleicher Schlüssel, Serverzeit egal
{
  const now = Date.parse('2026-12-23T12:00:00Z');
  const a = { server_time: '2026-12-23T12:00:00Z', room: { id: 'r1', expires_at: '2026-12-23T12:10:00Z' }, players: [{ id: 1 }] };
  const b = { ...a, server_time: '2026-12-23T12:00:02.5Z' };
  assert.equal(groupRoomStateKey(a, now), groupRoomStateKey(b, now + 2500));
  assert.notEqual(groupRoomStateKey(a, now), groupRoomStateKey({ ...b, players: [{ id: 1 }, { id: 2 }] }, now));
  assert.notEqual(groupRoomStateKey(a, now), groupRoomStateKey(a, now + 60_000), 'Gültigkeitsanzeige aktualisiert');
}

console.log('liveCodeJoin: ok');
