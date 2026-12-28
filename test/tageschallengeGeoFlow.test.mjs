import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createTageschallengeGeoStation } from '../src/games/tageschallenge/geoStation.js';
import { revealAnimationDurationMs } from '../src/ui/geoReveal.js';
import { GEO_DUEL_ROUND_MS } from '../src/games/geoDuel.js';

const places = [
  { id: 'a', name: 'A', country: 'X', tier: 2, coord: [8.68, 50.11] },
  { id: 'b', name: 'B', country: 'Y', tier: 5, coord: [2.35, 48.86] },
  { id: 'c', name: 'C', country: 'Z', tier: 8, coord: [139.69, 35.68] },
];

function mockGlobe() {
  return {
    getSize: () => ({ width: 375, height: 500, center: [187, 250], baseScale: 120 }),
    setUserPin: () => {},
    setTargetPin: () => {},
    setGuessPins: () => {},
    setLabels: () => {},
    setLabelOpacity: () => {},
    setInteractive: () => {},
    setLayout: () => {},
    setView: () => {},
    setDistanceArc: () => {},
    resize: () => {},
    destroy: () => {},
    cancelAnimation: () => {},
  };
}

const POST_REVEAL_PAUSE_MS = 1200;
const ADVANCE_WAIT_MS = revealAnimationDurationMs(true) + POST_REVEAL_PAUSE_MS + 80;

async function runGeoFlow() {
  let doneKm = null;
  let t = 1000;
  const geo = createTageschallengeGeoStation({
    onDone: (km) => {
      doneKm = km;
    },
    loadGlobe: async () => ({
      createGeoGlobe: () => mockGlobe(),
      worldData: {},
    }),
    now: () => t,
  });

  geo.start(places);
  const { document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  globalThis.document = document;
  const root = document.getElementById('root');
  root.innerHTML = geo.renderHtml();
  document.documentElement.classList.add('no-anim');
  geo.mount(root);

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(geo.getState().phase, 'guess');
  assert.ok(document.getElementById('tc-geo-confirm'), 'Festlegen nach Laden');

  geo.onTap([10, 50]);
  assert.ok(geo.getState().pin);
  geo.onConfirm();
  assert.equal(geo.getState().phase, 'reveal');

  t += GEO_DUEL_ROUND_MS + 2000;
  await new Promise((r) => setTimeout(r, ADVANCE_WAIT_MS));

  assert.equal(geo.getState().placeIndex, 1);
  assert.equal(geo.getState().phase, 'guess');

  t += GEO_DUEL_ROUND_MS + 50;
  geo.tick();
  assert.equal(geo.getState().phase, 'reveal');

  await new Promise((r) => setTimeout(r, ADVANCE_WAIT_MS));
  assert.equal(geo.getState().placeIndex, 2);

  t += GEO_DUEL_ROUND_MS + 50;
  geo.tick();
  await new Promise((r) => setTimeout(r, ADVANCE_WAIT_MS));

  assert.ok(doneKm != null, 'onDone aufgerufen');
  assert.ok(doneKm >= 0);
  geo.cleanup();
}

runGeoFlow()
  .then(() => console.log('tageschallengeGeoFlow tests passed'))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });