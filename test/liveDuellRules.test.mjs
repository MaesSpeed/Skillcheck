import assert from 'node:assert/strict';

const {
  LIVE_DUEL_ROUNDS,
  LIVE_WINS_NEEDED,
  liveWinsNeeded,
  liveDuelHasDecisiveScore,
  MMR_START,
  ELO_K,
  classifyLiveReaction,
  isValidLiveSubmission,
  resolveLiveRound,
  expectedScore,
  computeEloDelta,
  applyMmrDelta,
  computeEloUpdate,
  updateReactionAverage,
  summarizeLiveDuel,
} = await import('../src/lib/liveDuellRules.js');

const valid = (ms) => ({ outcome: 'valid', ms });
const early = { outcome: 'false_start', ms: null };
const slow = { outcome: 'timeout', ms: null };

// Konstanten
assert.equal(LIVE_DUEL_ROUNDS, 5);
assert.equal(LIVE_WINS_NEEDED, 3);
assert.equal(liveWinsNeeded(5), 3);
assert.equal(liveWinsNeeded(3), 2);
assert.ok(liveDuelHasDecisiveScore(3, 0));
assert.ok(liveDuelHasDecisiveScore(2, 3));
assert.ok(!liveDuelHasDecisiveScore(2, 2));
assert.equal(MMR_START, 1000);
assert.equal(ELO_K, 32);

// Reaktion einordnen: vor dem Signal / unter 100 ms = Frühstart, über 3 s oder kein Tipp = Timeout
assert.deepEqual(classifyLiveReaction(-40), early);
assert.deepEqual(classifyLiveReaction(99.4), early);
assert.deepEqual(classifyLiveReaction(99.5), valid(100));
assert.deepEqual(classifyLiveReaction(254.2), valid(254));
assert.deepEqual(classifyLiveReaction(3000), valid(3000));
assert.deepEqual(classifyLiveReaction(3000.6), slow);
assert.deepEqual(classifyLiveReaction(null), slow);

// Gleiche Grenzen wie submit_live_round
assert.ok(isValidLiveSubmission('valid', 100));
assert.ok(isValidLiveSubmission('valid', 3000));
assert.ok(!isValidLiveSubmission('valid', 99));
assert.ok(!isValidLiveSubmission('valid', 3001));
assert.ok(!isValidLiveSubmission('valid', 250.5));
assert.ok(!isValidLiveSubmission('valid', null));
assert.ok(isValidLiveSubmission('false_start', null));
assert.ok(isValidLiveSubmission('timeout', null));
assert.ok(!isValidLiveSubmission('zu_frueh', null));

// Rundenwertung
assert.equal(resolveLiveRound(valid(250), valid(260)), 'creator');
assert.equal(resolveLiveRound(valid(261), valid(260)), 'opponent');
assert.equal(resolveLiveRound(valid(254), valid(255)), 'creator', '1 ms Vorsprung reicht');
assert.equal(resolveLiveRound(valid(300), valid(300)), 'none', 'gleiche Millisekunde = kein Punkt');
assert.equal(resolveLiveRound(early, valid(400)), 'opponent', 'Frühstart = Punkt für den anderen');
assert.equal(resolveLiveRound(valid(2900), early), 'creator');
assert.equal(resolveLiveRound(early, early), 'none', 'beide Frühstart = kein Punkt');
assert.equal(resolveLiveRound(early, slow), 'opponent', 'Frühstart verliert auch gegen Timeout');
assert.equal(resolveLiveRound(slow, early), 'creator');
assert.equal(resolveLiveRound(slow, slow), 'none', 'keiner tippt in 3 s = kein Punkt');
assert.equal(resolveLiveRound(slow, valid(1200)), 'opponent', 'wer allein tippt, gewinnt');
assert.equal(resolveLiveRound(valid(3000), slow), 'creator');
assert.equal(resolveLiveRound(valid(250), null), null, 'offen, solange eine Abgabe fehlt');
assert.equal(resolveLiveRound(null, null), null);

// Elo: gleich stark -> ±16
assert.equal(expectedScore(1000, 1000), 0.5);
assert.equal(computeEloDelta(1000, 1000, 1), 16);
assert.equal(computeEloDelta(1000, 1000, 0), -16);
assert.equal(computeEloDelta(1000, 1000, 0.5), 0);
assert.deepEqual(computeEloUpdate(MMR_START, MMR_START, 'creator'), {
  creatorAfter: 1016,
  creatorDelta: 16,
  opponentAfter: 984,
  opponentDelta: -16,
});

// Beispiel aus dem Video: 1240 schlägt 1215 -> +15 / -15
assert.equal(Number(expectedScore(1240, 1215).toFixed(4)), 0.5359);
assert.equal(computeEloDelta(1240, 1215, 1), 15);
assert.equal(computeEloDelta(1215, 1240, 0), -15);
assert.deepEqual(computeEloUpdate(1240, 1215, 'creator'), {
  creatorAfter: 1255,
  creatorDelta: 15,
  opponentAfter: 1200,
  opponentDelta: -15,
});

// Sieg gegen Stärkeren bringt mehr, gegen Schwächeren weniger
assert.equal(computeEloDelta(984, 1016, 1), 17);
assert.equal(computeEloDelta(1016, 984, 0), -17);
assert.ok(computeEloDelta(1000, 1400, 1) > 16);
assert.ok(computeEloDelta(1400, 1000, 1) < 16);
assert.equal(computeEloDelta(1300, 1000, 0.5), -11, 'Unentschieden kostet den Favoriten');
assert.equal(computeEloDelta(1000, 1300, 0.5), 11);

// Boden 0: gespeichertes Delta ist die echte Änderung
assert.equal(applyMmrDelta(5, -16), 0);
assert.equal(applyMmrDelta(0, -16), 0);
assert.deepEqual(computeEloUpdate(5, 5, 'opponent'), {
  creatorAfter: 0,
  creatorDelta: -5,
  opponentAfter: 21,
  opponentDelta: 16,
});

// Unentschieden bei gleicher MMR ändert nichts
assert.deepEqual(computeEloUpdate(1000, 1000, null), {
  creatorAfter: 1000,
  creatorDelta: 0,
  opponentAfter: 1000,
  opponentDelta: 0,
});

// Ø-Reaktionszeit nur aus gültigen Zeiten, laufend über alle Duelle
assert.deepEqual(updateReactionAverage(null, 0, [250, 300, 280]), { avgMs: 277, samples: 3 });
assert.deepEqual(updateReactionAverage(277, 3, []), { avgMs: 277, samples: 3 });
assert.deepEqual(updateReactionAverage(null, 0, []), { avgMs: null, samples: 0 });
assert.deepEqual(updateReactionAverage(200, 1, [300]), { avgMs: 250, samples: 2 });

// Komplettes Duell wie im SQL-Test: 2:1 für creator
const sides = [
  resolveLiveRound(valid(250), valid(260)),
  resolveLiveRound(early, slow),
  resolveLiveRound(slow, slow),
  resolveLiveRound(valid(300), valid(300)),
  resolveLiveRound(valid(280), valid(300)),
];
assert.deepEqual(sides, ['creator', 'opponent', 'none', 'none', 'creator']);
assert.deepEqual(summarizeLiveDuel(sides), { creatorScore: 2, opponentScore: 1, winnerSide: 'creator' });
assert.deepEqual(summarizeLiveDuel(['none', 'creator', 'opponent', 'none', 'none']), {
  creatorScore: 1,
  opponentScore: 1,
  winnerSide: null,
});

console.log('liveDuellRules tests passed');
