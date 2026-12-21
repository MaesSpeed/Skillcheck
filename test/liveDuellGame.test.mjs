import assert from 'node:assert/strict';
import {
  LIVE_COUNTDOWN_TOTAL_MS,
  LIVE_DUST_MS,
  LIVE_ROUND_FREEZE_MS,
  LIVE_SIGNAL_TIMEOUT_MS,
  buildLiveRoundPips,
  computeFirstSignalAtServerMs,
  computeNextSignalAtServerMs,
  countdownFinished,
  countdownLabelAt,
  countdownStepIndex,
  dustKindForSide,
  deriveLivePlayPhase,
  duelFinishedAfterRound,
  liveDuelShouldEndAfterRound,
  formatLiveResultLabel,
  liveRoundSeedDerivation,
  liveRoundWaits,
  localReactionFromTap,
  reduceLiveGameState,
  shouldAutoTimeout,
  winnerHighlightSide,
  buildLiveSpielRenderKey,
  createLiveGameViewModel,
} from '../src/lib/liveDuellGame.js';
import {
  createLiveDuellRun,
  leaveScrimCloseAllowed,
  LIVE_LEAVE_SHEET_OPEN_GUARD_MS,
} from '../src/games/liveDuellRun.js';
import { resolveLiveRound, LIVE_DUEL_ROUNDS } from '../src/lib/liveDuellRules.js';
import { prepareLiveRoundForDisplay } from '../src/lib/liveDuellClient.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

record('countdown 3A sequence', countdownLabelAt(0) === '3' && countdownLabelAt(750) === '2');
record('countdown finishes', countdownFinished(LIVE_COUNTDOWN_TOTAL_MS));
record(
  'countdown step bounds',
  countdownStepIndex(LIVE_COUNTDOWN_TOTAL_MS - 1) === LIVE_COUNTDOWN_TOTAL_MS / 750 - 1
);

const waits = liveRoundWaits(424242, 'mittel');
record('round waits length', waits.length === LIVE_DUEL_ROUNDS);
record(
  'round seed derivation stable',
  liveRoundSeedDerivation(99, 3) === liveRoundSeedDerivation(99, 3)
);

const started = 1_700_000_000_000;
const firstSignal = computeFirstSignalAtServerMs(started, waits[0]);
record('first signal after countdown', firstSignal > started + LIVE_COUNTDOWN_TOTAL_MS);

const resolved = started + 60_000;
const nextSignal = computeNextSignalAtServerMs(resolved, waits[1]);
record(
  'next signal after freeze and dust',
  nextSignal === resolved + LIVE_ROUND_FREEZE_MS + LIVE_DUST_MS + waits[1]
);

record(
  'anti-spoiler hidden label',
  formatLiveResultLabel('valid', 240, { hidden: true }) === '– ms'
);
const spoofHidden = prepareLiveRoundForDisplay(
  {
    round_no: 2,
    creator_outcome: null,
    creator_ms: null,
    opponent_outcome: 'valid',
    opponent_ms: 210,
    resolved_at: null,
  },
  'creator'
);
record(
  'prepareLiveRound hides opponent until own submit',
  spoofHidden.opponent_ms == null && spoofHidden.creator_ms == null
);
const spoofRevealed = prepareLiveRoundForDisplay(
  {
    round_no: 2,
    creator_outcome: 'valid',
    creator_ms: 200,
    opponent_outcome: 'valid',
    opponent_ms: 210,
    resolved_at: null,
  },
  'creator'
);
record(
  'prepareLiveRound reveals opponent after own submit',
  spoofRevealed.opponent_ms === 210 && spoofRevealed.creator_ms === 200
);

record('false start classification', localReactionFromTap(1000, 1050).outcome === 'false_start');
record('valid tap', localReactionFromTap(1000, 1288).outcome === 'valid' && localReactionFromTap(1000, 1288).ms === 288);
record('timeout window', shouldAutoTimeout(1000, 1000 + LIVE_SIGNAL_TIMEOUT_MS));

const winner = resolveLiveRound(
  { outcome: 'false_start', ms: null },
  { outcome: 'valid', ms: 261 }
);
record('early start loses to opponent', winner === 'opponent');
record('both early no point', resolveLiveRound(
  { outcome: 'false_start', ms: null },
  { outcome: 'false_start', ms: null }
) === 'none');
record('tie ms no point', resolveLiveRound(
  { outcome: 'valid', ms: 300 },
  { outcome: 'valid', ms: 300 }
) === 'none');

record('winner highlight C', winnerHighlightSide('creator') === 'creator');
record('no highlight on none', winnerHighlightSide('none') === null);
record('dust G2 winner', dustKindForSide('creator', 'creator') === 'g2');
record('dust V2 loser', dustKindForSide('opponent', 'creator') === 'v2');

