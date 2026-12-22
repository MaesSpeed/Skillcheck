import { geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import {
  formatDistanceKm,
  greatCirclePoints,
  haversineKm,
  normalizeLon,
} from './geoMath.js';

export const TAP_MOVE_PX = 8;
export const TAP_MAX_MS = 260;
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 6;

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
};

/**
 * @param {HTMLCanvasElement} canvas
 * @param {import('topojson-specification').Topology} worldData
 * @param {{
 *   onTap?: (lonLat: [number, number]) => void,
 *   minZoom?: number,
 *   maxZoom?: number,
 *   baseScale?: number,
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

  let userPin = null;
  let userPinOpts = {};
  let targetPin = null;
  let targetPinOpts = {};
  let distanceArc = null;
  let labels = [];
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

  const projection = geoOrthographic().clipAngle(90);
  const path = geoPath(projection);
  const graticule = geoGraticule10();

  const cleanups = [];

  function addListener(target, type, handler, opts) {
    target.addEventListener(type, handler, opts);
    cleanups.push(() => target.removeEventListener(type, handler, opts));
  }

  function applyProjection() {
    const r = Math.min(width, height) / 2;
    baseScale = options.baseScale ?? r;
    projection
      .scale(baseScale * zoom)
      .translate([width / 2, height / 2])
      .rotate([-rotate[0], -rotate[1], rotate[2] ?? gamma]);
  }

  function getView() {
    return {
      rotate: [rotate[0], rotate[1], rotate[2] ?? gamma],
      zoom,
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
    const cx = width / 2;
    const cy = height / 2;
    const r = sphereRadiusPx();
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  }

  function render() {
    if (destroyed) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    applyProjection();
    const cx = width / 2;
    const cy = height / 2;
    const r = sphereRadiusPx();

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
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    path(graticule);
    ctx.stroke();

    ctx.fillStyle = COLORS.land;
    ctx.beginPath();
    path(countries);
    ctx.fill();

    ctx.strokeStyle = COLORS.coast;
    ctx.lineWidth = 1;
    ctx.beginPath();
    path(countries);
    ctx.stroke();

    ctx.strokeStyle = COLORS.border;
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    path(countries);
    ctx.stroke();

    path.context(null);

    if (distanceArc?.from && distanceArc?.to) {
      drawDistanceArc(ctx, distanceArc);
    }

    if (targetPin) drawTargetPin(ctx, targetPin, targetPinOpts);
    if (userPin) drawUserPin(ctx, userPin, userPinOpts);

    if (labels.length && labelOpacity > 0) {
      drawLabels(ctx, labels, labelOpacity);
    }

    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.atmosphere;
    ctx.lineWidth = Math.max(1.5, r * 0.018);
    ctx.stroke();
    ctx.restore();
  }

  function drawDistanceArc(ctx, arc) {
    const progress = Math.max(0, Math.min(1, arc.progress ?? 1));
    const pts = greatCirclePoints(arc.from, arc.to, 64);
    const visible = pts.slice(0, Math.max(2, Math.floor((pts.length - 1) * progress) + 1));
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(255, 200, 87, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < visible.length; i++) {
      const p = projection(visible[i]);
      if (!p) continue;
      if (i === 0) ctx.moveTo(p[0], p[1]);
      else ctx.lineTo(p[0], p[1]);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const label = arc.label ?? formatDistanceKm(haversineKm(arc.from, arc.to));
    const mid = visible[Math.floor(visible.length / 2)];
    const mp = mid ? projection(mid) : null;
    if (mp && progress >= 0.35) {
      drawKmPill(ctx, mp[0], mp[1], label);
    }
    ctx.restore();
  }

  function drawKmPill(ctx, x, y, text) {
    ctx.save();
    ctx.font = '600 11px system-ui, sans-serif';
    const padX = 8;
    const padY = 4;
    const w = ctx.measureText(text).width + padX * 2;
    const h = 18;
    const rx = 9;
    const left = x - w / 2;
    const top = y - h / 2;
    ctx.fillStyle = 'rgba(11, 15, 32, 0.88)';
    ctx.strokeStyle = 'rgba(255, 200, 87, 0.55)';
    ctx.lineWidth = 1;
    roundRect(ctx, left, top, w, h, rx);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 200, 87, 0.95)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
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

  function drawUserPin(ctx, lonLat, opts) {
    const p = projection(lonLat);
    if (!p) return;
    const radius = opts.radius ?? 6;
    ctx.save();
    ctx.fillStyle = COLORS.userPin;
    ctx.shadowColor = 'rgba(46, 211, 198, 0.55)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(p[0], p[1], radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawTargetPin(ctx, lonLat, opts) {
    const p = projection(lonLat);
    if (!p) return;
    const alpha = opts.alpha ?? 1;
    const scale = opts.scale ?? 1;
    const ox = opts.offsetX ?? 0;
    const oy = opts.offsetY ?? 0;
    const x = p[0] + ox;
    const y = p[1] + oy;
    const radius = 7 * scale;
    ctx.save();
    ctx.globalAlpha = alpha;

    const ringProgress = opts.ringProgress;
    if (ringProgress != null && ringProgress > 0) {
      ctx.strokeStyle = `rgba(246, 196, 83, ${0.35 * ringProgress})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, radius + 6 + ringProgress * 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    const sparkle = opts.sparkleProgress;
    if (sparkle != null && sparkle > 0) {
      ctx.fillStyle = `rgba(255, 230, 160, ${0.6 * sparkle})`;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + sparkle * Math.PI * 2;
        const dist = radius + 4 + sparkle * 6;
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * dist, y + Math.sin(a) * dist, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = COLORS.targetPin;
    ctx.shadowColor = 'rgba(246, 196, 83, 0.5)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawLabels(ctx, items, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '500 11px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 220, 150, 0.92)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (const item of items) {
      const lonLat = item.lonLat ?? item;
      const text = item.text ?? '';
      const p = projection(lonLat);
      if (!p || !text) continue;
      ctx.fillText(text, p[0], p[1] - 10);
    }
    ctx.restore();
  }

  function pointerCoords(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * width,
      y: ((event.clientY - rect.top) / rect.height) * height,
    };
  }

  function dragSensitivity() {
    return 0.35 / zoom;
  }

  function cancelAnimation() {
    animToken++;
    if (animRaf) {
      caf(animRaf);
      animRaf = 0;
    }
  }

  function userInterrupted() {
    cancelAnimation();
  }

  function onPointerDown(event) {
    if (destroyed || !interactive) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    userInterrupted();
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
        rotate = [
          normalizeLon(rotate[0] + dx * k),
          Math.max(-85, Math.min(85, rotate[1] - dy * k)),
          rotate[2] ?? 0,
        ];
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

  function onWheel(event) {
    if (destroyed || !interactive) return;
    userInterrupted();
    const delta = -event.deltaY * 0.0015;
    zoom = clampZoom(zoom * (1 + delta));
    applyProjection();
    scheduleRender();
    event.preventDefault();
    event.stopPropagation();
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
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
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
    const toRot = target.rotate ?? fromRot;
    const toZoom = target.zoom != null ? clampZoom(target.zoom) : fromZoom;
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
        const rot = [
          fromRot[0] + (toRot[0] - fromRot[0]) * e,
          fromRot[1] + (toRot[1] - fromRot[1]) * e,
          fromRot[2] + (toRot[2] - fromRot[2]) * e,
        ];
        zoom = fromZoom + (toZoom - fromZoom) * e;
        rotate = rot;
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
    setLabels(items) {
      labels = Array.isArray(items) ? items.slice() : [];
      scheduleRender();
    },
    setLabelOpacity(alpha) {
      labelOpacity = Math.max(0, Math.min(1, alpha));
      scheduleRender();
    },
    setInteractive(bool) {
      interactive = !!bool;
    },
    animateTo,
    cancelAnimation,
    project,
    invert,
    resize,
    render,
    destroy,
  };
}