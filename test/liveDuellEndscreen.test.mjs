import assert from 'node:assert/strict';
import {
  buildLiveEndscreenView,
  buildLiveRoundDetail,
  computeLiveDuelReactionStats,
  formatEndscreenReaction,
  formatEndscreenStatMs,
  formatLiveMmrAfterLine,
  formatLiveMmrDelta,
  liveEndscreenBubbleTone,
  liveEndscreenHeadline,
  liveEndscreenSubtitle,
  toggleLiveEndscreenRound,
} from '../src/lib/liveDuellEndscreen.js';

assert.deepEqual(formatLiveMmrDelta(15), { text: '+15', tone: 'pos' });
assert.deepEqual(formatLiveMmrDelta(-15), { text: '−15', tone: 'neg' });
assert.equal(formatLiveMmrDelta(-15).text.includes('-'), false);

const mmrLine = formatLiveMmrAfterLine(1240, 15);
assert.equal(mmrLine.mmrText, '1.255');
assert.equal(mmrLine.deltaText, '+15');
assert.equal(mmrLine.deltaTone, 'pos');

assert.equal(formatEndscreenReaction('valid', 214), '214 ms');
assert.equal(formatEndscreenReaction('false_start', null), 'zu früh');
assert.equal(formatEndscreenReaction('timeout', null), 'Zeit abgelaufen');
assert.equal(formatEndscreenStatMs(null), '—');

const rounds = [
  {
    round_no: 1,
    resolved_at: 't',
    creator_outcome: 'valid',
    creator_ms: 245,
    opponent_outcome: 'valid',
    opponent_ms: 262,
    winner_side: 'creator',
  },
  {
    round_no: 2,
    resolved_at: 't',
    creator_outcome: 'valid',
    creator_ms: 338,
    opponent_outcome: 'valid',
    opponent_ms: 262,
    winner_side: 'opponent',
  },
  {
    round_no: 3,
    resolved_at: 't',
    creator_outcome: 'valid',
    creator_ms: 301,
    opponent_outcome: 'false_start',
    opponent_ms: null,
    winner_side: 'creator',
  },
];
const stats = computeLiveDuelReactionStats(rounds);
assert.equal(stats.creatorFastest, 245);
assert.equal(stats.opponentFastest, 262);
assert.equal(stats.creatorAverage, 295);
assert.equal(stats.opponentAverage, 262);

assert.equal(liveEndscreenBubbleTone('creator', true), 'creator');
assert.equal(liveEndscreenBubbleTone('none', true), 'tie');
assert.equal(liveEndscreenBubbleTone(null, false), 'pending');

assert.equal(toggleLiveEndscreenRound(null, 2), 2);
assert.equal(toggleLiveEndscreenRound(2, 2), null);
assert.equal(toggleLiveEndscreenRound(2, 3), 3);

const stateJson = {
  my_side: 'creator',
  creator: { id: 'a', name: 'Dominik', mmr: 1240 },
  opponent: { id: 'b', name: 'Julian', mmr: 1215 },
  duel: {
    id: 'duel-1',
    creator_score: 3,
    opponent_score: 2,
    winner_id: 'a',
    finish_reason: 'completed',
    creator_mmr_before: 1240,
    creator_mmr_delta: 15,
    opponent_mmr_before: 1215,
    opponent_mmr_delta: -15,
  },
  rounds: [
    ...rounds,
    { round_no: 4, resolved_at: 't', winner_side: 'opponent', creator_outcome: 'timeout', opponent_outcome: 'valid', creator_ms: null, opponent_ms: 313 },
    { round_no: 5, resolved_at: 't', winner_side: 'creator', creator_outcome: 'valid', creator_ms: 280, opponent_outcome: 'valid', opponent_ms: 341 },
  ],
};

const view = buildLiveEndscreenView(stateJson, 'Dominik', { selectedRoundNo: 2 });
assert.equal(view.title, 'Sieg!');
assert.equal(view.subtitle, null);
assert.equal(view.creator.name, 'Dominik');
assert.equal(view.opponent.name, 'Julian');
assert.equal(view.stats.fastest.creator, '245 ms');
assert.equal(view.stats.average.opponent, '295 ms');
assert.equal(view.selectedRound?.roundNo, 2);
assert.equal(view.selectedRound?.opponentWin, true);
assert.equal(view.bubbles.length, 5);

const sweep3 = buildLiveEndscreenView(
  {
    my_side: 'creator',
    creator: { id: 'a', name: 'A', mmr: 1000 },
    opponent: { id: 'b', name: 'B', mmr: 1000 },
    duel: { creator_score: 3, opponent_score: 0, winner_id: 'a', finish_reason: 'completed' },
    rounds: rounds.slice(0, 3),
  },
  'A'
);
assert.equal(sweep3.bubbles.length, 3);
assert.deepEqual(
  sweep3.bubbles.map((b) => b.no),
  [1, 2, 3]
);

const early31 = buildLiveEndscreenView(
  {
    my_side: 'creator',
    creator: { id: 'a', name: 'A', mmr: 1000 },
    opponent: { id: 'b', name: 'B', mmr: 1000 },
    duel: { creator_score: 3, opponent_score: 1, winner_id: 'a', finish_reason: 'completed' },
    rounds: [
      ...rounds.slice(0, 3),
      {
        round_no: 4,
        resolved_at: 't',
        creator_outcome: 'valid',
        creator_ms: 250,
        opponent_outcome: 'timeout',
        opponent_ms: null,
        winner_side: 'creator',
      },
    ],
  },
  'A'
);
assert.equal(early31.bubbles.length, 4);

const drawEarly = liveEndscreenHeadline('creator', 2, 2, null, 'a');
assert.equal(drawEarly.outcome, 'draw');

const loseView = buildLiveEndscreenView(
  {
    ...stateJson,
    my_side: 'opponent',
    duel: { ...stateJson.duel, winner_id: 'a', finish_reason: 'forfeit' },
  },
  'Julian'
);
assert.equal(loseView.title, 'Niederlage!');
assert.equal(loseView.subtitle, 'Aufgegeben');

const discView = buildLiveEndscreenView(
  {
    ...stateJson,
    my_side: 'creator',
    duel: { ...stateJson.duel, finish_reason: 'disconnect', winner_id: 'a' },
  },
  'Dominik'
);
assert.equal(discView.subtitle, 'Gegner getrennt');

const draw = liveEndscreenHeadline('creator', 2, 2, null, 'a');
assert.equal(draw.title, 'Unentschieden');
assert.equal(draw.outcome, 'draw');

const subWin = liveEndscreenSubtitle({ finishReason: 'forfeit', winnerId: 'a', myPlayerId: 'a' });
assert.equal(subWin, 'Gegner hat aufgegeben');

const detail = buildLiveRoundDetail(rounds[1], 'Domi', 'Julia');
assert.equal(detail.pointLabel, 'Punkt Julia');
assert.equal(detail.deltaLabel, '−76 ms');

console.log('liveDuellEndscreen tests passed');