import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { geoContains } from 'd3-geo';
import { feature } from 'topojson-client';
import { parseHTML } from 'linkedom';
import { build } from 'vite';
import {
  GAMES,
  GEO_GUESS_JOKERS,
  GEO_GUESS_LEVELS,
  GEO_GUESS_PLACES_PER_LEVEL,
  GEO_GUESS_ROUND_SEC,
  GEO_GUESS_TIMEOUT_PENALTY_KM,
  LEVEL_LIST_HINTS,
} from '../src/config/levels.js';
import { GEO_PLACES, placesForTier } from '../src/games/geoPlaces.js';
import {
  advanceRun,
  canUseJoker,
  createGeoGuessRun,
  currentPlace,
  formatKmNumber,
  geoGuessResult,
  isGeoLevelPassed,
  isRunComplete,
  pickLevelPlaces,
  scoreGuess,
  useJoker,
} from '../src/games/geoGuessGen.js';
import { haversineKm, spiralOffset } from '../src/games/geoMath.js';
import { COUNTRY_NAMES_DE } from '../src/games/geoCountryNamesDe.js';
import { createGeoGlobe, WHEEL_MAX_STEP_PX, WHEEL_ZOOM_PER_PX } from '../src/games/geoGlobe.js';
import { normalizeProgress, loadProgress, markLevelPassed } from '../src/lib/storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const world = JSON.parse(await readFile(require.resolve('world-atlas/countries-50m.json'), 'utf8'));
const countries = feature(world, world.objects.countries);

/* ——— Registrierung & Level-Konfiguration ——— */
record('Spiel heißt „Geo Guess“', GAMES.geoguess?.name === 'Geo Guess');
record('Sektion SCHÄTZEN', GAMES.geoguess.section === 'schaetzen');
record('Untertitel gesetzt', GAMES.geoguess.subtitle.length > 0);
record('7 Spiele registriert', Object.keys(GAMES).length === 7);
record(
  'Stufen-Hinweise für Geo Guess',
  ['leicht', 'mittel', 'schwer'].every((k) => LEVEL_LIST_HINTS[k].geoguess?.length > 0),
);
record('9 Level', GEO_GUESS_LEVELS.length === 9 && GEO_GUESS_LEVELS.every((c, i) => c.level === i + 1));
record(
  'km-Limit sinkt streng von Level 1 bis 9',
  GEO_GUESS_LEVELS.every((c, i) => i === 0 || c.limitKm < GEO_GUESS_LEVELS[i - 1].limitKm),
);
record('Level 1 = 3.500 km, Level 9 = 500 km', GEO_GUESS_LEVELS[0].limitKm === 3500 && GEO_GUESS_LEVELS[8].limitKm === 500);
record('5 Orte, 60 s, 2 Joker, 5.000 km Strafe', GEO_GUESS_PLACES_PER_LEVEL === 5 && GEO_GUESS_ROUND_SEC === 60 && GEO_GUESS_JOKERS === 2 && GEO_GUESS_TIMEOUT_PENALTY_KM === 5000);

/* ——— Orte-Pool ——— */
record('mind. 75 Orte', GEO_PLACES.length >= 75);
record('IDs eindeutig', new Set(GEO_PLACES.map((p) => p.id)).size === GEO_PLACES.length);
record('Namen eindeutig', new Set(GEO_PLACES.map((p) => p.name)).size === GEO_PLACES.length);
for (let lvl = 1; lvl <= 9; lvl++) {
  record(`Level ${lvl}: genug Orte (≥ 5)`, placesForTier(lvl).length >= GEO_GUESS_PLACES_PER_LEVEL);
}
for (const p of GEO_PLACES) {
  const [lon, lat] = p.coord;
  assert.ok(
    Number.isFinite(lon) && Number.isFinite(lat) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90,
    `Koordinate gültig: ${p.id}`,
  );
  assert.ok(Number.isInteger(p.tier) && p.tier >= 1 && p.tier <= 9, `Tier 1–9: ${p.id}`);
  assert.ok(p.name.trim() && p.country.trim(), `Name/Land: ${p.id}`);
  assert.ok(!/[:*]/.test(p.name + p.country), `kein Gendern/Sonderzeichen: ${p.id}`);
}
record('alle Koordinaten im gültigen Bereich', true);

