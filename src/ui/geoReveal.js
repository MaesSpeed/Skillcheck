import { haversineKm, interpolateRotation, revealCameraView, spiralOffset } from '../games/geoMath.js';

/** Auflösung: Rauszoomen, Spiral-Anflug + Reinzoomen, Distanzlinie, Info-Block. */
export const REVEAL = {
  outMs: 850,
  flyMs: 2600,
  flareMs: 560,
  arcDelayMs: 120,
  arcMs: 700,
  infoDelayMs: 520,
  countMs: 850,
  nextViewMs: 700,
  jokerMs: 750,
};

/** Gesamtdauer der Ziel-Auflösungsanimation (ms), 0 bei instant. */
export function revealAnimationDurationMs(instant = false) {
  if (instant) return 0;
  const landAt = REVEAL.outMs + REVEAL.flyMs;
  const arcStart = landAt + REVEAL.arcDelayMs;
  return Math.max(landAt + REVEAL.flareMs, arcStart + REVEAL.arcMs, landAt + REVEAL.infoDelayMs) + 16;
}

export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOutCubic = (t) => 1 - (1 - t) ** 3;
export const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
export const clamp01 = (t) => Math.max(0, Math.min(1, t));

export function animationsOff() {
  if (typeof document === 'undefined') return true;
  if (document.documentElement.classList.contains('no-anim')) return true;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Zielflug: auf die volle Kugel rauszoomen, dann den Ziel-Pin auf einer Orbital-Spirale einfliegen lassen,
 * gleichzeitig auf Ziel + Tipps reinzoomen (Mitte über dem Info-Block) und Landesnamen einblenden.
 * `onArc(k)` läuft ab kurz nach der Landung bis k = 1, `onInfo()` einmal zum Einblenden des Info-Blocks.
 * @param {ReturnType<typeof import('../games/geoGlobe.js').createGeoGlobe>} globe
 * @param {{
 *   target: [number, number],
 *   guesses?: Array<[number, number]>,
 *   area: { top: number, bottom: number, centerY: number, radius: number },
 *   instant?: boolean,
 *   onArc?: ((k: number) => void) | null,
 *   onInfo?: () => void,
 * }} opts
 * @returns {() => void} bricht die Animation ab
 */
export function playTargetReveal(globe, { target, guesses = [], area, instant = false, onArc = null, onInfo }) {
  const T = (ms) => (instant ? 0 : ms);
  const size = globe.getSize();
  const startView = globe.getView();
  const endShift = area.centerY - size.center[1];
  const outRot = [target[0], Math.max(-60, Math.min(60, target[1])), 0];
  // Der weiteste Tipp bestimmt Zoom und Bildmitte; nähere Tipps liegen damit meist mit im Bild.
  let far = null;
  for (const g of guesses) if (!far || haversineKm(g, target) > haversineKm(far, target)) far = g;
  const fit = revealCameraView(far, target, { baseScale: size.baseScale, focusRadiusPx: area.radius });
  const fitZoom = fit.zoom;
  const visibleKm = 6371 * Math.asin(Math.min(1, area.radius / (size.baseScale * fitZoom)));
  const focus = [target, ...guesses.filter((g) => haversineKm(fit.rotate, g) <= visibleKm)];
  const labels = globe.countryLabelsNear(focus, {
    radiusKm: Math.max(500, Math.min(3600, visibleKm * 1.2)),
    anchorMaxKm: visibleKm * 0.55,
    limit: 14,
  });
  globe.setLabels(labels, { bounds: { top: area.top, bottom: area.bottom } });
  globe.setLabelOpacity(0);

  const outMs = T(REVEAL.outMs);
  const flyMs = T(REVEAL.flyMs);
  const landAt = outMs + flyMs;
  const flareMs = T(REVEAL.flareMs);
  const arcStart = landAt + T(REVEAL.arcDelayMs);
  const arcMs = T(REVEAL.arcMs);
  const infoAt = landAt + T(REVEAL.infoDelayMs);
  const endAt = Math.max(landAt + flareMs, arcStart + arcMs, infoAt) + 16;
  const spiralR = Math.min(size.width, size.height) * 0.36;
  let infoShown = false;
  let raf = 0;
  let cancelled = false;
  const t0 = performance.now();

  const frame = (now) => {
    if (cancelled) return;
    const t = instant ? endAt : now - t0;

    // 1) Rauszoomen auf die volle Kugel und Richtung Ziel drehen
    if (t < outMs) {
      const e = easeInOutCubic(clamp01(t / outMs));
      globe.setView({
        rotate: interpolateRotation(startView.rotate, outRot, e),
        zoom: startView.zoom + (1 - startView.zoom) * e,
        shiftY: startView.shiftY * (1 - e),
      });
    } else {
      // 2) Gleichzeitig: Reinzoomen auf Ziel + Tipps, Labels einblenden, Spiral-Anflug
      const k = flyMs > 0 ? clamp01((t - outMs) / flyMs) : 1;
      const e = easeInOutCubic(k);
      globe.setView({
        rotate: interpolateRotation(outRot, fit.rotate, e),
        zoom: 1 + (fitZoom - 1) * e,
        shiftY: endShift * e,
      });
      globe.setLabelOpacity(easeInOutSine(clamp01((k - 0.3) / 0.5)) * 0.9);
    }

    const kFly = flyMs > 0 ? clamp01((t - outMs) / flyMs) : t >= outMs ? 1 : 0;
    const landed = t >= landAt;
    const pinOpts = { alpha: 0 };
    if (t >= outMs) {
      const spiralK = easeInOutSine(kFly);
      let [dx, dy] = spiralOffset(spiralK, spiralR);
      const p = globe.project(target);
      if (p && !landed) {
        const m = 14;
        dx = Math.max(m, Math.min(size.width - m, p[0] + dx)) - p[0];
        dy = Math.max(m, Math.min(size.height - m, p[1] + dy)) - p[1];
      }
      const flareK = flareMs > 0 ? clamp01((t - landAt) / flareMs) : landed ? 1 : 0;
      Object.assign(pinOpts, {
        alpha: easeOutCubic(clamp01(kFly / 0.12)),
        offsetX: landed ? 0 : dx,
        offsetY: landed ? 0 : dy,
        scale: landed ? 1 + 0.28 * Math.sin(flareK * Math.PI) : 1.08,
        ringAlpha: landed ? 0.9 - 0.5 * flareK : 0.9 * easeOutCubic(clamp01(kFly / 0.2)),
        ringProgress: spiralK,
        ringRotation: (t - outMs) * 0.0024,
        flareProgress: landed && flareK < 1 ? flareK : null,
      });
    }
    globe.setTargetPin(target, pinOpts);

    // 3) Distanzlinie(n)
    if (onArc && t >= arcStart) onArc(easeOutCubic(arcMs > 0 ? clamp01((t - arcStart) / arcMs) : 1));

    // 4) Info-Block
    if (!infoShown && t >= infoAt) {
      infoShown = true;
      onInfo?.();
      if (cancelled) return;
    }

    if (t < endAt) {
      raf = requestAnimationFrame(frame);
    } else {
      raf = 0;
      globe.setTargetPin(target, { alpha: 1, ringAlpha: 0.4, ringProgress: 1 });
      onArc?.(1);
      globe.setLabelOpacity(0.9);
      globe.setInteractive(true);
    }
  };
  if (instant) frame(performance.now());
  else raf = requestAnimationFrame(frame);

  return () => {
    cancelled = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
}
