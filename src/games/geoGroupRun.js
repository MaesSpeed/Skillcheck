/**
 * Geo Guess in Gruppen-Räumen: Vollbild-Globus, 25 s Ratezeit, Multi-Pin-Auflösung.
 * DOM-Sync wie geoDuelRun (kein ständiges innerHTML am Canvas-Host).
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
import { animationsOff, clamp01, playTargetReveal } from '../ui/geoReveal.js';
import { GEO_DUEL_PINS_MS } from './geoDuelRun.js';
import { renderLiveCountdown } from '../lib/liveCountdown.js';
import { groupCountdownFinished, groupCountdownLabelAt } from '../lib/groupRoomGame.js';
import { toServerMs } from '../lib/liveDuellGame.js';

const SUBMIT_RETRY_MS = 1500;

/** Stabiles Stage-Markup (wird einmal pro Screen-Render eingebettet). */
export function renderGroupGeoStageShell() {
  return `
    <div class="geo-stage group-geo-stage" id="group-geo-stage" data-testid="group-geo-stage">
      <div class="geo-canvas-host group-geo-canvas-host" id="group-geo-canvas-host"></div>
      <div class="geo-loading group-geo-loading" id="group-geo-loading" aria-live="polite">
        <span class="geo-loading__ring" aria-hidden="true"></span>
        <p class="geo-loading__text">Globus wird geladen</p>
      </div>
      <div class="group-geo-countdown" id="group-geo-countdown-wrap" data-testid="group-geo-countdown" hidden></div>
      <div class="geo-hud geo-hud--top group-geo-hud--top" id="group-geo-hud-top">
        <div class="geo-target group-geo-target" id="group-geo-target" data-testid="group-geo-target">
          <p class="geo-target__label">GESUCHTER ORT</p>
          <p class="geo-target__name" id="group-geo-target-name"></p>
        </div>
      </div>
      <div class="geo-hud geo-hud--bottom group-geo-hud--bottom" id="group-geo-hud-bottom" data-testid="group-geo-hud">
        <div class="geo-timer group-geo-timer" id="group-geo-timer" role="timer" hidden>
          ${STOPWATCH_SVG}
          <span class="geo-timer__value geo-num" id="group-geo-timer-value">0:25</span>
          <span class="geo-timer__unit">SEK</span>
          <span class="geo-timer__line" aria-hidden="true"><span class="geo-timer__fill" id="group-geo-timer-fill"></span></span>
        </div>
        <div class="group-geo-action" id="group-geo-action" data-testid="group-geo-action"></div>
        <ol class="group-geo-rank" id="group-geo-rank" data-testid="group-geo-rank" hidden></ol>
      </div>
    </div>`;
}

/**
 * @param {string | undefined} geoPhase
 * @param {string | undefined} viewPhase
 */
export function shouldShowGeoTargetName(geoPhase, viewPhase) {
  if (viewPhase === 'freeze' || viewPhase === 'dust') return true;
  return ['guess', 'waiting', 'prewait', 'countdown', 'spectate', 'reveal', 'revealed'].includes(
    geoPhase || '',
  );
}

/** @param {string | undefined} geoPhase */
export function geoTargetFaded(geoPhase) {
  return geoPhase === 'reveal' || geoPhase === 'revealed';
}

/**
 * @param {object} run
 * @param {object} json
 * @param {{ isSpectator?: (r: object, j: object) => boolean }} helpers
 */
/**
 * @param {object} run
 * @param {object} json
 * @param {{ isSpectator?: (r: object, j: object) => boolean, isActiveThisRound?: (r: object, j: object) => boolean }} helpers
 * @returns {{ mode: 'spectate' | 'waiting' | 'guess' | 'empty', waitLabel?: string, pin?: boolean }}
 */
export function groupGeoActionMode(run, json, helpers = {}) {
  if (helpers.isSpectator?.(run, json)) return { mode: 'spectate' };
  const geo = run.geo;
  if (!geo) return { mode: 'empty' };
  if (geo.geoPhase === 'waiting') return { mode: 'waiting', waitLabel: geo.waitLabel || '' };
  if (geo.geoPhase === 'guess' && helpers.isActiveThisRound?.(run, json)) {
    return { mode: 'guess', pin: !!geo.pin };
  }
  return { mode: 'empty' };
}

