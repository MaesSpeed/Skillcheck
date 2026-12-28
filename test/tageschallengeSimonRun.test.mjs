import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createTageschallengeRun } from '../src/games/tageschallenge/run.js';
import { buildDailyChallengeConfig } from '../src/lib/tageschallengeConfig.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const { document } = parseHTML('<!doctype html><html><body><div id="app"></div></body></html>');
globalThis.document = document;
const app = document.getElementById('app');

let clock = 5000;
globalThis.performance = {
  now: () => clock,
};
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

const dateKey = '2026-12-28';
const config = buildDailyChallengeConfig(dateKey);
let navigated = [];

/** @type {ReturnType<typeof createTageschallengeRun>} */
let tcRun;

function paint() {
  app.innerHTML = tcRun.renderPlay();
  tcRun.bind(app);
}

tcRun = createTageschallengeRun({
  navigate: (r) => navigated.push(r),
  render: paint,
  state: {},
  showAppToast: () => {},
  app,
});

function simonRun(seqPrefix) {
  navigated = [];
  const fullSequence = seqPrefix.concat([2, 3, 4, 5, 6, 7, 8]);
  tcRun.restore({
    dateKey,
    config,
    phase: 'play',
    stationIdx: 2,
    raw: {
      signalSumMs: 0,
      signalHits: 0,
      signalMisses: 0,
      signalIgnored: 0,
      signalTrials: 0,
      signalVariant: config.signal.variant,
      mathCorrect: 0,
      simonBestLength: 0,
      geoTotalKm: 0,
    },
    stationsCompleted: { signal: true, math: true, simon: false, geo: false },
    station: {
      type: 'simon',
      fullSequence,
      currentLength: seqPrefix.length,
      bestLength: 0,
      phase: 'input',
      inputIndex: 0,
      litMs: 200,
      gapMs: 80,
      _timeouts: [],
      _playbackGen: 0,
    },
  });
  paint();
  return tcRun._test;
}

{
  const { onSimonCell } = simonRun([0, 1, 2, 3, 4]);
  onSimonCell(0);
  assert.equal(tcRun.getRun().station.inputIndex, 1);
  clock += 40;
  onSimonCell(0);
  record(
    'Doppeltipp auf erste Zelle ignoriert',
    tcRun.getRun().station.phase === 'input' && tcRun.getRun().station.inputIndex === 1,
  );
  tcRun.cleanup();
}

{
  const { onSimonCell } = simonRun([0, 0, 1, 2, 3]);
  onSimonCell(0);
  clock += 40;
  onSimonCell(0);
  record(
    'Zwei gleiche Schritte in Folge erlaubt',
    tcRun.getRun().station.inputIndex === 2,
  );
  tcRun.cleanup();
}

{
  const { onSimonCell } = simonRun([0, 1, 2, 3, 4]);
  onSimonCell(8);
  const g = tcRun.getRun().station;
  const wrong = app.querySelector('[data-simon-cell="8"]');
  const exp = app.querySelector('[data-simon-cell="0"]');
  record(
    'Falsche Zelle: phase wrong + Klassen',
    g.phase === 'wrong' && wrong?.classList.contains('is-wrong') && exp?.classList.contains('is-expected'),
  );
  await new Promise((r) => setTimeout(r, 720));
  record('Nach Fehler: Station beendet', tcRun.getRun().station === null);
  tcRun.cleanup();
}

tcRun.cleanup();
console.log('tageschallengeSimonRun tests passed');