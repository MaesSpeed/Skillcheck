import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  adjudicateRound,
  winsNeeded,
  mulberry32,
  waitMsFromRng,
  waitSequence,
  DUELL_TIE_THRESHOLD_MS,
} from '../src/games/duell.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4177/Skillcheck/';
const artifactDir = path.join(root, 'scripts', 'duell-screenshots');

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4177'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const signalAt = 1000;

record(
  'schnellerer Tipp gewinnt',
  adjudicateRound({
    signalAt,
    taps: [
      { side: 1, ts: signalAt + 320 },
      { side: 0, ts: signalAt + 400 },
    ],
    earlyBeforeSignal: [false, false],
  }).kind === 'win' &&
    adjudicateRound({
      signalAt,
      taps: [
        { side: 1, ts: signalAt + 320 },
        { side: 0, ts: signalAt + 400 },
      ],
      earlyBeforeSignal: [false, false],
    }).winner === 1
);

record(
  'Frühstart gibt Punkt an Gegner',
  (() => {
    const v = adjudicateRound({ signalAt, taps: [], earlyBeforeSignal: [true, false] });
    return v.kind === 'early' && v.winner === 1 && v.loser === 0;
  })()
);

record(
  'beide Frühstart → Wiederholung',
  adjudicateRound({ signalAt, taps: [], earlyBeforeSignal: [true, true] }).kind === 'repeat'
);

record(
  `<${DUELL_TIE_THRESHOLD_MS} ms zwischen Tipps → Wiederholung`,
  adjudicateRound({
    signalAt,
    taps: [
      { side: 0, ts: signalAt + 200 },
      { side: 1, ts: signalAt + 205 },
    ],
    earlyBeforeSignal: [false, false],
  }).kind === 'repeat'
);

record('Best of 5 braucht 3 Punkte', winsNeeded(5) === 3);
record('Best of 3 braucht 2 Punkte', winsNeeded(3) === 2);
record('Best of 7 braucht 4 Punkte', winsNeeded(7) === 4);

const seed = 0xdecafbad;
const seqA = waitSequence(seed, 5);
const seqB = waitSequence(seed, 5);
record('Seed erzeugt gleiche Pausenfolge', seqA.every((v, i) => v === seqB[i]));

const rng = mulberry32(seed);
const first = waitMsFromRng(rng);
record(
  'Wartezeit im Level-1-Fenster 1,4–3,0 s',
  first >= 1400 && first <= 3000,
  `ms=${Math.round(first)}`
);

async function shot(page, name) {
  await page.screenshot({ path: path.join(artifactDir, name), fullPage: true });
}

async function runViewport(label, viewport) {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    ...devices['iPhone SE'],
    viewport,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });

  await page.evaluate(() => {
    document.documentElement.classList.remove('no-anim');
    const api = window.__skillcheck;
    api.navigate('spielmodus');
    api.render();
  });
  await shot(page, `${label}-01-spielmodus.png`);

  await page.evaluate(() => {
    const api = window.__skillcheck;
    api.state.duellSetup = api.loadDuellSetup();
    api.navigate('duell-setup');
    api.render();
  });
  await shot(page, `${label}-02-einstellen.png`);

  await page.evaluate(() => {
    const api = window.__skillcheck;
    const setup = api.state.duellSetup;
    setup.names = ['Dominik', 'Julia'];
    setup.colors = ['turquoise', 'violet'];
    api.state.duellMatch = api.createDuellMatch(setup, 42);
    api.navigate('duell-spiel');
    api.render();
    const m = api.state.duellMatch;
    m.phase = 'wait';
    m._goStarted = true;
    api.render();
  });
  await shot(page, `${label}-03-duell-warte.png`);

  await browser.close();
  record(`${label} Screenshots geschrieben`, true);
}

import fs from 'fs';
fs.mkdirSync(artifactDir, { recursive: true });

await runViewport('iphone8', { width: 375, height: 667 });
await runViewport('pixel', { width: 393, height: 851 });

preview.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);