import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import {
  createGeoGlobe,
  layoutPinBadges,
  TAP_MAX_MS,
  TAP_MOVE_PX,
  ZOOM_MAX,
  ZOOM_MIN,
} from '../src/games/geoGlobe.js';
import { loadWorld50m } from '../src/games/geoGlobeLoader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

async function loadWorldTopologyForTests() {
  try {
    return await loadWorld50m();
  } catch (err) {
    if (err?.code !== 'ERR_IMPORT_ATTRIBUTE_MISSING') throw err;
    const filePath = require.resolve('world-atlas/countries-50m.json');
    return JSON.parse(await readFile(filePath, 'utf8'));
  }
}

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

function createMockCtx(drawStats = null) {
  const noop = () => {};
  const count = (name) => {
    if (drawStats) drawStats[name] = (drawStats[name] || 0) + 1;
  };
  return {
    setTransform: noop,
    clearRect: noop,
    fillRect: () => count('fillRect'),
    save: noop,
    restore: noop,
    beginPath: noop,
    arc: noop,
    clip: noop,
    fill: () => count('fill'),
    stroke: () => count('stroke'),
    moveTo: () => count('moveTo'),
    lineTo: () => count('lineTo'),
    arcTo: noop,
    closePath: noop,
    fillText: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
    measureText: (t) => ({ width: t.length * 6 }),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    setLineDash: noop,
  };
}

function createMockCanvas(w = 320, h = 320, drawStats = null) {
  const noop = () => {};
  const listeners = new Map();
  const ctx = createMockCtx(drawStats);
  const canvas = {
    width: w,
    height: h,
    clientWidth: w,
    clientHeight: h,
    style: {},
    addEventListener(type, handler, opts) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ handler, opts });
    },
    removeEventListener(type, handler) {
      const arr = listeners.get(type) || [];
      listeners.set(
        type,
        arr.filter((e) => e.handler !== handler),
      );
    },
    dispatch(type, event) {
      for (const { handler } of listeners.get(type) || []) handler(event);
    },
    setPointerCapture: noop,
    releasePointerCapture: noop,
    hasPointerCapture: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
    getContext: () => ctx,
    _listeners: listeners,
    _ctx: ctx,
  };
  return canvas;
}

function pointerEvent(type, canvas, { x, y, pointerId = 1, clientOffset = 0 } = {}) {
  return {
    type,
    pointerId,
    pointerType: 'touch',
    button: 0,
    clientX: x + clientOffset,
    clientY: y + clientOffset,
    preventDefault() {},
    stopPropagation() {},
  };
}

record('Tap-Schwellen exportiert', TAP_MOVE_PX === 8 && TAP_MAX_MS === 260);

const world = await loadWorldTopologyForTests();
record('Lazy-Loader 50m Topology', world?.type === 'Topology' && world.objects?.countries);

const canvas = createMockCanvas();
let tapCount = 0;
const globe = createGeoGlobe(canvas, world, {
  onTap: () => {
    tapCount++;
  },
});

globe.setView({ zoom: 0.5 });
record('Zoom clamp min', globe.getView().zoom === ZOOM_MIN);
globe.setView({ zoom: 99 });
record('Zoom clamp max', globe.getView().zoom === ZOOM_MAX);

globe.setView({ zoom: 1, rotate: [0, 0, 0] });
const center = globe.project([0, 20]);
assert.ok(center);
record('invert außerhalb der Kugel → null', globe.invert(2, 2) === null);

globe.setInteractive(false);
tapCount = 0;
canvas.dispatch('pointerdown', pointerEvent('pointerdown', canvas, { x: center[0], y: center[1] }));
canvas.dispatch(
  'pointerup',
  pointerEvent('pointerup', canvas, { x: center[0], y: center[1] }),
);
record('setInteractive(false) blockt onTap', tapCount === 0);

globe.setInteractive(true);
tapCount = 0;
canvas.dispatch('pointerdown', pointerEvent('pointerdown', canvas, { x: center[0], y: center[1] }));
canvas.dispatch(
  'pointerup',
  pointerEvent('pointerup', canvas, { x: center[0], y: center[1] }),
);
record('Tap auf Kugel', tapCount === 1);