let st = reduceLiveGameState(
  { phase: 'wait', centerMode: 'wait', creatorResult: {}, opponentResult: {}, dust: { creator: null, opponent: null } },
  { type: 'FREEZE', winnerSide: 'opponent' }
);
record('freeze phase', st.phase === 'freeze' && st.highlightSide === 'opponent');
st = reduceLiveGameState(st, { type: 'DUST', winnerSide: 'opponent' });
record('dust phase', st.phase === 'dust' && st.dust.opponent === 'g2' && st.dust.creator === 'v2');

const pips = buildLiveRoundPips(
  [
    { round_no: 1, winner_side: 'creator', resolved_at: 'x' },
    { round_no: 2, winner_side: 'none', resolved_at: 'x' },
  ],
  3
);
record('round pips fill', pips[0].state === 'creator' && pips[1].state === 'tie' && pips[2].state === 'active');

record('duel ends after 5', duelFinishedAfterRound(5, 'finished'));
record('duel ends early at 3:0', duelFinishedAfterRound(3, 'active', 3, 0));
record('duel continues at 2:1', !duelFinishedAfterRound(3, 'active', 2, 1));
record('should end after r3 at 3:1', liveDuelShouldEndAfterRound(3, 3, 1));
record('should not end after r3 at 2:1', !liveDuelShouldEndAfterRound(3, 2, 1));
record('should end after r5 at 3:2', liveDuelShouldEndAfterRound(5, 3, 2));
record(
  'play phase countdown',
  deriveLivePlayPhase({
    roundNo: 1,
    phase: 'countdown',
    nowServerMs: started + 1000,
    startedAtMs: started,
    signalAtServerMs: firstSignal,
    freezeUntilServerMs: null,
    dustUntilServerMs: null,
    countdownStartedAtServerMs: started,
    roundsComplete: 0,
  }) === 'countdown'
);

const baseView = createLiveGameViewModel();
record(
  'render key stable when unchanged',
  buildLiveSpielRenderKey(baseView) === buildLiveSpielRenderKey({ ...baseView })
);
record(
  'render key changes on phase',
  buildLiveSpielRenderKey(baseView) !== buildLiveSpielRenderKey({ ...baseView, phase: 'signal' })
);

const afterOwn = reduceLiveGameState(baseView, {
  type: 'OWN_RESULT',
  side: 'creator',
  label: '312 ms',
  card: { label: '312 ms', hidden: false, outcome: 'valid', ms: 312 },
});
record('OWN_RESULT locks center result ball', afterOwn.centerMode === 'result' && afterOwn.centerText === '312 ms');

const afterFreeze = reduceLiveGameState(afterOwn, { type: 'FREEZE', winnerSide: 'creator' });
record(
  'FREEZE keeps result center',
  afterFreeze.centerMode === 'result' && afterFreeze.signalActive === false
);

let renderCalls = 0;
const tickState = { liveDuel: { run: null } };
const tickRun = createLiveDuellRun({
  state: tickState,
  render: () => {
    renderCalls += 1;
  },
  navigate: () => {},
  loadRemotePlayer: () => 'Dom',
  armUiClickShield: () => {},
  showAppToast: () => {},
  now: () => 1_700_000_000_000,
  perfNow: () => 5000,
});

const stableView = {
  ...createLiveGameViewModel(),
  phase: 'wait',
  roundNo: 2,
  centerMode: 'wait',
  centerText: 'Warte …',
};
tickState.liveDuel.run = {
  mySide: 'creator',
  roundNo: 2,
  offsetMs: 0,
  startedAtMs: 1_699_000_000_000,
  signalAtServerMs: 1_700_100_000_000,
  freezeUntilServerMs: null,
  dustUntilServerMs: null,
  countdownStartedAtServerMs: null,
  freezeScheduled: false,
  ownSubmitted: false,
  falseStartLocal: false,
  waits: [800, 800, 800, 800, 800],
  roundsByNo: new Map(),
  pendingFinishJson: null,
  view: stableView,
  _timeouts: [],
  lastRenderKey: '',
  disconnect: null,
};

renderCalls = 0;
tickRun._requestRender(tickState.liveDuel.run);
const afterOne = renderCalls;
tickRun._requestRender(tickState.liveDuel.run);
record('requestRender skips duplicate DOM updates', afterOne === 1 && renderCalls === afterOne);

renderCalls = 0;
tickState.liveDuel.run.lastRenderKey = '';
tickRun._tick();
const ticksFirst = renderCalls;
tickRun._tick();
record('tick without view change skips second render', ticksFirst >= 1 && renderCalls === ticksFirst);

record(
  'leave scrim guard blocks ghost click',
  leaveScrimCloseAllowed(1000, 1000 + LIVE_LEAVE_SHEET_OPEN_GUARD_MS - 1) === false
);
record(
  'leave scrim guard allows after window',
  leaveScrimCloseAllowed(1000, 1000 + LIVE_LEAVE_SHEET_OPEN_GUARD_MS) === true
);

console.log('liveDuellGame tests passed');