{
  const deToEn = {};
  for (const [en, de] of Object.entries(COUNTRY_NAMES_DE)) deToEn[de] ??= en;
  const minVertexKm = (f, pt) => {
    let m = Infinity;
    const walk = (c) => {
      if (typeof c[0] === 'number') m = Math.min(m, haversineKm(c, pt));
      else c.forEach(walk);
    };
    walk(f.geometry.coordinates);
    return m;
  };
  const bad = [];
  for (const p of GEO_PLACES) {
    const en = p.atlas ?? deToEn[p.country];
    const f = countries.features.find((x) => x.properties.name === en);
    if (!f) {
      bad.push(`${p.id}: Land „${p.country}“ unbekannt`);
      continue;
    }
    // 50m-Auflösung: kleine Inseln/Küstenorte dürfen knapp außerhalb liegen.
    if (!geoContains(f, p.coord) && minVertexKm(f, p.coord) > 30) bad.push(`${p.id} liegt nicht in ${p.country}`);
  }
  record(`jeder Ort liegt im angegebenen Land (${bad.join('; ') || 'ok'})`, bad.length === 0);
}

for (let lvl = 1; lvl <= 9; lvl++) {
  let ok = true;
  for (let seed = 1; seed <= 40; seed++) {
    const picked = pickLevelPlaces(lvl, mulberry32(seed * 977 + lvl));
    ok &&= picked.length === 5;
    ok &&= new Set(picked.map((p) => p.id)).size === 5;
    ok &&= picked.every((p) => p.tier === lvl);
  }
  record(`Level ${lvl}: 5 eindeutige Orte aus dem eigenen Pool`, ok);
}
{
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed++) pickLevelPlaces(1, mulberry32(seed)).forEach((p) => seen.add(p.id));
  record('Zufallsauswahl nutzt den ganzen Level-Pool', seen.size === placesForTier(1).length);
}

/* ——— Wertung ——— */
const fixedPlaces = placesForTier(4).slice(0, 5);
{
  const run = createGeoGuessRun(4, { places: fixedPlaces });
  record('Run startet bei Ort 1 mit 0 km und 2 Jokern', run.index === 0 && run.totalKm === 0 && run.jokersLeft === 2);
  record('advanceRun ohne Wertung verweigert', advanceRun(run) === false && run.index === 0);

  const r1 = scoreGuess(run, fixedPlaces[0].coord);
  record('exakter Pin = 0 km', r1.km === 0 && run.totalKm === 0);
  record('doppelte Wertung desselben Orts zählt nicht doppelt', scoreGuess(run, [0, 0]) === r1 && run.rounds.length === 1);
  advanceRun(run);

  const off = [fixedPlaces[1].coord[0] + 2, fixedPlaces[1].coord[1]];
  const expected = Math.round(haversineKm(off, fixedPlaces[1].coord));
  const r2 = scoreGuess(run, off);
  record('Distanz = Haversine, gerundet', r2.km === expected && expected > 50);
  advanceRun(run);

  const r3 = scoreGuess(run, null, { timedOut: true });
  record('Zeit abgelaufen ohne Pin → 5.000 km Strafe', r3.km === 5000 && r3.penalty && r3.timedOut);
  advanceRun(run);

  const r4 = scoreGuess(run, fixedPlaces[3].coord, { timedOut: true });
  record('Zeit abgelaufen mit Pin → Pin wird gewertet', r4.km === 0 && !r4.penalty && r4.timedOut);
  record('kumulative km', run.totalKm === r1.km + r2.km + r3.km + r4.km);
  record('noch nicht komplett → nicht bestanden', !isRunComplete(run) && !isGeoLevelPassed(run));
  advanceRun(run);
  scoreGuess(run, fixedPlaces[4].coord);
  record('nach Ort 5 kein weiterer Ort', advanceRun(run) === false && isRunComplete(run));
  record('5.000 km > 2.000 km Limit → nicht bestanden', !isGeoLevelPassed(run));
  const res = geoGuessResult(run);
  record(
    'Ergebnis-Objekt',
    res.gameId === 'geoguess' && res.level === 4 && res.limitKm === 2000 && res.totalKm === run.totalKm && res.timeouts === 2 && res.passed === false,
  );
}
{
  const run = createGeoGuessRun(1, { places: placesForTier(1).slice(0, 5) });
  for (let i = 0; i < 5; i++) {
    const c = run.places[i].coord;
    scoreGuess(run, [c[0], c[1] + (i === 0 ? 1 : 0)]);
    advanceRun(run);
  }
  record('unter dem Limit → bestanden', isGeoLevelPassed(run) && geoGuessResult(run).passed);
}
{
  const run = createGeoGuessRun(9, { places: placesForTier(9).slice(0, 5) });
  for (let i = 0; i < 5; i++) {
    scoreGuess(run, run.places[i].coord);
    advanceRun(run);
  }
  run.totalKm = run.limitKm;
  record('genau auf dem Limit → bestanden', isGeoLevelPassed(run));
  run.totalKm = run.limitKm + 1;
  record('1 km drüber → nicht bestanden', !isGeoLevelPassed(run));
}