/**
 * Aktualisiert #group-geo-action ohne den Festlegen-Button bei jedem Tick neu zu erzeugen.
 * @param {HTMLElement | null | undefined} el
 * @param {{ mode: string, waitLabel?: string, pin?: boolean }} state
 */
export function syncGroupGeoActionDom(el, state) {
  if (!el) return;
  if (state.mode === 'guess') {
    if (el.dataset.mode !== 'guess') {
      el.dataset.mode = 'guess';
      el.innerHTML =
        '<button type="button" class="geo-btn-gold geo-confirm group-geo-confirm" id="group-geo-confirm" data-testid="group-geo-confirm" disabled>Festlegen</button>';
    }
    const btn = el.querySelector('#group-geo-confirm');
    if (btn) btn.disabled = !state.pin;
    return;
  }
  if (state.mode === 'spectate') {
    if (el.dataset.mode !== 'spectate') {
      el.dataset.mode = 'spectate';
      el.innerHTML =
        '<p class="group-geo-spectator" data-testid="group-geo-spectator">Ausgeschieden · Du schaust zu</p>';
    }
    return;
  }
  if (state.mode === 'waiting') {
    const waitLabel = state.waitLabel || '';
    if (el.dataset.mode !== 'waiting' || el.dataset.waitLabel !== waitLabel) {
      el.dataset.mode = 'waiting';
      el.dataset.waitLabel = waitLabel;
      el.innerHTML = `<p class="group-geo-wait" data-testid="group-geo-wait"><span class="geo-loading__ring" aria-hidden="true"></span>${escapeHtml(waitLabel)}</p>`;
    }
    return;
  }
  if (el.dataset.mode !== 'empty') {
    el.dataset.mode = 'empty';
    el.dataset.waitLabel = '';
    el.innerHTML = '';
  }
}

export function groupGeoScreenPhase(run, json, helpers = {}) {
  const geo = run.geo;
  const viewPhase = run.view?.phase;
  if (viewPhase === 'freeze' || viewPhase === 'dust') return 'reveal';
  if (helpers.isSpectator?.(run, json) && geo?.geoPhase !== 'countdown' && geo?.geoPhase !== 'prewait') {
    return geo?.geoPhase === 'reveal' || geo?.geoPhase === 'revealed' ? 'reveal' : 'spectate';
  }
  const gp = geo?.geoPhase || 'loading';
  if (gp === 'revealed') return 'reveal';
  return gp;
}

