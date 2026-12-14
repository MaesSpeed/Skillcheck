import { checkIcon, lockIcon, gameIcon } from '../lib/icons.js';
import { renderStartSignalOverlay, START_SIGNAL_TOTAL_MS } from '../lib/startSignal.js';

const STORAGE_KEY = 'skillcheck-duell-v1';

export const DUELL_PAUSE_MIN_MS = 1400;
export const DUELL_PAUSE_MAX_MS = 3000;
export const DUELL_ROUND_END_MS = 1500;
export const DUELL_TIE_THRESHOLD_MS = 0;

/** Gleichstand nur bei exakt gleicher Zeit (± Schwellwert). */
export function duellMsTied(a, b) {
  return Math.abs(a - b) <= DUELL_TIE_THRESHOLD_MS;
}

export const DUELL_COLOR_IDS = ['turquoise', 'blue', 'violet', 'yellow', 'green'];

export const DUELL_COLORS = {
  turquoise: { hex: '#2ED3C6', rgb: '46,211,198' },
  blue: { hex: '#4F86FF', rgb: '79,134,255' },
  violet: { hex: '#C084FF', rgb: '192,132,255' },
  yellow: { hex: '#FFC857', rgb: '255,200,87' },
  green: { hex: '#5EE0A8', rgb: '94,224,168' },
};

export const BEST_OF_OPTIONS = [3, 5, 7];

export function winsNeeded(bestOf) {
  return Math.floor(bestOf / 2) + 1;
}

export function pipSlots(bestOf) {
  return winsNeeded(bestOf);
}

export function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed() {
  return (Math.random() * 0xffffffff) >>> 0;
}

export function waitMsFromRng(rng) {
  return DUELL_PAUSE_MIN_MS + rng() * (DUELL_PAUSE_MAX_MS - DUELL_PAUSE_MIN_MS);
}

export function waitSequence(seed, count) {
  const rng = mulberry32(seed);
  return Array.from({ length: count }, () => waitMsFromRng(rng));
}

export function defaultSetup() {
  return {
    bestOf: 5,
    names: ['Spieler 1', 'Spieler 2'],
    colors: ['turquoise', 'blue'],
  };
}

export function loadDuellSetup() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSetup();
    const p = JSON.parse(raw);
    const d = defaultSetup();
    return {
      bestOf: BEST_OF_OPTIONS.includes(p.bestOf) ? p.bestOf : d.bestOf,
      names: [
        typeof p.names?.[0] === 'string' ? p.names[0].slice(0, 12) : d.names[0],
        typeof p.names?.[1] === 'string' ? p.names[1].slice(0, 12) : d.names[1],
      ],
      colors: [
        DUELL_COLOR_IDS.includes(p.colors?.[0]) ? p.colors[0] : d.colors[0],
        DUELL_COLOR_IDS.includes(p.colors?.[1]) ? p.colors[1] : d.colors[1],
      ],
    };
  } catch {
    return defaultSetup();
  }
}

export function saveDuellSetup(setup) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(setup));
  } catch {
    /* ignore */
  }
}

/** Pure round adjudication for tests */
export function adjudicateRound({ signalAt, taps, earlyBeforeSignal, earlyTimestamps }) {
  const early = earlyBeforeSignal || [false, false];
  if (early[0] && early[1]) {
    const t0 = earlyTimestamps?.[0];
    const t1 = earlyTimestamps?.[1];
    if (t0 != null && t1 != null && duellMsTied(t0, t1)) {
      return { kind: 'repeat' };
    }
    if (t0 != null && t1 != null) {
      const first = t0 <= t1 ? 0 : 1;
      const loser = first;
      return { kind: 'early', winner: 1 - loser, loser };
    }
    return { kind: 'repeat' };
  }
  if (early[0] || early[1]) {
    const loser = early[0] ? 0 : 1;
    return { kind: 'early', winner: 1 - loser, loser };
  }
  if (signalAt == null) {
    return { kind: 'repeat' };
  }
  const valid = taps
    .filter((t) => t.ts >= signalAt)
    .sort((a, b) => a.ts - b.ts);
  if (!valid.length) {
    return { kind: 'repeat' };
  }
  if (valid.length === 1) {
    return { kind: 'win', winner: valid[0].side, ms: Math.round(valid[0].ts - signalAt) };
  }
  const [a, b] = valid;
  if (duellMsTied(a.ts, b.ts)) {
    return { kind: 'repeat' };
  }
  return { kind: 'win', winner: a.side, ms: Math.round(a.ts - signalAt) };
}

