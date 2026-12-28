import assert from 'node:assert/strict';
import {
  tageschallengeMenuCardHtml,
  tageschallengeMenuStatusText,
} from '../src/lib/tageschallengeMenuCard.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

record('Offen: kein Subtext', !tageschallengeMenuCardHtml(null).includes('mode-card__sub'));
record('Offen: Gold-Mod', tageschallengeMenuCardHtml(null).includes('mode-card--tageschallenge-open'));
record('Offen: Pill', tageschallengeMenuCardHtml(null).includes('▶') && tageschallengeMenuCardHtml(null).includes('Offen'));

record(
  'Fertig: Punkte',
  tageschallengeMenuStatusText({ total: 684, incomplete: false, aborted: false }) === '684 Pkt.',
);
record(
  'Fertig: Erledigt bei Abbruch',
  tageschallengeMenuStatusText({ total: 120, incomplete: false, aborted: true }) === 'Erledigt',
);
record(
  'Fertig: Erledigt bei incomplete',
  tageschallengeMenuStatusText({ total: 0, incomplete: true }) === 'Erledigt',
);

const doneHtml = tageschallengeMenuCardHtml({ total: 684, incomplete: false, aborted: false });
record('Fertig: kein Gold', doneHtml.includes('mode-card--tageschallenge-done'));
record('Fertig: kein Offen-Pill', !doneHtml.includes('▶ Offen'));
record('Fertig: Score im Markup', doneHtml.includes('684 Pkt.'));

console.log('tageschallengeMenuCard tests passed');