tapCount = 0;
canvas.dispatch('pointerdown', pointerEvent('pointerdown', canvas, { x: center[0], y: center[1] }));
canvas.dispatch(
  'pointermove',
  pointerEvent('pointermove', canvas, { x: center[0] + TAP_MOVE_PX + 4, y: center[1] }),
);
canvas.dispatch(
  'pointerup',
  pointerEvent('pointerup', canvas, { x: center[0] + TAP_MOVE_PX + 4, y: center[1] }),
);
record('Drag über Schwelle kein Tap', tapCount === 0);

function dragBy(g, c, from, dx, dy) {
  const steps = 4;
  c.dispatch('pointerdown', pointerEvent('pointerdown', c, { x: from[0], y: from[1] }));
  for (let i = 1; i <= steps; i++) {
    c.dispatch(
      'pointermove',
      pointerEvent('pointermove', c, { x: from[0] + (dx * i) / steps, y: from[1] + (dy * i) / steps }),
    );
  }
  c.dispatch('pointerup', pointerEvent('pointerup', c, { x: from[0] + dx, y: from[1] + dy }));
}

{
  globe.setView({ zoom: 1, rotate: [0, 0, 0] });
  const mid = globe.project([0, 0]);
  const grabbed = globe.invert(mid[0], mid[1]);
  dragBy(globe, canvas, mid, 40, 0);
  const afterH = globe.project(grabbed);
  record('Wischen nach rechts zeigt mehr Westen', globe.getView().rotate[0] < -1);
  record(
    'Horizontal: Punkt unter dem Finger wandert mit',
    afterH && afterH[0] > mid[0] + 25 && afterH[0] < mid[0] + 55 && Math.abs(afterH[1] - mid[1]) < 4,
  );

  globe.setView({ zoom: 1, rotate: [0, 0, 0] });
  dragBy(globe, canvas, mid, 0, 40);
  const afterV = globe.project(grabbed);
  record('Wischen nach unten zeigt mehr Norden', globe.getView().rotate[1] > 1);
  record(
    'Vertikal: Punkt unter dem Finger wandert mit',
    afterV && afterV[1] > mid[1] + 25 && afterV[1] < mid[1] + 55 && Math.abs(afterV[0] - mid[0]) < 4,
  );
}

{
  const anchors = [
    { x: 160, y: 160, w: 70, h: 18 },
    { x: 166, y: 158, w: 64, h: 18 },
    { x: 154, y: 166, w: 80, h: 18 },
    { x: 162, y: 170, w: 58, h: 18 },
    { x: 170, y: 164, w: 72, h: 18 },
    { x: 150, y: 156, w: 66, h: 18 },
  ];
  const bounds = { left: 0, top: 0, right: 320, bottom: 320 };
  for (const n of [2, 4, 6]) {
    const boxes = layoutPinBadges(anchors.slice(0, n), bounds);
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) overlaps++;
      }
    }
    const inside = boxes.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= 320 && b.y + b.h <= 320);
    record(`Badges für ${n} gedrängte Pins überlappen nicht`, overlaps === 0 && inside);
  }
  const edge = layoutPinBadges([{ x: 316, y: 4, w: 80, h: 18 }], bounds)[0];
  record('Badge am Rand bleibt im Bild', edge.x + edge.w <= 320 && edge.y >= 0);
}

