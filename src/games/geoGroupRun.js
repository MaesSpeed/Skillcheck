/**
 * Geo Guess in Gruppen-Räumen: Vollbild-Globus, 25 s Ratezeit, Multi-Pin-Auflösung.
 */
import { loadGeoGlobe } from './geoGlobeLoader.js';
import {
  GEO_GROUP_GAME_ID,
  GEO_GROUP_ROUND_MS,
  GEO_GROUP_TIMEOUT_MS,
  geoGroupPayload,
  geoGroupPlaceAt,
  geoGroupPlaces,
  geoGroupResultLabel,
  geoGroupRevealPins,
  sortGeoGroupRoundResults,
} from './geoGroup.js';
import { normalizeLon } from './geoMath.js';
import { stufeLabel } from './remoteGames.js';
import {
  escapeHtml,
  formatTimerClock,
  GLOBE_RADIUS_FACTOR,
  measureGuessLayout,
  measureRevealArea,
  STOPWATCH_SVG,
} from '../ui/geoGuessScreen.js';
import { animationsOff, clamp01, playTargetReveal, REVEAL } from '../ui/geoReveal.js';
import { GEO_DUEL_PINS_MS } from './geoDuelRun.js';
import { renderLiveCountdown } from '../lib/liveCountdown.js';
import {
  GROUP_COUNTDOWN_TOTAL_MS,
  GROUP_POST_START_BUFFER_MS,
  groupCountdownFinished,
  groupCountdownLabelAt,
} from '../lib/groupRoomGame.js';
import { toServerMs } from '../lib/liveDuellGame.js';

const TICK_MS = 100;
const SUBMIT_RETRY_MS = 1500;

/**
 * @param {{
 *   loadGlobe?: typeof loadGeoGlobe,
 *   now?: () => number,
 *   setInterval?: typeof setInterval,
 *   clearInterval?: typeof clearInterval,
 *   setTimeout?: typeof setTimeout,
 *   clearTimeout?: typeof clearTimeout,
 * }} [opts]
 */
