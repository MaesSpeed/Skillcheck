import {
  geoArea,
  geoCentroid,
  geoContains,
  geoDistance,
  geoGraticule10,
  geoOrthographic,
  geoPath,
} from 'd3-geo';
import { feature } from 'topojson-client';
import { countryNameDe } from './geoCountryNamesDe.js';
import {
  formatDistanceKm,
  greatCirclePoints,
  haversineKm,
  interpolateRotation,
  normalizeLon,
} from './geoMath.js';

export const TAP_MOVE_PX = 8;
export const TAP_MAX_MS = 260;
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 18;
/** Mausrad: max. Delta pro Event (px) und Zoom-Faktor pro px → ein Raster-Step ≈ ×1,08. */
export const WHEEL_MAX_STEP_PX = 50;
export const WHEEL_ZOOM_PER_PX = 0.0016;
const WHEEL_EASE = 0.22;
/** Kleinstaaten ohne Label, außer der Ort liegt darin (Steradiant, ≈ 1.200 km²). */
const LABEL_MIN_AREA_SR = 3e-5;
/** Labels nur innerhalb dieses Anteils des Kugelradius (kein Abschneiden am Rand). */
export const LABEL_SAFE_RADIUS = 0.92;
/** Unterhalb dieses Zooms reicht eine ausgedünnte Geometrie (Abweichung < 1 px). */
const LOD_MAX_ZOOM = 1.6;
/** Nach Ende von Drag/Pinch/Rad: kurz vereinfachte Geometrie, dann volle Detailstufe. */
const INTERACTION_LOD_HOLD_MS = 160;
const LOD_TOLERANCE_DEG = 0.2;
const HIGHLIGHT_FADE_MS = 280;
const BADGE_FONT = '600 11px system-ui, sans-serif';

/**
 * Strichstärken-Faktor: leicht kräftiger beim mittleren Zoom, ab ~3× gedämpft,
 * damit Grenzen bei 12–18× fein bleiben.
 */
export function strokeScaleForZoom(z) {
  if (z <= 3) return 1 + 0.1 * (Math.max(1, z) - 1);
  return 1.2 / (1 + 0.04 * (z - 3));
}

/** Pins werden bei hohem Zoom etwas kleiner, damit sie präzise bleiben. */
export function pinScaleForZoom(z) {
  return Math.max(0.8, 1 - 0.0125 * (Math.max(1, z) - 1));
}

const BADGE_GAP = 5;

function boxesOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function overlapArea(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Platziert Namens-Badges neben ihren Pins, ohne dass sich Badges, Pins und Hindernisse überdecken.
 * Gierig in Eingabereihenfolge; findet sich kein freier Platz, gewinnt die Stelle mit der kleinsten Überdeckung.
 * @param {Array<{ x: number, y: number, w: number, h: number, r?: number }>} anchors Pin-Mitte (px) und Badge-Größe
 * @param {{ left?: number, top?: number, right: number, bottom: number }} bounds
 * @param {Array<{ x: number, y: number, w: number, h: number }>} [obstacles]
 * @returns {Array<{ x: number, y: number, w: number, h: number }>} Badge-Boxen (links oben)
 */
export function layoutPinBadges(anchors, bounds, obstacles = []) {
  const left = bounds.left ?? 0;
  const top = bounds.top ?? 0;
  const pins = anchors.map((a) => {
    const r = (a.r ?? 6) + 2;
    return { x: a.x - r, y: a.y - r, w: r * 2, h: r * 2 };
  });
  const placed = [];
  return anchors.map((a) => {
    const r = (a.r ?? 6) + BADGE_GAP;
    const { w, h } = a;
    const spots = [];
    for (const ring of [0, 1, 2]) {
      const d = ring * (h + 3);
      spots.push(
        [a.x - w / 2, a.y - r - h - d],
        [a.x - w / 2, a.y + r + d],
        [a.x + r + d, a.y - h / 2],
        [a.x - r - w - d, a.y - h / 2],
        [a.x + r * 0.6 + d, a.y - r - h - d * 0.6],
        [a.x - r * 0.6 - w - d, a.y - r - h - d * 0.6],
        [a.x + r * 0.6 + d, a.y + r + d * 0.6],
        [a.x - r * 0.6 - w - d, a.y + r + d * 0.6],
      );
    }
    let best = null;
    let bestCost = Infinity;
    for (const [sx, sy] of spots) {
      const box = {
        x: Math.max(left, Math.min(bounds.right - w, sx)),
        y: Math.max(top, Math.min(bounds.bottom - h, sy)),
        w,
        h,
      };
      let cost = 0;
      for (const o of [...placed, ...pins, ...obstacles]) cost += overlapArea(box, o);
      if (cost === 0) {
        best = box;
        break;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = box;
      }
    }
    placed.push(best);
    return best;
  });
}

function polygonsOf(features) {
  const out = [];
  for (const f of features) {
    const g = f?.geometry;
    if (!g) continue;
    if (g.type === 'Polygon') out.push(g.coordinates);
    else if (g.type === 'MultiPolygon') out.push(...g.coordinates);
  }
  return out;
}

function forEachVertex(coords, fn) {
  if (typeof coords[0] === 'number') fn(coords);
  else for (const c of coords) forEachVertex(c, fn);
}

/**
 * Kernland eines Landes: größte Landmasse plus nahe, nennenswerte Teile.
 * Überseegebiete (Französisch-Guayana, Alaska, Hawaii …) zählen nicht dazu.
 * @returns {{ center: [number, number], radius: number } | null} radius in Radiant (90%-Quantil)
 */
export function countryCoreFocus(features) {
  const polys = polygonsOf(features).map((coordinates) => {
    const poly = { type: 'Polygon', coordinates };
    return { coordinates, area: geoArea(poly), center: geoCentroid(poly) };
  });
  if (!polys.length) return null;
  polys.sort((a, b) => b.area - a.area);
  const main = polys[0];
  let mainR = 0;
  forEachVertex(main.coordinates, (v) => {
    mainR = Math.max(mainR, geoDistance(main.center, v));
  });
  const reach = Math.max(1500 / 6371, mainR * 1.2);
  const core = polys.filter(
    (p) => p === main || (p.area >= main.area * 0.08 && geoDistance(main.center, p.center) <= reach),
  );
  const center =
    core.length === 1
      ? main.center
      : geoCentroid({ type: 'MultiPolygon', coordinates: core.map((p) => p.coordinates) });
  const ds = [];
  for (const p of core) forEachVertex(p.coordinates, (v) => ds.push(geoDistance(center, v)));
  ds.sort((a, b) => a - b);
  return { center, radius: ds[Math.floor(0.9 * (ds.length - 1))] ?? 0 };
}

const raf =
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame
    : (fn) => setTimeout(fn, 16);
const caf =
  typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;

const COLORS = {
  oceanInner: '#141a32',
  oceanMid: '#0b0f20',
  oceanOuter: '#050711',
  atmosphere: 'rgba(255, 200, 87, 0.30)',
  graticule: 'rgba(255, 200, 87, 0.08)',
  land: '#1d2233',
  coast: 'rgba(255, 200, 87, 0.80)',
  border: 'rgba(255, 200, 87, 0.62)',
  userPin: '#2ed3c6',
  targetPin: '#f6c453',
  joker: '#B07CFF',
  jokerGlow: 'rgba(176, 124, 255, 0.55)',
  jokerFill: 'rgba(176, 124, 255, 0.16)',
};

/**
 * @param {HTMLCanvasElement} canvas
 * @param {import('topojson-specification').Topology} worldData
 * @param {{
 *   onTap?: (lonLat: [number, number]) => void,
 *   minZoom?: number,
 *   maxZoom?: number,
 *   baseScale?: number,
 *   radiusFactor?: number,
 * }} [options]
 */
export function createGeoGlobe(canvas, worldData, options = {}) {
  if (!canvas || !worldData) {
    throw new Error('createGeoGlobe requires canvas and worldData');
  }

  const onTap = options.onTap ?? (() => {});
  const minZoom = options.minZoom ?? ZOOM_MIN;
  const maxZoom = options.maxZoom ?? ZOOM_MAX;

  canvas.style.touchAction = 'none';

  const countries =
    worldData.objects?.countries != null
      ? feature(worldData, worldData.objects.countries)
      : worldData;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let baseScale = options.baseScale ?? 1;

  let rotate = [0, -20, 0];
  let zoom = 1.2;
  let gamma = 0;
  /** Freier Bereich zwischen Overlays (px): bestimmt Kugelgröße und -mitte bei Zoom 1. */
  let layout = { top: 0, bottom: 0 };
  /** Vertikaler Versatz der Kugelmitte (px), z. B. Reveal über Block C. */
  let shiftY = 0;
  let highlight = null;

  let userPin = null;
  let userPinOpts = {};
  let targetPin = null;
  let targetPinOpts = {};
  let distanceArc = null;
  /** Mehrspieler-Tipps: `{ id, lonLat, label, color, distKm, isSelf, isWinner }`. */
  let guessPins = [];
  let guessPinOpts = { alpha: 1, lineProgress: 0, showDistance: false };
  let labels = [];
  let labelBounds = null;
  let labelOpacity = 1;
  let interactive = true;

  let renderQueued = false;
  let destroyed = false;
  let activePointers = new Map();
  let dragPointerId = null;
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let pointerDown = null;

  let animToken = 0;
  let animRaf = 0;
  let wheelTargetZoom = null;
  let wheelRaf = 0;
  let labelAnchors = null;
  let cullInfo = null;
  let lodFeatures = null;
  let interactionLodUntil = 0;
  /** @type {ReturnType<typeof setTimeout> | 0} */
  let interactionLodTimer = 0;
  let canvasPixelW = 0;
  let canvasPixelH = 0;
  let canvasLayoutDpr = 1;

  const projection = geoOrthographic().clipAngle(90);
  const path = geoPath(projection);
  const graticule = geoGraticule10();

  const cleanups = [];

  function addListener(target, type, handler, opts) {
    target.addEventListener(type, handler, opts);
    cleanups.push(() => target.removeEventListener(type, handler, opts));
  }

  function frame() {
    const availH = Math.max(1, height - layout.top - layout.bottom);
    return {
      cx: width / 2,
      cy: layout.top + availH / 2,
      freeR: Math.min(width, availH) / 2,
    };
  }

  function applyProjection() {
    const f = frame();
    baseScale = options.baseScale ?? f.freeR * (options.radiusFactor ?? 1);
    projection
      .scale(baseScale * zoom)
      .translate([f.cx, f.cy + shiftY])
      .rotate([-rotate[0], -rotate[1], rotate[2] ?? gamma]);
  }

  function getView() {
    return {
      rotate: [rotate[0], rotate[1], rotate[2] ?? gamma],
      zoom,
      shiftY,
    };
  }

  function setView(view) {
    if (view.rotate) {
      rotate = [
        view.rotate[0],
        view.rotate[1],
        view.rotate[2] ?? rotate[2] ?? 0,
      ];
    }
    if (view.zoom != null) {
      zoom = clampZoom(view.zoom);
    }
    if (view.shiftY != null && Number.isFinite(view.shiftY)) shiftY = view.shiftY;
    applyProjection();
    scheduleRender();
  }

  /** @param {{ top?: number, bottom?: number }} next */
  function setLayout(next = {}) {
    const top = Math.max(0, Number(next.top) || 0);
    const bottom = Math.max(0, Number(next.bottom) || 0);
    // Mindestens 120 px Kugelbereich, falls Overlays (z. B. Querformat) fast alles belegen.
    const excess = Math.max(0, top + bottom - Math.max(0, height - 120));
    const k = top + bottom > 0 ? excess / (top + bottom) : 0;
    layout = { top: top * (1 - k), bottom: bottom * (1 - k) };
    applyProjection();
    scheduleRender();
  }

  function clampZoom(z) {
    return Math.max(minZoom, Math.min(maxZoom, z));
  }

  function scheduleRender() {
    if (destroyed || renderQueued) return;
    renderQueued = true;
    raf(() => {
      renderQueued = false;
      if (!destroyed) render();
    });
  }

  function sphereRadiusPx() {
    return projection.scale();
  }

  function isInsideSphere(x, y) {
    const [cx, cy] = projection.translate();
    const r = sphereRadiusPx();
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  }

  function featureBounds(f) {
    const c = geoCentroid(f);
    let maxD = 0;
    const walk = (coords) => {
      if (typeof coords[0] === 'number') {
        const d = geoDistance(c, coords);
        if (d > maxD) maxD = d;
      } else {
        for (const x of coords) walk(x);
      }
    };
    if (f.geometry?.coordinates) walk(f.geometry.coordinates);
    return { feature: f, center: c, radius: maxD };
  }

  function thinRing(ring) {
    if (ring.length <= 8) return ring;
    const out = [ring[0]];
    let last = ring[0];
    for (let i = 1; i < ring.length - 1; i++) {
      const p = ring[i];
      if (Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) >= LOD_TOLERANCE_DEG) {
        out.push(p);
        last = p;
      }
    }
    out.push(ring[ring.length - 1]);
    if (out.length < 4) return ring;
    // Ausdünnen darf die Wicklung nicht kippen (sonst füllt d3 die Gegenseite der Kugel).
    const before = geoArea({ type: 'Polygon', coordinates: [ring] });
    const after = geoArea({ type: 'Polygon', coordinates: [out] });
    return Math.abs(after - before) <= Math.max(1e-5, before * 0.25) ? out : ring;
  }

  function thinFeature(f) {
    const g = f.geometry;
    if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return f;
    const coordinates =
      g.type === 'Polygon'
        ? g.coordinates.map(thinRing)
        : g.coordinates.map((poly) => poly.map(thinRing));
    return { ...f, geometry: { type: g.type, coordinates } };
  }

  /** Länder, die ganz auf der Rückseite oder außerhalb des Ausschnitts liegen, nicht projizieren. */
  function visibleCountries() {
    if (!Array.isArray(countries.features)) return countries;
    if (!cullInfo) cullInfo = countries.features.map(featureBounds);
    const useLod = zoom < LOD_MAX_ZOOM || performance.now() < interactionLodUntil;
    if (useLod && !lodFeatures) lodFeatures = countries.features.map(thinFeature);
    const sphereR = sphereRadiusPx();
    const [cx, cy] = projection.translate();
    const farX = Math.max(cx, width - cx);
    const farY = Math.max(cy, height - cy);
    const reach = Math.hypot(farX, farY);
    const cap = reach >= sphereR ? Math.PI / 2 : Math.asin(reach / sphereR);
    const center = viewCenter();
    const margin = 0.02;
    const features = [];
    for (let i = 0; i < cullInfo.length; i++) {
      const b = cullInfo[i];
      if (geoDistance(center, b.center) - b.radius <= cap + margin) {
        features.push(useLod ? lodFeatures[i] : b.feature);
      }
    }
    return { type: 'FeatureCollection', features };
  }

  function viewCenter() {
    return [rotate[0], rotate[1]];
  }

  /** `projection()` clippt einzelne Punkte nicht — Rückseite selbst ausschließen. */
  function isVisible(lonLat) {
    return geoDistance(lonLat, viewCenter()) < Math.PI / 2 - 0.01;
  }

  function projectVisible(lonLat) {
    if (!lonLat || !isVisible(lonLat)) return null;
    return projection(lonLat) ?? null;
  }

  function render() {
    if (destroyed) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    applyProjection();
    const [cx, cy] = projection.translate();
    const r = sphereRadiusPx();
    const ks = strokeScaleForZoom(zoom);
    const ps = pinScaleForZoom(zoom);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    const oceanGrad = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.05, cx, cy, r);
    oceanGrad.addColorStop(0, COLORS.oceanInner);
    oceanGrad.addColorStop(0.55, COLORS.oceanMid);
    oceanGrad.addColorStop(1, COLORS.oceanOuter);
    ctx.fillStyle = oceanGrad;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    path.context(ctx);

    ctx.strokeStyle = COLORS.graticule;
    ctx.lineWidth = 0.7 * ks;
    ctx.beginPath();
    path(graticule);
    ctx.stroke();

    // Ein Pfad-Durchlauf für Füllung + Konturen: die 50m-Projektion ist der teuerste Teil pro Frame.
    ctx.beginPath();
    path(visibleCountries());
    ctx.fillStyle = COLORS.land;
    ctx.fill();
    ctx.strokeStyle = COLORS.coast;
    ctx.lineWidth = 1 * ks;
    ctx.stroke();
    ctx.strokeStyle = COLORS.border;
    ctx.lineWidth = 0.6 * ks;
    ctx.stroke();

    if (highlight) drawHighlight(ctx, ks);

    path.context(null);

    const arcLayout = distanceArc?.from && distanceArc?.to ? layoutDistanceArc(ctx, distanceArc) : null;
    const reserved = [];
    if (arcLayout?.pill) reserved.push(arcLayout.pill);
    const userP = userPin ? projectVisible(userPin) : null;
    if (userP) {
      const h = 9 * ps;
      reserved.push({ x: userP[0] - h, y: userP[1] - h, w: h * 2, h: h * 2 });
    }
    const targetP = targetPin && (targetPinOpts.alpha ?? 1) > 0 ? projectVisible(targetPin) : null;
    if (targetP) {
      // Ziel-Pin inkl. Ring frei halten, damit kein Landesname darunter verschwindet.
      const h = 15 * ps;
      reserved.push({ x: targetP[0] - h, y: targetP[1] - h, w: h * 2, h: h * 2 });
    }

    const pinLayout = guessPins.length && guessPinOpts.alpha > 0 ? layoutGuessPins(ctx, ps, reserved) : null;
    if (pinLayout) {
      for (const g of pinLayout) {
        reserved.push({ x: g.p[0] - g.r, y: g.p[1] - g.r, w: g.r * 2, h: g.r * 2 }, g.badge);
      }
    }

    if (targetPin) drawTargetRing(ctx, targetPin, targetPinOpts);
    if (arcLayout) drawArcLine(ctx, arcLayout);
    if (pinLayout && targetPin && guessPinOpts.lineProgress > 0) drawGuessLines(ctx, pinLayout);
    if (labels.length && labelOpacity > 0) {
      drawLabels(ctx, labels, labelOpacity, reserved, { cx, cy, r });
    }

    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.atmosphere;
    ctx.lineWidth = Math.max(1.5, r * 0.018);
    ctx.stroke();
    ctx.restore();

    if (pinLayout) drawGuessDots(ctx, pinLayout);
    if (userPin) drawUserPin(ctx, userPin, userPinOpts, ps);
    if (targetPin) drawTargetPin(ctx, targetPin, targetPinOpts, ps);
    if (arcLayout?.pill) drawKmPill(ctx, arcLayout.pill);
    if (pinLayout) drawGuessBadges(ctx, pinLayout);
  }

  function guessBadgeText(pin) {
    const name = String(pin.label ?? '').trim().slice(0, 12) || 'Spieler';
    if (!guessPinOpts.showDistance || !Number.isFinite(pin.distKm)) return name;
    return `${name} · ${formatDistanceKm(pin.distKm)}`;
  }

  /** Sichtbare Mehrspieler-Pins mit kollisionsfreien Namens-Badges (eigener Pin und Sieger zuerst). */
  function layoutGuessPins(ctx, ps, obstacles) {
    const visible = [];
    for (const pin of guessPins) {
      const p = projectVisible(pin.lonLat);
      if (p) visible.push({ pin, p });
    }
    if (!visible.length) return null;
    const priority = (pin) => (pin.isSelf ? 2 : 0) + (pin.isWinner ? 1 : 0);
    visible.sort((a, b) => priority(b.pin) - priority(a.pin));
    ctx.save();
    ctx.font = BADGE_FONT;
    const items = visible.map(({ pin, p }) => {
      const text = guessBadgeText(pin);
      const r = (pin.isSelf ? 7 : 6) * ps;
      return { pin, p, text, r, w: ctx.measureText(text).width + 14, h: 18 };
    });
    ctx.restore();
    const boxes = layoutPinBadges(
      items.map((it) => ({ x: it.p[0], y: it.p[1], w: it.w, h: it.h, r: it.r })),
      {
        left: 2,
        top: (labelBounds?.top ?? 0) + 2,
        right: width - 2,
        bottom: (labelBounds?.bottom ?? height) - 2,
      },
      obstacles,
    );
    return items.map((it, i) => ({ ...it, badge: boxes[i] }));
  }

  function drawGuessLines(ctx, layout) {
    const k = Math.max(0, Math.min(1, guessPinOpts.lineProgress));
    ctx.save();
    ctx.globalAlpha = guessPinOpts.alpha;
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.6;
    for (const { pin } of layout) {
      const pts = greatCirclePoints(pin.lonLat, targetPin, 64);
      const visible = pts.slice(0, Math.max(2, Math.floor((pts.length - 1) * k) + 1));
      ctx.strokeStyle = pin.color;
      ctx.beginPath();
      let pen = false;
      for (const pt of visible) {
        const p = projectVisible(pt);
        if (!p) {
          pen = false;
          continue;
        }
        if (!pen) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
        pen = true;
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawGuessDots(ctx, layout) {
    ctx.save();
    ctx.globalAlpha = guessPinOpts.alpha;
    for (const { pin, p, r } of layout) {
      if (pin.isWinner) {
        ctx.strokeStyle = COLORS.targetPin;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p[0], p[1], r + 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = pin.color;
      ctx.shadowColor = pin.color;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawGuessBadges(ctx, layout) {
    ctx.save();
    ctx.globalAlpha = guessPinOpts.alpha;
    ctx.font = BADGE_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const { pin, p, r, text, badge } of layout) {
      const bx = Math.max(badge.x, Math.min(badge.x + badge.w, p[0]));
      const by = Math.max(badge.y, Math.min(badge.y + badge.h, p[1]));
      if (Math.hypot(bx - p[0], by - p[1]) > r + BADGE_GAP + 2) {
        ctx.strokeStyle = pin.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(11, 15, 32, 0.9)';
      ctx.strokeStyle = pin.isWinner ? COLORS.targetPin : pin.color;
      ctx.lineWidth = pin.isWinner ? 1.6 : 1;
      roundRect(ctx, badge.x, badge.y, badge.w, badge.h, badge.h / 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pin.isWinner ? 'rgba(255, 226, 150, 0.98)' : 'rgba(244, 246, 251, 0.96)';
      ctx.fillText(text, badge.x + badge.w / 2, badge.y + badge.h / 2 + 0.5);
    }
    ctx.restore();
  }

  function highlightAlpha(now) {
    const h = highlight;
    const k = h.durationMs > 0 ? Math.max(0, Math.min(1, (now - h.t0) / h.durationMs)) : 1;
    return { alpha: h.from + (h.to - h.from) * k, done: k >= 1 };
  }

  function drawHighlight(ctx, ks) {
    const { alpha, done } = highlightAlpha(performance.now());
    if (done && alpha <= 0) {
      highlight = null;
      return;
    }
    if (!done) scheduleRender();
    if (alpha <= 0) return;
    const useLod = zoom < LOD_MAX_ZOOM && lodFeatures;
    const features = highlight.indices.map((i) => (useLod ? lodFeatures[i] : countries.features[i]));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    path({ type: 'FeatureCollection', features });
    ctx.fillStyle = COLORS.jokerFill;
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.shadowColor = COLORS.jokerGlow;
    ctx.shadowBlur = 8;
    ctx.strokeStyle = COLORS.joker;
    ctx.lineWidth = Math.max(1.8, 2.3 * ks);
    ctx.stroke();
    ctx.restore();
  }

  function featureIndicesForIso(iso) {
    if (iso == null || !Array.isArray(countries.features)) return [];
    const key = String(iso).padStart(3, '0');
    const out = [];
    countries.features.forEach((f, i) => {
      if (f.id != null && String(f.id).padStart(3, '0') === key) out.push(i);
    });
    return out;
  }

  /**
   * Hebt ein Land (ISO-3166-1 numerisch) hervor; `null` blendet weich aus.
   * @param {string | number | null} iso
   * @param {{ instant?: boolean }} [opts]
   */
  function setHighlightCountry(iso, opts = {}) {
    const now = performance.now();
    const durationMs = opts.instant ? 0 : HIGHLIGHT_FADE_MS;
    if (iso == null) {
      if (highlight) {
        const { alpha } = highlightAlpha(now);
        highlight = { ...highlight, from: alpha, to: 0, t0: now, durationMs };
        if (opts.instant) highlight = null;
      }
      scheduleRender();
      return;
    }
    const indices = featureIndicesForIso(iso);
    highlight = indices.length ? { iso: String(iso), indices, from: 0, to: 1, t0: now, durationMs } : null;
    scheduleRender();
  }

  function getHighlightCountry() {
    return highlight && highlight.to > 0 ? highlight.iso : null;
  }

  /**
   * Kameraziel für ein Land: Kernland mittig im freien Bereich, Zoom nach Landesgröße.
   * @param {string | number} iso
   * @param {{ fill?: number, minZoom?: number, maxZoom?: number }} [opts]
   */
  function countryFocusView(iso, opts = {}) {
    const core = countryCoreFocus(featureIndicesForIso(iso).map((i) => countries.features[i]));
    if (!core) return null;
    applyProjection();
    const fill = opts.fill ?? 0.72;
    const theta = Math.min(core.radius, Math.PI / 2);
    const z = (frame().freeR * fill) / (baseScale * Math.max(0.02, Math.sin(theta)));
    const lo = Math.max(minZoom, opts.minZoom ?? 1);
    const hi = Math.min(maxZoom, opts.maxZoom ?? 8);
    return {
      rotate: [core.center[0], core.center[1], 0],
      zoom: Math.max(lo, Math.min(hi, z)),
      shiftY: 0,
    };
  }

  function layoutDistanceArc(ctx, arc) {
    const progress = Math.max(0, Math.min(1, arc.progress ?? 1));
    const pts = greatCirclePoints(arc.from, arc.to, 64);
    const visible = pts.slice(0, Math.max(2, Math.floor((pts.length - 1) * progress) + 1));
    const screen = visible.map((pt) => projectVisible(pt));
    let pill = null;
    if (progress >= 0.35) {
      const label = arc.label ?? formatDistanceKm(haversineKm(arc.from, arc.to));
      pill = layoutKmPill(ctx, arc, label, screen);
    }
    return { screen, pill };
  }

  function layoutKmPill(ctx, arc, text, screen) {
    const a = projectVisible(arc.from);
    const b = projectVisible(arc.to);
    const midIdx = Math.floor(screen.length / 2);
    let mid = screen[midIdx];
    if (!mid) mid = screen.find(Boolean) ?? null;
    if (!mid && a && b) mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!mid) return null;

    ctx.save();
    ctx.font = '600 11px system-ui, sans-serif';
    const w = ctx.measureText(text).width + 16;
    ctx.restore();
    const h = 18;

    let x = mid[0];
    let y = mid[1];
    if (a && b) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      // Bei engem Abstand das Badge seitlich absetzen, damit es weder Pins noch Labels überdeckt.
      const minGap = w * 0.6 + 14;
      if (len < minGap) {
        let nx = len > 0.5 ? -dy / len : 0;
        let ny = len > 0.5 ? dx / len : -1;
        if (ny > 0) {
          nx = -nx;
          ny = -ny;
        }
        const push = h / 2 + 16 + Math.max(0, (minGap - len) * 0.25);
        x = (a[0] + b[0]) / 2 + nx * push;
        y = (a[1] + b[1]) / 2 + ny * push;
      }
    }
    const pad = 4;
    x = Math.max(w / 2 + pad, Math.min(width - w / 2 - pad, x));
    const yTop = labelBounds?.top ?? 0;
    const yBottom = labelBounds?.bottom ?? height;
    y = Math.max(yTop + h / 2 + pad, Math.min(yBottom - h / 2 - pad, y));
    return {
      text,
      cx: x,
      cy: y,
      x: x - w / 2,
      y: y - h / 2,
      w,
      h,
      alpha: Math.max(0, Math.min(1, (Math.max(0, Math.min(1, arc.progress ?? 1)) - 0.35) / 0.3)),
    };
  }

  function drawArcLine(ctx, layout) {
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(255, 200, 87, 0.8)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let pen = false;
    for (const p of layout.screen) {
      if (!p) {
        pen = false;
        continue;
      }
      if (!pen) ctx.moveTo(p[0], p[1]);
      else ctx.lineTo(p[0], p[1]);
      pen = true;
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawKmPill(ctx, pill) {
    if (!pill || pill.alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = pill.alpha;
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(11, 15, 32, 0.92)';
    ctx.strokeStyle = 'rgba(255, 200, 87, 0.6)';
    ctx.lineWidth = 1;
    roundRect(ctx, pill.x, pill.y, pill.w, pill.h, pill.h / 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 210, 120, 0.98)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pill.text, pill.cx, pill.cy + 0.5);
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawUserPin(ctx, lonLat, opts, ps = 1) {
    const p = projectVisible(lonLat);
    if (!p) return;
    const radius = (opts.radius ?? 6) * ps;
    ctx.save();
    ctx.globalAlpha = opts.alpha ?? 1;
    ctx.fillStyle = COLORS.userPin;
    ctx.shadowColor = 'rgba(46, 211, 198, 0.6)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(p[0], p[1], radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(232, 255, 252, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  /** Zielring am Boden: zieht sich mit `ringProgress` (0→1) zusammen und rotiert. */
  function drawTargetRing(ctx, lonLat, opts) {
    const ringAlpha = opts.ringAlpha ?? 0;
    if (ringAlpha <= 0) return;
    const p = projectVisible(lonLat);
    if (!p) return;
    const k = Math.max(0, Math.min(1, opts.ringProgress ?? 1));
    const radius = 34 - 20 * k;
    const rot = opts.ringRotation ?? 0;
    ctx.save();
    ctx.globalAlpha = ringAlpha;
    ctx.strokeStyle = 'rgba(246, 196, 83, 0.85)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    const seg = (Math.PI * 2) / 3;
    for (let i = 0; i < 3; i++) {
      const a0 = rot + i * seg + 0.18;
      ctx.beginPath();
      ctx.arc(p[0], p[1], radius, a0, a0 + seg - 0.36);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(246, 196, 83, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(p[0], p[1], radius + 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawTargetPin(ctx, lonLat, opts, ps = 1) {
    const p = projection(lonLat);
    if (!p) return;
    const flying = (opts.offsetX ?? 0) !== 0 || (opts.offsetY ?? 0) !== 0;
    if (!flying && !isVisible(lonLat)) return;
    const alpha = opts.alpha ?? 1;
    if (alpha <= 0) return;
    const scale = (opts.scale ?? 1) * ps;
    const x = p[0] + (opts.offsetX ?? 0);
    const y = p[1] + (opts.offsetY ?? 0);
    const radius = 7 * scale;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = COLORS.targetPin;
    ctx.shadowColor = 'rgba(246, 196, 83, 0.55)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 244, 214, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    const flare = opts.flareProgress;
    if (flare != null && flare > 0 && flare < 1) drawFlare(ctx, x, y, flare);
  }

  /** 4-strahliger Glanzblitz beim Einrasten des Ziel-Pins. */
  function drawFlare(ctx, x, y, t) {
    const grow = Math.sin(Math.min(1, t) * Math.PI);
    const len = 8 + 18 * grow;
    const thick = 1.6 + 1.4 * grow;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, grow * 1.1));
    ctx.translate(x, y);
    ctx.rotate((Math.PI / 4) * t * 0.35);
    ctx.fillStyle = 'rgba(255, 236, 180, 0.95)';
    ctx.shadowColor = 'rgba(255, 210, 110, 0.9)';
    ctx.shadowBlur = 10;
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, -thick);
      ctx.lineTo(len, 0);
      ctx.lineTo(0, thick);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  /** Label liegt komplett im sicheren Innenkreis der Kugel und im Canvas. */
  function labelFits(box, sphere) {
    const tx = box.x + box.w / 2;
    const ty = box.y + box.h / 2;
    const top = labelBounds?.top ?? 0;
    const bottom = labelBounds?.bottom ?? height;
    if (box.x < 2 || box.x + box.w > width - 2 || box.y < top || box.y + box.h > bottom) return false;
    return Math.hypot(tx - sphere.cx, ty - sphere.cy) + box.w / 2 < sphere.r * LABEL_SAFE_RADIUS;
  }

  function drawLabels(ctx, items, alpha, reserved = [], sphere = null) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '500 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const placed = reserved.slice();
    for (const item of items) {
      const lonLat = item.lonLat ?? item;
      const text = item.text ?? '';
      const p = projectVisible(lonLat);
      if (!p || !text) continue;
      const w = ctx.measureText(text).width + 6;
      const h = 14;
      if (sphere && !labelFits({ x: p[0] - w / 2, y: p[1] - h / 2, w, h }, sphere)) continue;
      let box = null;
      for (const dy of [0, 16, -16, 30, -30]) {
        const cand = { x: p[0] - w / 2, y: p[1] + dy - h / 2, w, h };
        if (sphere && !labelFits(cand, sphere)) continue;
        if (!placed.some((r) => boxesOverlap(cand, r))) {
          box = cand;
          break;
        }
      }
      if (!box) continue;
      placed.push(box);
      const tx = box.x + w / 2;
      const ty = box.y + h / 2;
      ctx.strokeStyle = 'rgba(5, 7, 17, 0.85)';
      ctx.lineWidth = 3;
      ctx.strokeText(text, tx, ty);
      ctx.fillStyle = 'rgba(255, 220, 150, 0.92)';
      ctx.fillText(text, tx, ty);
    }
    ctx.restore();
  }

  function buildLabelAnchors() {
    const list = [];
    for (const f of countries.features ?? []) {
      const name = f.properties?.name;
      if (!name || !f.geometry) continue;
      let anchorGeom = f.geometry;
      if (f.geometry.type === 'MultiPolygon') {
        let best = null;
        let bestArea = -1;
        for (const coords of f.geometry.coordinates) {
          const poly = { type: 'Polygon', coordinates: coords };
          const a = geoArea(poly);
          if (a > bestArea) {
            bestArea = a;
            best = poly;
          }
        }
        anchorGeom = best ?? f.geometry;
      }
      list.push({
        feature: f,
        name,
        text: countryNameDe(name),
        anchor: geoCentroid(anchorGeom),
        area: geoArea(f),
      });
    }
    return list;
  }

  /**
   * Deutsche Landeslabels rund um die Fokuspunkte (Länder der Punkte zuerst).
   * @param {Array<[number, number]>} focus
   * @param {{ radiusKm?: number, limit?: number }} [opts]
   */
  function countryLabelsNear(focus, opts = {}) {
    const pts = (focus ?? []).filter(Boolean);
    if (!pts.length) return [];
    if (!labelAnchors) labelAnchors = buildLabelAnchors();
    const radiusKm = opts.radiusKm ?? 1800;
    const limit = opts.limit ?? 12;
    const anchorMaxKm = opts.anchorMaxKm ?? radiusKm * 0.6;
    const primary = [];
    const nearby = [];
    for (const entry of labelAnchors) {
      if (entry.name === 'Antarctica') continue;
      const inside = pts.find((pt) => geoContains(entry.feature, pt));
      const dist = Math.min(...pts.map((pt) => haversineKm(pt, entry.anchor)));
      if (inside) {
        // Große Länder: Schwerpunkt liegt evtl. außerhalb des Ausschnitts → Label am Pin.
        const lonLat = haversineKm(inside, entry.anchor) <= anchorMaxKm ? entry.anchor : inside;
        primary.push({ lonLat, text: entry.text, dist: -1 });
      } else if (dist <= radiusKm && entry.area >= LABEL_MIN_AREA_SR) {
        nearby.push({ lonLat: entry.anchor, text: entry.text, dist });
      }
    }
    nearby.sort((a, b) => a.dist - b.dist);
    return [...primary, ...nearby].slice(0, limit).map(({ lonLat, text }) => ({ lonLat, text }));
  }

  function pointerCoords(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * width,
      y: ((event.clientY - rect.top) / rect.height) * height,
    };
  }

  /** Grad pro Pixel: der Punkt unter dem Finger bleibt bei jedem Zoom unter dem Finger. */
  function dragSensitivity() {
    return 180 / Math.PI / Math.max(1, baseScale * zoom);
  }

  function cancelViewAnimation() {
    animToken++;
    if (animRaf) {
      caf(animRaf);
      animRaf = 0;
    }
  }

  function stopWheelEase() {
    wheelTargetZoom = null;
    if (wheelRaf) {
      caf(wheelRaf);
      wheelRaf = 0;
    }
  }

  function cancelAnimation() {
    cancelViewAnimation();
    stopWheelEase();
  }

  function userInterrupted() {
    cancelAnimation();
  }

  function markInteractionLod() {
    interactionLodUntil = performance.now() + INTERACTION_LOD_HOLD_MS;
    if (interactionLodTimer) {
      clearTimeout(interactionLodTimer);
      interactionLodTimer = 0;
    }
    interactionLodTimer = setTimeout(() => {
      interactionLodTimer = 0;
      if (!destroyed) scheduleRender();
    }, INTERACTION_LOD_HOLD_MS + 16);
  }

  function onPointerDown(event) {
    if (destroyed || !interactive) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    userInterrupted();
    markInteractionLod();
    canvas.setPointerCapture?.(event.pointerId);
    activePointers.set(event.pointerId, pointerCoords(event));

    if (activePointers.size === 1) {
      dragPointerId = event.pointerId;
      const c = pointerCoords(event);
      pointerDown = { x: c.x, y: c.y, t: performance.now(), pid: event.pointerId };
    } else if (activePointers.size === 2) {
      pointerDown = null;
      const pts = [...activePointers.values()];
      pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      pinchStartZoom = zoom;
    }

    event.stopPropagation();
  }

  function onPointerMove(event) {
    if (destroyed || !activePointers.has(event.pointerId)) return;
    const prev = activePointers.get(event.pointerId);
    const next = pointerCoords(event);
    activePointers.set(event.pointerId, next);

    if (activePointers.size >= 2) {
      pointerDown = null;
      const pts = [...activePointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const nextZoom = clampZoom(pinchStartZoom * (dist / pinchStartDist));
      if (nextZoom !== zoom) {
        zoom = nextZoom;
        markInteractionLod();
        applyProjection();
        scheduleRender();
      }
      event.stopPropagation();
      event.preventDefault();
      return;
    }

    if (dragPointerId === event.pointerId && prev) {
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.5) {
        const k = dragSensitivity();
        // Globus folgt dem Finger: rechts wischen zeigt mehr Westen, runter wischen mehr Norden.
        rotate = [
          normalizeLon(rotate[0] - dx * k),
          Math.max(-85, Math.min(85, rotate[1] + dy * k)),
          rotate[2] ?? 0,
        ];
        markInteractionLod();
        applyProjection();
        scheduleRender();
      }
      if (pointerDown && pointerDown.pid === event.pointerId) {
        const totalMove = Math.hypot(next.x - pointerDown.x, next.y - pointerDown.y);
        if (totalMove > TAP_MOVE_PX) pointerDown = null;
      }
    }
    event.stopPropagation();
  }

  function finishPointer(event) {
    if (!activePointers.has(event.pointerId)) return;
    activePointers.delete(event.pointerId);
    try {
      if (canvas.hasPointerCapture?.(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    } catch {
      /* ignore */
    }

    if (dragPointerId === event.pointerId) dragPointerId = null;

    if (activePointers.size === 1) {
      const remaining = activePointers.keys().next().value;
      dragPointerId = remaining;
      pinchStartZoom = zoom;
    }

    if (activePointers.size === 0 && pointerDown && pointerDown.pid === event.pointerId) {
      const c = pointerCoords(event);
      const dt = performance.now() - pointerDown.t;
      const move = Math.hypot(c.x - pointerDown.x, c.y - pointerDown.y);
      if (
        interactive &&
        dt < TAP_MAX_MS &&
        move <= TAP_MOVE_PX &&
        isInsideSphere(c.x, c.y)
      ) {
        const hit = invert(c.x, c.y);
        if (hit) {
          event.stopPropagation();
          onTap(hit);
        }
      }
    }

    if (activePointers.size < 2) {
      pinchStartDist = 0;
      pinchStartZoom = zoom;
    }
    if (activePointers.size === 0) pointerDown = null;
  }

  function onPointerUp(event) {
    finishPointer(event);
    event.stopPropagation();
  }

  function onPointerCancel(event) {
    finishPointer(event);
  }

  function wheelDeltaPx(event) {
    let dy = Number(event.deltaY) || 0;
    if (event.deltaMode === 1) dy *= 16;
    else if (event.deltaMode === 2) dy *= height || 400;
    return Math.max(-WHEEL_MAX_STEP_PX, Math.min(WHEEL_MAX_STEP_PX, dy));
  }

  function stepWheelEase() {
    wheelRaf = 0;
    if (destroyed || wheelTargetZoom == null) return;
    markInteractionLod();
    const diff = wheelTargetZoom - zoom;
    if (Math.abs(diff) < 0.002) {
      zoom = wheelTargetZoom;
      wheelTargetZoom = null;
    } else {
      zoom += diff * WHEEL_EASE;
      wheelRaf = raf(stepWheelEase);
    }
    applyProjection();
    render();
  }

  function onWheel(event) {
    if (destroyed || !interactive) return;
    event.preventDefault();
    event.stopPropagation();
    cancelViewAnimation();
    const dy = wheelDeltaPx(event);
    if (!dy) return;
    const base = wheelTargetZoom ?? zoom;
    wheelTargetZoom = clampZoom(base * Math.exp(-dy * WHEEL_ZOOM_PER_PX));
    markInteractionLod();
    if (!wheelRaf) wheelRaf = raf(stepWheelEase);
  }

  function preventGesture(event) {
    event.preventDefault();
  }

  addListener(canvas, 'pointerdown', onPointerDown);
  addListener(canvas, 'pointermove', onPointerMove);
  addListener(canvas, 'pointerup', onPointerUp);
  addListener(canvas, 'pointercancel', onPointerCancel);
  addListener(canvas, 'wheel', onWheel, { passive: false });
  addListener(canvas, 'gesturestart', preventGesture);
  addListener(canvas, 'gesturechange', preventGesture);
  addListener(canvas, 'gestureend', preventGesture);

  function resize() {
    if (destroyed) return;
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
    width = Math.max(1, Math.round(rect.width || canvas.clientWidth || 300));
    height = Math.max(1, Math.round(rect.height || canvas.clientHeight || 300));
    const nextPixelW = Math.round(width * dpr);
    const nextPixelH = Math.round(height * dpr);
    if (nextPixelW !== canvasPixelW || nextPixelH !== canvasPixelH || dpr !== canvasLayoutDpr) {
      canvasPixelW = nextPixelW;
      canvasPixelH = nextPixelH;
      canvasLayoutDpr = dpr;
      canvas.width = nextPixelW;
      canvas.height = nextPixelH;
    }
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    applyProjection();
    scheduleRender();
  }

  function project(lonLat) {
    applyProjection();
    return projection(lonLat) ?? null;
  }

  function invert(x, y) {
    applyProjection();
    const hit = projection.invert([x, y]);
    if (!hit) return null;
    if (!isInsideSphere(x, y)) return null;
    const p = projection(hit);
    if (!p) return null;
    return [hit[0], hit[1]];
  }

  function animateTo(target) {
    cancelAnimation();
    const token = ++animToken;
    const fromRot = getView().rotate;
    const fromZoom = zoom;
    const fromShift = shiftY;
    const toRot = target.rotate ?? fromRot;
    const toZoom = target.zoom != null ? clampZoom(target.zoom) : fromZoom;
    const toShift = target.shiftY ?? fromShift;
    const durationMs = target.durationMs ?? 650;
    const easing = target.easing ?? easeInOutCubic;

    return new Promise((resolve) => {
      const t0 = performance.now();
      function step(now) {
        if (destroyed || token !== animToken) {
          resolve(false);
          return;
        }
        const t = durationMs <= 0 ? 1 : Math.min(1, (now - t0) / durationMs);
        const e = easing(t);
        zoom = fromZoom + (toZoom - fromZoom) * e;
        shiftY = fromShift + (toShift - fromShift) * e;
        rotate = interpolateRotation(fromRot, [toRot[0], toRot[1], toRot[2] ?? 0], e);
        applyProjection();
        scheduleRender();
        if (t < 1) {
          animRaf = raf(step);
        } else {
          animRaf = 0;
          resolve(true);
        }
      }
      animRaf = raf(step);
    });
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (interactionLodTimer) {
      clearTimeout(interactionLodTimer);
      interactionLodTimer = 0;
    }
    cancelAnimation();
    for (const off of cleanups) off();
    cleanups.length = 0;
    activePointers.clear();
    pointerDown = null;
  }

  resize();

  return {
    setView,
    getView,
    setUserPin(lonLat, opts = {}) {
      userPin = lonLat ? [...lonLat] : null;
      userPinOpts = opts;
      scheduleRender();
    },
    setTargetPin(lonLat, opts = {}) {
      targetPin = lonLat ? [...lonLat] : null;
      targetPinOpts = opts;
      scheduleRender();
    },
    setDistanceArc(fromLonLat, toLonLat, opts = {}) {
      if (!fromLonLat || !toLonLat) {
        distanceArc = null;
      } else {
        distanceArc = { from: [...fromLonLat], to: [...toLonLat], ...opts };
      }
      scheduleRender();
    },
    /**
     * Tipps mehrerer Spieler mit Namens-Badge; Distanzlinien zum Ziel-Pin ab `lineProgress > 0`.
     * @param {Array<{ id?: string, lat: number, lon: number, label?: string, color?: string, distKm?: number | null, isSelf?: boolean, isWinner?: boolean }>} pins
     * @param {{ alpha?: number, lineProgress?: number, showDistance?: boolean }} [opts]
     */
    setGuessPins(pins, opts = {}) {
      guessPins = (Array.isArray(pins) ? pins : [])
        .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon))
        .map((p, i) => ({
          id: p.id ?? String(i),
          lonLat: [p.lon, p.lat],
          label: p.label ?? '',
          color: p.color || COLORS.userPin,
          distKm: Number.isFinite(p.distKm) ? p.distKm : null,
          isSelf: !!p.isSelf,
          isWinner: !!p.isWinner,
        }));
      guessPinOpts = {
        alpha: Math.max(0, Math.min(1, opts.alpha ?? 1)),
        lineProgress: Math.max(0, Math.min(1, opts.lineProgress ?? 0)),
        showDistance: !!opts.showDistance,
      };
      scheduleRender();
    },
    getGuessPins() {
      return guessPins.map((p) => ({ ...p, lonLat: [...p.lonLat] }));
    },
    /** `bounds`: sichtbarer Bildbereich (px), z. B. über Block C. */
    setLabels(items, opts = {}) {
      labels = Array.isArray(items) ? items.slice() : [];
      labelBounds = opts.bounds ?? null;
      scheduleRender();
    },
    setLabelOpacity(alpha) {
      labelOpacity = Math.max(0, Math.min(1, alpha));
      scheduleRender();
    },
    setInteractive(bool) {
      interactive = !!bool;
    },
    setLayout,
    setHighlightCountry,
    getHighlightCountry,
    countryFocusView,
    animateTo,
    cancelAnimation,
    isVisible,
    countryLabelsNear,
    getSize() {
      applyProjection();
      const f = frame();
      return {
        width,
        height,
        baseScale,
        top: layout.top,
        bottom: layout.bottom,
        center: [f.cx, f.cy],
      };
    },
    project,
    invert,
    resize,
    render,
    destroy,
  };
}