export function createDuellMatch(setup, seed = randomSeed()) {
  const rng = mulberry32(seed);
  return {
    type: 'duell',
    setup: {
      bestOf: setup.bestOf,
      names: [...setup.names],
      colors: [...setup.colors],
    },
    seed,
    rng,
    scores: [0, 0],
    roundIndex: 1,
    phase: 'go',
    circle: 'wait',
    circleContent: 'Warte …',
    circleStyle: '',
    mid: ['', ''],
    winOpacity: [0, 0],
    badHalf: null,
    lastResult: null,
    reactionMs: null,
    stats: {
      hits: [[], []],
      earlyOther: [0, 0],
    },
    exitArmed: false,
    _timeouts: [],
    _pendingFirstTap: null,
    _pendingEarlyResolve: null,
    _early: [false, false],
    _earlyAt: [null, null],
    _taps: [],
    signalAt: null,
    shakes: false,
  };
}

function schedule(match, fn, ms) {
  const id = setTimeout(() => {
    match._timeouts = match._timeouts.filter((x) => x !== id);
    fn();
  }, ms);
  match._timeouts.push(id);
  return id;
}

export function cleanupDuellMatch(match) {
  if (!match) return;
  match._timeouts.forEach(clearTimeout);
  match._timeouts = [];
  if (match._pendingFirstTap) {
    clearTimeout(match._pendingFirstTap);
    match._pendingFirstTap = null;
  }
  if (match._pendingEarlyResolve) {
    clearTimeout(match._pendingEarlyResolve);
    match._pendingEarlyResolve = null;
  }
}

function cancelWaitTimers(match) {
  match._timeouts.forEach(clearTimeout);
  match._timeouts = [];
  if (match._pendingEarlyResolve) {
    clearTimeout(match._pendingEarlyResolve);
    match._pendingEarlyResolve = null;
  }
}

function tryResolveDoubleEarly(match, onUpdate, onFinished) {
  if (!match._early[0] || !match._early[1]) return false;
  const t0 = match._earlyAt[0];
  const t1 = match._earlyAt[1];
  if (t0 == null || t1 == null) return false;
  if (!duellMsTied(t0, t1)) return false;
  cancelWaitTimers(match);
  applyRoundResult(match, { kind: 'repeat' }, onUpdate, onFinished);
  return true;
}

function scheduleEarlyVerdict(match, onUpdate, onFinished) {
  if (match._pendingEarlyResolve) return;
  match._pendingEarlyResolve = setTimeout(() => {
    match._pendingEarlyResolve = null;
    if (match.phase !== 'wait') return;
    if (tryResolveDoubleEarly(match, onUpdate, onFinished)) return;
    const loser = match._early[0] ? 0 : match._early[1] ? 1 : null;
    if (loser == null) return;
    cancelWaitTimers(match);
    applyRoundResult(match, { kind: 'early', winner: 1 - loser, loser }, onUpdate, onFinished);
  }, DUELL_TIE_THRESHOLD_MS);
}

function resetRoundVisuals(match) {
  match.circle = 'wait';
  match.circleContent = 'Warte …';
  match.circleStyle = '';
  match.mid = ['', ''];
  match.winOpacity = [0, 0];
  match.badHalf = null;
  match.lastResult = null;
  match.reactionMs = null;
  match.shakes = false;
  match._early = [false, false];
  match._earlyAt = [null, null];
  match._taps = [];
  match.signalAt = null;
  if (match._pendingEarlyResolve) {
    clearTimeout(match._pendingEarlyResolve);
    match._pendingEarlyResolve = null;
  }
}