{
  const pinCanvas = createMockCanvas(320, 320);
  const texts = [];
  pinCanvas._ctx.fillText = (t) => texts.push(String(t));
  const pinGlobe = createGeoGlobe(pinCanvas, world);
  pinGlobe.setView({ zoom: 1.4, rotate: [10, 50, 0] });
  pinGlobe.setTargetPin([2.35, 48.86]);
  pinGlobe.setGuessPins(
    [
      { id: 'a', lat: 52.52, lon: 13.4, label: 'Maximilian der Große', color: '#4fc3f7', distKm: 878.4, isSelf: true },
      { id: 'b', lat: 41.9, lon: 12.5, label: 'Tom', color: '#ff7043', distKm: 1105.2 },
      { id: 'c', lat: 51.5, lon: -0.12, label: 'Lea', color: '#9ccc65', distKm: 343.6, isWinner: true },
      { id: 'x', lat: Number.NaN, lon: 0, label: 'Kaputt' },
    ],
    { lineProgress: 1, showDistance: true },
  );
  const pins = pinGlobe.getGuessPins();
  record(
    'setGuessPins übernimmt gültige Pins',
    pins.length === 3 && pins[0].lonLat[0] === 13.4 && pins[2].isWinner && pins[0].isSelf,
  );
  pinGlobe.render();
  record('Badge kürzt lange Namen', texts.some((t) => t.startsWith('Maximilian d ·')));
  record('Badge zeigt Distanz', texts.includes('Lea · 344 km') || texts.some((t) => t.startsWith('Lea · 34')));
  record('Alle Pins beschriftet', ['Maximilian', 'Tom', 'Lea'].every((n) => texts.some((t) => t.startsWith(n))));
  texts.length = 0;
  pinGlobe.setGuessPins([{ lat: 52.52, lon: 13.4, label: 'Tom' }]);
  pinGlobe.render();
  record('Ohne showDistance nur Name', texts.includes('Tom'));
  texts.length = 0;
  pinGlobe.setGuessPins([]);
  pinGlobe.render();
  record('Leere Liste zeichnet keine Badges', !texts.includes('Tom'));
  pinGlobe.destroy();
}

{
  const drawStats = {};
  const renderCanvas = createMockCanvas(320, 320, drawStats);
  const renderGlobe = createGeoGlobe(renderCanvas, world);
  renderGlobe.setView({ zoom: 1.2, rotate: [10, 20, 0] });
  assert.doesNotThrow(() => renderGlobe.render());
  record('render() wirft nicht', true);
  record(
    'render() zeichnet Gradnetz/Land (path→ctx)',
    drawStats.moveTo > 0 && drawStats.lineTo > 0 && drawStats.fill > 0 && drawStats.stroke > 0,
  );
  renderGlobe.destroy();
}

{
  const resizeCanvas = createMockCanvas(320, 320);
  let widthWrites = 0;
  let heightWrites = 0;
  Object.defineProperty(resizeCanvas, 'width', {
    enumerable: true,
    configurable: true,
    get: () => 320,
    set: () => {
      widthWrites += 1;
    },
  });
  Object.defineProperty(resizeCanvas, 'height', {
    enumerable: true,
    configurable: true,
    get: () => 320,
    set: () => {
      heightWrites += 1;
    },
  });
  const resizeGlobe = createGeoGlobe(resizeCanvas, world);
  const afterCreate = widthWrites;
  resizeGlobe.resize();
  resizeGlobe.resize();
  record(
    'resize ohne Größenänderung setzt canvas.width/height nicht erneut',
    afterCreate >= 1 && widthWrites === afterCreate && heightWrites === afterCreate,
  );
  resizeCanvas.clientWidth = 400;
  resizeCanvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 320 });
  resizeGlobe.resize();
  record('resize bei neuer Größe aktualisiert Pixelmaße', widthWrites > afterCreate);
  resizeGlobe.destroy();
}

const before = canvas._listeners.get('pointerdown')?.length ?? 0;
record('Listener nach create', before >= 1);
globe.destroy();
const after = canvas._listeners.get('pointerdown')?.length ?? 0;
record('destroy() entfernt Listener', after < before);
globe.destroy();
record('destroy() idempotent', true);

{
  const outDir = path.join(__dirname, '_geo_chunk_out');
  await build({
    base: '/Skillcheck/',
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: {
        input: path.join(__dirname, 'geoGlobeProbeEntry.js'),
      },
    },
  });
  const assetDir = path.join(outDir, 'assets');
  const files = fs.readdirSync(assetDir);
  const jsFiles = files.filter((f) => f.endsWith('.js'));
  const jsonChunks = files.filter((f) => f.endsWith('.json') || f.includes('countries-50m'));
  const entryJs = jsFiles.find((f) => f.includes('geoGlobeProbeEntry')) ?? jsFiles[0];
  const entryText = fs.readFileSync(path.join(assetDir, entryJs), 'utf8');
  record('50m Topology nicht im Entry-JS', !entryText.includes('"type":"Topology"'));
  record(
    '50m Daten eigener Asset/Chunk',
    jsonChunks.length > 0 || jsFiles.length >= 2,
  );
  fs.rmSync(outDir, { recursive: true, force: true });
}

console.log('geoGlobe tests passed');