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
  GEO_SEEN_STORAGE_KEY,
  isGeoLevelPassed,
  isRunComplete,
  loadSeenPlaces,
  pickLevelPlaces,
  pickWithHistory,
  scoreGuess,
  useJoker,
} from '../src/games/geoGuessGen.js';
import { haversineKm, spiralOffset } from '../src/games/geoMath.js';
import { COUNTRY_NAMES_DE } from '../src/games/geoCountryNamesDe.js';
import {
  countryCoreFocus,
  createGeoGlobe,
  pinScaleForZoom,
  strokeScaleForZoom,
  WHEEL_MAX_STEP_PX,
  WHEEL_ZOOM_PER_PX,
  ZOOM_MAX,
} from '../src/games/geoGlobe.js';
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
record(`genau 432 Orte (${GEO_PLACES.length})`, GEO_PLACES.length === 432);
record('IDs eindeutig', new Set(GEO_PLACES.map((p) => p.id)).size === GEO_PLACES.length);
record('Namen eindeutig', new Set(GEO_PLACES.map((p) => p.name)).size === GEO_PLACES.length);
for (let lvl = 1; lvl <= 9; lvl++) {
  record(`Level ${lvl}: genau 48 Orte (${placesForTier(lvl).length})`, placesForTier(lvl).length === 48);
}
{
  const leicht = new Set([1, 2, 3].flatMap((t) => placesForTier(t).map((p) => p.name)));
  const musts = [
    'Eiffelturm',
    'Pyramiden von Gizeh',
    'Christusstatue in Rio',
    'Mount Everest',
    'Empire State Building',
    'Berliner Mauer',
    'Freiheitsstatue',
    'Big Ben',
    'Kolosseum',
    'Taj Mahal',
    'Opernhaus Sydney',
    'Niagarafälle',
    'Rom',
    'Paris',
    'Berlin',
    'London',
    'New York',
  ];
  const missing = musts.filter((n) => !leicht.has(n));
  record(`Leicht (Level 1–3) enthält die Weltwahrzeichen und Weltstädte (${missing.join(', ') || 'ok'})`, missing.length === 0);
  const level1 = new Set(placesForTier(1).map((p) => p.name));
  record('die bekanntesten davon sind in Level 1', musts.every((n) => level1.has(n)));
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
  const minVertexKm = (f, pt) => {
    let m = Infinity;
    const walk = (c) => {
      if (typeof c[0] === 'number') m = Math.min(m, haversineKm(c, pt));
      else c.forEach(walk);
    };
    walk(f.geometry.coordinates);
    return m;
  };
  const badIso = [];
  const badName = [];
  const badPos = [];
  for (const p of GEO_PLACES) {
    const fs = countries.features.filter((x) => x.id != null && x.id === p.countryIso);
    if (!/^\d{3}$/.test(p.countryIso ?? '') || !fs.length) {
      badIso.push(`${p.id}: ${p.countryIso}`);
      continue;
    }
    const en = fs[0].properties.name;
    if (!(en in COUNTRY_NAMES_DE) || COUNTRY_NAMES_DE[en] !== p.country) badName.push(`${p.id}: ${p.country} ≠ ${COUNTRY_NAMES_DE[en]}`);
    // 50m-Auflösung: kleine Inseln/Küstenorte dürfen knapp außerhalb liegen.
    if (!fs.some((f) => geoContains(f, p.coord)) && Math.min(...fs.map((f) => minVertexKm(f, p.coord))) > 30) {
      badPos.push(`${p.id} liegt nicht in ${p.country}`);
    }
  }
  record(`jeder countryIso existiert in countries-50m (${badIso.join('; ') || 'ok'})`, badIso.length === 0);
  record(`jeder countryIso hat einen deutschen Namen in geoCountryNamesDe (${badName.join('; ') || 'ok'})`, badName.length === 0);
  record(`jeder Ort liegt im angegebenen Land (${badPos.join('; ') || 'ok'})`, badPos.length === 0);
}

