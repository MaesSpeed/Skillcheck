import { skillcheckAppUrl } from '../lib/appUrl.js';
import { renderStartSignalOverlay, START_SIGNAL_TOTAL_MS } from '../lib/startSignal.js';
import { DUELL_COLORS, DUELL_ROUND_END_MS, waitSequence } from './duell.js';

export const REMOTE_DUEL_ROUNDS = 5;
export const REMOTE_DUEL_ROUND_COUNT = REMOTE_DUEL_ROUNDS;

export function seedToRngSeed(seed) {
  if (seed == null) return 0;
  if (typeof seed === 'bigint') return Number(seed & 0xffffffffn) >>> 0;
  if (typeof seed === 'string' && seed.trim() !== '') {
    try {
      return Number(BigInt(seed) & 0xffffffffn) >>> 0;
    } catch {
      return Number(seed) >>> 0;
    }
  }
  return Number(seed) >>> 0;
}

export function waitsForDuelSeed(seed) {
  return waitSequence(seedToRngSeed(seed), REMOTE_DUEL_ROUNDS);
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

export function createRemoteDuellRun({ playerName, seed, duelId, code }) {
  const waits = waitsForDuelSeed(seed);
  return {
    type: 'remote-duell-run',
    duelId,
    code,
    seed,
    playerName: playerName || 'Du',
    waits,
    waitIndex: 0,
    roundIndex: 1,
    roundMs: [],
    phase: 'go',
    circle: 'wait',
    circleContent: 'Warte …',
    circleStyle: '',
    mid: ['', ''],
    badHalf: null,
    shakes: false,
    signalAt: null,
    lastMs: null,
    _timeouts: [],
    _early: false,
    _goStarted: false,
  };
}

export function cleanupRemoteDuellRun(run) {
  if (!run) return;
  run._timeouts.forEach(clearTimeout);
  run._timeouts = [];
}

function schedule(run, fn, ms) {
  const id = setTimeout(() => {
    run._timeouts = run._timeouts.filter((x) => x !== id);
    fn();
  }, ms);
  run._timeouts.push(id);
  return id;
}

function resetRoundVisuals(run) {
  run.circle = 'wait';
  run.circleContent = 'Warte …';
  run.circleStyle = '';
  run.mid = ['', ''];
  run.badHalf = null;
  run.shakes = false;
  run.signalAt = null;
  run.lastMs = null;
  run._early = false;
}

function duCol() {
  return DUELL_COLORS.turquoise;
}

function oppCol() {
  return DUELL_COLORS.violet;
}

function finishRound(run, ms, onUpdate, onFinished) {
  run.roundMs.push(ms);
  const mine = duCol();
  if (ms === -1) {
    run.shakes = true;
    run.circle = 'wait bad';
    run.circleContent = '';
    run.badHalf = 1;
    run.mid[1] = '<div class="dh__big bad">Zu früh!</div>';
    run.mid[0] = '<div class="dh__big dim">Wartet …</div>';
  } else {
    run.lastMs = ms;
    run.circle = 'active';
    run.circleContent = `<span class="time-ms">${ms} ms</span>`;
    run.circleStyle = `border-color:${mine.hex};box-shadow:0 0 60px rgba(${mine.rgb},.6),0 0 120px rgba(${mine.rgb},.25)`;
    run.mid[1] = '<div class="dh__big win">Getroffen</div>';
    run.mid[0] = '<div class="dh__big dim">Wartet …</div>';
  }
  run.phase = 'round-end';
  onUpdate();
  const roundEndMs = run._testFast ? 1 : DUELL_ROUND_END_MS;
  schedule(run, () => {
    if (run.roundIndex >= REMOTE_DUEL_ROUNDS) {
      run.phase = 'finished';
      onFinished();
      return;
    }
    run.roundIndex += 1;
    beginRoundWait(run, onUpdate, onFinished);
  }, roundEndMs);
}


export function beginRemoteDuellGo(run, onUpdate, onFinished) {
  run.phase = 'go';
  onUpdate();
  schedule(run, () => beginRoundWait(run, onUpdate, onFinished), START_SIGNAL_TOTAL_MS);
}

function beginRoundWait(run, onUpdate, onFinished) {
  resetRoundVisuals(run);
  run.phase = 'wait';
  onUpdate();
  const pause = run.waits[run.waitIndex] ?? 0;
  run.waitIndex += 1;
  schedule(run, () => onRemoteSignal(run, onUpdate, onFinished), pause);
}

function onRemoteSignal(run, onUpdate, onFinished) {
  if (run.phase !== 'wait') return;
  run.phase = 'active';
  run.circle = 'active';
  run.circleContent = '';
  run.signalAt = performance.now();
  onUpdate();
}

export function onRemoteDuellPointerDown(run, side, onUpdate, onFinished) {
  if (!run || run.phase === 'go' || run.phase === 'round-end' || run.phase === 'finished') return;
  if (side !== 1) return;

  const ts = performance.now();
  if (run.phase === 'wait') {
    if (run._early) return;
    run._early = true;
    run._timeouts.forEach(clearTimeout);
    run._timeouts = [];
    finishRound(run, -1, onUpdate, onFinished);
    return;
  }
  if (run.phase !== 'active' || run.signalAt == null) return;
  const ms = Math.round(ts - run.signalAt);
  run._timeouts.forEach(clearTimeout);
  run._timeouts = [];
  finishRound(run, ms, onUpdate, onFinished);
}

function halfHtml(run, side) {
  const col = side === 0 ? oppCol() : duCol();
  const name = side === 0 ? 'Gegner' : run.playerName;
  const cls = side === 0 ? 'dh dh--top' : 'dh dh--bot';
  const bad = run.badHalf === side ? ' bad' : '';
  return `
    <div class="${cls}" data-remote-half="${side}" style="--p:${col.hex};--pr:${col.rgb}">
      <div class="dh__bg"></div>
      <div class="dh__win${bad}" style="--wo:${side === 1 && run.badHalf === 1 ? 1 : side === 1 && run.lastMs != null ? 1 : 0}"></div>
      <div class="dh__mid">${run.mid[side] || ''}</div>
      <div class="dh__bar">
        <div class="dh__who"><span class="dh__dot"></span>${escapeHtml(name)}</div>
        <span class="dh__round">Runde ${run.roundIndex} von ${REMOTE_DUEL_ROUNDS}</span>
      </div>
    </div>`;
}

export function renderRemoteDuellPlay(run) {
  const shakeCls = run.shakes ? ' shake' : '';
  const go =
    run.phase === 'go'
      ? `<div class="duell-go" aria-hidden="true">
      <div class="gh gh--top">${renderStartSignalOverlay()}</div>
      <div class="gh gh--bot">${renderStartSignalOverlay()}</div>
    </div>`
      : '';

  return `
    <div class="screen duell-play-screen remote-duell-play-screen" data-screen="remote-duell-spiel" style="touch-action:manipulation">
      <div class="duel">
        ${halfHtml(run, 0)}
        ${halfHtml(run, 1)}
        <div class="dline"></div>
        <div class="signal-circle ${run.circle}${shakeCls}" style="${run.circleStyle}">${run.circleContent}</div>
        ${go}
      </div>
    </div>`;
}

export function buildInviteShareText(playerName, code) {
  const link = skillcheckAppUrl();
  return `${playerName} fordert dich bei Skillcheck heraus! Code: ${code} – ${link}`;
}

export async function copyInviteShareText(playerName, code, opts = {}) {
  const text = buildInviteShareText(playerName, code);
  const clipboard = opts.clipboard ?? globalThis.navigator?.clipboard;
  if (clipboard?.writeText) {
    await clipboard.writeText(text);
    return true;
  }
  return false;
}

export function renderRemoteDuellHub(busy = false) {
  const disabled = busy ? ' disabled aria-busy="true"' : '';
  const label = busy ? 'Wird gestartet …' : 'Neues Duell';
  return `
    <div class="screen remote-duell-screen slide-in" data-screen="remote-duell">
      <header class="nav-header">
        <button type="button" class="nav-back" id="remote-duell-back" data-testid="remote-duell-back">&lt; SPIELMODUS</button>
      </header>
      <h1 class="screen-title">Online-Duell</h1>
      <div class="remote-duell-hub">
        <button type="button" class="btn-primary remote-duell-new" id="remote-duell-new" data-testid="remote-duell-new"${disabled}>${label}</button>
      </div>
    </div>`;
}

export function renderRemoteDuellInvite({
  code,
  playerName,
  submitPending = false,
  submitInFlight = false,
}) {
  const boxes = String(code || '')
    .toUpperCase()
    .padEnd(4, ' ')
    .slice(0, 4)
    .split('')
    .map(
      (ch, i) =>
        `<button type="button" class="remote-code-box" data-remote-code-box="${i}" aria-label="Code Zeichen ${i + 1}">${ch.trim() ? escapeHtml(ch) : '·'}</button>`
    )
    .join('');
  const retryDisabled = submitInFlight ? ' disabled aria-busy="true"' : '';
  const retryBtn = submitPending
    ? `<button type="button" class="btn-link remote-duell-retry" id="remote-duell-retry" data-testid="remote-duell-retry"${retryDisabled}>Erneut senden</button>`
    : '';

  return `
    <div class="screen remote-duell-invite-screen slide-in" data-screen="remote-duell-einladen">
      <header class="nav-header">
        <button type="button" class="nav-back" id="remote-invite-back" data-testid="remote-invite-back">&lt; ONLINE-DUELL</button>
      </header>
      <h1 class="screen-title">Gegner einladen</h1>
      <p class="remote-invite-hint">Teile den Code mit deinem Gegner.</p>
      <div class="remote-code-row" data-testid="remote-invite-code">${boxes}</div>
      <div class="section-label" style="margin-top:28px"><span>LETZTE GEGNER</span></div>
      <p class="remote-opponents-empty" data-testid="remote-opponents-empty">Noch keine Gegner</p>
      <div class="remote-invite-actions">
        <button type="button" class="btn-primary" id="remote-duell-share" data-testid="remote-duell-share">Code senden</button>
        ${retryBtn}
      </div>
    </div>`;
}

export async function shareInviteCode(playerName, code) {
  const text = buildInviteShareText(playerName, code);
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'aborted';
    }
  }
  if (await copyInviteShareText(playerName, code)) return 'copied';
  return 'failed';
}