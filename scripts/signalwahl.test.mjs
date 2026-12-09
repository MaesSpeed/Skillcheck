import { chromium, devices } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { SIGNALWAHL_LEVELS } from '../src/config/levels.js';
import { pickNextSignal, noteSignal, validateGeneratorStats, KIND_DISTRACT } from '../src/games/signalwahlGen.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:4175/Skillcheck/';
const preview = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4175'], {
  cwd: root,
  stdio: 'ignore',
});

await new Promise((r) => setTimeout(r, 2500));

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

for (const cfg of SIGNALWAHL_LEVELS.slice(0, 3)) {
  const stats = validateGeneratorStats(4000, cfg.distractShare, 0.07);
  record(
    `Generator L${cfg.level} Anteil/Seiten/Serie`,
    stats.okShare && stats.okSides && stats.okRun,
    `d=${stats.distractRatio.toFixed(3)} maxRun=${stats.maxRun}`
  );
}

let runLeft = 0;
const state = { lastTargets: [] };
for (let i = 0; i < 500; i += 1) {
  const sig = pickNextSignal(0, state);
  noteSignal(state, sig);
  if (sig.kind === 'left') runLeft += 1;
  else if (sig.kind === 'right') runLeft = 0;
  else runLeft = 0;
  if (runLeft >= 4) {
    record('Generator keine 4er-Serie links', false, `i=${i}`);
    break;
  }
}
if (runLeft < 4) record('Generator keine 4er-Serie links', true);

