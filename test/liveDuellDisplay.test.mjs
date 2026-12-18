import assert from 'node:assert/strict';
import {
  buildVersusDisplay,
  formatLiveAvgReaction,
  formatLiveMmr,
  liveCodeValidityLabel,
  normalizeLiveCodeInput,
  sortLiveOpponents,
} from '../src/lib/liveDuellDisplay.js';

assert.equal(normalizeLiveCodeInput('k 7qm'), 'K7QM');
assert.equal(normalizeLiveCodeInput('k0i1').length, 1);

assert.equal(formatLiveMmr(1240), '1.240 MMR');
assert.equal(formatLiveMmr(null), '1.000 MMR');

assert.equal(formatLiveAvgReaction(248, 3), 'Ø 248 ms');
assert.equal(formatLiveAvgReaction(248, 0), '—');
assert.equal(formatLiveAvgReaction(null, 2), '—');

const exp = new Date(Date.now() + 5 * 60_000).toISOString();
const label = liveCodeValidityLabel(exp);
assert.ok(label && label.includes('Min'));

const sorted = sortLiveOpponents([
  { id: 'a', is_online: false, last_duel_at: '2026-01-02T00:00:00Z' },
  { id: 'b', is_online: true, last_duel_at: '2026-01-01T00:00:00Z' },
  { id: 'c', is_online: true, last_duel_at: '2026-01-03T00:00:00Z' },
]);
assert.deepEqual(
  sorted.map((o) => o.id),
  ['c', 'b', 'a']
);

const versus = buildVersusDisplay({
  mySide: 'creator',
  myNameFallback: 'Domi',
  creator: { name: 'Domi', mmr: 1240, avg_reaction_ms: 218, games_played: 5 },
  opponent: { name: 'Julia', mmr: 1215, avg_reaction_ms: null, games_played: 0 },
});
assert.equal(versus.creator.name, 'Domi');
assert.equal(versus.opponent.name, 'Julia');
assert.equal(versus.creator.mmrLabel, '1.240 MMR');
assert.equal(versus.creator.initial, 'D');
assert.equal(versus.opponent.initial, 'J');
assert.equal(versus.opponent.color, '#a78bfa');
assert.equal(versus.creator.color, '#2ed3c6');
assert.equal(versus.opponent.avgLabel, '—');
assert.equal(versus.bestOfLabel, 'Best of 5');

console.log('liveDuellDisplay tests passed');