/**
 * @param {{
 *   loadGlobe?: typeof loadGeoGlobe,
 *   now?: () => number,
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
  /** @type {HTMLElement | null} */
  let observedStage = null;
  /** @type {object | null} */
  let tapRun = null;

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
      if (!p || p.left_at || p.eliminated_round != null) continue;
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
      globe.setLayout(measureGuessLayout());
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
    } else if (ctxHelpers.isSpectator?.(run, json)) {
      geo.geoPhase = 'spectate';
    } else {
      geo.geoPhase = 'guess';
    }
    geo.countdownLabel = null;
    restoreOwnSubmission(run, json);
  }

  /** Reload/Wiedereinstieg nach eigener Abgabe: eigener Pin und Wartezustand statt erneutem Raten. */
  function restoreOwnSubmission(run, json) {
    const geo = run.geo;
    const rs = json?.room?.round_state || {};
    const me = String(ctxHelpers.myUserId?.() || '');
    if (!geo || !me || Number(rs.round_number) !== run.roundNo || rs.resolved_at || !rs.submissions?.[me]) return;
    geo.submitted = true;
    const mine = json.my_submission;
    if (mine?.lat != null && mine?.lon != null) {
      geo.pin = [Number(mine.lon), Number(mine.lat)];
      globe?.setUserPin(geo.pin);
    }
    if (geo.geoPhase === 'guess') geo.geoPhase = 'waiting';
  }

  function timeLeftMs(run) {
    const geo = run.geo;
    if (!geo?.guessStartMs) return GEO_GROUP_ROUND_MS;
    return Math.max(0, Math.min(geo.guessMs, geo.guessStartMs + geo.guessMs - toServerMs(now(), run.offsetMs)));
  }

  function rankingListHtml(run, json) {
    const history = json?.room?.rounds_history || [];
    const entry = history.find((h) => Number(h.round) === run.freezeRoundNo) ?? history[history.length - 1];
    if (!entry) return '';
    const mode = json?.room?.mode === 'lms' ? 'lms' : 'points';
    const sorted = sortGeoGroupRoundResults(entry.results || []);
    const elimId = entry.eliminated_id != null ? String(entry.eliminated_id) : null;
    return sorted
      .map((r, idx) => {
        const p = (json.players || []).find((pl) => String(pl.user_id) === r.userId);
        const name = escapeHtml(String(p?.display_name || 'Spieler').trim() || 'Spieler');
        const km = escapeHtml(r.distKm != null ? geoGroupResultLabel(r.distKm) : 'Kein Tipp');
        let extra = '';
        if (mode === 'points' && r.pointsAwarded != null) extra = ` +${r.pointsAwarded}`;
        if (mode === 'lms' && elimId === r.userId) extra = ' · raus';
        return `<li class="group-geo-rank__row"><span class="group-geo-rank__pos">${idx + 1}.</span> ${name} · ${km}${extra}</li>`;
      })
      .join('');
  }

  function updateAction(run, json) {
    if (!run?.geo) return;
    const el = document.getElementById('group-geo-action');
    syncGroupGeoActionDom(el, groupGeoActionMode(run, json, ctxHelpers));
  }

  function updateTimer(run) {
    const geo = run.geo;
    const timer = document.getElementById('group-geo-timer');
    const show = geo && (geo.geoPhase === 'guess' || geo.geoPhase === 'waiting');
    if (timer) timer.hidden = !show;
    if (!show) return;
    const left = timeLeftMs(run);
    const value = document.getElementById('group-geo-timer-value');
    if (value) value.textContent = formatTimerClock(left);
    const fill = document.getElementById('group-geo-timer-fill');
    if (fill) fill.style.transform = `scaleX(${clamp01(left / GEO_GROUP_ROUND_MS)})`;
    timer?.classList.toggle('is-low', left <= 10_000);
  }

  function syncGeoDom(run, json) {
    if (typeof document === 'undefined' || !run?.geo) return;
    const screen = document.querySelector('[data-testid="group-live-spiel-geo"]');
    if (!screen) return;
    const geo = run.geo;
    const phase = groupGeoScreenPhase(run, json, ctxHelpers);
    screen.dataset.phase = phase;
    const inReveal =
      geo.geoPhase === 'reveal' || geo.geoPhase === 'revealed' || run.view?.phase === 'freeze' || run.view?.phase === 'dust';
    const p = place(run, inReveal && geo.revealHistoryRound != null ? geo.revealHistoryRound : run.roundNo);
    const target = document.getElementById('group-geo-target');
    const targetName = document.getElementById('group-geo-target-name');
    const showName = shouldShowGeoTargetName(geo.geoPhase, run.view?.phase) && p;
    if (target) {
      target.hidden = !showName;
      target.classList.toggle('group-geo-target--faded', geoTargetFaded(geo.geoPhase));
    }
    if (targetName && p) targetName.textContent = p.name;

    const cdWrap = document.getElementById('group-geo-countdown-wrap');
    if (cdWrap) {
      const showCd = geo.geoPhase === 'countdown' && geo.countdownLabel;
      const cdKey = showCd ? String(geo.countdownLabel) : '';
      cdWrap.hidden = !showCd;
      if (cdWrap.dataset.cdKey !== cdKey) {
        cdWrap.dataset.cdKey = cdKey;
        cdWrap.innerHTML = showCd ? renderLiveCountdown(geo.countdownLabel, { testId: 'group-countdown' }) : '';
      }
    }

    updateTimer(run);
    updateAction(run, json);

    const rank = document.getElementById('group-geo-rank');
    const showRank =
      run.view?.phase === 'freeze' || run.view?.phase === 'dust' || geo.geoPhase === 'revealed';
    if (rank) {
      rank.hidden = !showRank;
      const rankKey = showRank ? String(run.freezeRoundNo ?? run.roundNo ?? '') : '';
      if (showRank && rank.dataset.rankRound !== rankKey) {
        rank.dataset.rankRound = rankKey;
        rank.innerHTML = rankingListHtml(run, json);
      }
      if (!showRank && rank.dataset.rankRound) {
        rank.dataset.rankRound = '';
        rank.innerHTML = '';
      }
    }

    const loading = document.getElementById('group-geo-loading');
    if (loading) {
      loading.hidden = !!geo.globeReady;
      if (geo.loadError) {
        loading.innerHTML =
          '<p class="geo-loading__text">Globus konnte nicht geladen werden.</p>';
      }
    }

    const meta = document.querySelector('[data-testid="group-geo-meta"]');
    if (meta) meta.textContent = metaLine(run);
  }

  function onTap(run, lonLat, json) {
    const geo = run.geo;
    if (!geo || geo.geoPhase !== 'guess' || geo.submitted) return;
    if (!ctxHelpers.isActiveThisRound?.(run, json)) return;
    geo.pin = [normalizeLon(lonLat[0]), lonLat[1]];
    globe?.setUserPin(geo.pin);
    syncGeoDom(run, json);
  }

  async function lockIn(run, ctx, submitFn, json) {
    const geo = run.geo;
    if (!geo || geo.submitted || geo.submitting) return;
    const target = place(run, run.roundNo)?.coord;
    if (!target) return;
    const payload = geo.pin ? geoGroupPayload(geo.pin, target) : null;
    geo.submitting = true;
    geo.geoPhase = 'waiting';
    globe?.setInteractive(false);
    syncGeoDom(run, json);
    try {
      const nextJson = await submitFn(payload);
      geo.submitted = true;
      geo.submitting = false;
      geo.waitCount = pendingActiveCount(run, nextJson, ctx.myUserId());
      ctx.ingestStateJson(nextJson);
      syncGeoDom(run, nextJson);
    } catch (e) {
      geo.submitting = false;
      geo.retryAtMs = toServerMs(now(), run.offsetMs) + SUBMIT_RETRY_MS;
      if (timeLeftMs(run) > 0) geo.geoPhase = 'guess';
      syncGeoDom(run, json);
      throw e;
    }
  }

  function beginReveal(run, json, historyEntry) {
    const geo = run.geo;
    const revealRound = Number(historyEntry.round);
    if (!geo || geo.revealHistoryRound === revealRound) return;
    runGeoRevealCleanup(run);
    geo.revealHistoryRound = revealRound;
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
    syncGeoDom(run, json);
    const fly = () => {
      if (!run.geo || run.geo.geoPhase !== 'reveal' || run.geo.revealHistoryRound !== revealRound) return;
      if (!globe || !p) return;
      run.geo.revealTimer = null;
      run.geo.revealCancel = playTargetReveal(globe, {
        target: p.coord,
        guesses: pins.map((pin) => [pin.lon, pin.lat]),
        area: measureRevealArea(globe.getSize()),
        instant,
        onArc: (k) => globe.setGuessPins(pins, { lineProgress: k, showDistance: true }),
        onInfo: () => {
          if (run.geo?.revealHistoryRound === revealRound && run.geo.geoPhase === 'reveal') {
            run.geo.geoPhase = 'revealed';
            syncGeoDom(run, json);
          }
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

    if (!geo.globeReady) {
      syncGeoDom(run, json);
      return;
    }

    if (geo.geoPhase === 'countdown') {
      const cdElapsed = serverMs - (run.countdownStartedAtServerMs ?? serverMs);
      if (!groupCountdownFinished(cdElapsed)) {
        geo.countdownLabel = groupCountdownLabelAt(cdElapsed);
      } else {
        run.gameCountdownDone = true;
        geo.countdownLabel = null;
        if (ctxHelpers.isSpectator?.(run, json)) geo.geoPhase = 'spectate';
        else geo.geoPhase = geo.guessStartMs != null && serverMs < geo.guessStartMs ? 'prewait' : 'guess';
      }
    } else if (geo.geoPhase === 'prewait' && geo.guessStartMs != null && serverMs >= geo.guessStartMs) {
      geo.geoPhase = ctxHelpers.isSpectator?.(run, json) ? 'spectate' : 'guess';
    }

    const active = ctx.isActiveThisRound(run, json);
    if ((geo.geoPhase === 'guess' || geo.geoPhase === 'waiting') && active && !geo.submitted) {
      if (timeLeftMs(run) <= 0 && !geo.submitting && serverMs >= geo.retryAtMs) {
        void lockIn(run, ctx, (payload) => ctx.submitGeo(run, payload), json).catch(() => {});
      }
    }

    if (geo.geoPhase === 'waiting') {
      geo.waitCount = pendingActiveCount(run, json, ctx.myUserId());
      geo.waitLabel =
        geo.waitCount > 0
          ? `Warte auf ${geo.waitCount} Mitspieler …`
          : 'Warte auf Auflösung …';
    }

    syncGeoDom(run, json);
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

  function fitCanvasToStage() {
    const host = document.getElementById('group-geo-canvas-host');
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
    tapRun = run;
    try {
      const { createGeoGlobe, worldData } = await loadGlobe();
      const canvas = ensureCanvas();
      const json = ctx.stateJson;
      globe = createGeoGlobe(canvas, worldData, {
        onTap: (ll) => onTap(tapRun, ll, ctx.getStateJson?.() ?? json),
        radiusFactor: GLOBE_RADIUS_FACTOR,
      });
      globe.setLayout(measureGuessLayout());
      globe.setView({ rotate: [0, 18, 0], zoom: 1, shiftY: 0 });
      geo.globeReady = true;
      enterGuessRound(run, ctx.getStateJson?.() ?? json);
      fitCanvasToStage();
      syncGeoDom(run, ctx.getStateJson?.() ?? json);
    } catch {
      geo.loadError = true;
      syncGeoDom(run, ctx.getStateJson?.() ?? {});
      ctx.render?.();
    }
  }

  function bind(root, run, ctx) {
    const host = root.querySelector('#group-geo-canvas-host');
    const canvas = ensureCanvas();
    if (host && canvas && canvas.parentNode !== host) host.appendChild(canvas);
    fitCanvasToStage();
    const stage = root.querySelector('#group-geo-stage');
    if (typeof ResizeObserver === 'function' && stage && observedStage !== stage) {
      resizeObs?.disconnect();
      resizeObs = new ResizeObserver(() => fitCanvasToStage());
      resizeObs.observe(stage);
      for (const id of ['group-geo-hud-top', 'group-geo-hud-bottom']) {
        const el = root.querySelector(`#${id}`);
        if (el) resizeObs.observe(el);
      }
      observedStage = stage;
    }
    if (!root.dataset.geoActionBound) {
      root.dataset.geoActionBound = '1';
      root.addEventListener('click', (e) => {
        if (!e.target.closest('#group-geo-confirm')) return;
        const json = ctx.getStateJson?.() ?? ctx.stateJson;
        void lockIn(run, ctx, (payload) => ctx.submitGeo(run, payload), json).catch((err) =>
          ctx.showToast(err),
        );
      });
    }
    if (!run.geo?.loadStarted) void loadGlobeForRun(run, ctx);
    syncGeoDom(run, ctx.getStateJson?.() ?? ctx.stateJson);
  }

  function cleanup() {
    runGeoRevealCleanup(null);
    resizeObs?.disconnect();
    resizeObs = null;
    observedStage = null;
    tapRun = null;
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
      syncGuessTiming(run, json);
      run.geo.revealHistoryRound = null;
      enterGuessRound(run, json);
      syncGeoDom(run, json);
    }
  }

  function metaLine(run) {
    const stufe = run.geo?.stufe || 'mittel';
    return `Geo Guess · ${stufeLabel(stufe)} · Runde ${run.roundNo}`;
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
    bind,
    cleanup,
    syncGeoDom,
    lockIn,
    timeLeftMs,
    place,
    metaLine,
    setCtxHelpers,
    runGeoRevealCleanup,
    _globe: () => globe,
  };
}