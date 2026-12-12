import { skillcheckAppUrl } from '../lib/appUrl.js';
import { parseSeed } from '../lib/parseSeed.js';
import { START_SIGNAL_TOTAL_MS } from '../lib/startSignal.js';
import { DUELL_COLORS, DUELL_ROUND_END_MS, waitSequence } from './duell.js';
import {
  inviteOpponentLimit,
  renderRemoteOpponentsList,
} from './remoteDuellJoin.js';
import {
  renderRemoteDuelOverviewSections,
  renderRemoteHubEmpty,
  renderRemoteHubListState,
} from './remoteDuellOverview.js';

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
    abortSubmits: false,
    roundHint: '',
    trefferMs: null,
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
  run.roundHint = '';
  run._early = false;
  clearSignalTimeout(run);
}

function duCol() {
  return DUELL_COLORS.turquoise;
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
    run.roundHint = failReason === 'slow' ? 'slow' : 'early';
    run.mid = ['', ''];
  } else {
    run.lastMs = stored;
    run.trefferMs = stored;
    run.circle = 'active';
    run.circleContent = `<span class="time-ms">${stored} ms</span>`;
    run.circleStyle = `border-color:${mine.hex};box-shadow:0 0 60px rgba(${mine.rgb},.6),0 0 120px rgba(${mine.rgb},.25)`;
    run.roundHint = '';
    run.mid = ['', ''];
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

export function dismissRemoteRun(run) {
  cleanupRemoteDuellRun(run);
}

export function remoteRunAbortSubmits(run) {
  return run?.abortSubmits === true;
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

export function onRemoteDuellPointerDown(run, _side, onUpdate, onFinished) {
  if (!run || run.phase === 'go' || run.phase === 'round-end' || run.phase === 'finished') return;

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

export function renderRemoteDuellPlay(run) {
  const col = duCol();
  let circleContent = 'Warte …';
  let circleCls = 'signal-circle wait';
  if (run.phase === 'active') {
    circleCls = 'signal-circle active';
    circleContent = '';
  } else if (run.phase === 'round-end' || (run.lastMs != null && run.phase === 'wait' && run.roundMs.length)) {
    if (run.lastMs != null && run.lastMs !== -1) {
      circleCls = 'signal-circle active';
      circleContent = `<span class="time-ms">${run.lastMs} ms</span>`;
    }
  } else if (run.circle === 'wait' || run.phase === 'wait') {
    circleContent = run.circleContent || 'Warte …';
  }
  if (run.shakes || run.roundHint) circleCls += ' shake';
  const style =
    run.circleStyle ||
    (run.phase === 'active' || (run.lastMs != null && run.lastMs !== -1)
      ? `border-color:${col.hex};box-shadow:0 0 60px rgba(${col.rgb},.6),0 0 120px rgba(${col.rgb},.25)`
      : '');

  const earlyHint =
    run.roundHint === 'early'
      ? '<p class="signal-hint signal-hint--early" data-testid="remote-round-hint">Zu früh</p>'
      : '';
  const slowHint =
    run.roundHint === 'slow'
      ? '<p class="signal-hint signal-hint--early" data-testid="remote-round-hint">Zu langsam</p>'
      : '';
  const treffer =
    run.trefferMs != null && run.trefferMs !== -1
      ? `${run.trefferMs} ms`
      : '–';

  return `
    <div class="screen game-screen signal-screen remote-duell-play-screen" data-screen="remote-duell-spiel" id="remote-duell-signal-screen" style="touch-action:manipulation">
      <div class="game-top">
        <button type="button" class="btn-close${run.exitArmed ? ' btn-close--armed' : ''}" id="close-game" aria-label="Schließen">×</button>
        <div class="game-top-center">
          <div class="game-name">Signal</div>
          <div class="game-badges">
            <span class="badge badge-level">DUELL</span>
            <span class="badge badge-stufe bronze">5 RUNDEN</span>
          </div>
        </div>
      </div>
      <div class="game-progress-row remote-duell-progress">
        <div class="game-stats remote-duell-stats">
          ${statLineRemote(`Runde ${run.roundIndex} von ${REMOTE_DUEL_ROUNDS}`)}
          ${statLineRemote(`Treffer ${treffer}`, false)}
        </div>
      </div>
      ${earlyHint}
      ${slowHint}
      <div class="${circleCls}" id="signal-circle" data-testid="remote-signal-circle" style="${style}">${circleContent}</div>
    </div>`;
}

function statLineRemote(text, muted = true) {
  return `<div class="signal-stat${muted ? '' : ' signal-stat--hit'}"><span class="signal-stat__text">${text}</span></div>`;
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
  const pendingSubmit = Boolean(opts.pendingSubmit);
  const pendingCode = opts.pendingCode;
  const blockActions = pendingSubmit;
  const disabled = busy || blockActions ? ' disabled' : '';
  const busyAttr = busy ? ' aria-busy="true"' : '';
  const label = busy ? 'Wird gestartet …' : 'Neues Duell';
  const codeBtnDisabled = busy || blockActions || opts.joinBusy ? ' disabled' : '';
  const groups = opts.duelGroups || { dran: [], waiting: [], done: [] };
  const hasDuels =
    (groups.dran?.length || 0) + (groups.waiting?.length || 0) + (groups.done?.length || 0) > 0;
  const listState = opts.hubListState || 'idle';
  const listBody =
    listState === 'loading' || listState === 'error'
      ? renderRemoteHubListState({ state: listState })
      : hasDuels
        ? renderRemoteDuelOverviewSections(groups, {
            blockActions,
            turnMeta: opts.turnMeta || {},
          })
        : renderRemoteHubEmpty();
  const pendingLabel = pendingCode
    ? `Code ${escapeHtml(String(pendingCode).toUpperCase())}`
    : opts.pendingOpponentName
      ? escapeHtml(String(opts.pendingOpponentName))
      : 'Offenes Duell';
  const pendingBanner = pendingSubmit
    ? `<div class="remote-hub-pending" data-testid="remote-hub-pending">
        <p class="remote-hub-pending__text">Ergebnis noch nicht gesendet.</p>
        <p class="remote-hub-pending__sub">${pendingLabel}</p>
        ${pendingCode ? `<button type="button" class="btn-secondary" id="remote-open-invite" data-testid="remote-open-invite">Einladen</button>` : ''}
        <button type="button" class="btn-primary" id="remote-duell-retry" data-testid="remote-duell-retry">Erneut senden</button>
        <button type="button" class="btn-link remote-duell-discard${opts.discardArmed ? ' remote-duell-discard--armed' : ''}" id="remote-duell-discard" data-testid="remote-duell-discard">Verwerfen</button>
      </div>`
    : '';
  const newHint = blockActions
    ? '<p class="remote-hub-new-hint">Erst das offene Duell senden oder verwerfen.</p>'
    : '';
  const dimCls = blockActions ? ' remote-duell-hub-footer--blocked' : '';
  return `
    <div class="screen remote-duell-screen remote-duell-screen--hub slide-in" data-screen="remote-duell">
      <header class="nav-header">
        <button type="button" class="nav-back" id="remote-duell-back" data-testid="remote-duell-back">&lt; SPIELMODUS</button>
      </header>
      <h1 class="screen-title remote-duell-screen__title">Online-Duell</h1>
      ${pendingBanner}
      <div class="remote-hub-scroll" data-testid="remote-hub-scroll">${listBody}</div>
      <div class="remote-duell-hub-footer${dimCls}" data-testid="remote-duell-hub-footer">
        <button type="button" class="btn-secondary remote-duell-code" id="remote-duell-enter-code" data-testid="remote-duell-enter-code"${codeBtnDisabled}>Code eingeben</button>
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
  opponents = [],
  challengeAsk = null,
  blockOpponentActions = false,
  inviteRpcError = '',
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

  const rpcErrorBlock = inviteRpcError
    ? `<p class="remote-invite-rpc-error" data-testid="remote-invite-rpc-error" role="status">${escapeHtml(inviteRpcError)}</p>`
    : '';

  const shareDisabled = submitInFlight || (submitPending && !submitOk);
  const shareLabel = submitInFlight ? 'Sendet …' : 'Code senden';
  const shareAttrs = shareDisabled ? ' disabled aria-busy="true"' : '';

  const inviteIssueActive =
    Boolean(inviteRpcError) || ((submitPending || submitInFlight) && !submitOk);
  const showRetry = submitPending && !submitInFlight && !submitOk;
  const pendingBlock = inviteIssueActive
    ? `<div class="remote-invite-pending" data-testid="remote-invite-pending">
        ${inviteRpcError || (submitPending && !submitInFlight) ? '<p class="remote-invite-pending__msg">Ergebnis noch nicht gesendet.</p>' : ''}
        <div class="remote-invite-pending__row${showRetry ? '' : ' remote-invite-pending__row--end'}">
          ${showRetry ? '<button type="button" class="btn-primary" id="remote-duell-retry" data-testid="remote-duell-retry">Erneut senden</button>' : ''}
          <button type="button" class="btn-link remote-duell-discard${discardArmed ? ' remote-duell-discard--armed' : ''}" id="remote-duell-discard" data-testid="remote-duell-discard">Verwerfen</button>
        </div>
      </div>`
    : '';

  const opponentsSection = inviteIssueActive
    ? ''
    : `<div class="section-label remote-invite-section"><span>LETZTE GEGNER</span></div>
      ${renderRemoteOpponentsList(opponents, {
        challengeAsk,
        limit: inviteOpponentLimit(),
        actionsBlocked: blockOpponentActions,
      })}`;

  return `
    <div class="screen remote-duell-invite-screen slide-in" data-screen="remote-duell-einladen">
      <header class="nav-header">
        <button type="button" class="nav-back" id="remote-invite-back" data-testid="remote-invite-back">&lt; ONLINE-DUELL</button>
      </header>
      <h1 class="screen-title">Gegner einladen</h1>
      ${draftCard}
      ${rpcErrorBlock}
      <p class="remote-invite-hint">Teile den Code mit deinem Gegner.</p>
      <div class="remote-code-row" data-testid="remote-invite-code">${boxes}</div>
      ${opponentsSection}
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