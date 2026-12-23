/**
 * Geo Guess im 1v1-Live-Duell: Vollbild-Globus, 25 s pro Ort, Best of 5 (Sieg ab 3 Punkten).
 * Beide Spieler bekommen dieselben Orte aus `duel.seed` + `duel.stufe`. Die Wertung macht der Server
 * (`submit_live_round` mit Payload); der Gegner-Pin kommt erst mit der aufgelösten Runde.
 */
import {
  claimLiveDisconnectWin,
  forfeitLiveDuel,
  getLiveDuelState,
  LiveDisconnectTracker,
  mapLiveDuellRpcError,
  prepareLiveRoundForDisplay,
  startLivePresenceHeartbeat,
  submitLiveRound,
  subscribeLiveDuel,
} from '../lib/liveDuellClient.js';
import {
  countdownLabelAt,
  LIVE_COUNTDOWN_TOTAL_MS,
  LIVE_POST_START_BUFFER_MS,
  LIVE_VERSUS_HOLD_MS,
  liveDuelShouldEndAfterRound,
  toServerMs,
} from '../lib/liveDuellGame.js';
import { LIVE_DUEL_ROUNDS } from '../lib/liveDuellRules.js';
import {
  buildVersusDisplay,
  LIVE_VS_CREATOR_COLOR,
  LIVE_VS_OPPONENT_COLOR,
} from '../lib/liveDuellDisplay.js';
import { renderLiveCountdown } from '../lib/liveCountdown.js';
import { loadGeoGlobe } from './geoGlobeLoader.js';
import {
  GEO_DUEL_ROUND_MS,
  geoDuelPayload,
  geoDuelPlaces,
  geoDuelResultLabel,
  geoDuelRevealPins,
  geoDuelSide,
} from './geoDuel.js';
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
import { leaveScrimCloseAllowed } from './liveDuellRun.js';
import { resolveServerOffsetMs, serverClockOffsetMs } from '../lib/serverClock.js';

/** Alle Pins mit Namen, bevor der Ziel-Pin einfliegt. */
export const GEO_DUEL_PINS_MS = 900;
/** Ratezeit des nächsten Orts beginnt für beide so lange nach der Auflösung (Server-Zeit). */
export const GEO_DUEL_NEXT_MS = 12_000;
const SUBMIT_RETRY_MS = 1500;
const TICK_MS = 100;
/** Abgleich im Spiel, falls Realtime-Pushes ausbleiben. */
const RESYNC_POLL_MS = 4000;
/** Kommt die Auflösung so spät an, wird sie ohne Animation gezeigt (sonst fehlt Ratezeit). */
const REVEAL_MIN_MS = 5000;

/**
 * Beginn der Ratezeit (Server-ms) für Ort `roundNo`: Runde 1 nach Versus + Countdown ab `started_at`,
 * danach fest ab der Auflösung des vorigen Orts. So starten beide Spieler gleichzeitig.
 * @param {number} roundNo
 * @param {number} startedAtMs
 * @param {(no: number) => number | null} resolvedAtMs
 */
export function geoDuelGuessStartMs(roundNo, startedAtMs, resolvedAtMs) {
  if (roundNo <= 1) {
    return startedAtMs + LIVE_VERSUS_HOLD_MS + LIVE_POST_START_BUFFER_MS + LIVE_COUNTDOWN_TOTAL_MS;
  }
  const prev = resolvedAtMs(roundNo - 1);
  return prev != null && Number.isFinite(prev) ? prev + GEO_DUEL_NEXT_MS : null;
}

/**
 * @param {{
 *   state: Record<string, any>,
 *   render: () => void,
 *   navigate: (r: string) => void,
 *   loadRemotePlayer: () => string | null,
 *   armUiClickShield: (ms?: number) => void,
 *   showAppToast: (msg: string, pos?: string) => void,
 *   loadGlobe?: typeof loadGeoGlobe,
 *   now?: () => number,
 *   setInterval?: typeof setInterval,
 *   clearInterval?: typeof clearInterval,
 *   setTimeout?: typeof setTimeout,
 *   clearTimeout?: typeof clearTimeout,
 *   api?: Partial<{
 *     submitLiveRound: typeof submitLiveRound,
 *     getLiveDuelState: typeof getLiveDuelState,
 *     forfeitLiveDuel: typeof forfeitLiveDuel,
 *     claimLiveDisconnectWin: typeof claimLiveDisconnectWin,
 *     subscribeLiveDuel: typeof subscribeLiveDuel,
 *     startLivePresenceHeartbeat: typeof startLivePresenceHeartbeat,
 *   }>,
 * }} ctx
 */
