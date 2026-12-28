/**
 * Tageschallenge Geo: drei Orte, 25 s, kein Joker, auto weiter nach Auflösung.
 */
import { loadGeoGlobe } from '../geoGlobeLoader.js';
import { haversineKm } from '../geoMath.js';
import { GEO_DUEL_ROUND_MS } from '../geoDuel.js';
import { GEO_GUESS_TIMEOUT_PENALTY_KM } from '../../config/levels.js';
import {
  escapeHtml,
  formatTimerClock,
  GLOBE_RADIUS_FACTOR,
  measureGuessLayout,
  STOPWATCH_SVG,
} from '../../ui/geoGuessScreen.js';
import { formatDistanceKm, normalizeLon } from '../geoMath.js';
import { formatKmNumber } from '../geoGuessGen.js';
import {
  animationsOff,
  clamp01,
  playTargetReveal,
  revealAnimationDurationMs,
} from '../../ui/geoReveal.js';

const POST_REVEAL_PAUSE_MS = 1200;
const TICK_MS = 50;
const INFO_FALLBACK_PX = 220;

function measureTcRevealArea(globe, $) {
  const size = globe?.getSize() ?? { width: 375, height: 500 };
  const topBar = $('tc-geo-target');
  const info = $('tc-geo-info');
  const top = topBar ? (topBar.offsetTop || 0) + (topBar.offsetHeight || 0) + 8 : 80;
  const infoTop = info?.offsetHeight ? info.offsetTop : size.height - INFO_FALLBACK_PX;
  const bottom = Math.max(top + 120, Math.min(size.height, infoTop - 10));
  return {
    top,
    bottom,
    centerY: (top + bottom) / 2,
    radius: Math.min(size.width, bottom - top) / 2,
  };
}

function confirmButtonHtml(s) {
  const disabled = s.phase !== 'guess' || !s.pin;
  return `<button type="button" class="geo-btn-gold geo-confirm" id="tc-geo-confirm" data-testid="tc-geo-confirm"${disabled ? ' disabled' : ''}>Festlegen</button>`;
}

/**
 * @param {{
 *   places: object[],
 *   onDone: (totalKm: number) => void,
 *   loadGlobe?: typeof loadGeoGlobe,
 *   now?: () => number,
 * }} opts
 */
function resolveLoadGlobe(opts) {
  if (opts.loadGlobe) return opts.loadGlobe;
  try {
    const hook = typeof globalThis !== 'undefined' ? globalThis.__skillcheck?._testGeoLoader : null;
    if (hook) return hook;
  } catch {
    /* ignore */
  }
  return loadGeoGlobe;
}

