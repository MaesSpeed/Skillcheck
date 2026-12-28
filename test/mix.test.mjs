import assert from 'node:assert/strict';

if (typeof globalThis.localStorage === 'undefined') {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
}
import { buildMixConfig, buildDailyChallengeConfig } from '../src/lib/tageschallengeConfig.js';
import {
  clearMixBest,
  loadMixBest,
  saveMixBest,
} from '../src/lib/mixStorage.js';
import { clearTageschallengeStorage } from '../src/lib/tageschallengeStorage.js';
import { mixAuswahlCardHtml } from '../src/lib/mixAuswahlCard.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const seedA = 42_424_242;
const mixA = buildMixConfig(seedA);
const mixB = buildMixConfig(seedA);

record('gleicher Mix-Seed → gleiche Konfiguration', JSON.stringify(mixA) === JSON.stringify(mixB));
record('Mix markiert mix-Flag', mixA.mix === true);
record('Mix ohne dateKey', !mixA.dateKey);
record('Mix: 4 Stationen vollständig', mixA.signal.count === 8 && mixA.math.taskCount === 40);
record(
  'Mix Station 1 Signal oder Signalwahl',
  mixA.signal.variant === 'signal' || mixA.signal.variant === 'signalwahl',
);

const variants = new Set();
for (let s = 0; s < 256; s += 1) variants.add(buildMixConfig(s).signal.variant);
record('Seed-Raster liefert beide Signal-Varianten', variants.has('signal') && variants.has('signalwahl'));

const daily = buildDailyChallengeConfig('2026-12-27');
record('Tageschallenge unverändert strukturiert', daily.dateKey === '2026-12-27' && daily.geo.places.length === 3);

clearMixBest();
clearTageschallengeStorage();
record('Mix Best initial leer', loadMixBest() === null);
saveMixBest(742);
record('Mix Best speichern', loadMixBest() === 742);

const TC_KEY = 'skillcheck-tageschallenge-v1';
clearTageschallengeStorage();
saveMixBest(500);
const tcRaw = localStorage.getItem(TC_KEY);
record('Mix Best schreibt nicht Tageschallenge-Store', tcRaw == null);

const card = mixAuswahlCardHtml(742);
record('Mix-Karte zeigt Bestwert', card.includes('data-testid="mix-menu-best"') && card.includes('742'));
record('Mix-Karte ohne Best', !mixAuswahlCardHtml(null).includes('mix-menu-best'));

clearMixBest();
console.log('mix tests passed');