/* ——— Joker ——— */
{
  const run = createGeoGuessRun(2, { places: placesForTier(2).slice(0, 5) });
  const j1 = useJoker(run);
  record('Joker verrät Land des aktuellen Orts', j1.ok && j1.country === run.places[0].country && run.jokersLeft === 1);
  record('max. 1 Joker pro Ort', !canUseJoker(run) && useJoker(run).ok === false && run.jokersLeft === 1);
  scoreGuess(run, run.places[0].coord);
  record('Runde mit Joker markiert', run.rounds[0].joker === true);
  advanceRun(run);
  scoreGuess(run, run.places[1].coord);
  record('nach der Wertung kein Joker mehr für diesen Ort', !canUseJoker(run));
  advanceRun(run);
  record('zweiter Joker am nächsten Ort', useJoker(run).ok && run.jokersLeft === 0);
  scoreGuess(run, run.places[2].coord);
  advanceRun(run);
  record('max. 2 Joker pro Level', !canUseJoker(run) && useJoker(run).ok === false && run.jokersLeft === 0);
  record('verbrauchte Joker im Ergebnis', geoGuessResult(run).jokersUsed === 2);
}

/* ——— Formatierung & Spirale ——— */
record('km-Format mit Tausenderpunkt', formatKmNumber(1500) === '1.500' && formatKmNumber(391) === '391' && formatKmNumber(46244) === '46.244');
{
  const [x0, y0] = spiralOffset(0, 100);
  const [x1, y1] = spiralOffset(1, 100);
  const [xm, ym] = spiralOffset(0.5, 100);
  record('Spirale startet auf Radius', Math.abs(Math.hypot(x0, y0) - 100) < 1e-9);
  record('Spirale endet im Ziel', x1 === 0 && y1 === 0);
  record('Spirale schrumpft', Math.abs(Math.hypot(xm, ym) - 50) < 1e-9);
  const a0 = Math.atan2(y0, x0);
  const [xe, ye] = spiralOffset(0.999, 100);
  let sweep = (Math.atan2(ye, xe) - a0) * (180 / Math.PI);
  sweep = ((sweep % 360) + 360) % 360;
  record('Spirale dreht ~270°', Math.abs(sweep - 270) < 2);
}

/* ——— Storage-Kompatibilität ——— */
{
  const old = {
    signal: { passed: [1, 2], current: 3 },
    grundrechnen: { passed: [], current: 1 },
    rechenketten: { passed: [1], current: 2 },
    trinkgeld: { passed: [], current: 1 },
    signalwahl: { passed: [], current: 1 },
    simon: { passed: [1, 2, 3], current: 4 },
  };
  const p = normalizeProgress(old);
  record('alter Speicherstand bekommt geoguess', p.geoguess && p.geoguess.current === 1 && p.geoguess.passed.length === 0);
  record('alter Fortschritt bleibt erhalten', p.signal.current === 3 && p.simon.passed.join() === '1,2,3');
  const broken = normalizeProgress({ geoguess: { passed: 'x', current: 42 }, simon: null });
  record('kaputte Einträge werden repariert', broken.geoguess.current === 1 && Array.isArray(broken.geoguess.passed) && broken.simon.current === 1);
  record('Müll-Eingabe → Standard', normalizeProgress(null).geoguess.current === 1 && normalizeProgress([]).signal.current === 1);

  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  store.set('skillcheck-progress-v1', JSON.stringify(old));
  const loaded = loadProgress();
  record('loadProgress ergänzt geoguess abwärtskompatibel', loaded.geoguess.current === 1 && loaded.signal.current === 3);
  markLevelPassed('geoguess', 1, loaded);
  const saved = JSON.parse(store.get('skillcheck-progress-v1'));
  record('Level 1 bestanden schaltet Level 2 frei', saved.geoguess.current === 2 && saved.geoguess.passed.join() === '1');
  record('andere Spiele unverändert gespeichert', saved.simon.current === 4);
  store.set('skillcheck-progress-v1', '{kaputt');
  record('ungültiges JSON → Standard', loadProgress().geoguess.current === 1);
}