export function createTageschallengeGeoStation(opts) {
  const now = opts.now ?? (() => performance.now());

  /** @type {Record<string, any> | null} */
  let s = null;
  let canvasEl = null;
  let globe = null;
  let resizeObs = null;
  let observedHost = null;
  let tickTimer = null;
  let advanceTimer = null;

  const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

  function place() {
    return s?.places[s.placeIndex] ?? null;
  }

  function start(places) {
    cleanup();
    s = {
      places: places ?? [],
      placeIndex: 0,
      totalKm: 0,
      phase: 'loading',
      loadError: false,
      loadStarted: false,
      pin: null,
      roundEndsAt: 0,
      timeLeftMs: GEO_DUEL_ROUND_MS,
      lastRound: null,
      revealCancel: null,
    };
  }

  function renderHtml() {
    if (!s) return '<div class="tc-geo geo-screen" data-testid="tc-geo"></div>';
    const p = place();
    const timeLeft = s.phase === 'guess' ? s.timeLeftMs : GEO_DUEL_ROUND_MS;
    const meta = `${s.placeIndex + 1}/${s.places.length} · <span class="geo-num">${formatKmNumber(s.totalKm)}</span> km`;

    const info =
      s.phase === 'reveal' && s.lastRound && p
        ? `
      <div class="geo-info__head">
        <div class="geo-info__place">
          <p class="geo-info__name">${escapeHtml(p.name)}</p>
          <p class="geo-info__country">${escapeHtml(p.country)}</p>
        </div>
        <div class="geo-info__round">
          <p class="geo-info__km geo-num">${formatDistanceKm(s.lastRound.km)}</p>
          <p class="geo-info__km-label">diese Runde</p>
        </div>
      </div>
      ${s.lastRound.penalty ? `<p class="geo-info__note">Zeit abgelaufen · Strafe</p>` : ''}`
        : '';

    return `
      <div class="tc-geo geo-screen" data-phase="${s.phase}" id="tc-geo-screen" data-testid="tc-geo">
        <div class="geo-stage" id="tc-geo-stage">
          <div class="geo-canvas-host" id="tc-geo-canvas-host"></div>
          <div class="geo-loading" id="tc-geo-loading" aria-live="polite">
            ${
              s.loadError
                ? '<p class="geo-loading__text">Globus konnte nicht geladen werden.</p><button type="button" class="geo-btn-glass" id="tc-geo-retry">Erneut versuchen</button>'
                : '<span class="geo-loading__ring" aria-hidden="true"></span><p class="geo-loading__text">Globus wird geladen</p>'
            }
          </div>
        </div>
        <div class="geo-hud geo-hud--top" id="tc-geo-hud-top">
          <div class="geo-top tc-geo-top" id="tc-geo-top">
            <span class="geo-top__meta tc-geo-meta" id="tc-geo-meta">${meta}</span>
          </div>
          <div class="geo-target" id="tc-geo-target">
            <p class="geo-target__label">GESUCHTER ORT</p>
            <p class="geo-target__name" id="tc-geo-target-name">${escapeHtml(p?.name ?? '')}</p>
          </div>
        </div>
        <div class="geo-hud geo-hud--bottom" id="tc-geo-hud-bottom">
          <div class="geo-bottom" id="tc-geo-bottom">
            <div class="geo-timer ${timeLeft <= 10000 ? 'is-low' : ''}" id="tc-geo-timer">
              ${STOPWATCH_SVG}
              <span class="geo-timer__value geo-num" id="tc-geo-timer-value">${formatTimerClock(timeLeft)}</span>
              <span class="geo-timer__unit">SEK</span>
              <span class="geo-timer__line" aria-hidden="true"><span class="geo-timer__fill" id="tc-geo-timer-fill" style="transform:scaleX(${clamp01(timeLeft / GEO_DUEL_ROUND_MS)})"></span></span>
            </div>
            <div class="geo-duel-action" id="tc-geo-action">${confirmButtonHtml(s)}</div>
          </div>
        </div>
        <div class="geo-info" id="tc-geo-info">${info}</div>
      </div>`;
  }

  function syncDom() {
    if (!s) return;
    const screen = $('tc-geo-screen');
    if (!screen) return;
    screen.dataset.phase = s.phase;
    const meta = $('tc-geo-meta');
    if (meta) {
      meta.innerHTML = `${s.placeIndex + 1}/${s.places.length} · <span class="geo-num">${formatKmNumber(s.totalKm)}</span> km`;
    }
    const name = $('tc-geo-target-name');
    if (name && place()) name.textContent = place().name;
    const value = $('tc-geo-timer-value');
    if (value) value.textContent = formatTimerClock(s.timeLeftMs);
    const fill = $('tc-geo-timer-fill');
    if (fill) fill.style.transform = `scaleX(${clamp01(s.timeLeftMs / GEO_DUEL_ROUND_MS)})`;
    $('tc-geo-timer')?.classList.toggle('is-low', s.timeLeftMs <= 10000);
    const action = $('tc-geo-action');
    if (action && !action.querySelector('#tc-geo-confirm')) {
      action.innerHTML = confirmButtonHtml(s);
      $('tc-geo-confirm')?.addEventListener('click', onConfirm);
    }
    const btn = $('tc-geo-confirm');
    if (btn) btn.disabled = s.phase !== 'guess' || !s.pin;
  }

  function ensureCanvas() {
    if (!canvasEl && typeof document !== 'undefined') {
      canvasEl = document.createElement('canvas');
      canvasEl.className = 'geo-canvas';
      canvasEl.setAttribute('aria-label', 'Globus');
      canvasEl.dataset.testid = 'tc-geo-canvas';
    }
    return canvasEl;
  }

  function fitCanvasToHost() {
    const host = $('tc-geo-canvas-host');
    if (!host || !canvasEl) return;
    canvasEl.style.width = `${host.clientWidth}px`;
    canvasEl.style.height = `${host.clientHeight}px`;
    globe?.resize();
    globe?.setLayout(measureGuessLayout());
  }

  function randomStartLon() {
    const p = place();
    const base = p ? p.coord[0] : 0;
    return normalizeLon(base + 110 + Math.random() * 140);
  }

  function onTap(lonLat) {
    if (!s || s.phase !== 'guess') return;
    s.pin = [lonLat[0], lonLat[1]];
    globe?.setUserPin(s.pin);
    syncDom();
  }

  async function loadGlobeImpl() {
    if (!s || s.loadStarted) return;
    s.loadStarted = true;
    const sess = s;
    try {
      const { createGeoGlobe, worldData } = await resolveLoadGlobe(opts)();
      if (s !== sess) return;
      const canvas = ensureCanvas();
      fitCanvasToHost();
      globe = createGeoGlobe(canvas, worldData, {
        onTap,
        radiusFactor: GLOBE_RADIUS_FACTOR,
      });
      globe.setLayout(measureGuessLayout());
      globe.setView({ rotate: [randomStartLon(), 18, 0], zoom: 1, shiftY: 0 });
      sess.phase = 'guess';
      sess.roundEndsAt = now() + GEO_DUEL_ROUND_MS;
      sess.timeLeftMs = GEO_DUEL_ROUND_MS;
      sess.loadError = false;
      $('tc-geo-loading')?.setAttribute('hidden', '');
      syncDom();
    } catch {
      if (s !== sess) return;
      sess.loadError = true;
    }
  }

  function scoreRound(guess, timedOut) {
    const p = place();
    if (!p) return;
    const penalty = !guess;
    const km = penalty
      ? GEO_GUESS_TIMEOUT_PENALTY_KM
      : Math.round(haversineKm(guess, p.coord));
    s.lastRound = { km, penalty, timedOut };
    s.totalKm += km;
  }

  function beginReveal() {
    if (!s) return;
    s.phase = 'reveal';
    const p = place();
    const info = $('tc-geo-info');
    if (info && p && s.lastRound) {
      info.innerHTML = `
      <div class="geo-info__head">
        <div class="geo-info__place">
          <p class="geo-info__name">${escapeHtml(p.name)}</p>
          <p class="geo-info__country">${escapeHtml(p.country)}</p>
        </div>
        <div class="geo-info__round">
          <p class="geo-info__km geo-num">${formatDistanceKm(s.lastRound.km)}</p>
          <p class="geo-info__km-label">diese Runde</p>
        </div>
      </div>
      ${s.lastRound.penalty ? `<p class="geo-info__note">Zeit abgelaufen · Strafe</p>` : ''}`;
    }
    const target = p?.coord;
    const instant = animationsOff();
    const arcLabel = s.pin && s.lastRound ? formatDistanceKm(s.lastRound.km) : null;
    if (globe && target) {
      globe.setDistanceArc?.(null);
      if (instant) {
        globe.setTargetPin(target);
        if (s.pin) globe.setUserPin(s.pin);
        if (s.pin) {
          globe.setDistanceArc?.(s.pin, target, { progress: 1, label: arcLabel });
        }
      } else {
        s.revealCancel = playTargetReveal(globe, {
          target,
          guesses: s.pin ? [s.pin] : [],
          area: measureTcRevealArea(globe, $),
          onArc: s.pin
            ? (k) => globe.setDistanceArc?.(s.pin, target, { progress: k, label: arcLabel })
            : null,
        });
      }
    }
    if (advanceTimer) clearTimeout(advanceTimer);
    const advanceMs = revealAnimationDurationMs(instant) + POST_REVEAL_PAUSE_MS;
    advanceTimer = setTimeout(() => advancePlace(), advanceMs);
  }

  function clearGlobeRoundOverlay() {
    globe?.setDistanceArc?.(null);
    globe?.setLabels?.([]);
    globe?.setLabelOpacity?.(0);
    globe?.setHighlightCountry?.(null);
  }

  function advancePlace() {
    if (!s) return;
    s.revealCancel?.();
    s.revealCancel = null;
    s.pin = null;
    globe?.setUserPin?.(null);
    globe?.setTargetPin?.(null);
    clearGlobeRoundOverlay();
    if (s.placeIndex + 1 >= s.places.length) {
      s.phase = 'done';
      opts.onDone(s.totalKm);
      return;
    }
    s.placeIndex += 1;
    s.phase = 'guess';
    s.roundEndsAt = now() + GEO_DUEL_ROUND_MS;
    s.timeLeftMs = GEO_DUEL_ROUND_MS;
    s.lastRound = null;
    $('tc-geo-info').innerHTML = '';
    const p = place();
    if ($('tc-geo-target-name') && p) $('tc-geo-target-name').textContent = p.name;
    const action = $('tc-geo-action');
    if (action) {
      action.innerHTML = confirmButtonHtml(s);
      $('tc-geo-confirm')?.addEventListener('click', onConfirm);
    }
    syncDom();
  }

  function onConfirm() {
    if (!s || s.phase !== 'guess' || !s.pin) return;
    scoreRound(s.pin, false);
    beginReveal();
    syncDom();
  }

  function onTimeout() {
    if (!s || s.phase !== 'guess') return;
    scoreRound(null, true);
    beginReveal();
    syncDom();
  }

  function tick() {
    if (!s || s.phase !== 'guess') return;
    const left = s.roundEndsAt - now();
    s.timeLeftMs = Math.max(0, left);
    if (left <= 0) onTimeout();
    else syncDom();
  }

  function mount(root) {
    if (!s) return;
    const host = root.querySelector('#tc-geo-canvas-host');
    const canvas = ensureCanvas();
    if (host && canvas && canvas.parentNode !== host) host.appendChild(canvas);
    fitCanvasToHost();
    if (typeof ResizeObserver === 'function' && observedHost !== host && host) {
      resizeObs?.disconnect();
      resizeObs = new ResizeObserver(() => fitCanvasToHost());
      resizeObs.observe(host);
      observedHost = host;
    }
    root.querySelector('#tc-geo-confirm')?.addEventListener('click', onConfirm);
    root.querySelector('#tc-geo-retry')?.addEventListener('click', () => {
      if (!s) return;
      s.loadError = false;
      s.loadStarted = false;
      void loadGlobeImpl();
    });
    if (s.phase === 'loading' && !s.loadStarted) void loadGlobeImpl();
    if (!tickTimer) tickTimer = setInterval(tick, TICK_MS);
    syncDom();
  }

  function cleanup() {
    if (advanceTimer) clearTimeout(advanceTimer);
    advanceTimer = null;
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    s?.revealCancel?.();
    resizeObs?.disconnect();
    resizeObs = null;
    observedHost = null;
    clearGlobeRoundOverlay();
    globe?.destroy();
    globe = null;
    canvasEl?.remove();
    canvasEl = null;
    s = null;
  }

  return {
    start,
    renderHtml,
    mount,
    tick,
    onTap,
    onConfirm,
    onTimeout,
    cleanup,
    getState: () => s,
  };
}