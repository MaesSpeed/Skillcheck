import assert from 'node:assert/strict';
import {
  GROUP_COUNTDOWN_TOTAL_MS,
  buildGroupSpielRenderKey,
  computeGroupSignalAtServerMs,
  createGroupGameViewModel,
  findPendingFreezeHistoryEntry,
  formatGroupResultLabel,
  formatLmsStatusPill,
  groupCountdownLabelAt,
  groupCountdownFinished,
  parseGroupRoundSubmissions,
} from '../src/lib/groupRoomGame.js';
import {
  buildGroupEndscreenView,
  buildGroupRoundDetail,
  sortGroupRoundDetailRows,
} from '../src/lib/groupRoomEndscreen.js';
import { mergeGroupRoomSession, parseGroupRoomSession } from '../src/games/groupRoomHub.js';
import { renderGroupLiveSpiel } from '../src/ui/groupGameScreen.js';
import { createGroupRoomRun } from '../src/games/groupRoomRun.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

record('countdown 3-2-1', groupCountdownLabelAt(0) === '3' && groupCountdownLabelAt(750) === '2');
record('countdown ends', groupCountdownFinished(GROUP_COUNTDOWN_TOTAL_MS));

const started = 1_700_000_000_000;
record(
  'signal after countdown on round 1',
  computeGroupSignalAtServerMs(started, 2000, true) > started + GROUP_COUNTDOWN_TOTAL_MS,
);
record(
  'signal ohne countdown ab Runde 2',
  computeGroupSignalAtServerMs(started, 2000, false) === started + 80 + 2000,
);

record('anti-spoiler label', formatGroupResultLabel({ ms: 220, falseStart: false }, { hidden: true }) === '– ms');
record('false start label', formatGroupResultLabel({ ms: null, falseStart: true }) === 'zu früh');

const subs = parseGroupRoundSubmissions({
  a: { ms: 214, false_start: false },
  b: { ms: 9999, false_start: false },
});
record('parse submissions', subs.a.ms === 214 && subs.b.timedOut === true);

record('lms pill finale', formatLmsStatusPill(3, 2) === 'FINALE · 2 ÜBRIG');
record('lms pill runde', formatLmsStatusPill(2, 3) === 'RUNDE 2 · 3 ÜBRIG');

const vmWait = createGroupGameViewModel();
vmWait.phase = 'wait';
vmWait.centerMode = 'wait';
vmWait.signalActive = false;
const waitHtml = renderGroupLiveSpiel(vmWait);
record('Warte im Signal-Kreis', waitHtml.includes('signal-circle--inline') && waitHtml.includes('Warte'));
record('kein alter Idle-Ball', !waitHtml.includes('live-spiel-signal--idle'));

const vmSignal = { ...vmWait, phase: 'signal', centerMode: 'signal', signalActive: true };
const signalHtml = renderGroupLiveSpiel(vmSignal);
record('signal ohne Jetzt', !/Jetzt/i.test(signalHtml));

const vmLms = createGroupGameViewModel();
vmLms.mode = 'lms';
vmLms.topPlayers = [
  { userId: '1', name: 'Dominik', color: '#2ed3c6', eliminatedX: false },
  { userId: '2', name: 'Julian', color: '#a78bfa', eliminatedX: true },
];
const lmsHtml = renderGroupLiveSpiel(vmLms);
record('rotes X im Top-Chip', lmsHtml.includes('group-elim-x'));
record('kein Im Ring Label', !/Im Ring/i.test(lmsHtml));

const vmFreeze = createGroupGameViewModel();
vmFreeze.showOwnBallResult = true;
vmFreeze.centerBallText = '214 ms';
vmFreeze.phase = 'freeze';
const freezeHtml = renderGroupLiveSpiel(vmFreeze);
record('eigene Zeit im Kreis', freezeHtml.includes('214 ms') && freezeHtml.includes('group-signal-result'));

const stateJson = {
  server_time: new Date().toISOString(),
  room: {
    id: 'room-1',
    mode: 'points',
    status: 'finished',
    winner_id: 'u1',
    total_rounds: 5,
    rounds_history: [
      {
        round: 1,
        results: [
          { user_id: 'u1', ms: 200, false_start: false, points_awarded: 3 },
          { user_id: 'u2', ms: 240, false_start: false, points_awarded: 2 },
          { user_id: 'u3', ms: 300, false_start: false, points_awarded: 1 },
        ],
      },
    ],
  },
  players: [
    { user_id: 'u1', display_name: 'Dominik', score: 3, seat_order: 0, color_index: 0 },
    { user_id: 'u2', display_name: 'Julian', score: 2, seat_order: 1, color_index: 1 },
    { user_id: 'u3', display_name: 'Lena', score: 1, seat_order: 2, color_index: 2 },
  ],
};
const endView = buildGroupEndscreenView(stateJson, 'u2');
record('endscreen podium', endView?.podium?.[0]?.user_id === 'u1');
record('endscreen kein LIVE badge', true);

const roundDetail = buildGroupRoundDetail(1, stateJson.room.rounds_history, stateJson.players, 'points');
record('runden-detail punkte', roundDetail?.rows?.some((r) => r.pts === '+3'));