/* ——— Globus: feinerer Mausrad-Zoom & deutsche Labels ——— */
function mockCanvas(w = 320, h = 320) {
  const noop = () => {};
  const listeners = new Map();
  const ctx = new Proxy(
    { measureText: (t) => ({ width: String(t).length * 6 }), createRadialGradient: () => ({ addColorStop: noop }) },
    { get: (o, k) => (k in o ? o[k] : noop), set: () => true },
  );
  return {
    width: w,
    height: h,
    clientWidth: w,
    clientHeight: h,
    style: {},
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      listeners.set(type, (listeners.get(type) || []).filter((x) => x !== handler));
    },
    dispatch(type, event) {
      for (const handler of listeners.get(type) || []) handler(event);
    },
    setPointerCapture: noop,
    releasePointerCapture: noop,
    hasPointerCapture: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
    getContext: () => ctx,
  };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
{
  const canvas = mockCanvas();
  const globe = createGeoGlobe(canvas, world);
  globe.setView({ zoom: 2, rotate: [0, 0, 0] });
  const wheel = (deltaY, deltaMode = 0) => ({
    deltaY,
    deltaMode,
    preventDefault() {},
    stopPropagation() {},
  });
  canvas.dispatch('wheel', wheel(-233));
  await wait(450);
  const z1 = globe.getView().zoom;
  const maxStep = Math.exp(WHEEL_MAX_STEP_PX * WHEEL_ZOOM_PER_PX);
  record(`Mausrad-Step fein dosiert (×${(z1 / 2).toFixed(3)} statt ×1,35)`, z1 / 2 <= maxStep + 1e-6 && z1 / 2 < 1.1 && z1 > 2);
  canvas.dispatch('wheel', wheel(3, 1));
  await wait(450);
  record('Zeilen-Delta (Firefox) wird normalisiert und gedeckelt', globe.getView().zoom < z1 && z1 / globe.getView().zoom < 1.1);
  globe.setView({ zoom: 2 });
  for (let i = 0; i < 4; i++) canvas.dispatch('wheel', wheel(-100));
  const mid = globe.getView().zoom;
  await wait(600);
  const end = globe.getView().zoom;
  record('Zoom gleitet weich zum Ziel (nicht sprunghaft)', mid < end && Math.abs(end - 2 * maxStep ** 4) < 0.01);

  const labels = globe.countryLabelsNear([[2.2945, 48.8584]], { radiusKm: 900 });
  const texts = labels.map((l) => l.text);
  record(`deutsche Landesnamen um Paris (${texts.slice(0, 5).join(', ')})`, texts[0] === 'Frankreich' && texts.includes('Deutschland') && !texts.includes('France'));
  record('Kleinstaaten ohne Label', !texts.includes('Monaco') && !texts.includes('Liechtenstein'));
  globe.setView({ zoom: 1, rotate: [0, 0, 0] });
  record('Rückseite unsichtbar', globe.isVisible([0, 10]) && !globe.isVisible([180, 0]));
  globe.destroy();
}