function matchOver(match) {
  return match.scores[0] >= winsNeeded(match.setup.bestOf) || match.scores[1] >= winsNeeded(match.setup.bestOf);
}

function applyRoundResult(match, verdict, onUpdate, onFinished) {
  match.lastResult = verdict;
  if (verdict.kind === 'repeat') {
    match.mid = [
      '<div class="dh__big dim">Wiederholung</div>',
      '<div class="dh__big dim">Wiederholung</div>',
    ];
    match.phase = 'round-end';
    schedule(match, () => beginRoundWait(match, onUpdate, onFinished), DUELL_ROUND_END_MS);
    onUpdate();
    return;
  }

  const w = verdict.winner;
  const l = 1 - w;
  match.scores[w] += 1;

  const wCol = DUELL_COLORS[match.setup.colors[w]];
  if (verdict.kind === 'win') {
    match.reactionMs = verdict.ms;
    match.stats.hits[w].push(verdict.ms);
    match.circle = 'active';
    match.circleContent = `<span class="time-ms">${verdict.ms} ms</span>`;
    match.circleStyle = `border-color:${wCol.hex};box-shadow:0 0 60px rgba(${wCol.rgb},.6),0 0 120px rgba(${wCol.rgb},.25)`;
    match.mid[w] = '<div class="dh__big win">Punkt!</div>';
    match.mid[l] = '<div class="dh__big dim">Zu langsam</div>';
    match.winOpacity[w] = 1;
  } else if (verdict.kind === 'early') {
    match.stats.earlyOther[w] += 1;
    match.shakes = true;
    match.circle = 'wait bad';
    match.circleContent = '';
    match.badHalf = verdict.loser;
    match.winOpacity[verdict.loser] = 1;
    match.winOpacity[w] = 1;
    const otherName = escapeHtml(match.setup.names[w]);
    match.mid[verdict.loser] = `<div class="dh__big bad">Zu früh!</div><div class="dh__sub">Punkt für ${otherName}</div>`;
    match.mid[w] = '<div class="dh__big win">Punkt!</div><div class="dh__sub">Gegner zu früh</div>';
  }

  match.phase = 'round-end';
  onUpdate();
  schedule(match, () => {
    if (matchOver(match)) {
      match.phase = 'finished';
      onFinished();
      return;
    }
    match.roundIndex += 1;
    beginRoundWait(match, onUpdate, onFinished);
  }, DUELL_ROUND_END_MS);
}

export function beginDuellGo(match, onUpdate, onFinished) {
  match.phase = 'go';
  onUpdate();
  schedule(match, () => beginRoundWait(match, onUpdate, onFinished), START_SIGNAL_TOTAL_MS);
}

function beginRoundWait(match, onUpdate, onFinished) {
  resetRoundVisuals(match);
  match.phase = 'wait';
  onUpdate();
  const pause = waitMsFromRng(match.rng);
  schedule(match, () => onDuellSignal(match, onUpdate, onFinished), pause);
}

function onDuellSignal(match, onUpdate, onFinished) {
  if (match.phase !== 'wait') return;
  match.phase = 'active';
  match.circle = 'active';
  match.circleContent = '';
  match.signalAt = performance.now();
  onUpdate();
}

function finalizeActiveTaps(match, onUpdate, onFinished) {
  const verdict = adjudicateRound({
    signalAt: match.signalAt,
    taps: match._taps,
    earlyBeforeSignal: match._early,
  });
  applyRoundResult(match, verdict, onUpdate, onFinished);
}