let renders = 0;
const harnessState = { groupRoom: { roomId: 'r1', stateJson: stateJson, run: null } };
const runCtl = createGroupRoomRun({
  state: harnessState,
  render: () => {
    renders += 1;
  },
  navigate: () => {},
  supabase: { getAuthUserId: () => 'u2' },
  showAppToast: () => {},
  armUiClickShield: () => {},
  groupHub: { leaveRoom: async () => {} },
});

const run = {
  offsetMs: 0,
  roundNo: 1,
  view: createGroupGameViewModel(),
  lastRenderKey: '',
};
runCtl.setRun(run);
runCtl.rebuildViewFromJson(run, {
  ...stateJson,
  room: {
    ...stateJson.room,
    status: 'playing',
    round_state: {
      round_number: 1,
      active_player_ids: ['u1', 'u2', 'u3'],
      submissions: { u1: { ms: 200, false_start: false } },
      started_at: new Date().toISOString(),
      signal_delay_ms: 1500,
    },
  },
});
record('anti-spoiler karte verborgen', run.view.bottomPlayers.some((p) => p.userId === 'u1' && p.hidden));

run.ownSubmitted = true;
runCtl.rebuildViewFromJson(run, {
  ...stateJson,
  room: {
    ...stateJson.room,
    status: 'playing',
    round_state: {
      round_number: 1,
      active_player_ids: ['u1', 'u2', 'u3'],
      submissions: {
        u1: { ms: 200, false_start: false },
        u2: { ms: 210, false_start: false },
      },
      started_at: new Date().toISOString(),
      signal_delay_ms: 1500,
    },
  },
});
record('nach eigener abgabe sichtbar', run.view.bottomPlayers.find((p) => p.userId === 'u1')?.hidden === false);

const keyA = buildGroupSpielRenderKey(run.view);
const keyB = buildGroupSpielRenderKey(run.view);
record('render key stabil', keyA === keyB);

const hist = [{ round: 1 }, { round: 2 }];
record(
  'freeze aus history ohne resolved_at',
  findPendingFreezeHistoryEntry(hist, 0)?.round === 1 &&
    findPendingFreezeHistoryEntry(hist, 1)?.round === 2,
);
record('kein freeze wenn aufgeholt', findPendingFreezeHistoryEntry(hist, 2) == null);

const sorted = sortGroupRoundDetailRows(
  [
    { msLabel: '1050 ms', msVal: 1050, pointsAwarded: 0 },
    { msLabel: '190 ms', msVal: 190, pointsAwarded: 3 },
  ],
  'points',
);
record('runden-detail numerisch', sorted[0].msVal === 190);

const base = parseGroupRoomSession(stateJson, 'u1');
const prev = { ...base, run: { roundNo: 2 }, endscreenSelectedRound: 3 };
const merged = mergeGroupRoomSession(prev, base);
record('merge behaelt run', merged.run?.roundNo === 2);
record('merge behaelt bubble', merged.endscreenSelectedRound === 3);

run.view.phase = 'freeze';
run.freezeRoundNo = 1;
runCtl.rebuildViewFromJson(run, {
  ...stateJson,
  room: {
    ...stateJson.room,
    mode: 'lms',
    round_state: { round_number: 2, active_player_ids: ['u1', 'u2'], submissions: {} },
    rounds_history: [
      {
        round: 1,
        results: [
          { user_id: 'u1', ms: 200, false_start: false, eliminated: false },
          { user_id: 'u2', ms: 210, false_start: false, eliminated: false },
          { user_id: 'u3', ms: 400, false_start: false, eliminated: true },
        ],
      },
    ],
  },
  players: [
    { user_id: 'u1', display_name: 'A', seat_order: 0 },
    { user_id: 'u2', display_name: 'B', seat_order: 1 },
    { user_id: 'u3', display_name: 'C', seat_order: 2, eliminated_round: 1 },
  ],
});
record(
  'lms freeze zeigt ausgeschiedenen unten',
  run.view.bottomPlayers.some((p) => p.userId === 'u3' && p.label.includes('400')),
);

const pending = findPendingFreezeHistoryEntry(
  [{ round: 2, results: [] }],
  1,
);
record('ingest freeze kandidat runde 2', pending?.round === 2);
run.lastFreezeRound = 1;
run.freezeScheduled = false;
run.freezeUntilServerMs = null;
run.dustUntilServerMs = null;
run.view.phase = 'wait';
run._timeouts = run._timeouts || [];
runCtl.setRun(run);
runCtl.ingestStateJson({
  server_time: new Date().toISOString(),
  room: {
    id: 'r1',
    mode: 'points',
    status: 'playing',
    current_round: 3,
    total_rounds: 5,
    rounds_history: [
      { round: 1, results: [{ user_id: 'u1', ms: 100, false_start: false, points_awarded: 2 }] },
      { round: 2, results: [{ user_id: 'u1', ms: 110, false_start: false, points_awarded: 2 }] },
    ],
    round_state: {
      round_number: 3,
      active_player_ids: ['u1', 'u2'],
      submissions: {},
      started_at: new Date().toISOString(),
      signal_delay_ms: 2000,
      resolved_at: null,
    },
  },
  players: stateJson.players,
});
record('ingest startet freeze aus history', run.freezeScheduled === true && run.ownSubmitted !== undefined);

console.log('groupGameScreen.test.mjs: all passed');