for (let lvl = 1; lvl <= 9; lvl++) {
  let ok = true;
  for (let seed = 1; seed <= 40; seed++) {
    const picked = pickLevelPlaces(lvl, mulberry32(seed * 977 + lvl), 5, { storage: null });
    ok &&= picked.length === 5;
    ok &&= new Set(picked.map((p) => p.id)).size === 5;
    ok &&= picked.every((p) => p.tier === lvl);
  }
  record(`Level ${lvl}: 5 eindeutige Orte aus dem eigenen Pool`, ok);
}
{
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed++) pickLevelPlaces(1, mulberry32(seed), 5, { storage: null }).forEach((p) => seen.add(p.id));
  record('Zufallsauswahl nutzt den ganzen Level-Pool', seen.size === placesForTier(1).length);
}

/* ——— Anti-Repeat über localStorage ——— */
function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
for (let lvl = 1; lvl <= 9; lvl++) {
  const storage = memoryStorage();
  const pool = placesForTier(lvl);
  const fullRounds = Math.floor(pool.length / 5);
  const rng = mulberry32(4242 + lvl);
  const rounds = [];
  for (let r = 0; r < fullRounds * 3 + 2; r++) {
    rounds.push(createGeoGuessRun(lvl, { rng, storage }).places.map((p) => p.id));
  }
  const firstCycle = rounds.slice(0, fullRounds).flat();
  record(`Level ${lvl}: erste ${fullRounds} Runden ohne jede Wiederholung`, new Set(firstCycle).size === firstCycle.length);
  const consecutiveOk = rounds.every((ids, i) => i === 0 || ids.every((id) => !rounds[i - 1].includes(id)));
  record(`Level ${lvl}: nie ein Ort aus der direkt vorigen Runde`, consecutiveOk);
  const unseenFirst = rounds[fullRounds];
  const leftovers = pool.map((p) => p.id).filter((id) => !firstCycle.includes(id));
  record(
    `Level ${lvl}: Zyklus-Wechsel nimmt zuerst die ${leftovers.length} noch ungespielten Orte`,
    leftovers.every((id) => unseenFirst.includes(id)) && unseenFirst.length === 5 && new Set(unseenFirst).size === 5,
  );
  record(`Level ${lvl}: jede Runde 5 eindeutige Orte`, rounds.every((ids) => ids.length === 5 && new Set(ids).size === 5));
  const saved = JSON.parse(storage.map.get(GEO_SEEN_STORAGE_KEY));
  record(`Level ${lvl}: Verlauf unter ${GEO_SEEN_STORAGE_KEY} gespeichert`, Array.isArray(saved[lvl]?.seen) && saved[lvl].last.length === 5);
}
{
  const storage = memoryStorage();
  createGeoGuessRun(2, { rng: mulberry32(1), storage });
  createGeoGuessRun(5, { rng: mulberry32(2), storage });
  const saved = loadSeenPlaces(storage);
  record('Verlauf getrennt pro Level', saved[2].seen.length === 5 && saved[5].seen.length === 5 && !saved[3]);
  storage.setItem(GEO_SEEN_STORAGE_KEY, '{kaputt');
  record('kaputter Verlauf → leer, Ziehen funktioniert weiter', Object.keys(loadSeenPlaces(storage)).length === 0 && createGeoGuessRun(2, { storage }).places.length === 5);
  storage.setItem(GEO_SEEN_STORAGE_KEY, JSON.stringify({ 2: { seen: ['gibt-es-nicht', 'kairo'], last: ['kairo'] } }));
  const next = createGeoGuessRun(2, { rng: mulberry32(3), storage }).places.map((p) => p.id);
  record('veraltete IDs im Verlauf werden ignoriert, gespielte gemieden', placesForTier(2).some((p) => p.id === 'kairo') && !next.includes('kairo'));
  const pool = placesForTier(4);
  const almost = pickWithHistory(pool, { seen: pool.slice(0, pool.length - 2).map((p) => p.id), last: pool.slice(25, 30).map((p) => p.id) }, mulberry32(9));
  record(
    'weniger als 5 ungespielt → Rest ergänzt, vorige Runde gemieden, Zyklus zurückgesetzt',
    pool.slice(-2).every((p) => almost.places.includes(p)) &&
      almost.places.every((p) => !pool.slice(25, 30).includes(p)) &&
      almost.history.seen.length === 5,
  );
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
  record('Joker liefert countryIso für die Hervorhebung', j1.countryIso === run.places[0].countryIso);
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
  const texts = [];
  const ctx = new Proxy(
    {
      measureText: (t) => ({ width: String(t).length * 6 }),
      createRadialGradient: () => ({ addColorStop: noop }),
      fillText: (t, x, y) => texts.push({ text: t, x, y }),
    },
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
    texts,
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

/* ——— Globus: Vollbild-Layout, Zoom bis 18×, Strichstärken ——— */
{
  const canvas = mockCanvas(320, 600);
  const globe = createGeoGlobe(canvas, world, { radiusFactor: 1 });
  globe.setLayout({ top: 140, bottom: 120 });
  const size = globe.getSize();
  record('Layout: Kugelmitte im freien Bereich zwischen Header und Bottom-Leiste', size.center[1] === 140 + (600 - 260) / 2 && size.baseScale === 160);
  globe.setView({ zoom: 1, rotate: [0, 0, 0], shiftY: -30 });
  const p = globe.project([0, 0]);
  record('shiftY verschiebt die Kugelmitte', Math.abs(p[1] - (size.center[1] - 30)) < 1e-6 && globe.getView().shiftY === -30);
  globe.setView({ shiftY: 0 });
  globe.setLayout({ top: 400, bottom: 400 });
  record('Layout: Overlays größer als der Screen → Kugel behält Mindestfläche', globe.getSize().baseScale >= 60);
  globe.setLayout({ top: 0, bottom: 0 });

  globe.setView({ zoom: 99 });
  record('Maximal-Zoom 18×', ZOOM_MAX === 18 && globe.getView().zoom === 18);
  record('Strichstärke bei 1× unverändert', strokeScaleForZoom(1) === 1);
  record('Strichstärke bei 12–18× gedämpft (fein)', strokeScaleForZoom(12) < 1 && strokeScaleForZoom(18) < strokeScaleForZoom(12) && strokeScaleForZoom(18) > 0.6);
  record('Strichstärke nie klobig (≤ 1,2)', [1, 2, 3, 4, 6, 9, 12, 18].every((z) => strokeScaleForZoom(z) <= 1.2 + 1e-9));
  record('Pins bei hohem Zoom etwas kleiner', pinScaleForZoom(1) === 1 && pinScaleForZoom(18) < 1 && pinScaleForZoom(18) >= 0.8);

  // Drag: gleicher Fingerweg dreht bei hohem Zoom proportional weniger.
  const pe = (x, y) => ({ pointerId: 1, pointerType: 'touch', button: 0, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} });
  const dragBy = (zoom) => {
    globe.setView({ zoom, rotate: [0, 0, 0] });
    canvas.dispatch('pointerdown', pe(160, 300));
    canvas.dispatch('pointermove', pe(260, 300));
    canvas.dispatch('pointerup', pe(260, 300));
    return globe.getView().rotate[0];
  };
  const d1 = dragBy(1);
  const d18 = dragBy(18);
  record(`Drag-Empfindlichkeit proportional zum Zoom (${d1.toFixed(2)}° vs ${d18.toFixed(3)}°)`, Math.abs(d1 / d18 - 18) < 0.01);
  globe.destroy();
}

/* ——— Globus: Joker-Hervorhebung & Fokus aufs Kernland ——— */
{
  const byIso = (iso) => countries.features.filter((f) => f.id === iso);
  const contains = (iso, pt) => byIso(iso).some((f) => geoContains(f, pt));
  const fr = countryCoreFocus(byIso('250'));
  record(`Frankreich: Fokus im Mutterland (${fr.center.map((v) => v.toFixed(1))})`, contains('250', fr.center) && fr.center[0] > -5 && fr.center[0] < 8 && fr.center[1] > 42);
  const us = countryCoreFocus(byIso('840'));
  record(`USA: Fokus in den Kernstaaten, nicht zwischen Alaska/Hawaii (${us.center.map((v) => v.toFixed(1))})`, contains('840', us.center) && us.center[0] > -110 && us.center[0] < -80 && us.center[1] < 45);
  const no = countryCoreFocus(byIso('578'));
  record('Norwegen: Fokus auf dem Festland (nicht Spitzbergen)', contains('578', no.center) && no.center[1] < 70);
  const nearKm = (iso, pt) => {
    let m = Infinity;
    const walk = (c) => (typeof c[0] === 'number' ? (m = Math.min(m, haversineKm(c, pt))) : c.forEach(walk));
    byIso(iso).forEach((f) => walk(f.geometry.coordinates));
    return m;
  };
  for (const iso of ['643', '076', '036', '392', '360', '152', '124', '010']) {
    const c = countryCoreFocus(byIso(iso));
    record(`Fokus ${iso} liegt auf bzw. direkt am Land`, contains(iso, c.center) || nearKm(iso, c.center) < 400);
  }

  const canvas = mockCanvas(375, 667);
  const globe = createGeoGlobe(canvas, world, { radiusFactor: 0.96 });
  globe.setLayout({ top: 150, bottom: 120 });
  globe.setHighlightCountry('250', { instant: true });
  record('Hervorhebung aktiv', globe.getHighlightCountry() === '250');
  const frView = globe.countryFocusView('250');
  const ruView = globe.countryFocusView('643');
  const vaView = globe.countryFocusView('336');
  record(`Fokus-Zoom passt zur Landesgröße (RU ${ruView.zoom.toFixed(2)} < FR ${frView.zoom.toFixed(2)} ≤ VA ${vaView.zoom.toFixed(2)})`, ruView.zoom < frView.zoom && frView.zoom <= vaView.zoom && ruView.zoom >= 1 && vaView.zoom <= 8);
  record('Fokus dreht auf das Land, ohne Versatz', Math.abs(frView.rotate[0] - fr.center[0]) < 1e-9 && frView.shiftY === 0);
  globe.setView(frView);
  const fb = byIso('250')[0];
  const corners = [[-4.8, 48.4], [8.2, 48.9], [3, 42.5], [2.5, 51.05]];
  record('ganzes Mutterland im freien Bereich sichtbar', corners.every((c) => {
    const p = globe.project(c);
    return p && p[0] > 0 && p[0] < 375 && p[1] > 150 && p[1] < 667 - 120;
  }) && !!fb);
  globe.setHighlightCountry(null, { instant: true });
  record('Hervorhebung wird beim nächsten Ort entfernt', globe.getHighlightCountry() === null);
  globe.setHighlightCountry('999');
  record('unbekannter Code → keine Hervorhebung', globe.getHighlightCountry() === null);
  globe.destroy();
}

/* ——— Globus: Landeslabels nie am Kugelrand abgeschnitten ——— */
{
  const canvas = mockCanvas(320, 320);
  const globe = createGeoGlobe(canvas, world);
  globe.setView({ zoom: 1, rotate: [0, 0, 0] });
  globe.setLabels([
    { lonLat: [0, 0], text: 'Mitte' },
    { lonLat: [84, 0], text: 'Mexiko' },
    { lonLat: [0, -80], text: 'Unten' },
  ]);
  globe.setLabelOpacity(1);
  canvas.texts.length = 0;
  globe.render();
  const drawn = canvas.texts.map((t) => t.text);
  record(`Label am Rand wird nicht gezeichnet (${drawn.join(', ')})`, drawn.includes('Mitte') && !drawn.includes('Mexiko') && !drawn.includes('Unten'));
  const { center, baseScale } = globe.getSize();
  const r = baseScale;
  record('gezeichnete Labels liegen im sicheren Innenradius', canvas.texts.filter((t) => t.text === 'Mitte').every((t) => Math.hypot(t.x - center[0], t.y - center[1]) + (t.text.length * 6 + 6) / 2 < r * 0.92));

  globe.setLabels([{ lonLat: [0.2, 0.1], text: 'Frankreich' }]);
  globe.setTargetPin([0.2, 0.1], { alpha: 1 });
  canvas.texts.length = 0;
  globe.render();
  const pin = globe.project([0.2, 0.1]);
  const label = canvas.texts.find((t) => t.text === 'Frankreich');
  record('Landesname weicht dem Ziel-Pin aus', label && Math.abs(label.y - pin[1]) >= 15);

  globe.setTargetPin(null);
  globe.setLabels([{ lonLat: [0, 0], text: 'Mitte' }, { lonLat: [0, -30], text: 'Unter Block C' }], { bounds: { top: 0, bottom: 230 } });
  canvas.texts.length = 0;
  globe.render();
  const inArea = canvas.texts.map((t) => t.text);
  record('keine Labels unter Block C', inArea.includes('Mitte') && !inArea.includes('Unter Block C'));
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

  const calls = { interactive: [], labels: 0, arc: [], highlight: [], animate: [], views: [], layout: [] };
  let tapHandler = null;
  const fakeGlobe = {
    setView: (v) => calls.views.push(v),
    getView: () => ({ rotate: [0, 0, 0], zoom: 1, shiftY: 0 }),
    setUserPin() {},
    setTargetPin() {},
    setDistanceArc: (a, b, o) => calls.arc.push(o?.label ?? null),
    setLabels: () => calls.labels++,
    setLabelOpacity() {},
    setInteractive: (v) => calls.interactive.push(v),
    cancelAnimation() {},
    animateTo: async (v) => calls.animate.push(v),
    getSize: () => ({ width: 320, height: 640, baseScale: 150, center: [160, 320] }),
    setLayout: (l) => calls.layout.push(l),
    setHighlightCountry: (iso) => calls.highlight.push(iso),
    countryFocusView: (iso) => ({ rotate: [1, 2, 0], zoom: 4.2, shiftY: 0, iso }),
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
  record('Header: Geo Guess + Ort · km', html.includes('Geo Guess') && /1\/5 · .*0.* \/ 2\.500 km/.test(document.getElementById('geo-meta').textContent));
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
  record('Globus bekommt den freien Bereich (Layout) beim Laden', calls.layout.length >= 1 && calls.views.some((v) => v.shiftY === 0 && v.zoom === 1));
  screen._joker();
  record('Joker zeigt „Land: …“', document.getElementById('geo-joker-slot').textContent === `Land: ${placesForTier(3)[0].country}`);
  record('Joker hebt das Land per countryIso hervor', calls.highlight.at(-1) === placesForTier(3)[0].countryIso);
  record('Joker dreht/zoomt auf das Land (ohne Animation: direkt)', calls.views.some((v) => v.iso === placesForTier(3)[0].countryIso && v.zoom === 4.2));
  record('Joker-Zähler 1, für diesen Ort gesperrt', document.getElementById('geo-joker-count').textContent === '1' && document.getElementById('geo-joker').disabled === true);
  const t0 = s.run.places[0].coord;
  tapHandler([t0[0] + 1.5, t0[1]]);
  screen._confirm();
  await wait(20);
  record('Auflösung → Info-Block', s.phase === 'info' && document.getElementById('geo-next')?.textContent === 'Nächster Ort');
  const revealView = calls.views.at(-1);
  record(`Reveal bei nahem Tipp (~170 km) zoomt nah rein (${revealView.zoom.toFixed(2)}×)`, revealView.zoom >= 4.5 && revealView.zoom <= 6.5);
  record('Reveal-Kamera rückt über Block C (Mitte nach oben)', revealView.shiftY < 0);
  record('Landesnamen in der Auflösung gesetzt', calls.labels >= 1);
  record('Distanzlinie mit km-Badge', calls.arc.some((l) => typeof l === 'string' && l.endsWith(' km')));
  record('Header zählt synchron hoch', document.getElementById('geo-meta-km').textContent === formatKmNumber(s.run.totalKm));
  record('Interaktion während der Auflösung gesperrt', calls.interactive.includes(false));
  screen._next();
  record('Ort 2/5, neuer Ort, Joker-Pill weg', s.run.index === 1 && s.phase === 'guess' && document.getElementById('geo-joker-slot').textContent === '');
  record('Hervorhebung beim nächsten Ort entfernt', calls.highlight.at(-1) === null);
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
