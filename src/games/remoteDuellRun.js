import { skillcheckAppUrl } from '../lib/appUrl.js';
import { parseSeed } from '../lib/parseSeed.js';
import { renderStartSignalOverlay, START_SIGNAL_TOTAL_MS } from '../lib/startSignal.js';
import { DUELL_COLORS, DUELL_ROUND_END_MS, waitSequence } from './duell.js';

export const REMOTE_DUEL_ROUNDS = 5;
export const REMOTE_DUEL_ROUND_COUNT = REMOTE_DUEL_ROUNDS;
export const REMOTE_ROUND_MS_MIN = 100;
export const REMOTE_ROUND_MS_MAX = 5000;
export const REMOTE_SIGNAL_TIMEOUT_MS = 5000;

export { parseSeed };

/** @deprecated Nutze parseSeed().rngSeed */
export function seedToRngSeed(seed) {
  return parseSeed(seed).rngSeed;
}

export function waitsForDuelSeed(seed) {
  return waitSequence(parseSeed(seed).rngSeed, REMOTE_DUEL_ROUNDS);
}

export function classifyTapMs(ms) {
  const n = Math.round(ms);
  if (!Number.isFinite(n) || n < REMOTE_ROUND_MS_MIN) return -1;
  if (n > REMOTE_ROUND_MS_MAX) return -1;
  return n;
}

export function validateRoundMsArray(roundMs) {
  if (!Array.isArray(roundMs) || roundMs.length !== REMOTE_DUEL_ROUNDS) return null;
  return roundMs.map((v) => {
    if (v === -1) return -1;
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < REMOTE_ROUND_MS_MIN || n > REMOTE_ROUND_MS_MAX) return -1;
    return n;
  });
}

export function classifySubmitRpcError(e) {
  const msg = String(e?.message || '').toLowerCase();
  if (msg.includes('bereits eingereicht')) return 'already_submitted';
  if (msg.includes('nicht gefunden')) return 'duel_gone';
  return 'retry';
}

export function remoteRoundFailLabel(reason) {
  return reason === 'slow' ? 'Zu langsam' : 'Zu früh!';
}

export function remoteRunAvgMs(roundMs) {
  if (!Array.isArray(roundMs)) return null;
  const hits = roundMs.filter((v) => v !== -1);
  if (!hits.length) return null;
  return Math.round(hits.reduce((a, b) => a + b, 0) / hits.length);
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
    seed: parseSeed(seed).storage,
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
    exitArmed: false,
    _timeouts: [],
    _early: false,
    _goStarted: false,
    _signalTimeout: null,
  };
}

export function cleanupRemoteDuellRun(run) {
  if (!run) return;
  run._timeouts.forEach(clearTimeout);
  run._timeouts = [];
  if (run._signalTimeout) {
    clearTimeout(run._signalTimeout);
    run._signalTimeout = null;
  }
}

function schedule(run, fn, ms) {
  const id = setTimeout(() => {
    run._timeouts = run._timeouts.filter((x) => x !== id);
    fn();
  }, ms);
  run._timeouts.push(id);
  return id;
}

function clearSignalTimeout(run) {
  if (run._signalTimeout) {
    clearTimeout(run._signalTimeout);
    run._timeouts = run._timeouts.filter((x) => x !== run._signalTimeout);
    run._signalTimeout = null;
  }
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
  clearSignalTimeout(run);
}

function duCol() {
  return DUELL_COLORS.turquoise;
}

function oppCol() {
  return DUELL_COLORS.violet;
}

