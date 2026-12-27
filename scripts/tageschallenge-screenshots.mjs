import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import { mkdir } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = '/opt/cursor/artifacts/skillcheck-tageschallenge';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const page = await browser.newPage({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
  deviceScaleFactor: 2,
});

const url = 'http://127.0.0.1:4173/Skillcheck/?screenshot=1';
await mkdir(outDir, { recursive: true });
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__skillcheck?.tageschallengeHub);

await page.evaluate(() => {
  window.__skillcheck.tageschallengeHub.openTageschallenge();
});
await page.waitForTimeout(200);
await page.screenshot({ path: path.join(outDir, 'tc-start.png') });

const mockConfig = {
  dateKey: '2026-12-27',
  signal: { variant: 'signalwahl', count: 10 },
  math: {
    timeSec: 45,
    tasks: [
      { text: '12 + 8', answerStr: '20' },
      { text: '15 − 7', answerStr: '8' },
    ],
  },
  simon: { fullSequence: [0, 1, 2, 3, 4, 5, 6, 7, 8], litMs: 420, gapMs: 120 },
  geo: {
    places: [
      { name: 'Lissabon', country: 'Portugal', coord: [-9.14, 38.72] },
      { name: 'Oslo', country: 'Norwegen', coord: [10.75, 59.91] },
      { name: 'Tokio', country: 'Japan', coord: [139.69, 35.68] },
    ],
  },
};

async function shot(name, fn, cfg) {
  await page.evaluate(fn, cfg);
  await page.waitForTimeout(160);
  await page.screenshot({ path: path.join(outDir, name) });
}

await shot('tc-signal.png', (cfg) => {
  const api = window.__skillcheck;
  api.tageschallengeRun.restore({
    dateKey: cfg.dateKey,
    config: cfg,
    phase: 'play',
    stationIdx: 0,
    countdownLabel: null,
    raw: {},
    station: {
      type: 'signalwahl',
      trial: 4,
      count: 10,
      pauses: [],
      signals: [
        { kind: 'left', color: '#FF8A3D' },
        { kind: 'distract', color: '#A66BFF' },
        { kind: 'right', color: '#4F86FF' },
        { kind: 'left', color: '#FF8A3D' },
      ],
      pauseMin: 1000,
      pauseMax: 2000,
      phase: 'active',
      segments: ['ok', 'bad', 'ok', 'ok'],
      sumMs: 1100,
      hits: 3,
      misses: 1,
      ripple: true,
    },
  });
  api.navigate('tageschallenge-play');
  api.render();
}, mockConfig);

await shot('tc-math.png', (cfg) => {
  const api = window.__skillcheck;
  api.tageschallengeRun.restore({
    dateKey: cfg.dateKey,
    config: cfg,
    phase: 'play',
    stationIdx: 1,
    countdownLabel: null,
    raw: {},
    station: {
      type: 'math',
      tasks: cfg.math.tasks,
      taskIdx: 1,
      correct: 5,
      wrong: 1,
      input: '2',
      feedback: null,
      showingWrong: false,
      timerPct: 55,
      timerSec: 25,
      timeSec: 45,
      _levelEnded: false,
      _showOverlay: false,
    },
  });
  api.navigate('tageschallenge-play');
  api.render();
}, mockConfig);

await shot('tc-simon.png', (cfg) => {
  const api = window.__skillcheck;
  api.tageschallengeRun.restore({
    dateKey: cfg.dateKey,
    config: cfg,
    phase: 'play',
    stationIdx: 2,
    countdownLabel: null,
    raw: {},
    station: {
      type: 'simon',
      fullSequence: cfg.simon.fullSequence,
      currentLength: 7,
      bestLength: 6,
      phase: 'input',
      inputIndex: 2,
      litMs: cfg.simon.litMs,
      gapMs: cfg.simon.gapMs,
      _timeouts: [],
      _playbackGen: 0,
    },
  });
  api.navigate('tageschallenge-play');
  api.render();
}, mockConfig);

await shot('tc-geo.png', (cfg) => {
  const api = window.__skillcheck;
  api.tageschallengeRun.restore({
    dateKey: cfg.dateKey,
    config: cfg,
    phase: 'play',
    stationIdx: 3,
    countdownLabel: null,
    raw: {},
    station: { type: 'geo' },
  });
  api.navigate('tageschallenge-play');
  api.render();
  const st = api.tageschallengeRun;
  if (st.getRun) {
    const geoMod = document.querySelector('#tc-play-body');
    if (geoMod) geoMod.innerHTML = st.renderPlay().match(/tc-play-body[^>]*>([\s\S]*)<\/div>\s*<div class="tc-countdown/)?.[1] ?? '';
  }
}, mockConfig);

await page.evaluate((cfg) => {
  window.__skillcheck.state.tageschallenge = {
    dateKey: cfg.dateKey,
    total: 742,
    scores: { signal: 198, math: 210, simon: 175, geo: 159 },
    raw: {
      signalAvgMs: 310,
      mathCorrect: 22,
      simonBestLength: 9,
      geoTotalKm: 890,
    },
    config: cfg,
    placement: { rank: 12, player_count: 84, percentile: 86 },
  };
  window.__skillcheck.navigate('tageschallenge-end');
  window.__skillcheck.render();
}, mockConfig);
await page.waitForTimeout(120);
await page.screenshot({ path: path.join(outDir, 'tc-end.png') });

await browser.close();
preview.kill();
console.log('tageschallenge screenshots saved to', outDir);