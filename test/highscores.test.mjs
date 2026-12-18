import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, v),
};

const {
  defaultHighscores,
  getHighscore,
  recordEndlessRun,
} = await import('../src/lib/highscores.js');

const data = defaultHighscores();
assert.equal(getHighscore('simon', data), 0);

const a = recordEndlessRun('simon', 12, data, 1000);
assert.equal(getHighscore('simon', a.data), 12);
assert.equal(a.isNewBest, true);

const b = recordEndlessRun('simon', 12, a.data, 2000);
assert.equal(b.data.simon.length, 2, 'zwei Läufe mit gleichem Score bleiben getrennt');
assert.equal(b.isNewBest, false);

const c = recordEndlessRun('simon', 15, b.data, 3000);
assert.deepEqual(
  c.data.simon.map((e) => e.score),
  [15, 12, 12]
);
assert.equal(c.isNewBest, true);

const d = recordEndlessRun('simon', 10, c.data, 4000);
assert.deepEqual(
  d.data.simon.map((e) => e.score),
  [15, 12, 12]
);

const e = recordEndlessRun('simon', 11, d.data, 5000);
assert.equal(e.data.simon.length, 3);
assert.equal(e.data.simon[0].score, 15);

console.log('PASS highscores.test.mjs');