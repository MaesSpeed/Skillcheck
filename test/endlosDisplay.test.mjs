import assert from 'node:assert/strict';

const {
  formatEndlessRunWhen,
  renderEndlessResultScreen,
  endlessMeta,
} = await import('../src/lib/endlosDisplay.js');

const noon = new Date('2026-12-18T12:00:00+01:00').getTime();
const morning = new Date('2026-12-12T09:00:00+01:00').getTime();

assert.equal(formatEndlessRunWhen(noon, noon), 'Heute');
assert.equal(formatEndlessRunWhen(morning, noon), '12.12.');

const html = renderEndlessResultScreen(
  {
    gameId: 'simon',
    score: 20,
    isNewBest: true,
    rank: 1,
    runAt: noon,
    highscore: 20,
  },
  [{ score: 20, at: noon }],
  'Simon Says'
);

assert.match(html, /data-endlos-game="simon"/);
assert.match(html, /#8bf3ff/);
assert.match(html, /Folgen am Stück/);
assert.match(html, /Neuer Highscore/);
assert.match(html, /endlos-top3-row--current/);
assert.match(html, /<b>20<\/b> Folgen/);

const emptyHtml = renderEndlessResultScreen(
  {
    gameId: 'simon',
    score: 4,
    isNewBest: true,
    rank: 1,
    runAt: 1,
    highscore: 4,
  },
  [{ score: 4, at: 1 }],
  'Simon Says'
);
assert.equal((emptyHtml.match(/—/g) || []).length, 2);

const rk = endlessMeta('rechenketten');
assert.equal(rk.accent, '#c7a6ff');
assert.equal(rk.streakLabel, 'Schritte am Stück');

console.log('PASS endlosDisplay.test.mjs');