async function runViewport(name, viewport) {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    ...devices['iPhone SE'],
    viewport,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  async function touchEl(locator, holdMs = 40) {
    const box = await locator.boundingBox();
    if (!box) throw new Error('missing box');
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await page.waitForTimeout(holdMs);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  await page.goto(`${base}?screenshot=1`, { waitUntil: 'networkidle' });

  // Auswahl: kein Bald-Platzhalter
  await page.locator('[data-testid="card-allgemein"]').click();
  await page.waitForTimeout(120);
  const row = page.locator('[data-testid="row-signalwahl"]');
  const rowCount = await row.count();
  const bald = await page.locator('.game-row.locked', { hasText: 'Signalwahl' }).count();
  record(`${name}: Auswahl spielbar`, rowCount === 1 && bald === 0);

  // Startsignal A1 vor erster Runde
  await row.click();
  await page.waitForTimeout(80);
  const overlay = await page.locator('.start-signal').count();
  record(`${name}: Startsignal sichtbar`, overlay === 1);

  async function setupActive(overrides = {}) {
    await page.evaluate(
      ({ o }) => {
        const api = window.__skillcheck;
        api.startGame('signalwahl', 1);
        api.state.startSignalActive = false;
        api.state.startSignalDone = true;
        api.state._startSignalScheduled = false;
        const g = api.state.game;
        Object.assign(g, {
          phase: 'active',
          times: [],
          falseStarts: 0,
          segments: [],
          lastMs: null,
          showPenaltyPill: false,
          ripple: false,
          timerPct: 50,
          timerSec: 15,
          windowEndsAt: performance.now() + 60000,
          overtimeUntil: 0,
          currentSignal: { kind: 'left', color: '#FF8A3D' },
          genState: { lastTargets: [] },
          fieldLit: null,
          fieldBad: null,
          feedbackKind: '',
          hintVisible: true,
          hintFade: false,
          inputLocked: false,
          _windowStarted: true,
          _activatedAt: performance.now(),
          cfg: {
            windowSec: 30,
            pauseMin: 800,
            pauseMax: 900,
            reactionMs: 1500,
            distractMs: 750,
            distractShare: 0.15,
            minHits: 5,
            maxAvgMs: 750,
            penaltyMs: 700,
            feedbackHitMs: 600,
            feedbackErrMs: 750,
          },
          ...o,
        });
        if (g._timeout) clearTimeout(g._timeout);
        if (g._signalTimeout) clearTimeout(g._signalTimeout);
        if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
        if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
        api.render();
      },
      { o: overrides }
    );
  }

  await setupActive();
  const hintVisible = await page.locator('[data-testid="sw-hint"]').isVisible();
  record(`${name}: Starthinweis sichtbar`, hintVisible);

  // Orange → links Treffer
  await setupActive({ currentSignal: { kind: 'left', color: '#FF8A3D' }, _activatedAt: performance.now() - 120 });
  await touchEl(page.locator('[data-testid="sw-left"]'));
  await page.waitForTimeout(80);
  const hitLeft = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { hits: g.times.length, seg: g.segments, phase: g.phase, pill: g.showPenaltyPill };
  });
  record(
    `${name}: Orange links Treffer`,
    hitLeft.hits === 1 && hitLeft.seg.includes('ok') && hitLeft.phase === 'hit',
    JSON.stringify(hitLeft)
  );

  await setupActive({ currentSignal: { kind: 'left', color: '#FF8A3D' }, _activatedAt: performance.now() - 100 });
  const orbBefore = await page.evaluate(() => {
    const el = document.getElementById('signalwahl-orb');
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  await touchEl(page.locator('[data-testid="sw-left"]'));
  await page.waitForTimeout(60);
  const orbHit = await page.evaluate(() => {
    const el = document.getElementById('signalwahl-orb');
    const r = el.getBoundingClientRect();
    return {
      w: r.width,
      h: r.height,
      ripple: el.classList.contains('ripple'),
      swRipple: el.classList.contains('signalwahl-orb--ripple'),
    };
  });
  record(
    `${name}: Treffer-Orb keine globale ripple`,
    !orbHit.ripple &&
      orbHit.swRipple &&
      Math.abs(orbHit.w - orbBefore.w) < 2 &&
      Math.abs(orbHit.h - orbBefore.h) < 2,
    JSON.stringify({ before: orbBefore, hit: orbHit })
  );

  // Orange → rechts falsch
  await setupActive({ currentSignal: { kind: 'left', color: '#FF8A3D' } });
  await touchEl(page.locator('[data-testid="sw-right"]'));
  await page.waitForTimeout(80);
  const wrongOrange = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { falsch: g.falseStarts, seg: g.segments, pill: g.showPenaltyPill };
  });
  record(
    `${name}: Orange rechts falsch`,
    wrongOrange.falsch === 1 && wrongOrange.seg.includes('bad') && wrongOrange.pill,
    JSON.stringify(wrongOrange)
  );

  await setupActive({ currentSignal: { kind: 'left', color: '#FF8A3D' } });
  await touchEl(page.locator('[data-testid="sw-right"]'));
  await page.waitForTimeout(820);
  const pillAfterErr = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    const domPenalty = document.querySelector('.signal-pill--penalty') !== null;
    return { showPenaltyPill: g.showPenaltyPill, domPenalty };
  });
  record(
    `${name}: Strafzeit-Pille bleibt rot`,
    pillAfterErr.showPenaltyPill && pillAfterErr.domPenalty,
    JSON.stringify(pillAfterErr)
  );

  // Blau → rechts Treffer
  await setupActive({ currentSignal: { kind: 'right', color: '#4F86FF' }, _activatedAt: performance.now() - 90 });
  await touchEl(page.locator('[data-testid="sw-right"]'));
  await page.waitForTimeout(80);
  const hitRight = await page.evaluate(() => window.__skillcheck.state.game.times.length);
  record(`${name}: Blau rechts Treffer`, hitRight === 1, `times=${hitRight}`);

  // Ablenkung ohne Tipp
  await setupActive({ currentSignal: { kind: 'distract', color: '#A66BFF' } });
  await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    if (g._signalTimeout) clearTimeout(g._signalTimeout);
    g._signalTimeout = setTimeout(() => {
      if (g.phase !== 'active') return;
      g.currentSignal = null;
      window.__skillcheck.queueSignalwahlPause();
    }, 15);
  });
  await page.waitForTimeout(80);
  const distractSkip = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { hits: g.times.length, falsch: g.falseStarts, segLen: g.segments.length };
  });
  record(
    `${name}: Ablenkung ignorieren`,
    distractSkip.hits === 0 && distractSkip.falsch === 0 && distractSkip.segLen === 0,
    JSON.stringify(distractSkip)
  );

  // Ablenkung mit Tipp
  await setupActive({ currentSignal: { kind: 'distract', color: '#FF7EB9' } });
  await touchEl(page.locator('[data-testid="sw-left"]'));
  await page.waitForTimeout(80);
  const distractTap = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { falsch: g.falseStarts, seg: g.segments };
  });
  record(
    `${name}: Ablenkung Tipp falsch`,
    distractTap.falsch === 1 && distractTap.seg.includes('bad'),
    JSON.stringify(distractTap)
  );

  // Pause → Zu früh
  await setupActive({ phase: 'wait', currentSignal: null });
  await touchEl(page.locator('[data-testid="sw-left"]'));
  await page.waitForTimeout(80);
  const early = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { falsch: g.falseStarts, kind: g.feedbackKind, seg: g.segments };
  });
  const zuFruehText = await page.locator('.sw-err-label').textContent().catch(() => '');
  record(
    `${name}: Pause Zu früh`,
    early.falsch === 1 && early.kind === 'early' && early.seg.includes('bad') && zuFruehText === 'Zu früh',
    JSON.stringify({ ...early, label: zuFruehText })
  );

  await setupActive({ phase: 'active', currentSignal: { kind: 'left', color: '#FF8A3D' } });
  await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    g.falseStarts = 0;
    g.segments = [];
    g.showPenaltyPill = false;
    window.__skillcheck.handleSignalwahlSlow();
  });
  await page.waitForTimeout(80);
  const slow = await page.evaluate(() => {
    const g = window.__skillcheck.state.game;
    return { kind: g.feedbackKind, falsch: g.falseStarts, seg: g.segments };
  });
  record(
    `${name}: zu langsam`,
    slow.kind === 'slow' && slow.falsch === 1 && slow.seg.includes('bad'),
    JSON.stringify(slow)
  );

  // Ø-Formel
  const avg = await page.evaluate(() => {
    const g = {
      times: [400, 500],
      falseStarts: 1,
      cfg: { penaltyMs: 700 },
    };
    return window.__skillcheck.signalwahlAvgScored(g);
  });
  record(`${name}: gewerteter Schnitt`, avg === 533, `avg=${avg}`);

  // Layout: keine Überlappung
  await setupActive({ hintVisible: true });
  const layout = await page.evaluate(() => {
    const orb = document.getElementById('signalwahl-orb');
    const fields = document.querySelector('.signalwahl-fields');
    const timer = document.querySelector('.timer-bar');
    const hint = document.querySelector('[data-testid="sw-hint"]');
    function box(el) {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    }
    const ob = box(orb);
    const fb = box(fields);
    const tb = box(timer);
    const hb = hint ? box(hint) : null;
    const overlap = (a, b) => a && b && !(a.bottom < b.top || a.top > b.bottom);
    const clip = ob && fb && ob.bottom > fb.top - 4;
    const timerOk = fb && tb && fb.bottom <= tb.top + 2;
    const hintOk = !hb || !overlap(hb, fb);
    return { clip, timerOk, hintOk, vh: window.innerHeight };
  });
  record(
    `${name}: Layout Orb/Felder/Timer`,
    !layout.clip && layout.timerOk && layout.hintOk,
    JSON.stringify(layout)
  );

  // Ende + Speicher
  await page.evaluate(() => {
    const api = window.__skillcheck;
    const g = api.state.game;
    g.times = [400, 400, 400, 400, 400];
    g.falseStarts = 0;
    api.finishSignalwahl();
  });
  await page.waitForTimeout(120);
  const end = await page.evaluate(() => ({
    route: window.__skillcheck.state.route,
    passed: window.__skillcheck.state.result?.passed,
    hasNote: !!document.querySelector('.storage-note'),
    gespeichert: document.body.innerText.includes('gespeichert'),
  }));
  record(
    `${name}: Ergebnis ohne Speicherhinweis`,
    end.route === 'ergebnis' && end.passed === true && !end.hasNote && !end.gespeichert,
    JSON.stringify(end)
  );

  // localStorage Key
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem('skillcheck-progress-v1');
    const data = JSON.parse(raw);
    return data.signalwahl?.current === 2;
  });
  record(`${name}: Fortschritt signalwahl`, stored, `current=${stored}`);

  await browser.close();
}

await runViewport('SE', { width: 375, height: 667 });
await runViewport('844', { width: 390, height: 844 });

preview.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} tests, ${failed.length} failed`);
if (failed.length) process.exit(1);