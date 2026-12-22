import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { createGeoGlobe, TAP_MAX_MS, TAP_MOVE_PX, ZOOM_MAX, ZOOM_MIN } from '../src/games/geoGlobe.js';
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