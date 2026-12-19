import assert from 'node:assert/strict';

const {
  GROUP_MAX_PLAYERS,
  GROUP_POINTS_ROUNDS,
  GROUP_PLAYER_COLORS,
  computeSignalDelayMs,
  classifyGroupReaction,
  awardPointsForRound,
  pickLmsEliminee,
  resolveGroupRound,
  pickPointsModeWinner,
  sortPodium,
  simulateLmsBracket,
  allActiveSubmitted,
} = await import('../src/lib/groupRoomRules.js');

const p = (userId, seatOrder, extra = {}) => ({ userId, seatOrder, ...extra });

assert.equal(GROUP_MAX_PLAYERS, 6);
assert.equal(GROUP_POINTS_ROUNDS, 5);
assert.equal(GROUP_PLAYER_COLORS.length, 6);

// Deterministische Signalverzögerung
{
  const a = computeSignalDelayMs('550e8400-e29b-41d4-a716-446655440000', 1);
  const b = computeSignalDelayMs('550e8400-e29b-41d4-a716-446655440000', 1);
  const c = computeSignalDelayMs('550e8400-e29b-41d4-a716-446655440000', 2);
  assert.equal(a, b);
  assert.ok(a >= 1500 && a <= 4200);
  assert.notEqual(a, c);
}

// Reaktion
assert.deepEqual(classifyGroupReaction(-5), { ms: null, falseStart: true, timedOut: false });
assert.deepEqual(classifyGroupReaction(null), { ms: 9999, falseStart: false, timedOut: true });
assert.deepEqual(classifyGroupReaction(250), { ms: 250, falseStart: false, timedOut: false });

// 3 Spieler Punkte: 3/2/1
{
  const players = [p('a', 0), p('b', 1), p('c', 2)];
  const sub = {
    a: { ms: 220, falseStart: false },
    b: { ms: 240, falseStart: false },
    c: { ms: 260, falseStart: false },
  };
  const res = awardPointsForRound(players, sub);
  assert.deepEqual(
    res.map((r) => [r.user_id, r.points_awarded]).sort((x, y) => x[0].localeCompare(y[0])),
    [
      ['a', 2],
      ['b', 1],
      ['c', 0],
    ],
  );
}

// 4 Spieler Punkte: 3/2/1/0
{
  const players = [p('a', 0), p('b', 1), p('c', 2), p('d', 3)];
  const sub = {
    a: { ms: 200, falseStart: false },
    b: { ms: 210, falseStart: false },
    c: { ms: 220, falseStart: false },
    d: { ms: 230, falseStart: false },
  };
  const res = awardPointsForRound(players, sub);
  assert.deepEqual(
    res.map((r) => r.points_awarded).sort((x, y) => y - x),
    [3, 2, 1, 0],
  );
}

// Gleichstand (competition rank) + Fehlstart
{
  const players = [p('a', 0), p('b', 1), p('c', 2), p('d', 3)];
  const sub = {
    a: { ms: 200, falseStart: false },
    b: { ms: 200, falseStart: false },
    c: { ms: 250, falseStart: false },
    d: { ms: null, falseStart: true },
  };
  const res = awardPointsForRound(players, sub);
  const byId = Object.fromEntries(res.map((r) => [r.user_id, r]));
  assert.equal(byId.a.points_awarded, 3);
  assert.equal(byId.b.points_awarded, 3);
  assert.equal(byId.c.points_awarded, 1, 'Rang 3 bei vier Spielern');
  assert.equal(byId.d.points_awarded, 0);
}

// 6 Spieler
{
  const players = Array.from({ length: 6 }, (_, i) => p(`u${i}`, i));
  const sub = Object.fromEntries(players.map((pl, i) => [pl.userId, { ms: 200 + i * 5, falseStart: false }]));
  const res = awardPointsForRound(players, sub);
  assert.equal(res.find((r) => r.user_id === 'u0').points_awarded, 5);
  assert.equal(res.find((r) => r.user_id === 'u5').points_awarded, 0);
}

// LMS Fehlstart vor Langsamer
{
  const players = [p('a', 0), p('b', 1), p('c', 2)];
  assert.equal(
    pickLmsEliminee(players, {
      a: { ms: 300, falseStart: false },
      b: { ms: null, falseStart: true },
      c: { ms: 500, falseStart: false },
    }),
    'b',
  );
}

// LMS 4→3→2→1
{
  const players = [p('a', 0), p('b', 1), p('c', 2), p('d', 3)];
  const { winnerId, history } = simulateLmsBracket(players, [
    { a: { ms: 200, falseStart: false }, b: { ms: 210, falseStart: false }, c: { ms: 220, falseStart: false }, d: { ms: 230, falseStart: false } },
    { a: { ms: 200, falseStart: false }, b: { ms: 210, falseStart: false }, c: { ms: 220, falseStart: false } },
    { a: { ms: 200, falseStart: false }, b: { ms: 210, falseStart: false } },
  ]);
  assert.equal(winnerId, 'a');
  assert.equal(history.length, 3);
  assert.equal(history[0].eliminated_id, 'd');
  assert.equal(history[1].eliminated_id, 'c');
  assert.equal(history[2].eliminated_id, 'b');
}

// LMS Tie-Break seat_order
{
  const players = [p('a', 0), p('b', 3)];
  assert.equal(
    pickLmsEliminee(players, {
      a: { ms: 250, falseStart: false },
      b: { ms: 250, falseStart: false },
    }),
    'b',
  );
}

// allActiveSubmitted
{
  const subs = { a: { ms: 1, falseStart: false }, b: { ms: null, falseStart: true } };
  assert.ok(allActiveSubmitted(subs, ['a', 'b']));
  assert.ok(!allActiveSubmitted({ a: { ms: 1, falseStart: false } }, ['a', 'b']));
}

// Sieger Punkte + Schnitt-Tie-Break
{
  const players = [
    { user_id: 'a', score: 6, seat_order: 0 },
    { user_id: 'b', score: 6, seat_order: 1 },
  ];
  const history = [
    {
      round: 1,
      results: [
        { user_id: 'a', ms: 200, false_start: false },
        { user_id: 'b', ms: 300, false_start: false },
      ],
    },
    {
      round: 2,
      results: [
        { user_id: 'a', ms: 220, false_start: false },
        { user_id: 'b', ms: 280, false_start: false },
      ],
    },
  ];
  assert.equal(pickPointsModeWinner(players, history), 'a');
  const podium = sortPodium(players, history, 'points');
  assert.equal(podium[0].user_id, 'a');
  assert.equal(podium[0].avgMs, 210);
}

// LMS-Podium
{
  const players = [
    { user_id: 'w', seat_order: 0, eliminated_round: null },
    { user_id: 'x', seat_order: 1, eliminated_round: 3 },
    { user_id: 'y', seat_order: 2, eliminated_round: 2 },
    { user_id: 'z', seat_order: 3, eliminated_round: 1 },
  ];
  const podium = sortPodium(players, [], 'lms');
  assert.deepEqual(podium.map((x) => x.user_id), ['w', 'x', 'y', 'z']);
}

// resolveGroupRound points
{
  const players = [p('a', 0), p('b', 1)];
  const r = resolveGroupRound(
    players,
    { a: { ms: 200, falseStart: false }, b: { ms: 250, falseStart: false } },
    'points',
    1,
  );
  assert.equal(r.eliminated_id, null);
  assert.equal(r.results.find((x) => x.user_id === 'a').points_awarded, 1);
}

console.log('groupRoomRules tests passed');