/* ——— Screen-Ablauf (DOM, gemockter Globus) ——— */
{
  const { document, window } = parseHTML('<!doctype html><html class="no-anim"><body><div id="app"></div></body></html>');
  globalThis.document = document;
  globalThis.window = window;
  globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const { createGeoGuessScreen, formatTimerClock } = await import('../src/ui/geoGuessScreen.js');

  record('Timer-Format 1:00 → 0:00', formatTimerClock(60000) === '1:00' && formatTimerClock(59001) === '1:00' && formatTimerClock(9000) === '0:09' && formatTimerClock(0) === '0:00');

  const calls = { interactive: [], labels: 0, arc: [] };
  let tapHandler = null;
  const fakeGlobe = {
    setView() {},
    getView: () => ({ rotate: [0, 0, 0], zoom: 1 }),
    setUserPin() {},
    setTargetPin() {},
    setDistanceArc: (a, b, o) => calls.arc.push(o?.label ?? null),
    setLabels: () => calls.labels++,
    setLabelOpacity() {},
    setInteractive: (v) => calls.interactive.push(v),
    cancelAnimation() {},
    animateTo: async () => true,
    getSize: () => ({ width: 320, height: 320, baseScale: 150 }),
    project: () => [160, 160],
    countryLabelsNear: () => [{ lonLat: [0, 0], text: 'Frankreich' }],
    resize() {},
    destroy() {},
  };
  let finished = null;
  const app = document.getElementById('app');
  const screen = createGeoGuessScreen({
    onFinish: (r) => (finished = r),
    loadGlobe: async () => ({
      worldData: {},
      createGeoGlobe: (_canvas, _w, opts) => {
        tapHandler = opts.onTap;
        return fakeGlobe;
      },
    }),
    requestRender: () => {
      app.innerHTML = screen.renderHtml();
      screen.bind(app);
    },
  });
  screen.start(3, { places: placesForTier(3).slice(0, 5) });
  app.innerHTML = screen.renderHtml();
  const html = app.innerHTML;
  record('Header: Geo Guess + Level · Ort · km', html.includes('Geo Guess') && /Level 3 · Ort 1\/5 · .*0.* \/ 2\.500 km/.test(document.getElementById('geo-meta').textContent));
  record('Gesuchter Ort sichtbar', document.getElementById('geo-target-name').textContent === placesForTier(3)[0].name);
  record('Aktionsleiste: Joker 2 · Festlegen', document.getElementById('geo-joker').textContent.includes('Joker') && document.getElementById('geo-joker-count').textContent === '2' && document.getElementById('geo-confirm').textContent === 'Festlegen');
  record('kein „Land-Joker“-Text', !html.includes('Land-Joker'));
  record('Timer-Kapsel 1:00 SEK', document.getElementById('geo-timer-value').textContent === '1:00' && html.includes('SEK'));
  screen.bind(app);
  await wait(10);
  const s = screen.session();
  record('nach dem Laden: Rate-Phase', s.phase === 'guess' && typeof tapHandler === 'function');
  record('Festlegen inaktiv ohne Pin', document.getElementById('geo-confirm').disabled === true);
  tapHandler([10, 40]);
  record('Pin gesetzt → Festlegen aktiv', document.getElementById('geo-confirm').disabled === false);
  tapHandler([11, 41]);
  record('Pin verschiebbar', s.pin[0] === 11 && s.pin[1] === 41);
  screen._joker();
  record('Joker zeigt „Land: …“', document.getElementById('geo-joker-slot').textContent === `Land: ${placesForTier(3)[0].country}`);
  record('Joker-Zähler 1, für diesen Ort gesperrt', document.getElementById('geo-joker-count').textContent === '1' && document.getElementById('geo-joker').disabled === true);
  screen._confirm();
  await wait(20);
  record('Auflösung → Info-Block', s.phase === 'info' && document.getElementById('geo-next')?.textContent === 'Nächster Ort');
  record('Landesnamen in der Auflösung gesetzt', calls.labels >= 1);
  record('Distanzlinie mit km-Badge', calls.arc.some((l) => typeof l === 'string' && l.endsWith(' km')));
  record('Header zählt synchron hoch', document.getElementById('geo-meta-km').textContent === formatKmNumber(s.run.totalKm));
  record('Interaktion während der Auflösung gesperrt', calls.interactive.includes(false));
  screen._next();
  record('Ort 2/5, neuer Ort, Joker-Pill weg', s.run.index === 1 && s.phase === 'guess' && document.getElementById('geo-joker-slot').textContent === '');
  screen._timeout();
  await wait(20);
  record('Zeitablauf ohne Pin → 5.000 km + Hinweis', s.run.rounds[1].km === 5000 && document.getElementById('geo-info').textContent.includes('Zeit abgelaufen'));
  for (let i = 2; i < 5; i++) {
    screen._next();
    tapHandler(s.run.places[i].coord);
    screen._confirm();
    await wait(20);
  }
  record('letzter Ort: Button „Ergebnis“', document.getElementById('geo-next').textContent === 'Ergebnis');
  screen._next();
  record('Ergebnis an die App übergeben', finished && finished.gameId === 'geoguess' && finished.level === 3 && finished.totalKm === s.run.totalKm && finished.passed === false);
  screen.cleanup();
  record('cleanup räumt die Session ab', screen.session() === null);
}

/* ——— Build: Globus & 50m-Daten bleiben Lazy-Chunks ——— */
{
  const outDir = path.join(__dirname, '_geo_guess_build');
  await build({
    root: path.join(__dirname, '..'),
    base: '/Skillcheck/',
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true },
  });
  const assetDir = path.join(outDir, 'assets');
  const files = fs.readdirSync(assetDir);
  const entry = files.find((f) => /^index-.*\.js$/.test(f));
  const entryText = fs.readFileSync(path.join(assetDir, entry), 'utf8');
  record('eigener geoGlobe-Chunk', files.some((f) => /^geoGlobe-.*\.js$/.test(f)));
  record('eigener countries-50m-Chunk', files.some((f) => /^countries-50m-.*\.js$/.test(f)));
  record('Main-Entry ohne Topology-Daten', !entryText.includes('"type":"Topology"') && !entryText.includes('type:"Topology"'));
  record('Main-Entry ohne deutsche Landesnamen-Tabelle', !entryText.includes('Französische Süd- und Antarktisgebiete'));
  record('Main-Entry enthält Geo Guess', entryText.includes('Geo Guess'));
  fs.rmSync(outDir, { recursive: true, force: true });
}

console.log('geoGuess tests passed');