export function onDuellPointerDown(match, side, event, onUpdate, onFinished) {
  if (!match || match.phase === 'go' || match.phase === 'round-end' || match.phase === 'finished') return;
  const ts = performance.now();

  if (match.phase === 'wait') {
    if (match._early[side]) return;
    match._early[side] = true;
    match._earlyAt[side] = ts;
    onUpdate();
    if (tryResolveDoubleEarly(match, onUpdate, onFinished)) return;
    scheduleEarlyVerdict(match, onUpdate, onFinished);
    return;
  }

  if (match.phase !== 'active') return;
  if (match._taps.some((t) => t.side === side)) return;
  match._taps.push({ side, ts });
  match._taps.sort((a, b) => a.ts - b.ts);

  if (match._taps.length === 1) {
    if (match._pendingFirstTap) clearTimeout(match._pendingFirstTap);
    match._pendingFirstTap = setTimeout(() => {
      match._pendingFirstTap = null;
      if (match.phase !== 'active') return;
      finalizeActiveTaps(match, onUpdate, onFinished);
    }, DUELL_TIE_THRESHOLD_MS);
    return;
  }

  if (match._pendingFirstTap) {
    clearTimeout(match._pendingFirstTap);
    match._pendingFirstTap = null;
  }
  finalizeActiveTaps(match, onUpdate, onFinished);
}

export function duellFastestMs(match, side) {
  const xs = match.stats.hits[side];
  return xs.length ? Math.min(...xs) : null;
}

