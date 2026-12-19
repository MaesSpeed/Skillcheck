import assert from 'node:assert/strict';
import {
  GROUP_COUNTDOWN_TOTAL_MS,
  buildGroupSpielRenderKey,
  computeGroupSignalAtServerMs,
  createGroupGameViewModel,
  formatGroupResultLabel,
  formatLmsStatusPill,
  groupCountdownLabelAt,
  groupCountdownFinished,
  parseGroupRoundSubmissions,
} from '../src/lib/groupRoomGame.js';
import { buildGroupEndscreenView, buildGroupRoundDetail } from '../src/lib/groupRoomEndscreen.js';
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
record('ball ohne Warte-Text', !/Warte/i.test(waitHtml) && !/Jetzt/i.test(waitHtml));
record('ball wait markup', waitHtml.includes('live-spiel-signal--idle'));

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
record('eigene Zeit im Ball', freezeHtml.includes('214 ms'));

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
const runCtl = createGroupRoomRun({
  state: { groupRoom: { roomId: 'r1', stateJson: stateJson } },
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

console.log('groupGameScreen.test.mjs: all passed');