function finishRound(run, ms, onUpdate, onFinished, failReason = 'early') {
  const stored = ms === -1 ? -1 : classifyTapMs(ms);
  run.roundMs.push(stored);
  const mine = duCol();
  clearSignalTimeout(run);
  if (stored === -1) {
    run.shakes = true;
    run.circle = 'wait bad';
    run.circleContent = '';
    run.badHalf = 1;
    const badLabel = remoteRoundFailLabel(failReason);
    run.mid[1] = `<div class="dh__big bad">${badLabel}</div>`;
    run.mid[0] = '<div class="dh__big dim">Wartet …</div>';
  } else {
    run.lastMs = stored;
    run.circle = 'active';
    run.circleContent = `<span class="time-ms">${stored} ms</span>`;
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

export function abortRemoteRun(run, onUpdate, onFinished) {
  run._timeouts.forEach(clearTimeout);
  run._timeouts = [];
  clearSignalTimeout(run);
  while (run.roundMs.length < REMOTE_DUEL_ROUNDS) {
    run.roundMs.push(-1);
  }
  run.roundIndex = REMOTE_DUEL_ROUNDS;
  run.phase = 'finished';
  onUpdate();
  onFinished();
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
  const timeoutMs = run._testFast ? 50 : REMOTE_SIGNAL_TIMEOUT_MS;
  run._signalTimeout = setTimeout(() => {
    run._signalTimeout = null;
    if (run.phase !== 'active') return;
    finishRound(run, -1, onUpdate, onFinished, 'slow');
  }, timeoutMs);
  run._timeouts.push(run._signalTimeout);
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
    clearSignalTimeout(run);
    finishRound(run, -1, onUpdate, onFinished);
    return;
  }
  if (run.phase !== 'active' || run.signalAt == null) return;
  const ms = Math.round(ts - run.signalAt);
  run._timeouts.forEach(clearTimeout);
  run._timeouts = [];
  clearSignalTimeout(run);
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
        <button type="button" class="dx${run.exitArmed ? ' dx--armed' : ''}" id="remote-duell-exit" aria-label="Lauf beenden">×</button>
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

export function renderRemoteDuellHub(busy = false, opts = {}) {
  const pendingCode = opts.pendingCode;
  const blockNew = Boolean(pendingCode);
  const disabled = busy || blockNew ? ' disabled' : '';
  const busyAttr = busy ? ' aria-busy="true"' : '';
  const label = busy ? 'Wird gestartet …' : 'Neues Duell';
  const pendingBanner = pendingCode
    ? `<div class="remote-hub-pending" data-testid="remote-hub-pending">
        <p class="remote-hub-pending__text">Ergebnis noch nicht gesendet.</p>
        <button type="button" class="btn-secondary" id="remote-open-invite" data-testid="remote-open-invite">Code ${escapeHtml(String(pendingCode).toUpperCase())} · Einladen</button>
      </div>`
    : '';
  const newHint = blockNew
    ? '<p class="remote-hub-new-hint">Erst das offene Duell senden oder verwerfen.</p>'
    : '';
  return `
    <div class="screen remote-duell-screen slide-in" data-screen="remote-duell">
      <header class="nav-header">
        <button type="button" class="nav-back" id="remote-duell-back" data-testid="remote-duell-back">&lt; SPIELMODUS</button>
      </header>
      <h1 class="screen-title">Online-Duell</h1>
      ${pendingBanner}
      <div class="remote-duell-hub">
        <button type="button" class="btn-primary remote-duell-new" id="remote-duell-new" data-testid="remote-duell-new"${disabled}${busyAttr}>${label}</button>
        ${newHint}
      </div>
    </div>`;
}

export function renderRemoteDuellInvite({
  code,
  playerName = 'Du',
  roundMs,
  submitPending = false,
  submitInFlight = false,
  submitOk = false,
  discardArmed = false,
}) {
  const boxDisabled = submitInFlight ? ' disabled' : '';
  const boxes = String(code || '')
    .toUpperCase()
    .padEnd(4, ' ')
    .slice(0, 4)
    .split('')
    .map(
      (ch, i) =>
        `<button type="button" class="remote-code-box" data-remote-code-box="${i}" aria-label="Code Zeichen ${i + 1}"${boxDisabled}>${ch.trim() ? escapeHtml(ch) : '·'}</button>`
    )
    .join('');
  const avg = remoteRunAvgMs(roundMs);
  const avgVal = avg == null ? '–' : String(avg);
  const initial = escapeHtml(String(playerName || 'D').trim().charAt(0).toUpperCase() || 'D');
  const avgBlock =
    avgVal === '–'
      ? '<span class="remote-run-card__avg-val">–</span>'
      : `<span class="remote-run-card__avg-val">${avgVal}</span><span class="remote-run-card__avg-unit"> ms</span>`;
  const draftCard = roundMs?.length === REMOTE_DUEL_ROUNDS
    ? `<div class="progress-card remote-run-card" data-testid="remote-draft-card">
        <div class="remote-run-card__row">
          <div class="remote-run-card__avatar" aria-hidden="true">${initial}</div>
          <div class="remote-run-card__text">
            <div class="remote-run-card__title">Dein Lauf steht</div>
            <div class="remote-run-card__sub">Signal · 5 Runden</div>
          </div>
          <div class="remote-run-card__avg"><span class="remote-run-card__avg-label">Ø</span>${avgBlock}</div>
        </div>
      </div>`
    : '';

  const shareDisabled = submitInFlight || (submitPending && !submitOk);
  const shareLabel = submitInFlight ? 'Sendet …' : 'Code senden';
  const shareAttrs = shareDisabled ? ' disabled aria-busy="true"' : '';

  const pendingBlock =
    (submitPending || submitInFlight) && !submitOk
      ? `<div class="remote-invite-pending" data-testid="remote-invite-pending">
        ${submitPending && !submitInFlight ? '<p class="remote-invite-pending__msg">Ergebnis noch nicht gesendet.</p>' : ''}
        ${submitPending && !submitInFlight ? '<button type="button" class="btn-primary" id="remote-duell-retry" data-testid="remote-duell-retry">Erneut senden</button>' : ''}
        <button type="button" class="btn-link remote-duell-discard${discardArmed ? ' remote-duell-discard--armed' : ''}" id="remote-duell-discard" data-testid="remote-duell-discard">Verwerfen</button>
      </div>`
      : '';

  return `
    <div class="screen remote-duell-invite-screen slide-in" data-screen="remote-duell-einladen">
      <header class="nav-header">
        <button type="button" class="nav-back" id="remote-invite-back" data-testid="remote-invite-back">&lt; ONLINE-DUELL</button>
      </header>
      <h1 class="screen-title">Gegner einladen</h1>
      ${draftCard}
      <p class="remote-invite-hint">Teile den Code mit deinem Gegner.</p>
      <div class="remote-code-row" data-testid="remote-invite-code">${boxes}</div>
      <div class="section-label remote-invite-section"><span>LETZTE GEGNER</span></div>
      <p class="remote-opponents-empty" data-testid="remote-opponents-empty">Noch keine Gegner</p>
      <div class="remote-invite-actions">
        <button type="button" class="btn-primary" id="remote-duell-share" data-testid="remote-duell-share"${shareAttrs}>${shareLabel}</button>
        ${pendingBlock}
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