export function duellAvgMs(match, side) {
  const xs = match.stats.hits[side];
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function colorDotRow(side, setup) {
  const mine = setup.colors[side];
  const other = setup.colors[1 - side];
  return DUELL_COLOR_IDS.map((id) => {
    const c = DUELL_COLORS[id];
    const locked = id === other;
    const sel = id === mine;
    const cls = `cdot${sel ? ' sel' : ''}${locked ? ' locked' : ''}`;
    const lock = locked ? lockIcon : '';
    return `<button type="button" class="${cls}" data-duell-color="${id}" data-duell-player="${side}" style="--cc:${c.hex};--cr:${c.rgb}"${locked ? ' disabled' : ''} aria-label="Farbe">${lock}</button>`;
  }).join('');
}

export function renderDuellSetup(setup, slideIn = false, skipAnim = false) {
  const seg = BEST_OF_OPTIONS.map(
    (n) =>
      `<button type="button" class="${setup.bestOf === n ? 'on' : ''}" data-duell-best="${n}">Best of ${n}</button>`
  ).join('');

  const players = [0, 1]
    .map(
      (side) => `
    <div class="pcard" data-duell-pcard="${side}">
      <div class="pcard__top"><span class="pcard__label">Spieler ${side + 1}</span></div>
      <div class="pcard__row">
        <input type="text" class="pinput duell-name" data-duell-name="${side}" maxlength="12" value="${escapeHtml(setup.names[side])}" autocomplete="off" autocapitalize="off" spellcheck="false" />
        <div class="pcard__colors">
          <span class="pcard__clabel">Farbe</span>
          <div class="cdot-row">${colorDotRow(side, setup)}</div>
        </div>
      </div>
    </div>`
    )
    .join('');

  return `
    <div class="screen duell-setup-screen setup${slideIn ? ' slide-in' : ''}${skipAnim ? ' duell-setup-screen--still' : ''}" data-screen="duell-setup">
      <div class="nav-header">
        <button type="button" class="nav-back" id="duell-back-spielmodus">&lt; SPIELMODUS</button>
      </div>
      <h1 class="screen-title" style="margin-bottom:6px">Duell</h1>
      <div class="section-label"><span>SPIEL</span></div>
      <div class="sel-row">
        <div class="game-row__icon">${gameIcon('signal')}</div>
        <div class="game-row__text"><div class="game-row__title">Signal</div></div>
        <span class="sel-row__tag">${checkIcon}Gewählt</span>
      </div>
      <div class="section-label"><span>RUNDEN</span></div>
      <div class="seg" role="group" aria-label="Runden">${seg}</div>
      <div class="section-label"><span>SPIELER</span></div>
      ${players}
      <div class="setup-cta">
        <button type="button" class="btn-primary" id="duell-start" style="max-width:none">Duell starten</button>
      </div>
    </div>`;
}

function pipsHtml(match, side) {
  const need = pipSlots(match.setup.bestOf);
  const n = match.scores[side];
  let s = '';
  for (let i = 0; i < need; i++) s += `<i class="${i < n ? 'on' : ''}"></i>`;
  return `<div class="dh__pips">${s}</div>`;
}

function halfHtml(match, side) {
  const colId = match.setup.colors[side];
  const col = DUELL_COLORS[colId];
  const cls = side === 0 ? 'dh dh--top' : 'dh dh--bot';
  const wo = match.winOpacity[side] || 0;
  const bad = match.badHalf === side ? ' bad' : '';
  return `
    <div class="${cls}" data-duell-half="${side}" style="--p:${col.hex};--pr:${col.rgb}">
      <div class="dh__bg"></div>
      <div class="dh__win${bad}" style="--wo:${wo}"></div>
      <div class="dh__mid">${match.mid[side] || ''}</div>
      <div class="dh__bar">
        <div class="dh__who"><span class="dh__dot"></span>${escapeHtml(match.setup.names[side])}</div>
        <span class="dh__round">Runde ${match.roundIndex} von ${match.setup.bestOf}</span>
        ${pipsHtml(match, side)}
      </div>
    </div>`;
}

export function renderDuellPlay(match) {
  const shakeCls = match.shakes ? ' shake' : '';
  const go =
    match.phase === 'go'
      ? `<div class="duell-go" aria-hidden="true">
      <div class="gh gh--top">${renderStartSignalOverlay()}</div>
      <div class="gh gh--bot">${renderStartSignalOverlay()}</div>
    </div>`
      : '';

  return `
    <div class="screen duell-play-screen" data-screen="duell-spiel" style="touch-action:manipulation">
      <div class="duel">
        ${halfHtml(match, 0)}
        ${halfHtml(match, 1)}
        <div class="dline"></div>
        <button type="button" class="dx${match.exitArmed ? ' dx--armed' : ''}" id="duell-exit" aria-label="Duell beenden">×</button>
        <div class="signal-circle ${match.circle}${shakeCls}" style="${match.circleStyle}">${match.circleContent}</div>
        ${go}
      </div>
    </div>`;
}

export function renderDuellResult(match) {
  const fin = match.scores;
  const w = fin[1] > fin[0] ? 1 : 0;
  const fmt = (n) => (n == null ? '–' : `${n}`);

  const side = (s) => {
    const win = s === w;
    const colId = match.setup.colors[s];
    const col = DUELL_COLORS[colId];
    return `
    <div class="rh ${s === 0 ? 'rh--top' : 'rh--bot'}" style="--p:${col.hex};--pr:${col.rgb}">
      <div class="rh__bg ${win ? 'win' : 'lose'}"></div>
      <div class="rh__who"><span class="dh__dot" style="background:${col.hex}"></span>${escapeHtml(match.setup.names[s])} · Best of ${match.setup.bestOf}</div>
      <div class="rh__head ${win ? 'win' : 'lose'}">${win ? 'Gewonnen!' : 'Verloren'}</div>
      <div class="rh__score">${fin[s]} : ${fin[1 - s]}</div>
      <div class="rh__stats">
        <div>Schnellste<b>${fmt(duellFastestMs(match, s))} ms</b></div>
        <div>Ø Reaktion<b>${fmt(duellAvgMs(match, s))} ms</b></div>
      </div>
      <button type="button" class="rh__btn" data-duell-revanche="${s}">Revanche</button>
    </div>`;
  };

  return `
    <div class="screen duell-result-screen" data-screen="duell-ergebnis">
      <div class="res">
        ${side(0)}
        ${side(1)}
        <div class="rline"></div>
        <button type="button" class="dx" id="duell-result-exit" aria-label="Zurück">×</button>
      </div>
    </div>`;
}