export function createGeoDuelRun(ctx) {
  const api = {
    submitLiveRound,
    getLiveDuelState,
    forfeitLiveDuel,
    claimLiveDisconnectWin,
    subscribeLiveDuel,
    startLivePresenceHeartbeat,
    ...ctx.api,
  };
  const loadGlobe = ctx.loadGlobe ?? loadGeoGlobe;
  const now = ctx.now ?? (() => Date.now());
  const setIntervalImpl = ctx.setInterval ?? setInterval;
  const clearIntervalImpl = ctx.clearInterval ?? clearInterval;
  const setTimeoutImpl = ctx.setTimeout ?? setTimeout;
  const clearTimeoutImpl = ctx.clearTimeout ?? clearTimeout;

  /** @type {Record<string, any> | null} */
  let g = null;
  let canvasEl = null;
  let globe = null;
  let resizeObs = null;
  let observedHost = null;

  const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
  const serverNow = () => (g ? toServerMs(now(), g.offsetMs) : now());
  const disconnect = new LiveDisconnectTracker({ now: serverNow });

  function place() {
    return g?.places[g.roundNo - 1] ?? null;
  }

  function oppSide() {
    return g.mySide === 'creator' ? 'opponent' : 'creator';
  }

  /* ——— Start & Server-Zustand ——— */

  function start() {
    if (g) return;
    const ld = ctx.state.liveDuel;
    const json = ld?.stateJson;
    if (!ld?.duelId || !json?.duel) return;
    const duel = json.duel;
    const versus = buildVersusDisplay({
      creator: json.creator,
      opponent: json.opponent,
      mySide: json.my_side,
      myNameFallback: ctx.loadRemotePlayer() || 'Spieler',
    });
    const offsetMs = resolveServerOffsetMs(json.server_time, now());
    const parsedStart = duel.started_at ? Date.parse(duel.started_at) : NaN;
    const startedAtMs = Number.isFinite(parsedStart) ? parsedStart : now() + offsetMs;
    const firstGuessMs = geoDuelGuessStartMs(1, startedAtMs, () => null);
    const rounds = Number(duel.rounds) || LIVE_DUEL_ROUNDS;
    g = {
      duelId: ld.duelId,
      mySide: json.my_side === 'opponent' ? 'opponent' : 'creator',
      offsetMs,
      startedAtMs,
      stufe: duel.stufe || 'mittel',
      rounds,
      places: geoDuelPlaces(duel.seed, duel.stufe || 'mittel', rounds),
      names: { creator: versus.creator.name, opponent: versus.opponent.name },
      colors: { creator: LIVE_VS_CREATOR_COLOR, opponent: LIVE_VS_OPPONENT_COLOR },
      scores: { creator: Number(duel.creator_score) || 0, opponent: Number(duel.opponent_score) || 0 },
      roundNo: 1,
      phase: 'loading',
      countdownStartMs: firstGuessMs - LIVE_COUNTDOWN_TOTAL_MS,
      guessStartMs: firstGuessMs,
      countdownLabel: null,
      pin: null,
      submitted: false,
      submitting: false,
      retryAtMs: 0,
      roundsByNo: new Map(),
      revealRow: null,
      revealCancel: null,
      revealTimer: null,
      nextAtMs: null,
      pendingFinishJson: null,
      wantFinish: false,
      leaveSheetOpen: false,
      leaveSheetOpenedAt: null,
      disconnectRemainingMs: null,
      disconnectClaimSent: false,
      loadError: false,
      loadStarted: false,
      globeReady: false,
      ended: false,
      tickTimer: null,
      sub: null,
      presenceHb: null,
      stopResync: null,
      resyncBusy: false,
    };
    ingestStateJson(json);
    if (!g || g.ended) return;

    g.presenceHb = api.startLivePresenceHeartbeat({ duelId: g.duelId, intervalMs: 4_000, onError: () => {} });
    g.sub = api.subscribeLiveDuel(g.duelId, {
      onDuelChange: (row) => onDuelRow(row),
      onRoundChange: (row) => applyRoundRow(row),
    });
    disconnect.setOpponentLastSeen(g.mySide === 'creator' ? duel.opponent_last_seen_at : duel.creator_last_seen_at);
    g.tickTimer = setIntervalImpl(tick, TICK_MS);
    g.stopResync = startResync(g);
  }

  /** Nach App-Wechsel, Netzwechsel und alle paar Sekunden: Zustand vom Server holen. */
  function startResync(sess) {
    if (typeof window === 'undefined' || typeof document === 'undefined') return null;
    const onVisible = () => {
      if (document.visibilityState === 'hidden' || g !== sess) return;
      void syncState();
    };
    const poll = setIntervalImpl(onVisible, RESYNC_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearIntervalImpl(poll);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }

  function resolvedAtMs(no) {
    const r = g?.roundsByNo.get(no);
    const ms = r?.resolved_at ? Date.parse(r.resolved_at) : NaN;
    return Number.isFinite(ms) ? ms : null;
  }

  /** Startzeiten des aktuellen Orts aus dem Server-Zustand (gleich für beide Spieler). */
  function syncRoundTiming() {
    if (!g) return;
    const guess = geoDuelGuessStartMs(g.roundNo, g.startedAtMs, resolvedAtMs) ?? serverNow();
    g.guessStartMs = guess;
    g.countdownStartMs = guess - LIVE_COUNTDOWN_TOTAL_MS;
  }

  /** Vor dem Countdown bleibt der nächste Ort verdeckt, damit niemand früher suchen kann. */
  function targetPending() {
    return !!g && g.phase === 'countdown' && g.countdownStartMs != null && serverNow() < g.countdownStartMs;
  }

  function ingestStateJson(json) {
    if (!g || !json?.duel) return;
    g.scores = { creator: Number(json.duel.creator_score) || 0, opponent: Number(json.duel.opponent_score) || 0 };
    const rows = json.rounds || [];
    for (const r of rows) g.roundsByNo.set(Number(r.round_no), prepareLiveRoundForDisplay(r, g.mySide));
    const resolved = rows.filter((r) => r.resolved_at).length;
    // Wiedereinstieg mitten im Duell: beim nächsten offenen Ort weiter, mit der gemeinsamen Startzeit.
    if (resolved >= g.roundNo && g.phase === 'loading' && resolved < g.rounds) {
      g.roundNo = resolved + 1;
      syncRoundTiming();
    }
    if (json.duel.status === 'finished') onFinished(json);
  }

  function onDuelRow(row) {
    if (!g) return;
    if (row.creator_score != null) g.scores.creator = Number(row.creator_score) || 0;
    if (row.opponent_score != null) g.scores.opponent = Number(row.opponent_score) || 0;
    if (ctx.state.liveDuel?.stateJson?.duel) {
      ctx.state.liveDuel.stateJson.duel = { ...ctx.state.liveDuel.stateJson.duel, ...row };
    }
    disconnect.setOpponentLastSeen(g.mySide === 'creator' ? row.opponent_last_seen_at : row.creator_last_seen_at);
    syncDom();
    if (row.status === 'finished') {
      void api
        .getLiveDuelState(g.duelId)
        .then((json) => onFinished(json))
        .catch(() => {});
    }
  }

  /** Aufgabe/Abbruch sofort; reguläres Ende erst nach der Auflösung der letzten Runde. */
  function onFinished(json) {
    if (!g || g.ended || !json?.duel) return;
    ctx.state.liveDuel.stateJson = json;
    const reason = json.duel.finish_reason;
    if (reason !== 'forfeit' && reason !== 'disconnect') {
      for (const r of json.rounds || []) applyRoundRow(r);
      if ((g.phase === 'reveal' || g.phase === 'info') && !g.wantFinish) {
        g.pendingFinishJson = json;
        return;
      }
    }
    finishToErgebnis(json);
  }

  function applyRoundRow(row) {
    if (!g || !row) return;
    const no = Number(row.round_no);
    const disp = prepareLiveRoundForDisplay(row, g.mySide);
    g.roundsByNo.set(no, disp);
    const won = { creator: 0, opponent: 0 };
    for (const r of g.roundsByNo.values()) if (r.resolved_at && r.winner_side in won) won[r.winner_side] += 1;
    g.scores = {
      creator: Math.max(g.scores.creator, won.creator),
      opponent: Math.max(g.scores.opponent, won.opponent),
    };
    if (row.resolved_at && no === g.roundNo && (g.phase === 'guess' || g.phase === 'waiting')) {
      beginReveal(disp);
    }
  }

  /* ——— Takt ——— */

  function tick() {
    if (!g || g.ended) return;
    g.offsetMs = serverClockOffsetMs(now()) ?? g.offsetMs;
    const t = serverNow();

    const disc = disconnect.evaluate();
    if (disc.phase === 'claimable' && !g.disconnectClaimSent) {
      g.disconnectClaimSent = true;
      const duelId = g.duelId;
      void api
        .claimLiveDisconnectWin(duelId)
        .then(() => api.getLiveDuelState(duelId))
        .then((json) => finishToErgebnis(json))
        .catch(() => {});
    }
    const remaining = disc.phase === 'grace' ? disc.remainingMs : null;
    if ((remaining == null) !== (g.disconnectRemainingMs == null) ||
      (remaining != null && Math.ceil(remaining / 1000) !== Math.ceil(g.disconnectRemainingMs / 1000))) {
      g.disconnectRemainingMs = remaining;
      syncDom();
    }

    if (!g.globeReady) return;

    if (g.phase === 'countdown') {
      if (t >= g.guessStartMs) beginGuess();
      else {
        const label =
          g.countdownStartMs != null && t >= g.countdownStartMs ? countdownLabelAt(t - g.countdownStartMs) : null;
        if (label !== g.countdownLabel) {
          g.countdownLabel = label;
          syncDom();
        }
      }
      return;
    }
    if (g.phase === 'guess' || (g.phase === 'waiting' && !g.submitted)) {
      updateTimerDom();
      if (timeLeftMs() <= 0 && !g.submitting && t >= g.retryAtMs) lockIn();
      return;
    }
    if (g.phase === 'info' && g.nextAtMs != null && t >= g.nextAtMs) advance();
  }

  function timeLeftMs() {
    if (!g) return GEO_DUEL_ROUND_MS;
    if (g.phase === 'countdown' || g.phase === 'loading') return GEO_DUEL_ROUND_MS;
    return Math.max(0, Math.min(GEO_DUEL_ROUND_MS, g.guessStartMs + GEO_DUEL_ROUND_MS - serverNow()));
  }

  /* ——— Rate-Phase ——— */

  function enterRound() {
    if (!g) return;
    g.pin = null;
    g.submitted = false;
    g.submitting = false;
    g.retryAtMs = 0;
    g.revealRow = null;
    g.nextAtMs = null;
    syncRoundTiming();
    if (globe) {
      globe.setUserPin(null);
      globe.setTargetPin(null);
      globe.setGuessPins([]);
      globe.setLabels([]);
      globe.setLabelOpacity(0);
      globe.setInteractive(true);
    }
    const info = $('geo-info');
    if (info) info.innerHTML = '';
    g.phase = serverNow() < g.guessStartMs ? 'countdown' : 'guess';
    g.countdownLabel = null;
    syncDom();
  }

  function beginGuess() {
    g.phase = 'guess';
    g.countdownLabel = null;
    syncDom();
  }

  function onTap(lonLat) {
    if (!g || g.phase !== 'guess' || g.submitted) return;
    g.pin = [normalizeLon(lonLat[0]), lonLat[1]];
    globe?.setUserPin(g.pin);
    syncDom();
  }

  function onConfirm() {
    if (!g || g.phase !== 'guess' || !g.pin) return;
    lockIn();
  }

  /** Festlegen oder Zeitablauf: gesetzter Pin zählt auch ohne Festlegen. */
  async function lockIn() {
    if (!g || g.submitted || g.submitting) return;
    const sess = g;
    const target = place()?.coord;
    if (!target) return;
    const payload = sess.pin ? geoDuelPayload(sess.pin, target) : null;
    sess.submitting = true;
    sess.phase = 'waiting';
    globe?.setInteractive(true);
    syncDom();
    try {
      const json = await api.submitLiveRound(sess.duelId, sess.roundNo, payload ? 'valid' : 'timeout', null, payload);
      if (g !== sess) return;
      sess.submitted = true;
      sess.submitting = false;
      ctx.state.liveDuel.stateJson = json;
      const row = (json?.rounds || []).find((r) => Number(r.round_no) === sess.roundNo);
      if (row) applyRoundRow(row);
      syncDom();
    } catch (e) {
      if (g !== sess) return;
      sess.submitting = false;
      const msg = String(e?.message || '');
      if (msg.includes('Runde bereits abgegeben')) {
        sess.submitted = true;
        void syncState();
        return;
      }
      sess.retryAtMs = serverNow() + SUBMIT_RETRY_MS;
      if (timeLeftMs() > 0) sess.phase = 'guess';
      syncDom();
      ctx.showAppToast(mapLiveDuellRpcError(e), 'bottom');
    }
  }

  async function syncState() {
    if (!g) return;
    try {
      const json = await api.getLiveDuelState(g.duelId);
      if (!g) return;
      ctx.state.liveDuel.stateJson = json;
      for (const r of json?.rounds || []) applyRoundRow(r);
      if (json?.duel?.status === 'finished') onFinished(json);
    } catch {
      /* optional */
    }
  }

  /* ——— Auflösung ——— */

  function revealPins(row) {
    return geoDuelRevealPins(row, { mySide: g.mySide, names: g.names, colors: g.colors });
  }

  function beginReveal(row) {
    const sess = g;
    stopReveal();
    sess.phase = 'reveal';
    sess.revealRow = row;
    sess.submitted = true;
    const resolvedAt = row.resolved_at ? Date.parse(row.resolved_at) : serverNow();
    sess.nextAtMs = (Number.isFinite(resolvedAt) ? resolvedAt : serverNow()) + GEO_DUEL_NEXT_MS - LIVE_COUNTDOWN_TOTAL_MS;
    const pins = revealPins(row);
    const instant = animationsOff() || serverNow() > sess.nextAtMs - REVEAL_MIN_MS;
    if (globe) {
      globe.cancelAnimation?.();
      globe.setInteractive(false);
      globe.setUserPin(null);
      globe.setGuessPins(pins, { lineProgress: 0, showDistance: false });
    }
    const info = $('geo-info');
    if (info) info.innerHTML = resultHtml();
    syncDom();

    const fly = () => {
      if (g !== sess || sess.phase !== 'reveal') return;
      sess.revealTimer = null;
      if (!globe) {
        showResult();
        return;
      }
      sess.revealCancel = playTargetReveal(globe, {
        target: place().coord,
        guesses: pins.map((p) => [p.lon, p.lat]),
        area: measureRevealArea(globe.getSize()),
        instant,
        onArc: (k) => globe.setGuessPins(pins, { lineProgress: k, showDistance: true }),
        onInfo: () => showResult(),
      });
    };
    if (instant) fly();
    else sess.revealTimer = setTimeoutImpl(fly, GEO_DUEL_PINS_MS);
  }

  function isDecisive() {
    return liveDuelShouldEndAfterRound(g.roundNo, g.scores.creator, g.scores.opponent, g.rounds);
  }

  function showResult() {
    if (!g || g.phase !== 'reveal') return;
    g.phase = 'info';
    const info = $('geo-info');
    if (info) {
      info.innerHTML = resultHtml();
      info.querySelector('#geo-next')?.addEventListener('click', advance);
    }
    syncDom();
  }

  function advance() {
    if (!g || g.phase !== 'info') return;
    if (isDecisive()) {
      g.wantFinish = true;
      g.nextAtMs = null;
      if (g.pendingFinishJson) finishToErgebnis(g.pendingFinishJson);
      else void syncState();
      return;
    }
    stopReveal();
    g.roundNo += 1;
    if (globe) {
      const view = { rotate: [randomStartLon(), 18, 0], zoom: 1, shiftY: 0 };
      if (animationsOff()) globe.setView(view);
      else void globe.animateTo({ ...view, durationMs: REVEAL.nextViewMs });
    }
    ctx.armUiClickShield(250);
    enterRound();
  }

  function stopReveal() {
    if (!g) return;
    g.revealCancel?.();
    g.revealCancel = null;
    if (g.revealTimer) clearTimeoutImpl(g.revealTimer);
    g.revealTimer = null;
  }

  function randomStartLon() {
    const base = place()?.coord[0] ?? 0;
    return normalizeLon(base + 110 + Math.random() * 140);
  }

  /* ——— Ende & Verlassen ——— */

  function finishToErgebnis(json) {
    if (!g || g.ended) return;
    g.ended = true;
    if (json) ctx.state.liveDuel.stateJson = json;
    ctx.armUiClickShield(400);
    ctx.navigate('live-duell-ergebnis');
  }

  function openLeaveSheet() {
    if (!g) return;
    g.leaveSheetOpen = true;
    g.leaveSheetOpenedAt = now();
    ctx.render();
  }

  function closeLeaveSheet() {
    if (!g) return;
    g.leaveSheetOpen = false;
    g.leaveSheetOpenedAt = null;
    ctx.armUiClickShield(320);
    ctx.render();
  }

  async function confirmForfeit() {
    if (!g) return;
    const duelId = g.duelId;
    g.leaveSheetOpen = false;
    ctx.armUiClickShield(450);
    try {
      await api.forfeitLiveDuel(duelId);
      finishToErgebnis(await api.getLiveDuelState(duelId));
    } catch {
      cleanup();
      ctx.navigate('live-duell');
    }
  }

  function cleanup() {
    if (g) {
      stopReveal();
      g.stopResync?.();
      if (g.tickTimer) clearIntervalImpl(g.tickTimer);
      g.sub?.unsubscribe();
      g.presenceHb?.stop();
    }
    g = null;
    resizeObs?.disconnect();
    resizeObs = null;
    observedHost = null;
    globe?.destroy();
    globe = null;
    canvasEl?.remove();
    canvasEl = null;
  }

  /* ——— Markup ——— */

  function scoreHtml() {
    const side = (s) =>
      `<span class="geo-duel-score__n geo-num" style="color:${g.colors[s]}">${g.scores[s]}</span>`;
    return `${side('creator')}<span class="geo-duel-score__sep">:</span>${side('opponent')}`;
  }

  function metaText() {
    return `Ort ${g.roundNo}/${g.rounds} · ${stufeLabel(g.stufe)}`;
  }

  function resultRow(side, s, row) {
    const win = row.winner_side === side;
    return `
      <div class="geo-duel-row${win ? ' is-winner' : ''}" data-testid="geo-duel-row-${side}" style="--player-color:${g.colors[side]}">
        <span class="geo-duel-row__dot" aria-hidden="true"></span>
        <span class="geo-duel-row__name">${escapeHtml(g.names[side])}${side === g.mySide ? ' <span class="geo-duel-row__you">(Du)</span>' : ''}</span>
        <span class="geo-duel-row__km geo-num">${geoDuelResultLabel(s.distKm)}</span>
      </div>`;
  }

  function resultHtml() {
    const row = g?.revealRow;
    const p = place();
    if (!row || !p) return '';
    const sides = ['creator', 'opponent'].map((side) => [side, geoDuelSide(row, side)]);
    sides.sort((a, b) => (a[1].distKm ?? Infinity) - (b[1].distKm ?? Infinity));
    const winner = row.winner_side;
    const verdict =
      winner === 'creator' || winner === 'opponent'
        ? `Punkt für ${escapeHtml(g.names[winner])}`
        : 'Kein Punkt';
    return `
      <div class="geo-info__head">
        <div class="geo-info__place">
          <p class="geo-info__name">${escapeHtml(p.name)}</p>
          <p class="geo-info__country">${escapeHtml(p.country)}</p>
        </div>
        <p class="geo-duel-verdict${winner === 'none' ? '' : ' is-point'}" data-testid="geo-duel-verdict">${verdict}</p>
      </div>
      <div class="geo-duel-rows">${sides.map(([side, s]) => resultRow(side, s, row)).join('')}</div>
      <button type="button" class="geo-btn-gold geo-info__next" id="geo-next" data-testid="geo-next">${isDecisive() ? 'Ergebnis' : 'Nächster Ort'}</button>`;
  }

  function leaveSheetHtml() {
    if (!g.leaveSheetOpen) return '';
    return `<div class="live-leave-scrim" id="geo-duel-leave-scrim" data-testid="live-leave-scrim"></div>
    <div class="live-leave-sheet modal-sheet" role="dialog" aria-labelledby="geo-duel-leave-title" data-testid="live-leave-sheet">
      <div class="live-leave-sheet__handle" aria-hidden="true"></div>
      <h2 class="live-leave-sheet__title" id="geo-duel-leave-title">Duell verlassen?</h2>
      <p class="live-leave-sheet__sub">Dann gewinnt ${escapeHtml(g.names[oppSide()])} das Duell.</p>
      <button type="button" class="btn-primary live-leave-sheet__primary" id="geo-duel-continue" data-testid="live-spiel-continue">Weiterspielen</button>
      <button type="button" class="btn-secondary live-leave-sheet__forfeit" id="geo-duel-forfeit" data-testid="live-spiel-forfeit">Aufgeben</button>
    </div>`;
  }

  function renderHtml() {
    if (!g) return '<div class="screen geo-screen geo-duel" data-screen="live-duell-geo"></div>';
    const p = place();
    const timeLeft = timeLeftMs();
    return `
      <div class="screen game-screen geo-screen geo-duel" data-screen="live-duell-geo" data-phase="${g.phase}" id="geo-screen" data-testid="geo-duel-screen">
        <div class="geo-stage" id="geo-stage">
          <div class="geo-canvas-host" id="geo-canvas-host"></div>
          <div class="geo-loading" id="geo-loading" aria-live="polite">
            ${
              g.loadError
                ? '<p class="geo-loading__text">Globus konnte nicht geladen werden.</p><button type="button" class="geo-btn-glass" id="geo-retry">Erneut versuchen</button>'
                : '<span class="geo-loading__ring" aria-hidden="true"></span><p class="geo-loading__text">Globus wird geladen</p>'
            }
          </div>
        </div>
        <div class="geo-hud geo-hud--top" id="geo-hud-top">
          <div class="geo-top" id="geo-top">
            <button type="button" class="geo-back" id="geo-duel-close" data-testid="geo-duel-close" aria-label="Aufgeben">‹</button>
            <div class="geo-top__text">
              <span class="geo-top__name">Geo Guess · Duell</span>
              <span class="geo-top__meta" id="geo-meta">${metaText()}</span>
            </div>
            <div class="geo-duel-score" id="geo-duel-score" data-testid="geo-duel-score" aria-label="Stand">${scoreHtml()}</div>
          </div>
          <p class="geo-duel-disc" id="geo-duel-disc" data-testid="live-disconnect-grace"${g.disconnectRemainingMs == null ? ' hidden' : ''}>${g.disconnectRemainingMs == null ? '' : `Gegner offline · ${Math.ceil(g.disconnectRemainingMs / 1000)} s`}</p>
          <div class="geo-target${targetPending() ? ' is-pending' : ''}" id="geo-target">
            <p class="geo-target__label">GESUCHTER ORT</p>
            <p class="geo-target__name" id="geo-target-name" data-testid="geo-target-name">${targetPending() ? '' : escapeHtml(p?.name ?? '')}</p>
          </div>
        </div>
        <div class="geo-duel-countdown" id="geo-duel-countdown" data-testid="geo-duel-countdown">${g.phase === 'countdown' && g.countdownLabel ? renderLiveCountdown(g.countdownLabel, { testId: 'live-countdown' }) : ''}</div>
        <div class="geo-hud geo-hud--bottom" id="geo-hud-bottom">
          <div class="geo-bottom" id="geo-bottom">
            <div class="geo-timer ${timeLeft <= 10000 ? 'is-low' : ''}" id="geo-timer" role="timer" aria-label="Verbleibende Zeit">
              ${STOPWATCH_SVG}
              <span class="geo-timer__value geo-num" id="geo-timer-value">${formatTimerClock(timeLeft)}</span>
              <span class="geo-timer__unit">SEK</span>
              <span class="geo-timer__line" aria-hidden="true"><span class="geo-timer__fill" id="geo-timer-fill" style="transform:scaleX(${clamp01(timeLeft / GEO_DUEL_ROUND_MS)})"></span></span>
            </div>
            <div class="geo-duel-action" id="geo-duel-action">${actionHtml()}</div>
          </div>
        </div>
        <div class="geo-info geo-duel-result" id="geo-info" data-testid="geo-info">${g.phase === 'info' || g.phase === 'reveal' ? resultHtml() : ''}</div>
        ${leaveSheetHtml()}
      </div>`;
  }

  function actionHtml() {
    if (g.phase === 'waiting') {
      return `<p class="geo-duel-wait" data-testid="geo-duel-wait"><span class="geo-loading__ring" aria-hidden="true"></span>Warte auf ${escapeHtml(g.names[oppSide()])} …</p>`;
    }
    if (targetPending()) {
      return '<p class="geo-duel-wait" data-testid="geo-duel-next-wait"><span class="geo-loading__ring" aria-hidden="true"></span>Nächster Ort gleich …</p>';
    }
    const disabled = g.phase !== 'guess' || !g.pin ? ' disabled' : '';
    return `<button type="button" class="geo-btn-gold geo-confirm" id="geo-confirm" data-testid="geo-confirm"${disabled}>Festlegen</button>`;
  }

  /* ——— DOM-Sync ohne Re-Render (Canvas & Animationen bleiben stabil) ——— */

  function syncDom() {
    if (!g) return;
    const screen = $('geo-screen');
    if (!screen || screen.dataset.screen !== 'live-duell-geo') return;
    screen.dataset.phase = g.phase;
    const meta = $('geo-meta');
    if (meta) meta.textContent = metaText();
    const score = $('geo-duel-score');
    if (score) score.innerHTML = scoreHtml();
    const name = $('geo-target-name');
    if (name) name.textContent = targetPending() ? '' : place()?.name ?? '';
    $('geo-target')?.classList.toggle('is-pending', targetPending());
    const cd = $('geo-duel-countdown');
    if (cd) {
      cd.innerHTML =
        g.phase === 'countdown' && g.countdownLabel
          ? renderLiveCountdown(g.countdownLabel, { testId: 'live-countdown' })
          : '';
    }
    const action = $('geo-duel-action');
    if (action) {
      action.innerHTML = actionHtml();
      action.querySelector('#geo-confirm')?.addEventListener('click', onConfirm);
    }
    const disc = $('geo-duel-disc');
    if (disc) {
      disc.hidden = g.disconnectRemainingMs == null;
      disc.textContent =
        g.disconnectRemainingMs == null ? '' : `Gegner offline · ${Math.ceil(g.disconnectRemainingMs / 1000)} s`;
    }
    updateTimerDom();
  }

  function updateTimerDom() {
    const left = timeLeftMs();
    const value = $('geo-timer-value');
    if (value) value.textContent = formatTimerClock(left);
    const fill = $('geo-timer-fill');
    if (fill) fill.style.transform = `scaleX(${clamp01(left / GEO_DUEL_ROUND_MS)})`;
    $('geo-timer')?.classList.toggle('is-low', left <= 10000);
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

  function bind(root) {
    if (!g) return;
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
    root.querySelector('#geo-confirm')?.addEventListener('click', onConfirm);
    root.querySelector('#geo-next')?.addEventListener('click', advance);
    root.querySelector('#geo-duel-close')?.addEventListener('click', openLeaveSheet);
    root.querySelector('#geo-duel-continue')?.addEventListener('click', closeLeaveSheet);
    root.querySelector('#geo-duel-forfeit')?.addEventListener('click', () => void confirmForfeit());
    root.querySelector('#geo-duel-leave-scrim')?.addEventListener('click', () => {
      if (g && leaveScrimCloseAllowed(g.leaveSheetOpenedAt, now())) closeLeaveSheet();
    });
    root.querySelector('#geo-retry')?.addEventListener('click', () => {
      if (!g) return;
      g.loadError = false;
      g.loadStarted = false;
      ctx.render();
    });
    syncDom();
    if (!g.loadStarted) void load();
  }

  async function load() {
    const sess = g;
    sess.loadStarted = true;
    try {
      const { createGeoGlobe, worldData } = await loadGlobe();
      if (g !== sess) return;
      const canvas = ensureCanvas();
      fitCanvasToHost();
      globe = createGeoGlobe(canvas, worldData, { onTap, radiusFactor: GLOBE_RADIUS_FACTOR });
      globe.setLayout(measureGuessLayout());
      globe.setView({ rotate: [randomStartLon(), 18, 0], zoom: 1, shiftY: 0 });
      sess.globeReady = true;
      if (sess.phase === 'loading') enterRound();
      tick();
    } catch {
      if (g !== sess) return;
      sess.loadError = true;
      ctx.render();
    }
  }

  return {
    start,
    cleanup,
    renderHtml,
    bind,
    openLeaveSheet,
    closeLeaveSheet,
    confirmForfeit,
    /** @internal Tests */
    _session: () => g,
    _tick: tick,
    _tap: onTap,
    _confirm: onConfirm,
    _next: advance,
    _globe: () => globe,
  };
}
