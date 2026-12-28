import assert from 'node:assert/strict';
import {
  formatTageschallengePlacement,
  tageschallengeTopPercent,
} from '../src/lib/tageschallengePlacement.js';

function ok(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

ok('Rang 1 von 100 → Top 1 %', tageschallengeTopPercent(1, 100) === 1);
ok('Rang 1 von 12 → Top 8 %', tageschallengeTopPercent(1, 12) === 8);
ok('Rang 3 von 12 → Top 25 %', tageschallengeTopPercent(3, 12) === 25);
ok('Einzelspieler kein Top-%', tageschallengeTopPercent(1, 1) === null);
ok(
  'Format Top aus top_percent',
  formatTageschallengePlacement({ rank: 1, player_count: 50, top_percent: 2 }) === 'Top 2 % heute',
);
ok(
  'Format Top aus Rang',
  formatTageschallengePlacement({ rank: 3, player_count: 12, top_percent: null }) === 'Top 25 % heute',
);
ok(
  'Format Rangzeile bei einem Spieler',
  formatTageschallengePlacement({ rank: 1, player_count: 1, top_percent: null }) ===
    '1. bestes Ergebnis von 1',
);

console.log('tageschallengePlacement tests passed');