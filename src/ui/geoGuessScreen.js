import { GAMES, GEO_GUESS_ROUND_SEC, GEO_GUESS_TIMEOUT_PENALTY_KM } from '../config/levels.js';
import { loadGeoGlobe } from '../games/geoGlobeLoader.js';
import {
  advanceRun,
  canUseJoker,
  createGeoGuessRun,
  currentPlace,
  formatKmNumber,
  geoGuessResult,
  isLastPlace,
  scoreGuess,
  useJoker,
} from '../games/geoGuessGen.js';
import {
  formatDistanceKm,
  haversineKm,
  interpolateRotation,
  normalizeLon,
  revealCameraView,
  spiralOffset,
} from '../games/geoMath.js';

const ROUND_MS = GEO_GUESS_ROUND_SEC * 1000;
const START_ZOOM = 1;
/** Etwas Luft zwischen Kugel und Header/Bottom-Leiste bei Zoom 1. */
const GLOBE_RADIUS_FACTOR = 0.96;
/** Fallback-Höhe von Block C (px), solange er nicht messbar ist. */
const INFO_FALLBACK_PX = 220;

/** Auflösung: Rauszoomen, Spiral-Anflug + Reinzoomen, Distanzlinie, Info-Block. */
const REVEAL = {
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

const STOPWATCH_SVG = `<svg class="geo-timer__icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M7 5.4V8l1.7 1.1M5.6 1.5h2.8M7 1.5v1.5M11.2 3.6l.9-.9" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOutCubic = (t) => 1 - (1 - t) ** 3;
const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const clamp01 = (t) => Math.max(0, Math.min(1, t));

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function formatTimerClock(msLeft) {
  const secs = Math.max(0, Math.ceil(msLeft / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

function animationsOff() {
  if (typeof document === 'undefined') return true;
  if (document.documentElement.classList.contains('no-anim')) return true;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * @param {{
 *   onFinish: (result: object) => void,
 *   loadGlobe?: typeof loadGeoGlobe,
 * }} deps
 */
export function createGeoGuessScreen(deps) {
  const loadGlobe = deps.loadGlobe ?? loadGeoGlobe;
  let s = null;
  let canvasEl = null;
  let globe = null;
  let resizeObs = null;
  let observedHost = null;

  function $(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  function start(level, opts = {}) {
    cleanup();
    s = {
      run: createGeoGuessRun(level, opts),
      phase: 'loading',
      loadError: false,
      loadStarted: false,
      pin: null,
      jokerCountry: null,
      roundEndsAt: 0,
      timeLeftMs: ROUND_MS,
      timerRaf: 0,
      revealRaf: 0,
      lastRound: null,
      shownTotalKm: 0,
      token: 0,
    };
  }

  function session() {
    return s;
  }

  /* ——— Markup ——— */

  function metaHtml() {
    const run = s.run;
    return `Level ${run.level} · Ort ${run.index + 1}/${run.places.length} · <span class="geo-num" id="geo-meta-km">${formatKmNumber(s.shownTotalKm)}</span> / ${formatKmNumber(run.limitKm)} km`;
  }

  function jokerPillHtml() {
    return s.jokerCountry
      ? `<span class="geo-joker-pill" data-testid="geo-joker-pill">Land: ${escapeHtml(s.jokerCountry)}</span>`
      : '';
  }

  function infoHtml() {
    const round = s.lastRound;
    const place = currentPlace(s.run);
    if (!round || !place) return '';
    const run = s.run;
    const last = isLastPlace(run);
    const prevTotal = run.totalKm - round.km;
    const pctFrom = Math.min(100, (prevTotal / run.limitKm) * 100);
    const pctTo = Math.min(100, (run.totalKm / run.limitKm) * 100);
    const over = run.totalKm > run.limitKm;
    const note = round.penalty
      ? `<p class="geo-info__note">Zeit abgelaufen · ${formatDistanceKm(GEO_GUESS_TIMEOUT_PENALTY_KM)} Strafe</p>`
      : round.timedOut
        ? '<p class="geo-info__note">Zeit abgelaufen · Pin automatisch festgelegt</p>'
        : '';
    return `
      <div class="geo-info__head">
        <div class="geo-info__place">
          <p class="geo-info__name">${escapeHtml(place.name)}</p>
          <p class="geo-info__country">${escapeHtml(place.country)}</p>
        </div>
        <div class="geo-info__round">
          <p class="geo-info__km geo-num" data-testid="geo-round-km">${formatDistanceKm(round.km)}</p>
          <p class="geo-info__km-label">diese Runde</p>
        </div>
      </div>
      ${note}
      <div class="geo-info__total-row">
        <span>Gesamt im Level</span>
        <span class="geo-num"><span id="geo-info-total">${formatKmNumber(s.shownTotalKm)}</span> / ${formatKmNumber(run.limitKm)} km</span>
      </div>
      <div class="geo-info__bar ${over ? 'is-over' : ''}">
        <span class="geo-info__bar-fill" id="geo-info-bar" style="width:${s.shownTotalKm >= run.totalKm ? pctTo : pctFrom}%"></span>
      </div>
      <button type="button" class="geo-btn-gold geo-info__next" id="geo-next" data-testid="geo-next">${last ? 'Ergebnis' : 'Nächster Ort'}</button>`;
  }

  function renderHtml() {
    if (!s) return '<div class="screen geo-screen" data-screen="geo-guess"></div>';
    const run = s.run;
    const place = currentPlace(run);
    const timeLeft = s.phase === 'guess' ? s.timeLeftMs : s.phase === 'loading' ? ROUND_MS : s.timeLeftMs;
    return `
      <div class="screen game-screen geo-screen" data-screen="geo-guess" data-phase="${s.phase}" id="geo-screen">
        <div class="geo-stage" id="geo-stage">
          <div class="geo-canvas-host" id="geo-canvas-host"></div>
          <div class="geo-loading" id="geo-loading" aria-live="polite">
            ${
              s.loadError
                ? '<p class="geo-loading__text">Globus konnte nicht geladen werden.</p><button type="button" class="geo-btn-glass" id="geo-retry">Erneut versuchen</button>'
                : '<span class="geo-loading__ring" aria-hidden="true"></span><p class="geo-loading__text">Globus wird geladen</p>'
            }
          </div>
        </div>
        <div class="geo-hud geo-hud--top" id="geo-hud-top">
          <div class="geo-top" id="geo-top">
            <button type="button" class="geo-back" id="close-game" aria-label="Zurück">‹</button>
            <div class="geo-top__text">
              <span class="geo-top__name">${GAMES.geoguess.name}</span>
              <span class="geo-top__meta" id="geo-meta">${metaHtml()}</span>
            </div>
          </div>
          <div class="geo-target" id="geo-target">
            <p class="geo-target__label">GESUCHTER ORT</p>
            <p class="geo-target__name" id="geo-target-name" data-testid="geo-target-name">${escapeHtml(place?.name ?? '')}</p>
            <div class="geo-target__joker" id="geo-joker-slot">${jokerPillHtml()}</div>
          </div>
        </div>
        <div class="geo-hud geo-hud--bottom" id="geo-hud-bottom">
          <div class="geo-bottom" id="geo-bottom">
            <div class="geo-timer ${timeLeft <= 10000 ? 'is-low' : ''}" id="geo-timer" role="timer" aria-label="Verbleibende Zeit">
              ${STOPWATCH_SVG}
              <span class="geo-timer__value geo-num" id="geo-timer-value">${formatTimerClock(timeLeft)}</span>
              <span class="geo-timer__unit">SEK</span>
              <span class="geo-timer__line" aria-hidden="true"><span class="geo-timer__fill" id="geo-timer-fill" style="transform:scaleX(${clamp01(timeLeft / ROUND_MS)})"></span></span>
            </div>
            <div class="geo-actions">
              <button type="button" class="geo-joker" id="geo-joker" data-testid="geo-joker">
                <span>Joker</span><span class="geo-joker__count geo-num" id="geo-joker-count">${run.jokersLeft}</span>
              </button>
              <button type="button" class="geo-btn-gold geo-confirm" id="geo-confirm" data-testid="geo-confirm">Festlegen</button>
              <span aria-hidden="true"></span>
            </div>
          </div>
        </div>
        <div class="geo-info" id="geo-info" data-testid="geo-info">${s.phase === 'info' ? infoHtml() : ''}</div>
      </div>`;
  }

  /* ——— DOM-Sync ohne Re-Render (Canvas & Animationen bleiben stabil) ——— */

  function syncDom() {
    if (!s) return;
    const screen = $('geo-screen');
    if (!screen) return;
    screen.dataset.phase = s.phase;
    const meta = $('geo-meta');
    if (meta) meta.innerHTML = metaHtml();
    const name = $('geo-target-name');
    const place = currentPlace(s.run);
    if (name && place) name.textContent = place.name;
    const slot = $('geo-joker-slot');
    if (slot) slot.innerHTML = jokerPillHtml();
    const joker = $('geo-joker');
    if (joker) joker.disabled = s.phase !== 'guess' || !canUseJoker(s.run);
    const count = $('geo-joker-count');
    if (count) count.textContent = String(s.run.jokersLeft);
    const confirm = $('geo-confirm');
    if (confirm) confirm.disabled = s.phase !== 'guess' || !s.pin;
    updateTimerDom();
  }

  function updateTimerDom() {
    const value = $('geo-timer-value');
    if (value) value.textContent = formatTimerClock(s.timeLeftMs);
    const fill = $('geo-timer-fill');
    if (fill) fill.style.transform = `scaleX(${clamp01(s.timeLeftMs / ROUND_MS)})`;
    $('geo-timer')?.classList.toggle('is-low', s.timeLeftMs <= 10000);
  }

  /* ——— Bindung & Laden ——— */

  function ensureCanvas() {
    if (!canvasEl && typeof document !== 'undefined') {
      canvasEl = document.createElement('canvas');
      canvasEl.className = 'geo-canvas';
      canvasEl.setAttribute('aria-label', 'Globus');
      canvasEl.dataset.testid = 'geo-canvas';
    }
    return canvasEl;
  }

  function fitCanvasToHost() {
    const host = $('geo-canvas-host');
    if (!host || !canvasEl) return;
    canvasEl.style.width = `${host.clientWidth}px`;
    canvasEl.style.height = `${host.clientHeight}px`;
    globe?.resize();
    globe?.setLayout(measureGuessLayout());
  }

  /**
   * Freier Bereich für die Kugel bei Zoom 1: unter dem Ortsnamen, über Timer/Buttons.
   * offset* statt getBoundingClientRect, damit Ein-/Ausblend-Transforms nicht mitzählen.
   */
  function measureGuessLayout() {
    const target = $('geo-target');
    const name = $('geo-target-name');
    const hudBottom = $('geo-hud-bottom');
    const bottom = $('geo-bottom');
    // Lange Ortsnamen (2 Zeilen) dürfen über die Kugel ragen; die Kugel bleibt pro Runde gleich groß.
    let extraLines = 0;
    if (name?.offsetHeight && typeof getComputedStyle === 'function') {
      const cs = getComputedStyle(name);
      const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.15;
      if (lineH > 0) extraLines = Math.max(0, name.offsetHeight - lineH * 1.05);
    }
    const top = target ? (target.offsetTop || 0) + (target.offsetHeight || 0) - extraLines : 0;
    const bottomInset = hudBottom && bottom ? (hudBottom.offsetHeight || 0) - (bottom.offsetTop || 0) : 0;
    return { top: top + 4, bottom: Math.max(0, bottomInset) + 6 };
  }

  /** Freier Bereich in der Auflösung: unter der Kopfzeile, über Block C. */
  function measureRevealArea(size) {
    const topBar = $('geo-top');
    const info = $('geo-info');
    const top = topBar ? (topBar.offsetTop || 0) + (topBar.offsetHeight || 0) + 8 : 48;
    const infoTop = info?.offsetHeight ? info.offsetTop : size.height - INFO_FALLBACK_PX;
    const bottom = Math.max(top + 120, Math.min(size.height, infoTop - 10));
    return { top, bottom, centerY: (top + bottom) / 2, radius: Math.min(size.width, bottom - top) / 2 };
  }

  function bind(root) {
    if (!s) return;
    const host = root.querySelector('#geo-canvas-host');
    const canvas = ensureCanvas();
    if (host && canvas) {
      if (canvas.parentNode !== host) host.appendChild(canvas);
      fitCanvasToHost();
      if (typeof ResizeObserver === 'function' && observedHost !== host) {
        resizeObs?.disconnect();
        resizeObs = new ResizeObserver(() => fitCanvasToHost());
        resizeObs.observe(host);
        for (const id of ['geo-hud-top', 'geo-hud-bottom']) {
          const el = root.querySelector(`#${id}`);
          if (el) resizeObs.observe(el);
        }
        observedHost = host;
      }
    }
    root.querySelector('#geo-joker')?.addEventListener('click', onJoker);
    root.querySelector('#geo-confirm')?.addEventListener('click', onConfirm);
    root.querySelector('#geo-retry')?.addEventListener('click', () => {
      if (!s) return;
      s.loadError = false;
      s.loadStarted = false;
      deps.requestRender?.();
    });
    bindNext(root);
    syncDom();
    if (s.phase === 'loading' && !s.loadStarted) void load();
  }

  function bindNext(root) {
    root.querySelector('#geo-next')?.addEventListener('click', onNext);
  }

  async function load() {
    const sess = s;
    sess.loadStarted = true;
    try {
      const { createGeoGlobe, worldData } = await loadGlobe();
      if (s !== sess) return;
      const canvas = ensureCanvas();
      fitCanvasToHost();
      globe = createGeoGlobe(canvas, worldData, { onTap, radiusFactor: GLOBE_RADIUS_FACTOR });
      globe.setLayout(measureGuessLayout());
      globe.setView({ rotate: [randomStartLon(), 18, 0], zoom: START_ZOOM, shiftY: 0 });
      startRound();
    } catch {
      if (s !== sess) return;
      sess.loadError = true;
      deps.requestRender?.();
    }
  }

  function randomStartLon() {
    const place = currentPlace(s.run);
    const base = place ? place.coord[0] : 0;
    return normalizeLon(base + 110 + Math.random() * 140);
  }

  /* ——— Rate-Phase ——— */

  function startRound() {
    s.phase = 'guess';
    s.pin = null;
    s.jokerCountry = null;
    s.lastRound = null;
    s.timeLeftMs = ROUND_MS;
    s.roundEndsAt = performance.now() + ROUND_MS;
    if (globe) {
      globe.setUserPin(null);
      globe.setTargetPin(null);
      globe.setDistanceArc(null);
      globe.setLabels([]);
      globe.setLabelOpacity(0);
      globe.setHighlightCountry(null, { instant: animationsOff() });
      globe.setInteractive(true);
    }
    const info = $('geo-info');
    if (info) info.innerHTML = '';
    syncDom();
    startTimer();
  }

  function startTimer() {
    stopTimer();
    const sess = s;
    const tick = () => {
      if (s !== sess || sess.phase !== 'guess') return;
      sess.timeLeftMs = Math.max(0, sess.roundEndsAt - performance.now());
      updateTimerDom();
      if (sess.timeLeftMs <= 0) {
        lockIn({ timedOut: true });
        return;
      }
      sess.timerRaf = requestAnimationFrame(tick);
    };
    sess.timerRaf = requestAnimationFrame(tick);
    // rAF pausiert im Hintergrund; der Fallback sorgt dafür, dass 0:00 trotzdem auslöst.
    sess.timerTimeout = setTimeout(() => {
      if (s === sess && sess.phase === 'guess') tick();
    }, ROUND_MS + 50);
  }

  function stopTimer() {
    if (!s) return;
    if (s.timerRaf) cancelAnimationFrame(s.timerRaf);
    if (s.timerTimeout) clearTimeout(s.timerTimeout);
    s.timerRaf = 0;
    s.timerTimeout = 0;
  }

  function onTap(lonLat) {
    if (!s || s.phase !== 'guess') return;
    s.pin = [lonLat[0], lonLat[1]];
    globe?.setUserPin(s.pin);
    syncDom();
  }

  function onJoker() {
    if (!s || s.phase !== 'guess') return;
    const res = useJoker(s.run);
    if (!res.ok) return;
    s.jokerCountry = res.country;
    syncDom();
    focusJokerCountry(res.countryIso);
  }

  /** Land in Amethyst hervorheben und weich hindrehen (Kernland, Zoom nach Landesgröße). */
  function focusJokerCountry(iso) {
    if (!globe || iso == null) return;
    const instant = animationsOff();
    globe.setHighlightCountry(iso, { instant });
    const view = globe.countryFocusView(iso);
    if (!view) return;
    if (instant) globe.setView(view);
    else void globe.animateTo({ ...view, durationMs: REVEAL.jokerMs });
  }

  function onConfirm() {
    if (!s || s.phase !== 'guess' || !s.pin) return;
    lockIn({ timedOut: false });
  }

  function lockIn({ timedOut }) {
    if (!s || s.phase !== 'guess') return;
    stopTimer();
    if (timedOut) s.timeLeftMs = 0;
    const round = scoreGuess(s.run, s.pin, { timedOut });
    s.lastRound = round;
    s.phase = 'reveal';
    globe?.setInteractive(false);
    globe?.cancelAnimation();
    syncDom();
    playReveal();
  }

  /* ——— Auflösung ——— */

  function playReveal() {
    const sess = s;
    const token = ++sess.token;
    const place = currentPlace(sess.run);
    const round = sess.lastRound;
    const target = place.coord;
    const guess = round.guess;
    const instant = animationsOff();
    const T = (ms) => (instant ? 0 : ms);

    if (!globe) {
      showInfo(sess, instant);
      return;
    }

    const size = globe.getSize();
    // Block C vorab (unsichtbar) befüllen, damit seine Höhe für die Kamera messbar ist.
    const infoEl = $('geo-info');
    if (infoEl && !infoEl.innerHTML.trim()) infoEl.innerHTML = infoHtml();
    const area = measureRevealArea(size);
    const startView = globe.getView();
    const endShift = area.centerY - size.center[1];
    const outRot = [target[0], Math.max(-60, Math.min(60, target[1])), 0];
    const fit = revealCameraView(guess, target, { baseScale: size.baseScale, focusRadiusPx: area.radius });
    const fitZoom = fit.zoom;
    const visibleKm = 6371 * Math.asin(Math.min(1, area.radius / (size.baseScale * fitZoom)));
    const focus = guess && haversineKm(fit.rotate, guess) <= visibleKm ? [target, guess] : [target];
    const labels = globe.countryLabelsNear(focus, {
      radiusKm: Math.max(500, Math.min(3600, visibleKm * 1.2)),
      anchorMaxKm: visibleKm * 0.55,
      limit: 14,
    });
    globe.setLabels(labels, { bounds: { top: area.top, bottom: area.bottom } });
    globe.setLabelOpacity(0);
    globe.setDistanceArc(null);

    const outMs = T(REVEAL.outMs);
    const flyMs = T(REVEAL.flyMs);
    const landAt = outMs + flyMs;
    const flareMs = T(REVEAL.flareMs);
    const arcStart = landAt + T(REVEAL.arcDelayMs);
    const arcMs = T(REVEAL.arcMs);
    const infoAt = landAt + T(REVEAL.infoDelayMs);
    const endAt = Math.max(landAt + flareMs, arcStart + arcMs, infoAt) + 16;
    const spiralR = Math.min(size.width, size.height) * 0.36;
    const arcLabel = guess ? formatDistanceKm(round.km) : null;
    let infoShown = false;
    const t0 = performance.now();

    const frame = (now) => {
      if (s !== sess || sess.token !== token || !globe) return;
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
        // 2) Gleichzeitig: Reinzoomen auf Ziel + Pin (Mitte über Block C), Labels einblenden, Spiral-Anflug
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

      // 3) Distanzlinie mit km-Badge
      if (guess && t >= arcStart) {
        const ka = arcMs > 0 ? clamp01((t - arcStart) / arcMs) : 1;
        globe.setDistanceArc(guess, target, { progress: easeOutCubic(ka), label: arcLabel });
      }

      // 4) Info-Block C
      if (!infoShown && t >= infoAt) {
        infoShown = true;
        showInfo(sess, instant);
      }

      if (t < endAt) {
        sess.revealRaf = requestAnimationFrame(frame);
      } else {
        sess.revealRaf = 0;
        globe.setTargetPin(target, { alpha: 1, ringAlpha: 0.4, ringProgress: 1 });
        if (guess) globe.setDistanceArc(guess, target, { progress: 1, label: arcLabel });
        globe.setLabelOpacity(0.9);
        globe.setInteractive(true);
      }
    };
    if (instant) frame(performance.now());
    else sess.revealRaf = requestAnimationFrame(frame);
  }

  function showInfo(sess, instant) {
    if (s !== sess) return;
    sess.phase = 'info';
    const info = $('geo-info');
    if (info) {
      info.innerHTML = infoHtml();
      bindNext(info);
    }
    syncDom();
    countUp(sess, instant);
  }

  function countUp(sess, instant) {
    const run = sess.run;
    const from = sess.shownTotalKm;
    const to = run.totalKm;
    const durMs = instant ? 0 : REVEAL.countMs;
    const t0 = performance.now();
    const apply = (val) => {
      sess.shownTotalKm = val;
      const txt = formatKmNumber(val);
      const metaKm = $('geo-meta-km');
      if (metaKm) metaKm.textContent = txt;
      const total = $('geo-info-total');
      if (total) total.textContent = txt;
      const bar = $('geo-info-bar');
      if (bar) bar.style.width = `${Math.min(100, (val / run.limitKm) * 100)}%`;
    };
    const step = (now) => {
      if (s !== sess) return;
      const k = durMs > 0 ? clamp01((now - t0) / durMs) : 1;
      apply(Math.round(from + (to - from) * easeOutCubic(k)));
      if (k < 1) sess.countRaf = requestAnimationFrame(step);
      else sess.countRaf = 0;
    };
    if (durMs <= 0) step(t0);
    else sess.countRaf = requestAnimationFrame(step);
  }

  function onNext() {
    if (!s || s.phase !== 'info') return;
    if (s.countRaf) cancelAnimationFrame(s.countRaf);
    s.shownTotalKm = s.run.totalKm;
    if (!advanceRun(s.run)) {
      s.phase = 'done';
      const result = geoGuessResult(s.run);
      deps.onFinish(result);
      return;
    }
    if (s.revealRaf) cancelAnimationFrame(s.revealRaf);
    s.revealRaf = 0;
    if (globe) {
      const view = { rotate: [randomStartLon(), 18, 0], zoom: START_ZOOM, shiftY: 0 };
      if (animationsOff()) globe.setView(view);
      else void globe.animateTo({ ...view, durationMs: REVEAL.nextViewMs });
    }
    startRound();
  }

  function cleanup() {
    if (s) {
      stopTimer();
      if (s.revealRaf) cancelAnimationFrame(s.revealRaf);
      if (s.countRaf) cancelAnimationFrame(s.countRaf);
      s.token++;
    }
    resizeObs?.disconnect();
    resizeObs = null;
    observedHost = null;
    globe?.destroy();
    globe = null;
    canvasEl?.remove();
    canvasEl = null;
    s = null;
  }

  return {
    start,
    renderHtml,
    bind,
    cleanup,
    session,
    // Für Tests/Automatisierung
    _tap: onTap,
    _confirm: onConfirm,
    _joker: onJoker,
    _next: onNext,
    _timeout: () => lockIn({ timedOut: true }),
    _globe: () => globe,
  };
}
