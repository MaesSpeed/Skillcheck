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
  'beide Frühstart gleiche Zeit → Wiederholung',
  adjudicateRound({
    signalAt,
    taps: [],
    earlyBeforeSignal: [true, true],
    earlyTimestamps: [100, 100],
  }).kind === 'repeat'
);

record(
  'beide Frühstart 1 ms Unterschied → schnellerer gewinnt',
  (() => {
    const v = adjudicateRound({
      signalAt,
      taps: [],
      earlyBeforeSignal: [true, true],
      earlyTimestamps: [100, 101],
    });
    return v.kind === 'early' && v.winner === 1 && v.loser === 0;
  })()
);

record(
  '1 ms zwischen Tipps → schnellerer gewinnt',
  adjudicateRound({
    signalAt,
    taps: [
      { side: 0, ts: signalAt + 254 },
      { side: 1, ts: signalAt + 256 },
    ],
    earlyBeforeSignal: [false, false],
  }).kind === 'win' && adjudicateRound({
    signalAt,
    taps: [
      { side: 0, ts: signalAt + 254 },
      { side: 1, ts: signalAt + 256 },
    ],
    earlyBeforeSignal: [false, false],
  }).winner === 0
);

record(
  'exakt gleiche Tipps → Wiederholung',
  adjudicateRound({
    signalAt,
    taps: [
      { side: 0, ts: signalAt + 254 },
      { side: 1, ts: signalAt + 254 },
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

async function runDuellBrowserRules() {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    ...devices['iPhone SE'],
    viewport: { width: 375, height: 667 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.documentElement.classList.remove('no-anim'));

  const winAfterSignal = await page.evaluate(async () => {
    const api = window.__skillcheck;
    const m = api.createDuellMatch(api.loadDuellSetup(), 11);
    m.phase = 'active';
    m.circle = 'active';
    m._goStarted = true;
    m.signalAt = performance.now();
    api.state.duellMatch = m;
    api.navigate('duell-spiel');
    api.render();
    const half = document.querySelector('[data-duell-half="1"]');
    half.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 500, pointerId: 1 })
    );
    await new Promise((r) => setTimeout(r, 20));
    return {
      kind: m.lastResult?.kind,
      winner: m.lastResult?.winner,
      repeat: (m.mid[0] + m.mid[1]).includes('Wiederholung'),
    };
  });
  record(
    'Browser: Tipp nach Signal gewinnt Runde',
    winAfterSignal.kind === 'win' && winAfterSignal.winner === 1 && !winAfterSignal.repeat,
    JSON.stringify(winAfterSignal)
  );

  const tieRepeat = await page.evaluate(async () => {
    const api = window.__skillcheck;
    const m = api.createDuellMatch(api.loadDuellSetup(), 12);
    m.phase = 'active';
    m._goStarted = true;
    const base = performance.now();
    m.signalAt = base - 30;
    const realNow = performance.now.bind(performance);
    performance.now = () => base;
    api.onDuellPointerDown(m, 0, {}, () => {}, () => {});
    api.onDuellPointerDown(m, 1, {}, () => {}, () => {});
    performance.now = realNow;
    await new Promise((r) => setTimeout(r, 5));
    return m.lastResult?.kind === 'repeat' || (m.mid[0] + m.mid[1]).includes('Wiederholung');
  });
  record('Browser: zwei Tipps gleiche Zeit → Wiederholung', tieRepeat === true);

  const earlyImmediate = await page.evaluate(async () => {
    const api = window.__skillcheck;
    const m = api.createDuellMatch(api.loadDuellSetup(), 13);
    m.phase = 'wait';
    m._goStarted = true;
    m._timeouts.push(setTimeout(() => {}, 120000));
    api.onDuellPointerDown(m, 0, {}, () => {}, () => {});
    await new Promise((r) => setTimeout(r, 15));
    return m.phase === 'round-end' && m.lastResult?.kind === 'early' && m.lastResult?.winner === 1;
  });
  record('Browser: einzelner Frühstart sofort (nicht erst bei Signal)', earlyImmediate === true);

  const noAnimAfterColor = await page.evaluate(async () => {
    const api = window.__skillcheck;
    api.state.duellSetup = api.loadDuellSetup();
    api.navigate('duell-setup');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    document.querySelector('[data-duell-color="violet"][data-duell-player="0"]')?.click();
    const screen = document.querySelector('[data-screen="duell-setup"]');
    if (!screen) return { ok: false, reason: 'no screen' };
    const style = getComputedStyle(screen);
    const animName = style.animationName;
    const opacity = Number.parseFloat(style.opacity);
    const running = screen.getAnimations().length;
    const ok =
      screen.classList.contains('duell-setup-screen--still') &&
      !screen.classList.contains('slide-in') &&
      (animName === 'none' || animName === '') &&
      running === 0 &&
      opacity >= 0.99;
    return { ok, animName, opacity, running };
  });
  record(
    'Browser: nach Farbtipp keine laufende Animation',
    noAnimAfterColor.ok === true,
    typeof noAnimAfterColor === 'object' && !noAnimAfterColor.ok
      ? JSON.stringify(noAnimAfterColor)
      : ''
  );

  const colorsVisible = await page.evaluate(() => {
    const api = window.__skillcheck;
    api.state.duellSetup = api.loadDuellSetup();
    api.navigate('duell-setup');
    api.render();
    const dots = [...document.querySelectorAll('.duell-setup-screen .cdot-row .cdot')];
    return (
      dots.length === 10 &&
      dots.every((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 18 && r.right <= 375.5 && r.left >= -0.5;
      })
    );
  });
  record('Browser: alle 5 Farbpunkte je Spieler auf 375 px sichtbar', colorsVisible);

  await browser.close();
}

await runDuellBrowserRules();

preview.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);