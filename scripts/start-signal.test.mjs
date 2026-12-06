import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { START_SIGNAL_TOTAL_MS } from '../src/lib/startSignal.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4173/Skillcheck/';

const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch();
const results = [];

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

record(
  'START_SIGNAL_TOTAL_MS ist 800 ms',
  START_SIGNAL_TOTAL_MS === 800,
  `got ${START_SIGNAL_TOTAL_MS}`
);

async function assertGoOverlay(page, label) {
  const vp = page.viewportSize();
  await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    document.documentElement.classList.remove('no-anim');
    const api = window.__skillcheck;
    api.state.route = 'rechenketten';
    api.state.game = {
      type: 'rechenketten',
      level: 1,
      cfg: { tasks: 4, minCorrect: 3, chainLen: 3 },
      correct: 0,
      wrong: 0,
      segments: [],
      taskIndex: 0,
      input: '',
      feedback: null,
      showingWrong: false,
      chain: [{ op: '+', n: 2 }],
      chainResult: 2,
      currentStep: 0,
    };
    api.state.startSignalActive = true;
    api.state.startSignalDone = false;
    api.render();
  });
  await page.waitForTimeout(380);
  const overlay = await page.locator('.start-signal').boundingBox();
  const go = await page.locator('.start-signal__go').boundingBox();
  if (!overlay || !go) {
    record(`${label}: Overlay/GO sichtbar`, false, 'boundingBox null');
    return;
  }
  const wOk = Math.abs(overlay.width - vp.width) <= 2;
  const hOk = Math.abs(overlay.height - vp.height) <= 2;
  const xOk = Math.abs(overlay.x) <= 2;
  const yOk = Math.abs(overlay.y) <= 2;
  record(
    `${label}: Overlay volle Viewport-Breite`,
    wOk,
    `overlay=${overlay.width.toFixed(1)} vp=${vp.width}`
  );
  record(
    `${label}: Overlay volle Viewport-Höhe`,
    hOk,
    `overlay=${overlay.height.toFixed(1)} vp=${vp.height}`
  );
  record(
    `${label}: Overlay Ursprung (0,0)`,
    xOk && yOk,
    `x=${overlay.x.toFixed(1)} y=${overlay.y.toFixed(1)}`
  );
  const goInView =
    go.width >= 80 &&
    go.height >= 40 &&
    go.x + go.width <= vp.width + 2 &&
    go.x >= -2;
  record(
    `${label}: GO nicht beschnitten`,
    goInView,
    `go=${Math.round(go.width)}×${Math.round(go.height)} @${Math.round(go.x)},${Math.round(go.y)}`
  );
}

const iphoneCtx = await browser.newContext({
  ...devices['iPhone SE'],
  viewport: { width: 375, height: 667 },
});
await assertGoOverlay(await iphoneCtx.newPage(), 'iPhone 8');

const pixelCtx = await browser.newContext({
  ...devices['Pixel 5'],
  viewport: { width: 412, height: 915 },
});
await assertGoOverlay(await pixelCtx.newPage(), 'Pixel');

const failed = results.filter((r) => !r.ok);
console.log('\nSummary:', `${results.length - failed.length}/${results.length} passed`);
await browser.close();
preview.kill();
process.exit(failed.length ? 1 : 0);