export function createGeoGroupController(opts = {}) {
  const loadGlobe = opts.loadGlobe ?? loadGeoGlobe;
  const now = opts.now ?? (() => Date.now());
  const setTimeoutImpl = opts.setTimeout ?? setTimeout;
  const clearTimeoutImpl = opts.clearTimeout ?? clearTimeout;

  let canvasEl = null;
  let globe = null;
  let resizeObs = null;
  let observedHost = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let globeTickTimer = null;

  function isGeo(json) {
    return json?.room?.game_id === GEO_GROUP_GAME_ID;
  }

  function ensureGeoState(run, json) {
    if (!run.geo) {
      const room = json?.room || {};
      run.geo = {
        places: geoGroupPlaces(room.seed, room.stufe || 'mittel', 16),
        stufe: room.stufe || 'mittel',
        pin: null,
        guessStartMs: null,
        guessMs: GEO_GROUP_ROUND_MS,
        geoPhase: 'loading',
        countdownLabel: null,
        submitted: false,
        submitting: false,
        retryAtMs: 0,
        revealPins: null,
        revealCancel: null,
        revealTimer: null,
        revealHistoryRound: null,
        loadError: false,
        loadStarted: false,
        globeReady: false,
        waitCount: 0,
        waitLabel: '',
      };
    }
    return run.geo;
  }

  function place(run, roundNo) {
    return geoGroupPlaceAt(run.geo?.places ?? [], roundNo);
  }

  function syncGuessTiming(run, json) {
    const geo = ensureGeoState(run, json);
    const rs = json?.room?.round_state || {};
    const startedMs = rs.started_at ? Date.parse(String(rs.started_at)) : null;
    geo.guessMs = Number(rs.guess_ms) || GEO_GROUP_ROUND_MS;
    geo.guessStartMs = startedMs != null && Number.isFinite(startedMs) ? startedMs : null;
  }

  function pendingActiveCount(run, json, myUserId) {
    const rs = json?.room?.round_state || {};
    const subs = rs.submissions || {};
    const active = (rs.active_player_ids || []).map(String);
    const players = json?.players || [];
    let pending = 0;
    for (const id of active) {
      const p = players.find((pl) => String(pl.user_id) === id);
      if (p?.eliminated_round != null) continue;
      if (id === myUserId) continue;
      if (!subs[id]) pending += 1;
    }
    return pending;
  }

  function enterGuessRound(run, json) {
    const geo = run.geo;
    if (!geo) return;
    geo.pin = null;
    geo.submitted = false;
    geo.submitting = false;
    geo.retryAtMs = 0;
    geo.revealPins = null;
    geo.revealHistoryRound = null;
    if (globe) {
      globe.setUserPin(null);
      globe.setTargetPin(null);
      globe.setGuessPins([]);
      globe.setLabels([]);
      globe.setLabelOpacity(0);
      globe.setInteractive(true);
    }
    const serverMs = toServerMs(now(), run.offsetMs);
    if (
      run.roundNo === 1 &&
      !run.gameCountdownDone &&
      run.countdownStartedAtServerMs != null &&
      !groupCountdownFinished(serverMs - run.countdownStartedAtServerMs)
    ) {
      geo.geoPhase = 'countdown';
    } else if (geo.guessStartMs != null && serverMs < geo.guessStartMs) {
      geo.geoPhase = 'prewait';
    } else {
      geo.geoPhase = 'guess';
    }
    geo.countdownLabel = null;
  }

  function timeLeftMs(run) {
    const geo = run.geo;
    if (!geo?.guessStartMs) return GEO_GROUP_ROUND_MS;
    return Math.max(0, Math.min(geo.guessMs, geo.guessStartMs + geo.guessMs - toServerMs(now(), run.offsetMs)));
  }

  function onTap(run, lonLat) {
    const geo = run.geo;
    if (!geo || geo.geoPhase !== 'guess' || geo.submitted) return;
    geo.pin = [normalizeLon(lonLat[0]), lonLat[1]];
    globe?.setUserPin(geo.pin);
  }

  async function lockIn(run, ctx, submitFn) {
    const geo = run.geo;
    if (!geo || geo.submitted || geo.submitting) return;
    const target = place(run, run.roundNo)?.coord;
    if (!target) return;
    const payload = geo.pin ? geoGroupPayload(geo.pin, target) : null;
    geo.submitting = true;
    geo.geoPhase = 'waiting';
    globe?.setInteractive(false);
    ctx.requestRender(run);
    try {
      const json = await submitFn(payload);
      geo.submitted = true;
      geo.submitting = false;
      geo.waitCount = pendingActiveCount(run, json, ctx.myUserId());
      ctx.ingestStateJson(json);
    } catch (e) {
      geo.submitting = false;
      geo.retryAtMs = toServerMs(now(), run.offsetMs) + SUBMIT_RETRY_MS;
      if (timeLeftMs(run) > 0) geo.geoPhase = 'guess';
      ctx.requestRender(run);
      throw e;
    }
  }

  function beginReveal(run, json, historyEntry) {
    const geo = run.geo;
    if (!geo || geo.revealHistoryRound === Number(historyEntry.round)) return;
    geo.revealHistoryRound = Number(historyEntry.round);
    geo.geoPhase = 'reveal';
    geo.submitted = true;
    const results = historyEntry.results || [];
    const pins = geoGroupRevealPins(
      results,
      json.players || [],
      String(ctxHelpers.myUserId?.() || run.view?.myUserId || ''),
    );
    geo.revealPins = pins;
    const roundNo = Number(historyEntry.round) || run.roundNo;
    const p = place(run, roundNo);
    const instant = animationsOff();
    if (globe) {
      globe.cancelAnimation?.();
      globe.setInteractive(false);
      globe.setUserPin(null);
      globe.setGuessPins(pins, { lineProgress: 0, showDistance: false });
    }
    const fly = () => {
      if (!run.geo || run.geo.geoPhase !== 'reveal' || !globe || !p) return;
      run.geo.revealTimer = null;
      run.geo.revealCancel = playTargetReveal(globe, {
        target: p.coord,
        guesses: pins.map((pin) => [pin.lon, pin.lat]),
        area: measureRevealArea(globe.getSize()),
        instant,
        onArc: (k) => globe.setGuessPins(pins, { lineProgress: k, showDistance: true }),
        onInfo: () => {
          if (run.geo) run.geo.geoPhase = 'revealed';
        },
      });
    };
    if (instant) fly();
    else run.geo.revealTimer = setTimeoutImpl(fly, GEO_DUEL_PINS_MS);
  }

  function tickGeo(run, json, ctx) {
    const geo = ensureGeoState(run, json);
    syncGuessTiming(run, json);
    const serverMs = toServerMs(now(), run.offsetMs);

    if (!geo.globeReady) return;

    if (geo.geoPhase === 'countdown') {
      const cdElapsed = serverMs - (run.countdownStartedAtServerMs ?? serverMs);
      if (!groupCountdownFinished(cdElapsed)) {
        geo.countdownLabel = groupCountdownLabelAt(cdElapsed);
      } else {
        run.gameCountdownDone = true;
        geo.countdownLabel = null;
        geo.geoPhase = geo.guessStartMs != null && serverMs < geo.guessStartMs ? 'prewait' : 'guess';
      }
      return;
    }

    if (geo.geoPhase === 'prewait' && geo.guessStartMs != null && serverMs >= geo.guessStartMs) {
      geo.geoPhase = 'guess';
    }

    const active = ctx.isActiveThisRound(run, json);
    if ((geo.geoPhase === 'guess' || geo.geoPhase === 'waiting') && active && !geo.submitted) {
      if (timeLeftMs(run) <= 0 && !geo.submitting && serverMs >= geo.retryAtMs) {
        void lockIn(run, ctx, (payload) => ctx.submitGeo(run, payload)).catch(() => {});
      }
    }

    if (geo.geoPhase === 'waiting') {
      geo.waitCount = pendingActiveCount(run, json, ctx.myUserId());
      geo.waitLabel =
        geo.waitCount > 0
          ? `Warte auf ${geo.waitCount} Mitspieler …`
          : 'Warte auf Auflösung …';
    }
  }

  function buildRankingOverlay(run, json) {
    const history = json?.room?.rounds_history || [];
    const entry = history.find((h) => Number(h.round) === run.freezeRoundNo) ?? history[history.length - 1];
    if (!entry) return '';
    const mode = json?.room?.mode === 'lms' ? 'lms' : 'points';
    const sorted = sortGeoGroupRoundResults(entry.results || []);
    const elimId = entry.eliminated_id != null ? String(entry.eliminated_id) : null;
    const rows = sorted
      .map((r, idx) => {
        const p = (json.players || []).find((pl) => String(pl.user_id) === r.userId);
        const name = escapeHtml(String(p?.display_name || 'Spieler').trim() || 'Spieler');
        const km = r.distKm != null ? escapeHtml(geoGroupResultLabel(r.distKm)) : 'Kein Tipp';
        let extra = '';
        if (mode === 'points' && r.pointsAwarded != null) {
          extra = ` <span class="group-geo-rank__pts">+${r.pointsAwarded}</span>`;
        }
        if (mode === 'lms' && elimId === r.userId) {
          extra = ' <span class="group-geo-rank__elim">raus</span>';
        }
        return `<li class="group-geo-rank__row"><span class="group-geo-rank__pos">${idx + 1}.</span> ${name} · ${km}${extra}</li>`;
      })
      .join('');
    return `<ol class="group-geo-rank" data-testid="group-geo-rank">${rows}</ol>`;
  }

  function renderGeoStage(run, json) {
    const geo = run.geo;
    const p = place(run, run.roundNo);
    const left = timeLeftMs(run);
    const showTarget =
      geo?.geoPhase === 'revealed' || geo?.geoPhase === 'reveal' || run.view.phase === 'freeze' || run.view.phase === 'dust';
    const ranking =
      run.view.phase === 'freeze' || run.view.phase === 'dust' ? buildRankingOverlay(run, json) : '';
    const cd =
      geo?.geoPhase === 'countdown' && geo.countdownLabel
        ? `<div class="group-geo-countdown" data-testid="group-geo-countdown">${renderLiveCountdown(geo.countdownLabel, { testId: 'group-countdown' })}</div>`
        : '';
    const action =
      geo?.geoPhase === 'waiting'
        ? `<p class="group-geo-wait" data-testid="group-geo-wait"><span class="geo-loading__ring" aria-hidden="true"></span>${escapeHtml(geo.waitLabel || '')}</p>`
        : geo?.geoPhase === 'guess' && ctxHelpers.isActiveThisRound?.(run, json)
          ? `<button type="button" class="geo-btn-gold geo-confirm group-geo-confirm" id="group-geo-confirm" data-testid="group-geo-confirm"${!geo.pin ? ' disabled' : ''}>Festlegen</button>`
          : '';

    return `
      <div class="group-geo-stage" data-testid="group-geo-stage">
        <div class="geo-canvas-host group-geo-canvas-host" id="group-geo-canvas-host"></div>
        <div class="geo-loading group-geo-loading" id="group-geo-loading"${geo?.globeReady ? ' hidden' : ''} aria-live="polite">
          ${
            geo?.loadError
              ? '<p class="geo-loading__text">Globus konnte nicht geladen werden.</p>'
              : '<span class="geo-loading__ring" aria-hidden="true"></span><p class="geo-loading__text">Globus wird geladen</p>'
          }
        </div>
        ${cd}
        <div class="group-geo-hud-bottom" data-testid="group-geo-hud">
          ${
            geo?.geoPhase === 'guess' || geo?.geoPhase === 'waiting'
              ? `<div class="geo-timer group-geo-timer ${left <= 10000 ? 'is-low' : ''}" id="group-geo-timer" role="timer">
              ${STOPWATCH_SVG}
              <span class="geo-timer__value geo-num">${formatTimerClock(left)}</span>
              <span class="geo-timer__unit">SEK</span>
              <span class="geo-timer__line" aria-hidden="true"><span class="geo-timer__fill" style="transform:scaleX(${clamp01(left / GEO_GROUP_ROUND_MS)})"></span></span>
            </div>`
              : ''
          }
          <div class="group-geo-action">${action}</div>
        </div>
        ${
          showTarget && p
            ? `<div class="group-geo-target" data-testid="group-geo-target"><p class="geo-target__label">GESUCHTER ORT</p><p class="geo-target__name">${escapeHtml(p.name)}</p></div>`
            : ''
        }
        ${ranking}
      </div>`;
  }

  /** @type {Record<string, unknown>} */
  const ctxHelpers = {};

  function setCtxHelpers(h) {
    Object.assign(ctxHelpers, h);
  }

  function ensureCanvas() {
    if (!canvasEl && typeof document !== 'undefined') {
      canvasEl = document.createElement('canvas');
      canvasEl.className = 'geo-canvas';
      canvasEl.setAttribute('aria-label', 'Globus');
      canvasEl.dataset.testid = 'group-geo-canvas';
    }
    return canvasEl;
  }

  function fitCanvasToHost(root) {
    const host = root?.querySelector('#group-geo-canvas-host');
    if (!host || !canvasEl) return;
    canvasEl.style.width = `${host.clientWidth}px`;
    canvasEl.style.height = `${host.clientHeight}px`;
    globe?.resize();
    globe?.setLayout(measureGuessLayout());
  }

  async function loadGlobeForRun(run, ctx) {
    const geo = run.geo;
    if (!geo || geo.loadStarted) return;
    geo.loadStarted = true;
    try {
      const { createGeoGlobe, worldData } = await loadGlobe();
      const canvas = ensureCanvas();
      globe = createGeoGlobe(canvas, worldData, {
        onTap: (ll) => onTap(run, ll),
        radiusFactor: GLOBE_RADIUS_FACTOR,
      });
      globe.setLayout(measureGuessLayout());
      globe.setView({ rotate: [0, 18, 0], zoom: 1, shiftY: 0 });
      geo.globeReady = true;
      enterGuessRound(run, ctx.stateJson);
      ctx.requestRender(run);
    } catch {
      geo.loadError = true;
      ctx.render();
    }
  }

  function bind(root, run, ctx) {
    const host = root.querySelector('#group-geo-canvas-host');
    const canvas = ensureCanvas();
    if (host && canvas && canvas.parentNode !== host) host.appendChild(canvas);
    fitCanvasToHost(root);
    if (typeof ResizeObserver === 'function' && observedHost !== host && host) {
      resizeObs?.disconnect();
      resizeObs = new ResizeObserver(() => fitCanvasToHost(root));
      resizeObs.observe(host);
      observedHost = host;
    }
    root.querySelector('#group-geo-confirm')?.addEventListener('click', () => {
      void lockIn(run, ctx, (payload) => ctx.submitGeo(run, payload)).catch((e) => ctx.showToast(e));
    });
    if (!run.geo?.loadStarted) void loadGlobeForRun(run, ctx);
  }

  function cleanup() {
    if (globeTickTimer) clearInterval(globeTickTimer);
    globeTickTimer = null;
    runGeoRevealCleanup(null);
    resizeObs?.disconnect();
    resizeObs = null;
    observedHost = null;
    globe?.destroy();
    globe = null;
    canvasEl?.remove();
    canvasEl = null;
  }

  function runGeoRevealCleanup(run) {
    const geo = run?.geo;
    if (!geo) return;
    geo.revealCancel?.();
    geo.revealCancel = null;
    if (geo.revealTimer) clearTimeoutImpl(geo.revealTimer);
    geo.revealTimer = null;
  }

  function onRoundAdvanced(run, json) {
    runGeoRevealCleanup(run);
    if (run.geo) {
      run.geo.revealHistoryRound = null;
      enterGuessRound(run, json);
    }
  }

  function metaLine(run) {
    const stufe = run.geo?.stufe || 'mittel';
    return `Geo Guess · ${stufeLabel(stufe)} · Ort ${run.roundNo}`;
  }

  return {
    isGeo,
    GEO_GROUP_TIMEOUT_MS,
    ensureGeoState,
    syncGuessTiming,
    enterGuessRound,
    tickGeo,
    beginReveal,
    onRoundAdvanced,
    renderGeoStage,
    bind,
    cleanup,
    lockIn,
    timeLeftMs,
    place,
    metaLine,
    setCtxHelpers,
    runGeoRevealCleanup,
    _globe: () => globe,
  };
}