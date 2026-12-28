import './styles/fonts.css';
import './styles/main.css';
import {
  GAMES,
  LOCKED_GAMES,
  SIGNAL_LEVELS,
  SIGNALWAHL_LEVELS,
  GRUNDRECHNEN_LEVELS,
  RECHENKETTEN_LEVELS,
  TRINKGELD_LEVELS,
  SIMON_LEVELS,
  SIMON_START_LENGTH,
  GEO_GUESS_LEVELS,
  LEVEL_LIST_HINTS,
  STUFEN,
  stufeForLevel,
} from './config/levels.js';
import { renderSegmentBar, renderKetteLengthBar } from './lib/segments.js';
import { generateChain, endlessChainConfig } from './games/chainGen.js';
import { renderStartSignalOverlay, START_SIGNAL_TOTAL_MS } from './lib/startSignal.js';
import {
  loadProgress,
  saveProgress,
  highestPlayableLevel,
  markLevelPassed,
  passedCount,
  isLevelPassed,
} from './lib/storage.js';
import { lockIcon, checkIcon, gameIcon } from './lib/icons.js';
import { generateTask } from './games/mathGen.js';
import { generateTrinkgeldTask, formatPayEuro } from './games/trinkgeldGen.js';
import { formatKmNumber } from './games/geoGuessGen.js';
import { createGeoGuessScreen } from './ui/geoGuessScreen.js';
import {
  pickNextSignal,
  noteSignal,
  KIND_DISTRACT,
  TARGET_LEFT,
  TARGET_RIGHT,
} from './games/signalwahlGen.js';
import { buildSimonSequence, sequencePrefix } from './games/simonGen.js';
import {
  loadHighscores,
  getHighscore,
  topRuns,
  recordEndlessRun,
} from './lib/highscores.js';
import { renderEndlessResultScreen } from './lib/endlosDisplay.js';
import { supabase } from './lib/supabaseClient.js';
import {
  mountNameSheet,
  unmountNameSheet,
  updateNameSheetBusy,
  updateNameSheetError,
} from './ui/nameSheet.js';
import { attachSwipeDismiss } from './ui/attachSwipeDismiss.js';
import { createAccountFlow } from './ui/accountFlow.js';
import {
  loadDuellSetup,
  saveDuellSetup,
  createDuellMatch,
  cleanupDuellMatch,
  beginDuellGo,
  onDuellPointerDown,
  DUELL_TIE_THRESHOLD_MS,
  renderDuellSetup,
  renderDuellPlay,
  renderDuellResult,
  adjudicateRound,
  mulberry32,
  waitMsFromRng,
  winsNeeded,
  waitSequence,
} from './games/duell.js';
import {
  abortRemoteRun,
  adjudicateRemoteRound,
  dismissRemoteRun,
  beginRemoteDuellGo,
  buildInviteShareText,
  cleanupRemoteDuellRun,
  classifyTapMs,
  classifySubmitRpcError,
  copyInviteShareText,
  createRemoteDuellRun,
  onRemoteDuellPointerDown,
  parseSeed,
  renderRemoteDuellHub,
  renderRemoteDuellInvite,
  renderRemoteDuellPlay,
  renderRemoteDuellResult,
  REMOTE_DUEL_ROUNDS,
  remoteMsBest,
  seedToRngSeed,
  shareInviteCode,
  summarizeRemoteDuel,
  validateRoundMsArray,
  waitsForDuelSeed,
} from './games/remoteDuellRun.js';
import { skillcheckAppUrl } from './lib/appUrl.js';
import {
  clearRemoteDuelPending,
  loadRemoteDuelPending,
  saveRemoteDuelPending,
} from './lib/remoteDuelPending.js';
import { forgetDuelSeed, loadDuelSeedMeta, rememberDuelSeed } from './lib/remoteDuelSeeds.js';
import { rpcListRows } from './lib/rpcList.js';
import {
  classifyJoinByCodeError,
  normalizeRemoteCodeInput,
  renderRemoteAcceptSheet,
  renderRemoteCodeEntrySheet,
} from './games/remoteDuellJoin.js';
import { createRemoteHubApi } from './games/remoteDuellHub.js';
import { normalizeGame, normalizeStufe } from './games/remoteGames.js';
import { formatRemoteMenuCounts, normalizeMyCounts } from './lib/remoteDuelGroups.js';
import { renderRemoteGameSheet } from './ui/remoteGameSheet.js';
import {
  startLivePresenceHeartbeat,
  subscribeIncomingLiveInvites,
} from './lib/liveDuellClient.js';
import {
  renderLiveDuellLobby,
  renderLiveDuellVersus,
  renderLiveInviteBanner,
} from './games/liveDuellScreens.js';
import { createLiveDuellHub } from './games/liveDuellHub.js';
import { createLiveDuellRun } from './games/liveDuellRun.js';
import { createGeoDuelRun } from './games/geoDuelRun.js';
import { createGroupRoomHub } from './games/groupRoomHub.js';
import { createGroupRoomRun } from './games/groupRoomRun.js';
import { renderLiveEntrySegment } from './ui/groupLobby.js';
import { liveDuelIsWaiting } from './lib/liveDuellDisplay.js';
import { createTageschallengeHub } from './games/tageschallenge/hub.js';
import { createTageschallengeRun } from './games/tageschallenge/run.js';
import { getTageschallengeDateKey } from './lib/tageschallengeDate.js';
import { loadTageschallengeResult } from './lib/tageschallengeStorage.js';
import { tageschallengeMenuCardHtml } from './lib/tageschallengeMenuCard.js';
import { mixAuswahlCardHtml } from './lib/mixAuswahlCard.js';
import { createMixHub } from './games/mix/hub.js';
import { createMixRun } from './games/mix/run.js';

if (new URLSearchParams(location.search).has('screenshot')) {
  document.documentElement.classList.add('no-anim');
}

const DUELL_STORAGE_KEY = 'skillcheck-duell-v1';
const DUELL_DEFAULT_PLAYER_NAME = 'Spieler 1';
const REMOTE_PLAYER_KEY = 'skillcheck-remote-player-v1';
const REMOTE_CONN_MSG = 'Keine Verbindung. Bitte später erneut versuchen.';
const REMOTE_FAIL_MSG = 'Das hat nicht geklappt. Bitte erneut versuchen.';
const REMOTE_DUEL_GONE_MSG = 'Dieses Duell gibt es nicht mehr.';
const NAME_LEN_MSG = 'Bitte 1–12 Zeichen eingeben.';

function loadRemotePlayer() {
  try {
    const raw = localStorage.getItem(REMOTE_PLAYER_KEY);
    if (!raw) return null;
    const name = JSON.parse(raw)?.name;
    return typeof name === 'string' && name.trim() ? name.trim().slice(0, 12) : null;
  } catch {
    return null;
  }
}

function saveRemotePlayer(name) {
  const trimmed = String(name).trim().slice(0, 12);
  localStorage.setItem(REMOTE_PLAYER_KEY, JSON.stringify({ name: trimmed }));
}
let onlineAuthInFlight = false;
let nameSheetSubmitCtrl = null;
let remoteCreateInFlight = false;
let remoteSubmitInFlight = false;
const remoteChallengeBusyRef = { value: false };

const app = document.getElementById('app');

/** Live-Screens werden bei jedem Poll/Push neu gezeichnet: kein erneutes Einblenden. */
const LIVE_STILL_ROUTES = new Set([
  'live-duell',
  'live-duell-versus',
  'live-duell-spiel',
  'live-duell-geo',
  'live-duell-ergebnis',
  'group-live-spiel',
  'group-live-ergebnis',
]);
let lastRenderedRoute = null;

const state = {
  route: 'spielmodus',
  progress: loadProgress(),
  highscores: loadHighscores(),
  modal: null,
  game: null,
  result: null,
  startSignalActive: false,
  startSignalDone: false,
  duellSetup: null,
  duellMatch: null,
  remoteMenuBadgeLabel: '',
  remoteMenuCounts: { dran: 0, neu: 0 },
  remoteDuelGroups: { dran: [], waiting: [], done: [] },
  remoteHubListState: 'idle',
  remoteHubDuelsRaw: [],
  remoteHubListKey: '',
  remoteHubLoadedOnce: false,
  remoteHubStale: false,
  remoteHubHasOpened: false,
  liveHubSlideIn: false,
  remoteBackShieldUntil: 0,
  uiClickShieldUntil: 0,
  remoteTurnMeta: {},
  remoteResultView: null,
  nameSheet: null,
  remoteOnlineBusy: false,
  remoteDuel: null,
  remoteNewBusy: false,
  remoteOpponents: [],
  remoteTurnDuels: [],
  remoteJoinSheet: null,
  remoteGameSheet: null,
  remoteChallengeAsk: null,
  remoteOpenCodes: [],
  remoteInviteRpcError: null,
  nameSheetTarget: 'online',
  liveOnlineBusy: false,
  liveDuel: null,
  liveOpponents: [],
  liveJoinCode: '',
  liveJoinError: '',
  liveLobbyError: '',
  liveChallengeBusyId: null,
  liveIncomingInvite: null,
  livePresenceHandle: null,
  liveInviteSub: null,
  liveEntryMode: 'duel',
  groupRoom: null,
  groupModePref: 'points',
  groupGamePref: 'reaktion',
  groupStufePref: 'mittel',
  groupJoinCode: '',
  groupJoinError: '',
  groupLobbyError: '',
  groupLobbyBusy: false,
  accountAuth: { connected: false, email: null, isAnonymous: true, userId: null },
  accountSheet: null,
  accountProfileMmr: null,
};

const geoScreen = createGeoGuessScreen({
  onFinish: finishGeoGuess,
  requestRender: () => render(),
});

function finishGeoGuess(result) {
  state.result = result;
  if (result.passed) {
    state.progress = markLevelPassed('geoguess', result.level, state.progress);
  } else {
    saveProgress(state.progress);
  }
  state.game = null;
  navigate('ergebnis', { result: state.result });
}

function navigate(route, opts = {}) {
  const prevRoute = state.route;
  if (prevRoute === 'remote-duell-spiel' && route !== 'remote-duell-spiel') hideAppToast();
  if (prevRoute === 'remote-duell-einladen' && route !== 'remote-duell-einladen') {
    state.remoteInviteRpcError = null;
  }
  if (prevRoute === 'duell-setup' && route !== 'duell-setup') {
    state.duellSetupHasOpened = false;
  }
  if (route === 'duell-setup' && prevRoute !== 'duell-setup') {
    state.duellSetupSlideIn = true;
  }
  if (route === 'remote-duell' && prevRoute !== 'remote-duell') {
    state.remoteHubSlideIn = !state.remoteHubHasOpened;
    if (!state.remoteHubHasOpened) state.remoteHubHasOpened = true;
  }
  if (route === 'live-duell' && prevRoute !== 'live-duell') {
    state.liveHubSlideIn = true;
  }
  if (prevRoute === 'geo-guess' && route !== 'geo-guess') {
    geoScreen.cleanup();
  }
  if (prevRoute === 'remote-duell-spiel' && route !== 'remote-duell-spiel') {
    cleanupRemoteDuellRun(state.remoteDuel?.run);
    if (state.remoteDuel) state.remoteDuel.run = null;
  }
  if (prevRoute === 'live-duell-spiel' && route !== 'live-duell-spiel') {
    liveRun.cleanup();
  }
  if (prevRoute === 'live-duell-geo' && route !== 'live-duell-geo') {
    geoDuel.cleanup();
  }
  if (prevRoute === 'live-duell-ergebnis' && route !== 'live-duell-ergebnis') {
    liveRun.cleanupErgebnis();
  }
  if (prevRoute === 'group-live-spiel' && route !== 'group-live-spiel') {
    groupRun.cleanup();
  }
  if (prevRoute === 'group-live-ergebnis' && route !== 'group-live-ergebnis') {
    groupRun.cleanupErgebnis();
  }
  if (prevRoute === 'tageschallenge-play' && route !== 'tageschallenge-play') {
    tageschallengeRun.cleanup();
  }
  if (prevRoute === 'mix-play' && route !== 'mix-play') {
    mixRun.cleanup();
  }
  if (
    (prevRoute.startsWith('live-duell') ||
      prevRoute === 'group-live-spiel' ||
      prevRoute === 'group-live-ergebnis') &&
    !route.startsWith('live-duell') &&
    route !== 'group-live-spiel' &&
    route !== 'group-live-ergebnis'
  ) {
    liveRun.cleanup();
    liveRun.cleanupErgebnis();
    geoDuel.cleanup();
    groupRun.cleanup();
    groupRun.cleanupErgebnis();
    liveHub.clearLiveSession();
    groupHub.clearGroupSession();
  }
  state.route = route;
  Object.assign(state, opts);
  if (opts.progress) state.progress = opts.progress;
  render();
  if (route === 'remote-duell' && prevRoute !== 'remote-duell') {
    void tryFlushPendingSubmit({ silent: true, stayOnHub: true });
    void remoteHub.refreshHubLists();
  }
  if (route === 'remote-duell-einladen' && prevRoute !== 'remote-duell-einladen') {
    void remoteHub.refreshOpponents();
  }
  if (route === 'live-duell' && prevRoute !== 'live-duell') {
    void liveHub.refreshOpponents();
    void groupHub.tryRestorePersistedRoom();
    const duelId = state.liveDuel?.duelId;
    if (duelId) {
      liveHub.attachDuelSubscription(duelId);
      void liveHub.syncDuelState(duelId);
    }
    const groupRoomId = state.groupRoom?.roomId;
    if (groupRoomId && state.groupRoom?.status === 'lobby') {
      groupHub.attachRoomSubscription(groupRoomId);
      void groupHub.syncRoomState(groupRoomId);
    }
  }
  if (route === 'group-live-spiel' && prevRoute !== 'group-live-spiel') {
    const groupRoomId = state.groupRoom?.roomId;
    void groupRun.start();
    if (groupRoomId) {
      groupHub.attachRoomSubscription(groupRoomId);
      void groupHub.syncRoomState(groupRoomId);
    }
  }
  if (route === 'group-live-ergebnis' && prevRoute !== 'group-live-ergebnis') {
    groupRun.startErgebnis();
    const groupRoomId = state.groupRoom?.roomId;
    if (groupRoomId) groupHub.attachRoomSubscription(groupRoomId);
  }
  if (route === 'live-duell-spiel' && prevRoute !== 'live-duell-spiel') {
    liveHub.detachDuelSubscription();
    void liveRun.start();
  }
  if (route === 'live-duell-geo' && prevRoute !== 'live-duell-geo') {
    liveHub.detachDuelSubscription();
    geoDuel.start();
    render();
  }
  if (route === 'live-duell-ergebnis' && prevRoute !== 'live-duell-ergebnis') {
    liveRun.startErgebnis();
  }
  if (route === 'spielmodus') void refreshRemoteMenuBadge();
}

function normalizePlayerName(raw) {
  const trimmed = String(raw ?? '').trim();
  if (trimmed.length < 1 || trimmed.length > 12) return null;
  return trimmed;
}

function prefillNameFromLocalDuell() {
  try {
    if (!localStorage.getItem(DUELL_STORAGE_KEY)) return { name: '', fromDuell: false };
    const n = JSON.parse(localStorage.getItem(DUELL_STORAGE_KEY))?.names?.[0];
    if (typeof n !== 'string') return { name: '', fromDuell: false };
    const name = n.trim().slice(0, 12);
    if (!name || name === DUELL_DEFAULT_PLAYER_NAME) return { name: '', fromDuell: false };
    return { name, fromDuell: true };
  } catch {
    return { name: '', fromDuell: false };
  }
}

function isRemoteConnError(e) {
  const code = e?.code;
  return code === 'offline' || code === 'timeout';
}

function remoteNavigateToResultAfterSubmit(duel) {
  return duel?.role !== 'creator' && duel?.postSubmitTarget !== 'invite';
}

function remotePendingScreenRoute(duel) {
  if (!duel) return null;
  if (duel.role === 'creator' || duel.postSubmitTarget === 'invite') return 'remote-duell-einladen';
  if (duel.postSubmitTarget === 'hub') return 'remote-duell';
  return null;
}

function showRemoteRpcError(e, { silent = false } = {}) {
  const msg = isRemoteConnError(e) ? REMOTE_CONN_MSG : REMOTE_FAIL_MSG;
  const draftOnInvite =
    (state.route === 'remote-duell-einladen' || state.route === 'remote-duell-spiel') &&
    state.remoteDuel?.roundMs?.length === REMOTE_DUEL_ROUNDS &&
    (state.remoteDuel?.role === 'creator' || state.remoteDuel?.postSubmitTarget === 'invite');
  if (draftOnInvite) {
    state.remoteInviteRpcError = msg;
    render();
    if (!silent) showAppToast(msg, 'bottom');
    return;
  }
  if (silent) return;
  showAppToast(msg, 'bottom');
}

function ensureRemoteDuelSession(data) {
  const seed = parseSeed(data.seed).storage;
  const roundMs = data.roundMs ? validateRoundMsArray(data.roundMs) : state.remoteDuel?.roundMs;
  state.remoteDuel = {
    duelId: data.duelId,
    code: data.code,
    seed,
    run: data.run ?? null,
    roundMs: roundMs ?? null,
    submitPending: data.submitPending ?? Boolean(roundMs && !data.submitOk),
    submitInFlight: data.submitInFlight ?? false,
    submitOk: data.submitOk ?? state.remoteDuel?.submitOk ?? false,
    discardArmed: data.discardArmed ?? state.remoteDuel?.discardArmed ?? false,
    postSubmitTarget: data.postSubmitTarget ?? state.remoteDuel?.postSubmitTarget ?? 'invite',
    postSubmitToast: data.postSubmitToast ?? state.remoteDuel?.postSubmitToast ?? null,
    role: data.role ?? state.remoteDuel?.role ?? 'creator',
    opponentName: data.opponentName ?? state.remoteDuel?.opponentName ?? null,
    opponentId: data.opponentId ?? state.remoteDuel?.opponentId ?? null,
    stufe: normalizeStufe(data.stufe ?? state.remoteDuel?.stufe ?? loadDuelSeedMeta(data.duelId)?.stufe),
    game: normalizeGame(data.game ?? state.remoteDuel?.game ?? loadDuelSeedMeta(data.duelId)?.game),
  };
}

function hasRemotePendingSubmit() {
  if (loadRemoteDuelPending()) return true;
  if (state.remoteDuel?.submitPending && state.remoteDuel?.roundMs) return true;
  return false;
}

function pendingInviteCode() {
  const p = loadRemoteDuelPending();
  if (p?.code) return p.code;
  if (state.remoteDuel?.submitPending && state.remoteDuel?.code) return state.remoteDuel.code;
  return null;
}

function pendingOpponentLabel() {
  const p = loadRemoteDuelPending();
  if (p?.opponentName) return p.opponentName;
  const meta = p?.duelId ? loadDuelSeedMeta(p.duelId) : null;
  if (meta?.opponentName) return meta.opponentName;
  if (state.remoteDuel?.opponentName) return state.remoteDuel.opponentName;
  return 'Gegner';
}

/** @type {Set<string>} */
const discardedRemoteDuelIds = new Set();

function remoteSubmitStillWanted(duelId) {
  if (!duelId || discardedRemoteDuelIds.has(duelId)) return false;
  if (state.remoteDuel?.duelId !== duelId) return false;
  const stored = loadRemoteDuelPending();
  if (stored && stored.duelId !== duelId) return false;
  return true;
}

function discardPendingRemoteDuel() {
  const duelId = state.remoteDuel?.duelId ?? loadRemoteDuelPending()?.duelId;
  if (duelId) discardedRemoteDuelIds.add(duelId);
  clearRemoteDuelPending();
  state.remoteDuel = null;
  navigate('remote-duell');
}

async function tryFlushPendingSubmit(opts = {}) {
  const silent = opts.silent ?? false;
  const stayOnHub = opts.stayOnHub ?? false;
  const pending = loadRemoteDuelPending();
  if (!pending || discardedRemoteDuelIds.has(pending.duelId)) return;
  ensureRemoteDuelSession({ ...pending, submitPending: true });
  if (!stayOnHub && (state.route === 'remote-duell' || state.route === 'remote-duell-spiel')) {
    if (pending.code) navigate('remote-duell-einladen');
    else navigate('remote-duell');
  }
  if (pending.roundMs?.length === REMOTE_DUEL_ROUNDS) {
    await submitRemoteResult(pending.roundMs, { silent, stayOnHub });
  }
}

function armRemoteBackShield(ms = 280) {
  state.remoteBackShieldUntil = Date.now() + ms;
}

function remoteBackShielded() {
  return state.remoteBackShieldUntil > Date.now();
}

function armUiClickShield(ms = 450) {
  state.uiClickShieldUntil = Date.now() + ms;
}

function uiClickShielded() {
  return state.uiClickShieldUntil > Date.now();
}

function hideAppToast() {
  const el = document.getElementById('app-toast');
  if (!el) return;
  el.hidden = true;
  el.classList.remove('app-toast--run', 'app-toast--bottom');
  clearTimeout(showAppToast._t);
}

function showAppToast(message, placement = 'top') {
  const place =
    placement === 'top' && (state.route === 'remote-duell' || state.route === 'live-duell')
      ? 'bottom'
      : placement;
  let el = document.getElementById('app-toast');
  if (!el) {
    el = document.createElement('p');
    el.id = 'app-toast';
    el.className = 'app-toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.classList.toggle('app-toast--run', place === 'run');
  el.classList.toggle('app-toast--bottom', place === 'bottom');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(showAppToast._t);
  showAppToast._t = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

function patchDuellOnlineHalf() {
  const btn = document.getElementById('duell-online');
  if (!btn) return;
  const title = btn.querySelector('.duell-split__title');
  if (!title) return;
  if (state.remoteOnlineBusy) {
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    title.textContent = '…';
  } else {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    title.textContent = 'Asynchron';
  }
}

function patchDuellLiveHalf() {
  const btn = document.getElementById('duell-live');
  if (!btn) return;
  const title = btn.querySelector('.duell-split__title');
  if (!title) return;
  if (state.liveOnlineBusy) {
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    title.textContent = '…';
  } else {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    title.textContent = 'Live';
  }
}

function applyRemoteMenuCounts(counts) {
  state.remoteMenuCounts = counts;
  const label = formatRemoteMenuCounts(counts);
  if (label === state.remoteMenuBadgeLabel) return;
  state.remoteMenuBadgeLabel = label;
  if (state.route === 'spielmodus') patchDuellMenuBadge();
}

function patchDuellMenuBadge() {
  const row = document.querySelector('#duell-online .duell-split__label-row');
  if (!row) return;
  let badge = row.querySelector('[data-testid="duell-online-badge"]');
  const label = state.remoteMenuBadgeLabel;
  if (label) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'duell-split__badge duell-split__badge--counts';
      badge.dataset.testid = 'duell-online-badge';
      row.appendChild(badge);
    }
    badge.textContent = label;
    badge.setAttribute('aria-label', label);
  } else {
    badge?.remove();
  }
}

function ripple(el, e) {
  const rect = el.getBoundingClientRect();
  const x = (e.clientX ?? rect.left + rect.width / 2) - rect.left;
  const y = (e.clientY ?? rect.top + rect.height / 2) - rect.top;
  const r = document.createElement('span');
  r.className = 'ripple';
  r.style.left = `${x}px`;
  r.style.top = `${y}px`;
  r.style.width = r.style.height = '20px';
  r.style.marginLeft = r.style.marginTop = '-10px';
  el.style.position = 'relative';
  el.appendChild(r);
  setTimeout(() => r.remove(), 500);
}

/* ——— Spielmodus ——— */
function renderSpielmodus() {
  const badge = state.remoteMenuBadgeLabel
    ? `<span class="duell-split__badge duell-split__badge--counts" data-testid="duell-online-badge" aria-label="${state.remoteMenuBadgeLabel}">${state.remoteMenuBadgeLabel}</span>`
    : '';
  const onlineTitle = state.remoteOnlineBusy ? '…' : 'Asynchron';
  const onlineDisabled = state.remoteOnlineBusy ? ' disabled aria-busy="true"' : '';
  return `
    <div class="screen spielmodus-screen" data-screen="spielmodus">
      ${accountFlow.spielmodusAccountButtonHtml()}
      <h1 class="spielmodus-title">Spielmodus</h1>
      <div class="spielmodus-cards">
        ${tageschallengeMenuCardHtml(loadTageschallengeResult(getTageschallengeDateKey()))}
        <button type="button" class="mode-card mode-card--active" id="card-allgemein" data-testid="card-allgemein">
          <span class="mode-card__label">Allgemein</span>
        </button>
        <button type="button" class="mode-card mode-card--active" id="card-rangliste" data-testid="card-rangliste">
          <span class="mode-card__label">Rangliste</span>
        </button>
        <div class="mode-card mode-card--duell mode-card--duell-split" data-testid="card-duell">
          <p class="mode-card__kicker">DUELL</p>
          <div class="duell-split duell-split--triple" role="group" aria-label="Duell">
            <button type="button" class="duell-split__half" id="duell-local" data-testid="duell-local">
              <span class="duell-split__title">Lokal</span>
            </button>
            <button type="button" class="duell-split__half duell-split__half--online" id="duell-online" data-testid="duell-online"${onlineDisabled}>
              <span class="duell-split__label-row">
                <span class="duell-split__title">${onlineTitle}</span>
                ${badge}
              </span>
            </button>
            <button type="button" class="duell-split__half duell-split__half--live" id="duell-live" data-testid="duell-live"${state.liveOnlineBusy ? ' disabled aria-busy="true"' : ''}>
              <span class="duell-split__title">${state.liveOnlineBusy ? '…' : 'Live'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>`;
}

async function refreshRemoteMenuBadge() {
  if (!supabase.hasStoredSession()) return;
  try {
    applyRemoteMenuCounts(normalizeMyCounts(await supabase.rpc('my_counts', {})));
  } catch {
    /* optional */
  }
}

function openNameSheet(opts = {}) {
  state.nameSheetTarget = opts.target === 'live' ? 'live' : 'online';
  const prefill =
    opts.defaultName != null
      ? { name: String(opts.defaultName).slice(0, 12), fromDuell: !!opts.fromDuell }
      : prefillNameFromLocalDuell();
  state.nameSheet = {
    title: opts.title,
    subtitle: opts.subtitle,
    defaultName: prefill.name,
    fromDuell: prefill.fromDuell,
  };
  const root = mountNameSheet(app, state.nameSheet, {
    onSubmit: (value) => submitNameSheet(value),
    onDismiss: () => closeNameSheet(),
  });
  root.querySelector('#name-sheet-input')?.focus({ preventScroll: true });
}

function closeNameSheet() {
  nameSheetSubmitCtrl?.abort();
  nameSheetSubmitCtrl = null;
  state.nameSheet = null;
  unmountNameSheet(app);
}

async function ensureLiveBootServices() {
  if (!supabase.hasStoredSession()) return;
  try {
    await supabase.ensureSession();
  } catch {
    return;
  }
  if (!state.livePresenceHandle) {
    state.livePresenceHandle = startLivePresenceHeartbeat({
      duelId: state.liveDuel?.duelId ?? null,
      onError: () => {},
    });
  }
  const uid = supabase.getAuthUserId();
  if (uid && !state.liveInviteSub) {
    state.liveInviteSub = subscribeIncomingLiveInvites(uid, {
      onInvite: (row) => liveHub.onIncomingInvite(row),
    });
  }
}

async function startLiveDuell() {
  if (state.liveOnlineBusy || onlineAuthInFlight) return;
  state.liveOnlineBusy = true;
  patchDuellLiveHalf();

  try {
    await supabase.ensureSession();
    await ensureLiveBootServices();
  } catch (e) {
    if (isRemoteConnError(e)) showAppToast(REMOTE_CONN_MSG);
    return;
  } finally {
    state.liveOnlineBusy = false;
    patchDuellLiveHalf();
  }

  if (loadRemotePlayer()) {
    navigate('live-duell');
    return;
  }
  openNameSheet({ target: 'live', title: 'Dein Name', subtitle: 'Für Live-Duelle mit Gegnern.' });
}

async function startOnlineDuell() {
  if (onlineAuthInFlight) return;
  onlineAuthInFlight = true;
  state.remoteOnlineBusy = true;
  patchDuellOnlineHalf();

  try {
    await supabase.ensureSession();
  } catch (e) {
    if (isRemoteConnError(e)) showAppToast(REMOTE_CONN_MSG);
    return;
  } finally {
    onlineAuthInFlight = false;
    state.remoteOnlineBusy = false;
    patchDuellOnlineHalf();
  }

  if (loadRemotePlayer()) {
    const pending = loadRemoteDuelPending();
    if (pending) {
      ensureRemoteDuelSession({ ...pending, submitPending: true });
      navigate('remote-duell');
      return;
    }
    navigate('remote-duell');
    return;
  }
  openNameSheet({ target: 'online' });
}

function remoteOnUpdate() {
  render();
}

function remoteRunFinished() {
  void finishRemoteRunAndSubmit();
}

async function finishRemoteRunAndSubmit() {
  const duel = state.remoteDuel;
  if (!duel?.run) return;
  const roundMs = validateRoundMsArray([...duel.run.roundMs]);
  if (!roundMs) return;
  cleanupRemoteDuellRun(duel.run);
  duel.run = null;
  duel.roundMs = roundMs;
  duel.submitInFlight = true;
  duel.submitPending = false;
  duel.submitOk = false;
  const seedMeta = loadDuelSeedMeta(duel.duelId);
  saveRemoteDuelPending({
    duelId: duel.duelId,
    code: duel.code,
    seed: duel.seed,
    roundMs,
    opponentName: duel.opponentName || seedMeta?.opponentName || null,
    stufe: duel.stufe ?? seedMeta?.stufe,
  });
  if (duel.role === 'creator') navigate('remote-duell-einladen');
  await submitRemoteResult(roundMs, { navigateToResult: remoteNavigateToResultAfterSubmit(duel) });
}

async function submitRemoteResult(roundMs, opts = {}) {
  const duel = state.remoteDuel;
  const validated = validateRoundMsArray(roundMs);
  if (!duel?.duelId || !validated) return;
  if (remoteSubmitInFlight) return;
  const duelId = duel.duelId;
  if (discardedRemoteDuelIds.has(duelId)) return;
  remoteSubmitInFlight = true;
  duel.submitInFlight = true;
  state.remoteInviteRpcError = null;
  if (state.route === 'remote-duell-einladen') render();

  try {
    await supabase.rpc('submit_result', { p_duel_id: duelId, p_round_ms: validated });
    if (!remoteSubmitStillWanted(duelId)) return;
    duel.roundMs = validated;
    duel.submitPending = false;
    duel.submitOk = true;
    clearRemoteDuelPending();
    state.remoteInviteRpcError = null;
    if (duel.postSubmitToast) showAppToast(duel.postSubmitToast);
    if (opts.navigateToResult) {
      const seedMeta = loadDuelSeedMeta(duelId);
      const resultSnap = {
        duelId,
        opponentId: duel.opponentId ?? null,
        opponentName: duel.opponentName || seedMeta?.opponentName || 'Gegner',
        myRoundMs: validated,
        stufe: duel.stufe ?? seedMeta?.stufe,
        game: duel.game ?? seedMeta?.game,
      };
      forgetDuelSeed(duelId);
      state.remoteDuel = null;
      void remoteHub.refreshHubLists();
      armRemoteBackShield();
      remoteHub.openDuelResultAfterSubmit(resultSnap);
    } else if (duel.postSubmitTarget === 'hub') {
      forgetDuelSeed(duelId);
      state.remoteDuel = null;
      void remoteHub.refreshHubLists();
    } else if (state.route !== 'remote-duell-einladen' && !opts.stayOnHub) {
      navigate('remote-duell-einladen');
    }
  } catch (e) {
    if (!remoteSubmitStillWanted(duelId)) return;
    const kind = classifySubmitRpcError(e);
    if (kind === 'already_submitted') {
      duel.roundMs = validated;
      duel.submitPending = false;
      duel.submitOk = true;
      clearRemoteDuelPending();
      if (duel.postSubmitToast) showAppToast(duel.postSubmitToast);
      if (opts.navigateToResult) {
        const seedMeta = loadDuelSeedMeta(duelId);
        const resultSnap = {
          duelId,
          opponentId: duel.opponentId ?? null,
          opponentName: duel.opponentName || seedMeta?.opponentName || 'Gegner',
          myRoundMs: validated,
          stufe: duel.stufe ?? seedMeta?.stufe,
          game: duel.game ?? seedMeta?.game,
        };
        forgetDuelSeed(duelId);
        state.remoteDuel = null;
        void remoteHub.refreshHubLists();
        armRemoteBackShield();
        remoteHub.openDuelResultAfterSubmit(resultSnap);
      } else if (duel.postSubmitTarget === 'hub') {
        forgetDuelSeed(duelId);
        state.remoteDuel = null;
        void remoteHub.refreshHubLists();
      } else if (state.route !== 'remote-duell-einladen' && !opts.stayOnHub) {
        navigate('remote-duell-einladen');
      }
    } else if (kind === 'duel_gone') {
      clearRemoteDuelPending();
      state.remoteDuel = null;
      showAppToast(REMOTE_DUEL_GONE_MSG);
      navigate('remote-duell');
      return;
    } else {
      duel.roundMs = validated;
      duel.submitPending = true;
      duel.submitOk = false;
      saveRemoteDuelPending({
        duelId,
        code: duel.code,
        seed: duel.seed,
        roundMs: validated,
        stufe: duel.stufe,
      });
      showRemoteRpcError(e, opts);
      const failRoute = remotePendingScreenRoute(duel);
      if (failRoute && state.route === 'remote-duell-spiel') navigate(failRoute);
    }
  } finally {
    remoteSubmitInFlight = false;
    if (state.remoteDuel?.duelId === duelId) duel.submitInFlight = false;
    const pendingRoute = remotePendingScreenRoute(state.remoteDuel);
    if (pendingRoute && state.remoteDuel?.roundMs?.length && !state.remoteDuel?.run && state.route === 'remote-duell-spiel') {
      navigate(pendingRoute);
    } else {
      render();
    }
  }
}

function canOpenRemoteGameSheet() {
  if (remoteCreateInFlight || state.remoteNewBusy) return false;
  const pending = loadRemoteDuelPending();
  if (pending || state.remoteDuel?.submitPending) {
    const src = pending ?? {
      duelId: state.remoteDuel.duelId,
      code: state.remoteDuel.code,
      seed: state.remoteDuel.seed,
      roundMs: state.remoteDuel.roundMs,
      stufe: state.remoteDuel.stufe,
    };
    ensureRemoteDuelSession({ ...src, submitPending: true });
    navigate('remote-duell');
    return false;
  }
  if (state.remoteDuel?.run) return false;
  return true;
}

function openRemoteGameSheet(opts = {}) {
  if (!canOpenRemoteGameSheet()) return;
  const mode = opts.mode || 'new';
  state.remoteGameSheet = {
    mode,
    game: normalizeGame(opts.game ?? 'signal'),
    stufe: normalizeStufe(opts.stufe ?? 'mittel'),
    busy: false,
    opponentId: opts.opponentId ?? null,
    opponentName: opts.opponentName ?? null,
  };
  render();
}

function closeRemoteGameSheet() {
  state.remoteGameSheet = null;
  state.remoteNewBusy = false;
  render();
}

async function confirmRemoteGameSheet() {
  const sheet = state.remoteGameSheet;
  if (!sheet || sheet.busy) return;
  const stufe = normalizeStufe(sheet.stufe);
  const game = normalizeGame(sheet.game);
  sheet.busy = true;
  sheet.stufe = stufe;
  sheet.game = game;
  if (state.route === 'remote-duell' || state.route === 'remote-duell-ergebnis') render();

  if (sheet.mode === 'revanche') {
    state.remoteGameSheet = null;
    render();
    if (sheet.opponentId) {
      await remoteHub.challenge(sheet.opponentId, sheet.opponentName || 'Gegner', { game, stufe });
    }
    return;
  }

  remoteCreateInFlight = true;
  state.remoteNewBusy = true;
  let row;
  try {
    row = await supabase.rpc('create_duel', { p_game: game, p_stufe: stufe });
  } catch (e) {
    showRemoteRpcError(e);
    state.remoteGameSheet = { ...sheet, busy: false };
    remoteCreateInFlight = false;
    state.remoteNewBusy = false;
    render();
    return;
  } finally {
    remoteCreateInFlight = false;
    state.remoteNewBusy = false;
  }

  const duelId = row?.id;
  const code = row?.code;
  const seed = row?.seed;
  if (!duelId || !code || seed == null) {
    showAppToast(REMOTE_FAIL_MSG);
    state.remoteGameSheet = { ...sheet, busy: false };
    render();
    return;
  }

  state.remoteGameSheet = null;
  const rowStufe = normalizeStufe(row.stufe ?? stufe);
  const rowGame = normalizeGame(row.game ?? game);
  const playerName = loadRemotePlayer() || 'Du';
  rememberDuelSeed(duelId, seed, null, code, { stufe: rowStufe, game: rowGame });
  const run = createRemoteDuellRun({ playerName, seed, duelId, code, stufe: rowStufe });
  ensureRemoteDuelSession({
    duelId,
    code,
    seed: parseSeed(seed).storage,
    run,
    roundMs: null,
    submitPending: false,
    submitInFlight: false,
    submitOk: false,
    postSubmitTarget: 'invite',
    postSubmitToast: null,
    role: 'creator',
    stufe: rowStufe,
    game: rowGame,
  });
  navigate('remote-duell-spiel');
}

function startNewRemoteDuell() {
  openRemoteGameSheet({ mode: 'new', game: 'signal', stufe: 'mittel' });
}

const remoteHub = createRemoteHubApi({
  state,
  supabase,
  render,
  navigate,
  app,
  loadRemoteDuelPending,
  loadRemotePlayer,
  saveRemotePlayer,
  ensureRemoteDuelSession,
  normalizePlayerName,
  isRemoteConnError,
  showAppToast,
  showRemoteRpcError,
  NAME_LEN_MSG,
  REMOTE_CONN_MSG,
  REMOTE_FAIL_MSG,
  remoteChallengeBusyRef,
  hasRemotePendingSubmit,
  applyRemoteMenuCounts,
  patchDuellMenuBadge,
  armRemoteBackShield,
});

const liveHub = createLiveDuellHub({
  state,
  supabase,
  render,
  navigate,
  loadRemotePlayer,
  isRemoteConnError,
  showAppToast,
  armUiClickShield,
  armRemoteBackShield,
  remoteBackShielded,
  onGroupJoined: (json) => groupHub.enterJoinedRoom(json),
});

const liveRun = createLiveDuellRun({
  state,
  render,
  navigate,
  loadRemotePlayer,
  armUiClickShield,
  showAppToast,
  enterVersus: (json) => liveHub.enterVersus(json),
  detachHubSubscription: () => liveHub.detachDuelSubscription(),
});

const geoDuel = createGeoDuelRun({
  state,
  render,
  navigate,
  loadRemotePlayer,
  armUiClickShield,
  showAppToast,
});

const tageschallengeRun = createTageschallengeRun({
  state,
  render,
  navigate,
  showAppToast,
  app,
});

const tageschallengeHub = createTageschallengeHub({
  state,
  navigate,
  render,
  run: tageschallengeRun,
});

/** @type {ReturnType<typeof createMixHub>} */
let mixHub;
const mixRun = createMixRun(
  {
    state,
    render,
    navigate,
    showAppToast,
    app,
  },
  () => mixHub,
);
mixHub = createMixHub({
  state,
  navigate,
  render,
  run: mixRun,
});

/** @type {ReturnType<typeof createGroupRoomHub>} */
let groupHub;

const groupRun = createGroupRoomRun({
  state,
  render,
  navigate,
  supabase,
  showAppToast,
  armUiClickShield,
  get groupHub() {
    return groupHub;
  },
});

groupHub = createGroupRoomHub({
  state,
  supabase,
  render,
  navigate,
  loadRemotePlayer,
  isRemoteConnError,
  showAppToast,
  armRemoteBackShield,
  armUiClickShield,
  remoteBackShielded,
  onRoomStarted: () => {},
  onDuelJoined: (row) => liveHub.enterJoinedDuel(row),
  onGameStateSync: (json) => {
    const run = groupRun.getRun();
    if (run) groupRun.onStatePushed(json);
    else if (state.route === 'group-live-ergebnis' && json?.room?.status === 'finished') {
      state.groupRoom.stateJson = json;
    }
  },
});

function liveEntrySegmentLocked() {
  const groupLocked = Boolean(state.groupRoom?.roomId && state.groupRoom?.status === 'lobby');
  const duel = state.liveDuel;
  const duelWaiting = Boolean(duel?.duelId && liveDuelIsWaiting(duel.status ?? ''));
  return groupLocked || duelWaiting;
}

const accountFlow = createAccountFlow({
  state,
  app,
  supabase,
  loadRemotePlayer,
  saveRemotePlayer,
  showAppToast,
  normalizePlayerName,
  NAME_LEN_MSG,
  isRemoteConnError,
  REMOTE_CONN_MSG,
  REMOTE_FAIL_MSG,
  remoteHub,
  refreshRemoteMenuBadge,
  ensureLiveBootServices,
  render,
});

function pendingDuelIdForHub() {
  if (!hasRemotePendingSubmit()) return null;
  return (
    loadRemoteDuelPending()?.duelId ??
    (state.remoteDuel?.submitPending ? state.remoteDuel.duelId : null) ??
    null
  );
}

function duelGroupsForHub() {
  const g = state.remoteDuelGroups || { dran: [], waiting: [], done: [] };
  const pendingId = pendingDuelIdForHub();
  if (!pendingId) return g;
  const drop = (rows) => (rows || []).filter((d) => d.duel_id !== pendingId);
  return { dran: drop(g.dran), waiting: drop(g.waiting), done: drop(g.done) };
}

function liveHubRenderOpts() {
  const slideIn = !!state.liveHubSlideIn;
  state.liveHubSlideIn = false;
  return { slideIn };
}

function remoteHubRenderOpts() {
  const slideIn = !!state.remoteHubSlideIn;
  state.remoteHubSlideIn = false;
  return {
    pendingSubmit: hasRemotePendingSubmit(),
    pendingCode: pendingInviteCode(),
    pendingOpponentName: pendingOpponentLabel(),
    duelGroups: duelGroupsForHub(),
    hubListState: state.remoteHubListState,
    hubStale: state.remoteHubStale,
    slideIn,
    turnMeta: state.remoteTurnMeta || {},
    joinBusy: remoteHub.isJoinBusy(),
    discardArmed: state.remoteDuel?.discardArmed ?? false,
  };
}

function bindRemoteDuell(root) {
  root.querySelector('#remote-duell-back')?.addEventListener('click', (e) => {
    if (remoteBackShielded()) {
      e.preventDefault();
      return;
    }
    navigate('spielmodus');
  });
  root.querySelector('#remote-duell-new')?.addEventListener('click', () => {
    startNewRemoteDuell();
  });
  bindRemoteGameSheet(root);
  root.querySelector('#remote-duell-enter-code')?.addEventListener('click', () => remoteHub.openCodeSheet());
  root.querySelector('#remote-open-invite')?.addEventListener('click', () => {
    const pending = loadRemoteDuelPending();
    if (pending) ensureRemoteDuelSession({ ...pending, submitPending: true });
    navigate('remote-duell-einladen');
  });
  root.querySelectorAll('[data-remote-duel-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const action = btn.dataset.remoteDuelAction;
      if (action === 'none') return;
      if (hasRemotePendingSubmit() && action === 'play') return;
      remoteHub.onHubDuelRow(action, btn.dataset.remoteDuelId);
    });
  });
  root.querySelector('#remote-hub-retry')?.addEventListener('click', () => {
    void remoteHub.refreshHubLists();
  });
  root.querySelector('#remote-hub-stale-hint')?.addEventListener('click', () => {
    void remoteHub.refreshHubLists();
  });
  remoteHub.bindJoinSheet(root);

  root.querySelector('#remote-duell-retry')?.addEventListener('click', () => {
    const roundMs = state.remoteDuel?.roundMs ?? loadRemoteDuelPending()?.roundMs;
    if (!roundMs || remoteSubmitInFlight) return;
    void submitRemoteResult(roundMs);
  });
  root.querySelector('#remote-duell-discard')?.addEventListener('click', () => {
    const duel = state.remoteDuel;
    if (!duel?.discardArmed) {
      duel.discardArmed = true;
      showAppToast('Nochmal tippen zum Verwerfen');
      render();
      return;
    }
    duel.discardArmed = false;
    discardPendingRemoteDuel();
  });
}

function bindRemoteDuellSpiel(root) {
  const run = state.remoteDuel?.run;
  if (!run) return;
  if (run.phase === 'go' && !run._goStarted) {
    run._goStarted = true;
    beginRemoteDuellGo(run, remoteOnUpdate, remoteRunFinished);
  }
}

function bindRemoteDuellErgebnis(root) {
  root.querySelector('#remote-result-back')?.addEventListener('click', (e) => {
    if (remoteBackShielded()) {
      e.preventDefault();
      return;
    }
    state.remoteResultView = null;
    navigate('remote-duell');
  });
  root.querySelector('#remote-result-rounds-toggle')?.addEventListener('click', () => {
    if (!state.remoteResultView) return;
    state.remoteResultView.roundsOpen = !state.remoteResultView.roundsOpen;
    render();
  });
  root.querySelector('#remote-result-revanche')?.addEventListener('click', () => {
    const v = state.remoteResultView;
    if (v?.opponentId) {
      void remoteHub.challenge(v.opponentId, v.opponentName, {
        game: v.game ?? 'signal',
        stufe: v.stufe ?? 'mittel',
      });
    }
  });
  root.querySelector('#remote-result-other-game')?.addEventListener('click', () => {
    const v = state.remoteResultView;
    if (!v?.opponentId || hasRemotePendingSubmit() || remoteChallengeBusyRef.value) return;
    openRemoteGameSheet({
      mode: 'revanche',
      game: v.game ?? 'signal',
      stufe: v.stufe ?? 'mittel',
      opponentId: v.opponentId,
      opponentName: v.opponentName,
    });
  });
  bindRemoteGameSheet(root);
}

function remoteGameSheetView() {
  const sheet = state.remoteGameSheet;
  if (!sheet) return null;
  if (sheet.mode === 'revanche') {
    const name = sheet.opponentName || 'Gegner';
    return {
      title: `Revanche gegen ${name}`,
      ctaLabel: 'Revanche starten',
      game: sheet.game,
      stufe: sheet.stufe,
      busy: sheet.busy || remoteChallengeBusyRef.value,
    };
  }
  return {
    title: 'Neues Duell',
    ctaLabel: 'Duell starten',
    game: sheet.game,
    stufe: sheet.stufe,
    busy: sheet.busy || state.remoteNewBusy,
  };
}

function bindRemoteGameSheet(root) {
  const sheet = state.remoteGameSheet;
  if (!sheet) return;
  const overlay = root.querySelector('[data-testid="remote-game-sheet"]');
  const modalSheet = overlay?.querySelector('.modal-sheet');
  attachSwipeDismiss(modalSheet, () => closeRemoteGameSheet(), {
    scrimEl: overlay,
    scrollSelector: '.remote-game-sheet__main',
    canDismiss: () => !sheet.busy && !state.remoteNewBusy,
  });
  overlay?.addEventListener('click', (e) => {
    if (e.target.matches('.remote-sheet-overlay') && !sheet.busy) closeRemoteGameSheet();
  });
  root.querySelectorAll('[data-remote-pick-game]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled || sheet.busy) return;
      const id = btn.dataset.remotePickGame;
      if (id !== 'signal') return;
      sheet.game = 'signal';
      render();
    });
  });
  root.querySelectorAll('[data-remote-pick-stufe]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (sheet.busy) return;
      sheet.stufe = normalizeStufe(btn.dataset.remotePickStufe);
      render();
    });
  });
  root.querySelector('#remote-game-sheet-go')?.addEventListener('click', () => {
    if (sheet.busy) return;
    void confirmRemoteGameSheet();
  });
  const main = root.querySelector('.remote-game-sheet__main');
  if (main && main.scrollHeight > main.clientHeight + 1) {
    main.scrollTop = main.scrollHeight;
  }
}

function bindRemoteDuellInvite(root) {
  const duel = state.remoteDuel;
  if (!duel) return;

  const copyCodeOnly = async () => {
    const code = String(duel.code || '').toUpperCase();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        showAppToast('Code kopiert');
      }
    } catch {
      showAppToast('Kopieren nicht möglich');
    }
  };

  root.querySelectorAll('[data-remote-code-box]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void copyCodeOnly();
    });
  });

  root.querySelector('#remote-invite-back')?.addEventListener('click', () => navigate('remote-duell'));

  root.querySelector('#remote-duell-share')?.addEventListener('click', () => {
    void (async () => {
      const name = loadRemotePlayer() || 'Du';
      const result = await shareInviteCode(name, duel.code);
      if (result === 'copied') showAppToast('Einladung kopiert');
      else if (result === 'shared') showAppToast('Einladung geteilt');
      else if (result === 'failed') showAppToast('Teilen nicht möglich');
    })();
  });

  root.querySelector('#remote-duell-retry')?.addEventListener('click', () => {
    if (!duel.submitPending || !duel.roundMs || remoteSubmitInFlight) return;
    void submitRemoteResult(duel.roundMs);
  });

  root.querySelector('#remote-duell-discard')?.addEventListener('click', () => {
    if (!duel.discardArmed) {
      duel.discardArmed = true;
      showAppToast('Nochmal tippen zum Verwerfen');
      render();
      return;
    }
    duel.discardArmed = false;
    discardPendingRemoteDuel();
  });

  root.querySelectorAll('[data-remote-challenge-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (hasRemotePendingSubmit() || btn.disabled) return;
      const id = btn.dataset.remoteChallengeId;
      const row = state.remoteOpponents.find((o) => o.id === id);
      if (!row) return;
      state.remoteChallengeAsk = { id: row.id, name: row.name || 'Gegner' };
      render();
    });
  });
  root.querySelector('#remote-challenge-go')?.addEventListener('click', () => {
    const ask = state.remoteChallengeAsk;
    if (!ask || hasRemotePendingSubmit()) return;
    void remoteHub.challenge(ask.id, ask.name);
  });
}

async function submitNameSheet(nameRaw) {
  const sheetRoot = app.querySelector('#name-sheet-root');
  const name = normalizePlayerName(nameRaw);
  if (!name) {
    if (sheetRoot) {
      updateNameSheetError(sheetRoot, NAME_LEN_MSG);
      updateNameSheetBusy(sheetRoot, false);
    }
    return;
  }
  nameSheetSubmitCtrl?.abort();
  nameSheetSubmitCtrl = new AbortController();
  const { signal } = nameSheetSubmitCtrl;
  if (sheetRoot) {
    updateNameSheetError(sheetRoot, '');
    updateNameSheetBusy(sheetRoot, true);
  }
  try {
    await supabase.rpc('upsert_player', { p_name: name, p_color: null });
    if (signal.aborted) return;
    saveRemotePlayer(name);
    closeNameSheet();
    void ensureLiveBootServices();
    if (state.nameSheetTarget === 'live') {
      navigate('live-duell');
      return;
    }
    const pending = loadRemoteDuelPending();
    if (pending) {
      ensureRemoteDuelSession({ ...pending, submitPending: true });
      navigate('remote-duell');
    } else {
      navigate('remote-duell');
    }
  } catch (e) {
    if (signal.aborted) return;
    if (sheetRoot) {
      updateNameSheetBusy(sheetRoot, false);
      updateNameSheetError(
        sheetRoot,
        isRemoteConnError(e) ? REMOTE_CONN_MSG : REMOTE_FAIL_MSG
      );
    }
  }
}

function bindDuellSetup(root) {
  const setup = state.duellSetup;
  root.querySelector('#duell-back-spielmodus')?.addEventListener('click', () => navigate('spielmodus'));

  root.querySelectorAll('[data-duell-best]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setup.bestOf = Number(btn.dataset.duellBest);
      saveDuellSetup(setup);
      render();
    });
  });

  root.querySelectorAll('[data-duell-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const side = Number(btn.dataset.duellPlayer);
      setup.colors[side] = btn.dataset.duellColor;
      saveDuellSetup(setup);
      render();
    });
  });

  root.querySelectorAll('[data-duell-name]').forEach((input) => {
    input.addEventListener('focus', () => {
      input.select();
    });
    input.addEventListener('input', () => {
      const side = Number(input.dataset.duellName);
      setup.names[side] = input.value.slice(0, 12);
      saveDuellSetup(setup);
    });
  });

  root.querySelector('#duell-start')?.addEventListener('click', () => {
    saveDuellSetup(setup);
    cleanupDuellMatch(state.duellMatch);
    state.duellMatch = createDuellMatch(setup);
    navigate('duell-spiel');
  });
}

function duellOnUpdate() {
  render();
}

function duellOnFinished() {
  navigate('duell-ergebnis');
}

function bindDuellSpiel(root) {
  const match = state.duellMatch;
  if (!match) return;

  if (match.phase === 'go' && !match._goStarted) {
    match._goStarted = true;
    beginDuellGo(match, duellOnUpdate, duellOnFinished);
  }

  root.querySelector('#duell-exit')?.addEventListener('click', () => {
    if (match.phase !== 'go' && match.phase !== 'finished') {
      if (!match.exitArmed) {
        match.exitArmed = true;
        render();
        return;
      }
    }
    cleanupDuellMatch(match);
    state.duellMatch = null;
    match.exitArmed = false;
    navigate('duell-setup');
  });
}

function bindDuellErgebnis(root) {
  const match = state.duellMatch;
  root.querySelector('#duell-result-exit')?.addEventListener('click', () => {
    cleanupDuellMatch(match);
    state.duellMatch = null;
    navigate('duell-setup');
  });
  root.querySelectorAll('[data-duell-revanche]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!match) return;
      const setup = { ...match.setup, names: [...match.setup.names], colors: [...match.setup.colors] };
      cleanupDuellMatch(match);
      state.duellMatch = createDuellMatch(setup);
      navigate('duell-spiel');
    });
  });
}

/* ——— Auswahl ——— */
function sections() {
  return [
    {
      key: 'reaktion',
      label: 'REAKTION',
      games: ['signal', 'signalwahl', ...LOCKED_GAMES.filter((g) => g.section === 'reaktion')],
    },
    {
      key: 'rechnen',
      label: 'RECHNEN',
      games: ['grundrechnen', 'rechenketten', 'trinkgeld', ...LOCKED_GAMES.filter((g) => g.section === 'rechnen')],
    },
    {
      key: 'merken',
      label: 'MERKEN',
      games: ['simon', ...LOCKED_GAMES.filter((g) => g.section === 'merken')],
    },
    {
      key: 'schaetzen',
      label: 'SCHÄTZEN',
      baldMehr: true,
      games: ['geoguess', ...LOCKED_GAMES.filter((g) => g.section === 'schaetzen')],
    },
  ];
}

function renderGameRow(gameId) {
  if (
    gameId === 'signal' ||
    gameId === 'signalwahl' ||
    gameId === 'grundrechnen' ||
    gameId === 'rechenketten' ||
    gameId === 'trinkgeld' ||
    gameId === 'simon' ||
    gameId === 'geoguess'
  ) {
    const g = GAMES[gameId];
    const lvl = highestPlayableLevel(gameId, state.progress);
    const iconType =
      gameId === 'signal' || gameId === 'signalwahl'
        ? 'signal'
        : gameId === 'simon'
          ? 'grid'
          : gameId === 'geoguess'
            ? 'globe'
            : 'math';
    return `
      <div class="game-row" data-game="${gameId}" data-testid="row-${gameId}">
        <div class="game-row__icon">${gameIcon(iconType)}</div>
        <div class="game-row__text">
          <div class="game-row__title">${g.name}</div>
          <div class="game-row__subtitle">${g.subtitle}</div>
        </div>
        <div class="game-row__action">
          <button type="button" class="level-chip" data-level-chip="${gameId}">Level ${lvl}</button>
        </div>
      </div>`;
  }
  const locked = typeof gameId === 'object' ? gameId : LOCKED_GAMES.find((x) => x.id === gameId);
  return `
    <div class="game-row locked">
      <div class="game-row__icon">${gameIcon('default')}</div>
      <div class="game-row__text">
        <div class="game-row__title">${locked.name}</div>
        <div class="game-row__subtitle">${locked.subtitle}</div>
      </div>
      <div class="game-row__action lock-bald">${lockIcon} Bald</div>
    </div>`;
}

function renderAuswahl() {
  const body = sections()
    .map(
      (s) => `
    <motion-section>
    <div class="section-label">
      <span>${s.label}</span>
      ${s.baldMehr ? '<span class="bald-mehr">Bald mehr</span>' : ''}
    </div>
    ${s.games.map((g) => renderGameRow(g)).join('')}
    </motion-section>`
    )
    .join('')
    .replace(/<\/?motion-section>/g, '');

  return `
    <div class="screen slide-in" data-screen="auswahl">
      <div class="nav-header">
        <button type="button" class="nav-back" id="crumb-allgemein">&lt; ALLGEMEIN</button>
      </div>
      <h1 class="screen-title">Auswahl</h1>
      <motion-section>
      <div class="section-label mix-section-label"><span>MIX</span></div>
      ${mixAuswahlCardHtml()}
      </motion-section>
      ${body}
    </div>`.replace(/<\/?motion-section>/g, '');
}

function bindAuswahl(root) {
  root.querySelector('#crumb-allgemein')?.addEventListener('click', () => navigate('spielmodus'));
  root.querySelector('#mix-open')?.addEventListener('click', () => mixHub.openMix());

  root.querySelectorAll('.game-row[data-game]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-level-chip]')) return;
      const id = row.dataset.game;
      const lvl = highestPlayableLevel(id, state.progress);
      startGame(id, lvl);
    });
  });

  root.querySelectorAll('[data-level-chip]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openLevelModal(btn.dataset.levelChip);
    });
  });
}

/* ——— Level modal ——— */
function renderLevelModal(gameId) {
  const g = GAMES[gameId];
  const prog = state.progress[gameId];
  const count = passedCount(gameId, state.progress);
  const current = prog.current;

  const rows = [];
  for (const [key, stufe] of Object.entries(STUFEN)) {
    rows.push(`
      <div class="stufe-header">
        <span class="stufe-pill ${key}">${stufe.label.toUpperCase()}</span>
        <p class="stufe-desc">${LEVEL_LIST_HINTS[key]?.[gameId] || ''}</p>
      </div>`);
    for (const n of stufe.levels) {
      const passed = isLevelPassed(gameId, n, state.progress);
      const isCurrent = n === current;
      const locked = n > current;
      let sub = '';
      let meta = '';
      let right = '';
      if (gameId === 'grundrechnen') {
        const cfg = GRUNDRECHNEN_LEVELS[n - 1];
        meta = `<div class="level-info__meta">${cfg.tasks} Aufgaben · ${cfg.timeSec} s</div>`;
      }
      if (gameId === 'geoguess') {
        const cfg = GEO_GUESS_LEVELS[n - 1];
        meta = `<div class="level-info__meta">5 Orte · max. ${formatKmNumber(cfg.limitKm)} km</div>`;
      }
      if (isCurrent) {
        sub = 'Als Nächstes';
        right = `<button type="button" class="btn-spielen" data-play-level="${n}">Spielen</button>`;
      } else if (locked) {
        sub = 'Noch gesperrt';
        right = lockIcon;
      } else if (passed) {
        right = `${checkIcon} Geschafft`;
      }
      rows.push(`
        <div class="level-row ${isCurrent ? 'current' : ''} ${locked ? 'locked' : ''}" data-lvl="${n}" data-locked="${locked ? '1' : '0'}">
          <span class="level-num">${n}</span>
          <div class="level-info">
            <div class="level-info__title">Level ${n}</div>
            ${meta}
            ${sub ? `<div class="level-info__sub">${sub}</div>` : ''}
          </div>
          <div class="level-row__right">${right}</div>
        </div>`);
    }
  }

  return `
    <div class="modal-overlay" id="level-modal" data-testid="level-modal">
      <div class="modal-sheet">
        <div class="sheet-grab level-modal-grab" aria-hidden="true"></div>
        <div class="modal-header">
          <div class="modal-header-top">
            <button type="button" class="nav-back" id="modal-close">&lt; ALLGEMEIN</button>
            <span class="modal-progress">${count} / 9 geschafft</span>
          </div>
          <h2 class="modal-title">${g.name}</h2>
        </div>
        <div class="modal-body">${rows.join('')}</div>
        <div class="modal-footer">
          <button type="button" class="btn-primary" id="modal-play-current">Level ${current} spielen</button>
          <p class="modal-footer-hint">Frühere Level kannst du üben</p>
        </div>
      </div>
    </div>`;
}

function bindLevelModal(root, gameId) {
  const close = () => {
    state.modal = null;
    render();
  };
  const overlay = root.querySelector('#level-modal');
  const sheet = overlay?.querySelector('.modal-sheet');
  attachSwipeDismiss(sheet, close, {
    scrimEl: overlay,
    scrollSelector: '.modal-body',
  });
  root.querySelector('#modal-close')?.addEventListener('click', close);
  root.querySelector('.modal-overlay')?.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-overlay')) close();
  });
  root.querySelector('#modal-play-current')?.addEventListener('click', () => {
    const lvl = state.progress[gameId].current;
    state.modal = null;
    startGame(gameId, lvl);
  });
  root.querySelectorAll('[data-play-level]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.modal = null;
      startGame(gameId, Number(btn.dataset.playLevel));
    });
  });
  root.querySelectorAll('.level-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.btn-spielen')) return;
      if (row.dataset.locked === '1') return;
      const n = Number(row.dataset.lvl);
      state.modal = null;
      startGame(gameId, n);
    });
  });
}

function openLevelModal(gameId) {
  state.modal = gameId;
  render();
}

function startGame(gameId, level) {
  state.startSignalActive = true;
  state.startSignalDone = false;
  state._startSignalScheduled = false;
  if (gameId === 'signal') {
    state.game = createSignalGame(level);
    navigate('signal');
  } else if (gameId === 'signalwahl') {
    state.game = createSignalwahlGame(level);
    navigate('signalwahl');
  } else if (gameId === 'rechenketten') {
    state.game = createRechenkettenGame(level);
    navigate('rechenketten');
  } else if (gameId === 'trinkgeld') {
    state.game = createTrinkgeldGame(level);
    navigate('trinkgeld');
  } else if (gameId === 'simon') {
    state.game = createSimonGame(level);
    navigate('simon');
  } else if (gameId === 'geoguess') {
    state.startSignalActive = false;
    geoScreen.start(level);
    state.game = { type: 'geoguess', level };
    navigate('geo-guess');
  } else {
    state.game = createGrundrechnenGame(level);
    navigate('grundrechnen');
  }
}

function statLine(count, label, bad) {
  const numCls = bad && count > 0 ? 'num num--bad' : 'num';
  return `<div><span class="${numCls}">${count}</span>x ${label}</div>`;
}

function statLineGoal(count, goal, label) {
  return `<div><span class="num">${count}</span><span class="lz-goal">/</span><span class="num">${goal}</span> ${label}</div>`;
}

function statLineSlash(count, goal) {
  return `<div class="simon-count"><span class="num">${count}</span><span class="lz-goal">/</span><span class="num">${goal}</span></div>`;
}

function formatSecDe(sec) {
  const rounded = Math.round(sec * 10) / 10;
  return String(rounded).replace('.', ',');
}

function ceilUsedSecFromMs(elapsedMs, limitSec) {
  const capMs = limitSec * 1000;
  const ms = Math.min(capMs, Math.max(0, elapsedMs));
  return Math.min(limitSec, Math.max(0, Math.ceil(ms / 1000)));
}

const GRUNDRECHNEN_ZEIT_OVERLAY_MS = 1800;

const ZEIT_PILL_CLOCK_SVG = `<svg class="zeit-pill-clock" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M7 4v3.2l2 1.2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;

function isLastGrundrechnenTask(g) {
  return g.taskIndex >= g.cfg.tasks - 1;
}

function freezeGrundrechnenTimer(g) {
  if (g._timerFrozen) return;
  g._timerFrozen = true;
  if (g._timerRaf) cancelAnimationFrame(g._timerRaf);
  g._timerRaf = null;
  const limit = g.timeLimitSec ?? g.cfg.timeSec;
  const elapsedMs = performance.now() - (g.levelStartedAt || performance.now());
  g.timeUsedSec = ceilUsedSecFromMs(elapsedMs, limit);
  const leftMs = Math.max(0, limit * 1000 - elapsedMs);
  g.timerSec = Math.max(0, Math.ceil(leftMs / 1000));
  g.timerPct = Math.max(0, (leftMs / (limit * 1000)) * 100);
  g.levelEndsAt = performance.now() + leftMs + 1e9;
}

function renderGrundrechnenZeitOverlay(g) {
  return `
    <div class="gr-zeit-overlay" data-testid="gr-zeit-overlay" aria-live="polite">
      <div class="gr-zeit-overlay__scrim"></div>
      <div class="gr-zeit-overlay__card progress-card progress-card--glass">
        <p class="gr-zeit-overlay__title">ZEIT ABGELAUFEN</p>
        <p class="gr-zeit-overlay__sub">${g.correct} von ${g.cfg.tasks} richtig</p>
        <p class="gr-zeit-overlay__hint">Das Level endet sofort.</p>
        <p class="gr-zeit-overlay__hint">Offene Aufgaben zählen als falsch.</p>
      </div>
    </div>`;
}

function avgPillWithLimit(avg, maxAvgMs) {
  const lim = `<span class="lz-lim">Ziel ≤ ${maxAvgMs}</span>`;
  if (avg != null) {
    return `<span class="signal-pill">Ø <span class="num">${avg}</span> ms${lim}</span>`;
  }
  return `<span class="signal-pill signal-pill--muted">Ø <span class="num">–</span> ms${lim}</span>`;
}

function scheduleStartSignal(onReady) {
  if (state._startSignalScheduled) return;
  state._startSignalScheduled = true;
  if (state._startSignalTimer) clearTimeout(state._startSignalTimer);
  state._startSignalTimer = setTimeout(() => {
    state.startSignalActive = false;
    state.startSignalDone = true;
    state._startSignalScheduled = false;
    onReady();
  }, START_SIGNAL_TOTAL_MS);
}

/* ——— Signal ——— */
function createSignalGame(level) {
  const cfg = SIGNAL_LEVELS[level - 1];
  return {
    type: 'signal',
    level,
    cfg,
    phase: 'idle',
    times: [],
    falseStarts: 0,
    segments: [],
    lastMs: null,
    fingerDown: false,
    showPenaltyPill: false,
    ripple: false,
    timerPct: 100,
    timerSec: cfg.windowSec,
    windowEndsAt: 0,
    overtimeUntil: 0,
  };
}

function signalAvgScored(g) {
  const n = g.times.length + g.falseStarts;
  if (!n) return null;
  const sum = g.times.reduce((a, b) => a + b, 0) + g.falseStarts * g.cfg.penaltyMs;
  return Math.round(sum / n);
}

function renderSignal() {
  const g = state.game;
  const stufe = stufeForLevel(g.level);
  const stufeLabel = STUFEN[stufe].label.toUpperCase();
  const hits = g.times.length;
  const falsch = g.falseStarts;
  const avgScored = signalAvgScored(g);

  let circleContent = 'Warte …';
  let circleCls = 'signal-circle wait';
  if (g.phase === 'active') {
    circleCls = `signal-circle active${g.ripple ? ' ripple' : ''}`;
    circleContent = '';
  } else if (g.phase === 'shown' && g.lastMs != null) {
    circleCls = 'signal-circle active';
    circleContent = `<span class="time-ms">${g.lastMs} ms</span>`;
  } else if (g.phase === 'early') {
    circleCls = 'signal-circle wait shake';
    circleContent = '';
  }

  const earlyHint = g.phase === 'early' ? '<p class="signal-hint signal-hint--early">Zu früh</p>' : '';

  const avgPill = avgPillWithLimit(avgScored, g.cfg.maxAvgMs);
  const penaltyPillCls = g.showPenaltyPill ? 'signal-pill signal-pill--penalty' : 'signal-pill signal-pill--muted';

  const timerLabel = g.timerSec ?? g.cfg.windowSec;

  return `
    <div class="screen game-screen signal-screen" data-screen="signal" id="signal-screen">
      <div class="game-top">
        <button type="button" class="btn-close" id="close-game" aria-label="Schließen">×</button>
        <div class="game-top-center">
          <div class="game-name">Signal</div>
          <div class="game-badges">
            <span class="badge badge-level">LEVEL ${g.level}</span>
            <span class="badge badge-stufe ${stufe}">${stufeLabel}</span>
          </div>
        </div>
      </div>
      <div class="game-progress-row">
        ${renderSegmentBar(g.segments, g.cfg.minHits)}
        <div class="game-stats">
          ${statLineGoal(hits, g.cfg.minHits, 'Treffer')}
          ${statLine(falsch, 'falsch', true)}
        </div>
      </div>
      <div class="signal-pills">
        ${avgPill}
        <span class="${penaltyPillCls}">+ Strafzeit</span>
      </div>
      ${earlyHint}
      <div class="${circleCls}" id="signal-circle">${circleContent}</div>
    </div>
    <div class="timer-bar" aria-hidden="true">
      <div class="timer-bar__fill" id="signal-timer-fill" style="transform: scaleX(${(g.timerPct ?? 100) / 100})"></div>
      <span class="timer-bar__label">${timerLabel} s</span>
    </div>`;
}

function bindSignal() {
  const g = state.game;
  if (state.startSignalActive) {
    scheduleStartSignal(() => render());
    return;
  }
  if (!g._windowStarted) {
    g._windowStarted = true;
    beginSignalWindow();
  }
}

function cleanupSignal() {
  const g = state.game;
  if (g?._timeout) clearTimeout(g._timeout);
  if (g?._shownTimeout) clearTimeout(g._shownTimeout);
  if (g?._earlyTimeout) clearTimeout(g._earlyTimeout);
  if (g?._timerRaf) cancelAnimationFrame(g._timerRaf);
  if (state._startSignalTimer) clearTimeout(state._startSignalTimer);
}

function beginSignalWindow() {
  const g = state.game;
  const duration = g.cfg.windowSec * 1000;
  g.windowEndsAt = performance.now() + duration;
  g.overtimeUntil = 0;
  g.timerPct = 100;
  g.timerSec = g.cfg.windowSec;
  startSignalWindowTimer();
  queueSignalCircle();
}

function startSignalWindowTimer() {
  const g = state.game;
  const duration = g.cfg.windowSec * 1000;
  const tick = () => {
    if (!state.game || state.game !== g) return;
    const now = performance.now();
    let endAt = g.windowEndsAt;
    if (g.overtimeUntil) endAt = g.overtimeUntil;
    const left = endAt - now;
    g.timerPct = Math.max(0, (left / duration) * 100);
    g.timerSec = Math.max(0, Math.ceil(left / 1000));
    const fill = document.getElementById('signal-timer-fill');
    const label = document.querySelector('.timer-bar__label');
    if (fill) fill.style.transform = `scaleX(${g.timerPct / 100})`;
    if (label) label.textContent = `${g.timerSec} s`;
    if (left <= 0 && !g.overtimeUntil) {
      if (g.phase === 'active') {
        g.overtimeUntil = now + 1000;
        g.timerSec = 0;
      } else if (g.phase !== 'shown' && g.phase !== 'early') {
        finishSignal();
        return;
      }
    }
    if (g.overtimeUntil && now >= g.overtimeUntil) {
      finishSignal();
      return;
    }
    g._timerRaf = requestAnimationFrame(tick);
  };
  g._timerRaf = requestAnimationFrame(tick);
}

function signalWindowOpen(g) {
  const now = performance.now();
  if (g.overtimeUntil) return now < g.overtimeUntil;
  return now < g.windowEndsAt || g.phase === 'active';
}

function queueSignalCircle() {
  const g = state.game;
  if (!signalWindowOpen(g) && g.phase !== 'active') {
    finishSignal();
    return;
  }
  if (g._timeout) clearTimeout(g._timeout);
  g.phase = 'wait';
  g.lastMs = null;
  g.ripple = false;
  render();
  const pause = g.cfg.pauseMin + Math.random() * (g.cfg.pauseMax - g.cfg.pauseMin);
  g._timeout = setTimeout(() => {
    if (!state.game || state.game !== g) return;
    if (!signalWindowOpen(g) && !g.overtimeUntil) {
      finishSignal();
      return;
    }
    if (performance.now() >= g.windowEndsAt && !g.overtimeUntil && g.phase !== 'active') {
      finishSignal();
      return;
    }
    g.phase = 'active';
    g._activatedAt = performance.now();
    if (g.fingerDown) {
      handleSignalEarlyStart();
      return;
    }
    render();
  }, pause);
}

function handleSignalEarlyStart() {
  const g = state.game;
  if (g._timeout) clearTimeout(g._timeout);
  g.falseStarts += 1;
  g.segments.push('bad');
  g.showPenaltyPill = true;
  g.phase = 'early';
  g.lastMs = null;
  render();
  if (g._earlyTimeout) clearTimeout(g._earlyTimeout);
  g._earlyTimeout = setTimeout(() => {
    g.showPenaltyPill = false;
    if (!state.game || state.game !== g) return;
    if (g.times.length >= g.cfg.minHits) {
      finishSignal();
      return;
    }
    if (!signalWindowOpen(g)) {
      finishSignal();
      return;
    }
    queueSignalCircle();
  }, 750);
}

function onSignalPointerDown(e) {
  const g = state.game;
  if (!g || g.type !== 'signal' || state.startSignalActive) return;
  if (e.target.closest('#close-game')) return;
  if (g.phase === 'shown' || g.phase === 'early') return;

  if (g.phase === 'wait') {
    handleSignalEarlyStart();
    return;
  }
  if (g.phase === 'active') {
    if (g._timeout) clearTimeout(g._timeout);
    const ms = Math.round(performance.now() - g._activatedAt);
    g.lastMs = ms;
    g.times.push(ms);
    g.segments.push('ok');
    g.phase = 'shown';
    g.ripple = true;
    render();
    if (g._shownTimeout) clearTimeout(g._shownTimeout);
    g._shownTimeout = setTimeout(() => {
      if (!state.game || state.game !== g) return;
      if (g.times.length >= g.cfg.minHits) {
        finishSignal();
        return;
      }
      if (!signalWindowOpen(g)) {
        finishSignal();
        return;
      }
      queueSignalCircle();
    }, 350);
  }
}

function finishSignal() {
  const g = state.game;
  if (!g || g.type !== 'signal' || g._finishOnce) return;
  g._finishOnce = true;
  cleanupSignal();
  const avg = signalAvgScored(g) ?? 9999;
  const passed = g.times.length >= g.cfg.minHits && avg <= g.cfg.maxAvgMs;

  state.result = {
    gameId: 'signal',
    level: g.level,
    passed,
    avgMs: avg,
    hits: g.times.length,
    falsch: g.falseStarts,
  };
  if (passed) {
    state.progress = markLevelPassed('signal', g.level, state.progress);
  } else {
    saveProgress(state.progress);
  }
  state.game = null;
  navigate('ergebnis', { result: state.result });
}

/* ——— Signalwahl ——— */
function createSignalwahlGame(level) {
  const cfg = SIGNALWAHL_LEVELS[level - 1];
  return {
    type: 'signalwahl',
    level,
    cfg,
    phase: 'idle',
    times: [],
    falseStarts: 0,
    segments: [],
    lastMs: null,
    showPenaltyPill: false,
    ripple: false,
    timerPct: 100,
    timerSec: cfg.windowSec,
    windowEndsAt: 0,
    overtimeUntil: 0,
    currentSignal: null,
    genState: { lastTargets: [] },
    fieldLit: null,
    fieldBad: null,
    feedbackKind: '',
    hintVisible: true,
    hintFade: false,
    inputLocked: false,
  };
}

function signalwahlAvgScored(g) {
  const n = g.times.length + g.falseStarts;
  if (!n) return null;
  const sum = g.times.reduce((a, b) => a + b, 0) + g.falseStarts * g.cfg.penaltyMs;
  return Math.round(sum / n);
}

function dismissSignalwahlHint(g) {
  if (!g.hintVisible || g.hintFade) return;
  g.hintFade = true;
  if (g._hintTimeout) clearTimeout(g._hintTimeout);
  g._hintTimeout = setTimeout(() => {
    g.hintVisible = false;
    g.hintFade = false;
    if (state.game === g) render();
  }, 400);
}

function signalwahlGlowStyle(color) {
  return color ? `--sw-color:${color};--sw-glow:${color}` : '';
}

function renderSignalwahlOrb(g) {
  const sig = g.currentSignal;
  const color = sig?.color;
  if (g.phase === 'wait' || g.phase === 'idle') {
    return {
      cls: 'signalwahl-orb wait',
      content: '',
      glow: false,
      style: '',
    };
  }
  if (g.phase === 'active' && sig) {
    return {
      cls: 'signalwahl-orb active',
      content: '',
      glow: true,
      style: signalwahlGlowStyle(color),
    };
  }
  if (g.phase === 'hit' && g.lastMs != null) {
    return {
      cls: `signalwahl-orb active${g.ripple ? ' signalwahl-orb--ripple' : ''}`,
      content: `<span class="sw-hit-check" style="color:${color}">✓</span><span class="time-ms">${g.lastMs} ms</span>`,
      glow: true,
      style: signalwahlGlowStyle(color),
    };
  }
  if (g.phase === 'error' || g.phase === 'early') {
    const label =
      g.feedbackKind === 'slow'
        ? 'zu langsam'
        : g.feedbackKind === 'early'
          ? 'Zu früh'
          : 'falsch';
    return {
      cls: 'signalwahl-orb error shake',
      content: `<span class="sw-err-label">${label}</span><span class="sw-err-x">✕</span><span class="sw-err-penalty">+ Strafzeit</span>`,
      glow: true,
      style: '--sw-color:var(--segment-bad);--sw-glow:var(--segment-bad)',
    };
  }
  return { cls: 'signalwahl-orb wait', content: '', glow: false, style: '' };
}

function renderSignalwahl() {
  const g = state.game;
  const stufe = stufeForLevel(g.level);
  const stufeLabel = STUFEN[stufe].label.toUpperCase();
  const hits = g.times.length;
  const falsch = g.falseStarts;
  const avgScored = signalwahlAvgScored(g);
  const orb = renderSignalwahlOrb(g);

  const avgPill = avgPillWithLimit(avgScored, g.cfg.maxAvgMs);
  const penaltyPillCls = g.showPenaltyPill ? 'signal-pill signal-pill--penalty' : 'signal-pill signal-pill--muted';

  const hintHidden = !g.hintVisible && !g.hintFade;
  const hintCls = `signalwahl-hint${g.hintFade ? ' signalwahl-hint--fade' : ''}${hintHidden ? ' signalwahl-hint--gone' : ''}`;
  const hintHtml = !hintHidden
    ? `<p class="${hintCls}" data-testid="sw-hint"><span class="dot dot--orange">●</span> Orange links · <span class="dot dot--blue">●</span> Blau rechts</p>`
    : '';

  const leftCls = ['signalwahl-field', 'signalwahl-field--left'];
  const rightCls = ['signalwahl-field', 'signalwahl-field--right'];
  if (g.fieldLit === TARGET_LEFT) leftCls.push('signalwahl-field--lit');
  if (g.fieldLit === TARGET_RIGHT) rightCls.push('signalwahl-field--lit');
  if (g.fieldBad === TARGET_LEFT) leftCls.push('signalwahl-field--bad');
  if (g.fieldBad === TARGET_RIGHT) rightCls.push('signalwahl-field--bad');

  const litStyle = (side) => {
    if (g.fieldLit !== side || !g.currentSignal) return '';
    return `style="${signalwahlGlowStyle(g.currentSignal.color)}"`;
  };
  const badStyle = (side) => (g.fieldBad === side ? 'style="--sw-color:var(--segment-bad)"' : '');

  const screenGlow = orb.glow ? ' signalwahl-screen--glow' : '';
  const timerLabel = g.timerSec ?? g.cfg.windowSec;

  return `
    <div class="screen game-screen signalwahl-screen${screenGlow}" data-screen="signalwahl" id="signalwahl-screen" style="${orb.style}">
      <div class="signalwahl-edge-glow" aria-hidden="true"></div>
      <div class="game-top">
        <button type="button" class="btn-close" id="close-game" aria-label="Schließen">×</button>
        <div class="game-top-center">
          <div class="game-name">Signalwahl</div>
          <div class="game-badges">
            <span class="badge badge-level">LEVEL ${g.level}</span>
            <span class="badge badge-stufe ${stufe}">${stufeLabel}</span>
          </div>
        </div>
      </div>
      <div class="game-progress-row">
        ${renderSegmentBar(g.segments, g.cfg.minHits)}
        <div class="game-stats">
          ${statLineGoal(hits, g.cfg.minHits, 'Treffer')}
          ${statLine(falsch, 'falsch', true)}
        </div>
      </div>
      <div class="signal-pills">
        ${avgPill}
        <span class="${penaltyPillCls}">+ Strafzeit</span>
      </div>
      <div class="${orb.cls}" id="signalwahl-orb">${orb.content}</div>
      ${hintHtml}
      <div class="signalwahl-fields">
        <button type="button" class="${leftCls.join(' ')}" data-sw-side="left" data-testid="sw-left" ${litStyle(TARGET_LEFT)} ${badStyle(TARGET_LEFT)}>
          <span class="signalwahl-chevron" aria-hidden="true">‹</span>
        </button>
        <button type="button" class="${rightCls.join(' ')}" data-sw-side="right" data-testid="sw-right" ${litStyle(TARGET_RIGHT)} ${badStyle(TARGET_RIGHT)}>
          <span class="signalwahl-chevron" aria-hidden="true">›</span>
        </button>
      </div>
    </div>
    <div class="timer-bar" aria-hidden="true">
      <div class="timer-bar__fill" id="signalwahl-timer-fill" style="transform: scaleX(${(g.timerPct ?? 100) / 100})"></div>
      <span class="timer-bar__label">${timerLabel} s</span>
    </div>`;
}

function bindSignalwahl() {
  const g = state.game;
  if (state.startSignalActive) {
    scheduleStartSignal(() => render());
    return;
  }
  if (!g._windowStarted) {
    g._windowStarted = true;
    if (!g._hintTimeout) {
      g._hintTimeout = setTimeout(() => dismissSignalwahlHint(g), 2000);
    }
    beginSignalwahlWindow();
  }
}

function cleanupSignalwahl() {
  const g = state.game;
  if (g?._timeout) clearTimeout(g._timeout);
  if (g?._signalTimeout) clearTimeout(g._signalTimeout);
  if (g?._feedbackTimeout) clearTimeout(g._feedbackTimeout);
  if (g?._hintTimeout) clearTimeout(g._hintTimeout);
  if (g?._timerRaf) cancelAnimationFrame(g._timerRaf);
  if (state._startSignalTimer) clearTimeout(state._startSignalTimer);
}

function beginSignalwahlWindow() {
  const g = state.game;
  const duration = g.cfg.windowSec * 1000;
  g.windowEndsAt = performance.now() + duration;
  g.overtimeUntil = 0;
  g.timerPct = 100;
  g.timerSec = g.cfg.windowSec;
  startSignalwahlWindowTimer();
  queueSignalwahlPause();
}

function startSignalwahlWindowTimer() {
  const g = state.game;
  const duration = g.cfg.windowSec * 1000;
  const tick = () => {
    if (!state.game || state.game !== g) return;
    const now = performance.now();
    let endAt = g.windowEndsAt;
    if (g.overtimeUntil) endAt = g.overtimeUntil;
    const left = endAt - now;
    g.timerPct = Math.max(0, (left / duration) * 100);
    g.timerSec = Math.max(0, Math.ceil(left / 1000));
    const fill = document.getElementById('signalwahl-timer-fill');
    const label = document.querySelector('.timer-bar__label');
    if (fill) fill.style.transform = `scaleX(${g.timerPct / 100})`;
    if (label) label.textContent = `${g.timerSec} s`;
    if (left <= 0 && !g.overtimeUntil) {
      if (g.phase === 'active' || g.phase === 'hit' || g.phase === 'error' || g.phase === 'early') {
        g.overtimeUntil = now + 1200;
        g.timerSec = 0;
      } else if (g.phase === 'wait') {
        finishSignalwahl();
        return;
      }
    }
    if (g.overtimeUntil && now >= g.overtimeUntil) {
      finishSignalwahl();
      return;
    }
    g._timerRaf = requestAnimationFrame(tick);
  };
  g._timerRaf = requestAnimationFrame(tick);
}

function signalwahlWindowOpen(g) {
  const now = performance.now();
  if (g.overtimeUntil) return now < g.overtimeUntil;
  return now < g.windowEndsAt;
}

function signalwahlBusyPhase(g) {
  return g.phase === 'active' || g.phase === 'hit' || g.phase === 'error' || g.phase === 'early';
}

function queueSignalwahlPause() {
  const g = state.game;
  if (!signalwahlWindowOpen(g) && !signalwahlBusyPhase(g)) {
    finishSignalwahl();
    return;
  }
  if (g._timeout) clearTimeout(g._timeout);
  g.phase = 'wait';
  g.currentSignal = null;
  g.fieldLit = null;
  g.fieldBad = null;
  g.lastMs = null;
  g.ripple = false;
  g.inputLocked = false;
  render();
  const pause = g.cfg.pauseMin + Math.random() * (g.cfg.pauseMax - g.cfg.pauseMin);
  g._timeout = setTimeout(() => {
    if (!state.game || state.game !== g) return;
    if (!signalwahlWindowOpen(g) && !g.overtimeUntil) {
      finishSignalwahl();
      return;
    }
    startSignalwahlSignal();
  }, pause);
}

function startSignalwahlSignal() {
  const g = state.game;
  const sig = pickNextSignal(g.cfg.distractShare, g.genState);
  noteSignal(g.genState, sig);
  g.currentSignal = sig;
  g.phase = 'active';
  g._activatedAt = performance.now();
  g.fieldLit = null;
  g.fieldBad = null;
  render();

  const dur = sig.kind === KIND_DISTRACT ? g.cfg.distractMs : g.cfg.reactionMs;
  if (g._signalTimeout) clearTimeout(g._signalTimeout);
  g._signalTimeout = setTimeout(() => {
    if (!state.game || state.game !== g) return;
    if (g.phase !== 'active') return;
    if (sig.kind === KIND_DISTRACT) {
      g.currentSignal = null;
      queueSignalwahlPause();
      return;
    }
    handleSignalwahlSlow();
  }, dur);
}

function vibrateError() {
  try {
    navigator.vibrate?.(28);
  } catch {
    /* optional */
  }
}

function clearSignalwahlTimers(g) {
  if (g._signalTimeout) clearTimeout(g._signalTimeout);
  if (g._timeout) clearTimeout(g._timeout);
}

function handleSignalwahlSlow() {
  const g = state.game;
  clearSignalwahlTimers(g);
  g.falseStarts += 1;
  g.segments.push('bad');
  g.showPenaltyPill = true;
  g.phase = 'error';
  g.feedbackKind = 'slow';
  g.inputLocked = true;
  g.fieldBad = null;
  vibrateError();
  render();
  endSignalwahlFeedback(g.cfg.feedbackErrMs);
}

function handleSignalwahlWrong(side) {
  const g = state.game;
  clearSignalwahlTimers(g);
  g.falseStarts += 1;
  g.segments.push('bad');
  g.showPenaltyPill = true;
  g.phase = 'error';
  g.feedbackKind = 'wrong';
  g.inputLocked = true;
  g.fieldBad = side;
  vibrateError();
  render();
  endSignalwahlFeedback(g.cfg.feedbackErrMs);
}

function handleSignalwahlEarly(side) {
  const g = state.game;
  clearSignalwahlTimers(g);
  g.falseStarts += 1;
  g.segments.push('bad');
  g.showPenaltyPill = true;
  g.phase = 'early';
  g.feedbackKind = 'early';
  g.currentSignal = null;
  g.inputLocked = true;
  g.fieldBad = side;
  vibrateError();
  render();
  endSignalwahlFeedback(g.cfg.feedbackErrMs);
}

function handleSignalwahlHit(side) {
  const g = state.game;
  clearSignalwahlTimers(g);
  const ms = Math.round(performance.now() - g._activatedAt);
  g.lastMs = ms;
  g.times.push(ms);
  g.segments.push('ok');
  g.phase = 'hit';
  g.fieldLit = side;
  g.ripple = true;
  g.inputLocked = true;
  dismissSignalwahlHint(g);
  render();
  endSignalwahlFeedback(g.cfg.feedbackHitMs);
}

function endSignalwahlFeedback(ms) {
  const g = state.game;
  if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
  g._feedbackTimeout = setTimeout(() => {
    g.fieldLit = null;
    g.fieldBad = null;
    g.currentSignal = null;
    g.ripple = false;
    g.inputLocked = false;
    if (!state.game || state.game !== g) return;
    if (g.times.length >= g.cfg.minHits) {
      finishSignalwahl();
      return;
    }
    if (!signalwahlWindowOpen(g)) {
      finishSignalwahl();
      return;
    }
    queueSignalwahlPause();
  }, ms);
}

function onSignalwahlFieldPointerDown(side, e) {
  const g = state.game;
  if (!g || g.type !== 'signalwahl' || state.startSignalActive) return;
  if (e?.target?.closest('#close-game')) return;
  if (g.inputLocked) return;
  if (g.phase === 'hit' || g.phase === 'error' || g.phase === 'early') return;

  if (g.phase === 'wait') {
    handleSignalwahlEarly(side);
    return;
  }

  if (g.phase !== 'active' || !g.currentSignal) return;

  const sig = g.currentSignal;
  if (sig.kind === KIND_DISTRACT) {
    handleSignalwahlWrong(side);
    return;
  }
  if (sig.kind === side) {
    handleSignalwahlHit(side);
    return;
  }
  handleSignalwahlWrong(side);
}

function finishSignalwahl() {
  const g = state.game;
  if (!g || g.type !== 'signalwahl' || g._finishOnce) return;
  g._finishOnce = true;
  cleanupSignalwahl();
  const avg = signalwahlAvgScored(g) ?? 9999;
  const passed = g.times.length >= g.cfg.minHits && avg <= g.cfg.maxAvgMs;

  state.result = {
    gameId: 'signalwahl',
    level: g.level,
    passed,
    avgMs: avg,
    hits: g.times.length,
    falsch: g.falseStarts,
  };
  if (passed) {
    state.progress = markLevelPassed('signalwahl', g.level, state.progress);
  } else {
    saveProgress(state.progress);
  }
  state.game = null;
  navigate('ergebnis', { result: state.result });
}

/* ——— Grundrechnen ——— */
function createGrundrechnenGame(level) {
  const cfg = GRUNDRECHNEN_LEVELS[level - 1];
  return {
    type: 'grundrechnen',
    level,
    cfg,
    correct: 0,
    wrong: 0,
    segments: [],
    taskIndex: 0,
    input: '',
    feedback: null,
    showingWrong: false,
    currentTask: generateTask(cfg),
    timerPct: 100,
    timerSec: cfg.timeSec,
    timeLimitSec: cfg.timeSec,
    levelEndsAt: 0,
    levelStartedAt: 0,
    _levelStarted: false,
    _levelEnded: false,
    _timerLow: false,
  };
}

function cleanupGrundrechnen() {
  const g = state.game;
  if (g?._timerRaf) cancelAnimationFrame(g._timerRaf);
  if (g?._taskTimeout) clearTimeout(g._taskTimeout);
  if (g?._zeitAblaufTimeout) clearTimeout(g._zeitAblaufTimeout);
}

function renderGrundrechnen() {
  const g = state.game;
  const stufe = stufeForLevel(g.level);
  const task = g.currentTask;
  const digits = task.answerStr.length;
  const filled = g.input.padEnd(digits, ' ').split('');

  const boxes = filled
    .map((ch, i) => {
      let cls = 'answer-box';
      if (g.showingWrong) cls += ' wrong';
      else if (g.feedback === 'ok') cls += ' correct';
      return `<div class="${cls}">${ch === ' ' ? '' : ch}</div>`;
    })
    .join('');

  let fb = '';
  if (g.feedback === 'ok' && g._lastSolved) {
    fb = `<div class="feedback-line ok">${g._lastSolved} ✓</div>`;
  } else if (g.feedback === 'bad') {
    fb = `<div class="feedback-line bad">${g._lastWrongLine}</div>`;
  } else {
    fb = '<div class="feedback-line"></div>';
  }

  const timerLowCls = g.timerSec <= 5 || g._timerLow ? ' timer-bar--low' : '';
  if (g.timerSec <= 5) g._timerLow = true;

  return `
    <div class="screen game-screen grundrechnen-screen" data-screen="grundrechnen">
      <div class="game-top">
        <button type="button" class="btn-close" id="close-game">×</button>
        <div class="game-top-center">
          <div class="game-name">Grundrechnen</div>
          <div class="game-badges">
            <span class="badge badge-level">LEVEL ${g.level}</span>
            <span class="badge badge-stufe ${stufe}">${STUFEN[stufe].label.toUpperCase()}</span>
          </div>
        </div>
      </div>
      <div class="game-progress-row">
        ${renderSegmentBar(g.segments, g.cfg.minCorrect)}
        <div class="game-stats">
          ${statLineGoal(g.correct, g.cfg.minCorrect, 'richtig')}
          ${statLine(g.wrong, 'falsch', true)}
        </div>
      </div>
      <div class="math-area">
        ${fb}
        <div class="math-problem">${task.text}</div>
        <div class="answer-boxes">${boxes}</div>
        <div class="falsch-label">${g.showingWrong ? 'falsch' : ''}</div>
        <div class="numpad" id="numpad">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9]
            .map((n) => `<button type="button" data-digit="${n}">${n}</button>`)
            .join('')}
          <button type="button" data-digit=",">,</button>
          <button type="button" data-digit="0">0</button>
          <button type="button" class="backspace" data-action="back" aria-label="Löschen">⌫</button>
        </div>
      </div>
    </div>
    <div class="timer-bar timer-bar--grundrechnen${timerLowCls}" id="grundrechnen-timer-bar" aria-hidden="true">
      <div class="timer-bar__fill" id="grundrechnen-timer-fill" style="transform: scaleX(${(g.timerPct ?? 100) / 100})"></div>
      <span class="timer-bar__label">${g.timerSec ?? g.cfg.timeSec} s</span>
    </div>
    ${g._showZeitAblauf ? renderGrundrechnenZeitOverlay(g) : ''}`;
}

function bindGrundrechnen() {
  if (state.startSignalActive) {
    scheduleStartSignal(() => {
      render();
      bindGrundrechnenAfterSignal();
    });
    return;
  }
  bindGrundrechnenAfterSignal();
}

function bindGrundrechnenAfterSignal() {
  const g = state.game;
  if (!g || g.type !== 'grundrechnen') return;
  if (!g._levelStarted) {
    g._levelStarted = true;
    beginGrundrechnenLevel();
  }
}

function beginGrundrechnenLevel() {
  const g = state.game;
  const limit = g.cfg.timeSec;
  const duration = limit * 1000;
  const now = performance.now();
  g.levelEndsAt = now + duration;
  g.levelStartedAt = now;
  g.timerPct = 100;
  g.timerSec = limit;
  g.timeLimitSec = limit;
  startGrundrechnenLevelTimer();
}

function startGrundrechnenLevelTimer() {
  const g = state.game;
  const duration = g.cfg.timeSec * 1000;
  const tick = () => {
    if (!state.game || state.game !== g || g.type !== 'grundrechnen' || g._levelEnded || g._timerFrozen) return;
    const left = g.levelEndsAt - performance.now();
    g.timerPct = Math.max(0, (left / duration) * 100);
    g.timerSec = Math.max(0, Math.ceil(left / 1000));
    if (g.timerSec <= 5) g._timerLow = true;
    const fill = document.getElementById('grundrechnen-timer-fill');
    const bar = document.getElementById('grundrechnen-timer-bar');
    const label = bar?.querySelector('.timer-bar__label');
    if (fill) fill.style.transform = `scaleX(${g.timerPct / 100})`;
    if (label) label.textContent = `${g.timerSec} s`;
    if (bar && g._timerLow) bar.classList.add('timer-bar--low');
    if (left <= 0) {
      finishGrundrechnen({ timedOut: true });
      return;
    }
    g._timerRaf = requestAnimationFrame(tick);
  };
  g._timerRaf = requestAnimationFrame(tick);
}

function handleNumpadPointer(btn) {
  const g = state.game;
  if (!g || g.type !== 'grundrechnen' || state.startSignalActive) return;
  if (g._levelEnded) return;
  if (g.showingWrong) return;
  if (btn.dataset.action === 'back') {
    g.input = g.input.slice(0, -1);
    render();
    return;
  }
  const d = btn.dataset.digit;
  if (!d) return;
  if (d === ',' && !g.currentTask.answerStr.includes(',')) return;
  if (g.input.length >= g.currentTask.answerStr.length) return;
  g.input += d;
  if (g.input.length === g.currentTask.answerStr.length) {
    checkGrundrechnenAnswer();
  } else {
    render();
  }
}

function checkGrundrechnenAnswer() {
  const g = state.game;
  if (!state.game || state.game !== g || g._levelEnded) return;
  const ok = g.input === g.currentTask.answerStr;
  if (ok) {
    g.correct += 1;
    g.segments.push('ok');
    g._lastSolved = `${g.currentTask.text} = ${g.currentTask.answer}`;
    g.feedback = 'ok';
    g.showingWrong = false;
    if (isLastGrundrechnenTask(g)) freezeGrundrechnenTimer(g);
    render();
    if (g._taskTimeout) clearTimeout(g._taskTimeout);
    g._taskTimeout = setTimeout(() => {
      if (!state.game || state.game !== g || g._levelEnded) return;
      nextGrundrechnenTask();
    }, 500);
  } else {
    g.wrong += 1;
    g.segments.push('bad');
    g._lastWrongLine = `${g.currentTask.text} = ${g.currentTask.answer}`;
    g.feedback = 'bad';
    g.showingWrong = true;
    if (isLastGrundrechnenTask(g)) freezeGrundrechnenTimer(g);
    render();
    if (g._taskTimeout) clearTimeout(g._taskTimeout);
    g._taskTimeout = setTimeout(() => {
      if (!state.game || state.game !== g || g._levelEnded) return;
      g.showingWrong = false;
      g.feedback = null;
      g.input = '';
      nextGrundrechnenTask();
    }, 800);
  }
}

function nextGrundrechnenTask() {
  const g = state.game;
  if (!state.game || state.game !== g || g._levelEnded) return;
  if (!g._timerFrozen && g.levelEndsAt - performance.now() <= 0) {
    finishGrundrechnen({ timedOut: true });
    return;
  }
  g.taskIndex += 1;
  g.input = '';
  g.feedback = null;
  if (g.taskIndex >= g.cfg.tasks) {
    finishGrundrechnen();
    return;
  }
  g.currentTask = generateTask(g.cfg);
  render();
}

function finishGrundrechnen(opts = {}) {
  const g = state.game;
  if (!g || g.type !== 'grundrechnen' || g._levelEnded) return;
  const timedOut = Boolean(opts.timedOut) && !g._timerFrozen;
  if (timedOut) {
    const answered = g.correct + g.wrong;
    const open = Math.max(0, g.cfg.tasks - answered);
    for (let i = 0; i < open; i++) {
      g.wrong += 1;
      g.segments.push('bad');
    }
  }
  cleanupGrundrechnen();
  const limit = g.timeLimitSec ?? g.cfg.timeSec;
  const elapsedMs = performance.now() - (g.levelStartedAt || performance.now());
  const timeUsedSec =
    g.timeUsedSec != null ? g.timeUsedSec : timedOut ? limit : ceilUsedSecFromMs(elapsedMs, limit);
  const avgSecPerTask = timeUsedSec / g.cfg.tasks;
  const passed = g.correct >= g.cfg.minCorrect;
  const result = {
    gameId: 'grundrechnen',
    level: g.level,
    passed,
    correct: g.correct,
    wrong: g.wrong,
    timedOut,
    timeUsedSec,
    timeLimitSec: limit,
    avgSecPerTask,
  };
  if (passed) {
    state.progress = markLevelPassed('grundrechnen', g.level, state.progress);
  } else {
    saveProgress(state.progress);
  }
  if (timedOut && !opts._afterOverlay) {
    g._levelEnded = true;
    state.result = result;
    g._showZeitAblauf = true;
    render();
    g._zeitAblaufTimeout = setTimeout(() => {
      if (!state.game || state.game !== g) return;
      state.game = null;
      navigate('ergebnis', { result });
    }, GRUNDRECHNEN_ZEIT_OVERLAY_MS);
    return;
  }
  g._levelEnded = true;
  state.result = result;
  state.game = null;
  navigate('ergebnis', { result });
}

const KETTE_START_LENGTH = 3;
const KETTE_STEP_MS = 1200;
const KETTE_LEVEL_SEC = 45;
const KETTE_ENDLESS_MAX_LENGTH = 512;

function isKetteGame(g) {
  return g && (g.type === 'rechenketten' || g.type === 'rechenketten-endlos');
}

function createRechenkettenGame(level) {
  const cfg = RECHENKETTEN_LEVELS[level - 1];
  const g = {
    type: 'rechenketten',
    level,
    cfg,
    chainLength: KETTE_START_LENGTH,
    achievedLengths: [],
    correctCount: 0,
    attemptsUsed: 0,
    phase: 'steps',
    stepIndex: 0,
    chain: null,
    input: '',
    feedback: null,
    showingWrong: false,
    _feedbackSummary: '',
    timerPct: 100,
    timerSec: KETTE_LEVEL_SEC,
    stepPct: 100,
    levelEndsAt: 0,
    _levelStarted: false,
  };
  g.chain = generateChain(cfg, g.chainLength);
  return g;
}

function cleanupRechenketten() {
  const g = state.game;
  if (g?._stepTimeout) clearTimeout(g._stepTimeout);
  if (g?._feedbackTimeout) clearTimeout(g._feedbackTimeout);
  if (g?._timerRaf) cancelAnimationFrame(g._timerRaf);
}

function ketteAttemptMarkers(used, total = 3) {
  return Array.from({ length: total }, (_, i) => i)
    .map(
      (i) =>
        `<span class="kette-attempt${i < used ? ' kette-attempt--used' : ''}" aria-hidden="true"></span>`
    )
    .join('');
}

function renderRechenketten() {
  const g = state.game;
  const stufe = stufeForLevel(g.level);
  const awaitingGo = state.startSignalActive;
  const inInput = g.phase === 'input' || g.phase === 'feedback';

  let center = '';
  if (inInput && !awaitingGo) {
    const digits = g.chain.answerStr.length;
    const filled = g.input.padEnd(digits, ' ').split('');
    const boxes = filled
      .map((ch) => {
        let cls = 'answer-box';
        if (g.showingWrong) cls += ' wrong';
        else if (g.feedback === 'ok') cls += ' correct';
        return `<div class="${cls}">${ch === ' ' ? '' : ch}</div>`;
      })
      .join('');
    center = `
      <motion-center>
      <div class="kette-equals">= ?</div>
      <div class="answer-boxes">${boxes}</div>
      <div class="falsch-label">${g.showingWrong ? 'falsch' : ''}</div>
      </motion-center>`;
  } else if (g.chain?.display && !awaitingGo) {
    const item = g.chain.display[g.stepIndex];
    const text = item?.text ?? '';
    center = `
      <div class="kette-step-display">${text}</div>
      <div class="kette-step-timer" aria-hidden="true">
        <div class="kette-step-timer__fill" id="kette-step-fill" style="transform: scaleX(${(g.stepPct ?? 100) / 100})"></div>
      </div>
      <p class="kette-step-hint">1,2 s pro Schritt</p>`;
  }

  const dots =
    !awaitingGo && g.chainLength
    ? Array.from({ length: g.chainLength }, (_, i) => {
        let cls = 'kette-dot';
        if (g.phase === 'steps' && i === g.stepIndex) cls += ' kette-dot--active';
        else if (inInput || (g.phase === 'steps' && i < g.stepIndex)) cls += ' kette-dot--done';
        return `<span class="${cls}"></span>`;
      }).join('')
    : '';

  let fb = '';
  if (g.feedback === 'ok' && g._feedbackSummary) {
    fb = `<div class="feedback-line ok">${g._feedbackSummary} ✓</div>`;
  } else if (g.feedback === 'bad' && g._feedbackSummary) {
    fb = `<div class="feedback-line bad">${g._feedbackSummary} ✘</div>`;
  } else {
    fb = '<div class="feedback-line"></div>';
  }

  const html = `
    <div class="screen game-screen kette-screen" data-screen="rechenketten">
      <div class="game-top">
        <button type="button" class="btn-close" id="close-game" aria-label="Schließen">×</button>
        <div class="game-top-center">
          <div class="game-name">Rechenketten</div>
          <div class="game-badges">
            <span class="badge badge-level">LEVEL ${g.level}</span>
            <span class="badge badge-stufe ${stufe}">${STUFEN[stufe].label.toUpperCase()}</span>
          </div>
        </div>
      </div>
      <div class="game-progress-row">
        ${renderKetteLengthBar(g.achievedLengths, KETTE_START_LENGTH, g.cfg.goalLength)}
        <div class="game-stats game-stats--kette">
          <div>${statLine(g.correctCount, 'richtig', false)}</div>
          <div class="kette-attempts">${ketteAttemptMarkers(g.attemptsUsed)}</div>
        </div>
      </div>
      <div class="kette-area">
        ${fb}
        <div class="kette-dots">${dots}</div>
        ${center.replace(/<\/?motion-center>/g, '')}
        ${
          inInput && !awaitingGo
            ? `<div class="numpad" id="numpad">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9]
            .map((n) => `<button type="button" data-digit="${n}">${n}</button>`)
            .join('')}
          <button type="button" data-digit=",">,</button>
          <button type="button" data-digit="0">0</button>
          <button type="button" class="backspace" data-action="back" aria-label="Löschen">⌫</button>
        </div>`
            : ''
        }
      </div>
    </div>
    <div class="timer-bar" aria-hidden="true">
      <div class="timer-bar__fill" id="kette-timer-fill" style="transform: scaleX(${(g.timerPct ?? 100) / 100})"></div>
      <span class="timer-bar__label">${g.timerSec ?? KETTE_LEVEL_SEC} s</span>
    </div>`;
  return html;
}

function bindRechenketten() {
  if (state.startSignalActive) {
    scheduleStartSignal(() => {
      render();
      bindRechenkettenAfterSignal();
    });
    return;
  }
  bindRechenkettenAfterSignal();
}

function bindRechenkettenAfterSignal() {
  const g = state.game;
  if (!g || g.type !== 'rechenketten') return;
  if (!g._levelStarted) {
    g._levelStarted = true;
    beginRechenkettenLevel();
  }
}

function beginRechenkettenLevel() {
  const g = state.game;
  const duration = KETTE_LEVEL_SEC * 1000;
  g.levelEndsAt = performance.now() + duration;
  g.timerPct = 100;
  g.timerSec = KETTE_LEVEL_SEC;
  startKetteLevelTimer();
  startKetteStepPhase();
}

function startKetteLevelTimer() {
  const g = state.game;
  const duration = KETTE_LEVEL_SEC * 1000;
  const tick = () => {
    if (!state.game || state.game !== g || g.type !== 'rechenketten') return;
    const left = g.levelEndsAt - performance.now();
    g.timerPct = Math.max(0, (left / duration) * 100);
    g.timerSec = Math.max(0, Math.ceil(left / 1000));
    const fill = document.getElementById('kette-timer-fill');
    const label = document.querySelector('.timer-bar__label');
    if (fill) fill.style.transform = `scaleX(${g.timerPct / 100})`;
    if (label) label.textContent = `${g.timerSec} s`;
    if (left <= 0) {
      finishRechenketten(false);
      return;
    }
    g._timerRaf = requestAnimationFrame(tick);
  };
  g._timerRaf = requestAnimationFrame(tick);
}

function startKetteStepPhase() {
  const g = state.game;
  if (g.phase !== 'steps') return;
  g.stepIndex = 0;
  g.stepPct = 100;
  showKetteStep();
}

function showKetteStep() {
  const g = state.game;
  if (!isKetteGame(g) || g.phase !== 'steps') return;
  render();
  if (g._stepTimeout) clearTimeout(g._stepTimeout);
  if (g._stepAnim) cancelAnimationFrame(g._stepAnim);
  const started = performance.now();
  const tickStep = () => {
    if (!state.game || state.game !== g || g.phase !== 'steps') return;
    const elapsed = performance.now() - started;
    g.stepPct = Math.max(0, 100 - (elapsed / KETTE_STEP_MS) * 100);
    const fill = document.getElementById('kette-step-fill');
    if (fill) fill.style.transform = `scaleX(${g.stepPct / 100})`;
    if (elapsed >= KETTE_STEP_MS) return;
    g._stepAnim = requestAnimationFrame(tickStep);
  };
  g._stepAnim = requestAnimationFrame(tickStep);
  g._stepTimeout = setTimeout(() => {
    if (!state.game || state.game !== g) return;
    if (g.phase !== 'steps') return;
    if (g.stepIndex >= g.chain.display.length - 1) {
      g.phase = 'input';
      g.input = '';
      g.feedback = null;
      g.showingWrong = false;
      render();
      return;
    }
    g.stepIndex += 1;
    showKetteStep();
  }, KETTE_STEP_MS);
}

function handleKetteNumpad(btn) {
  const g = state.game;
  if (!isKetteGame(g) || (g.type === 'rechenketten' && state.startSignalActive)) return;
  if (g.phase !== 'input') return;
  if (g.showingWrong) return;
  if (btn.dataset.action === 'back') {
    g.input = g.input.slice(0, -1);
    render();
    return;
  }
  const d = btn.dataset.digit;
  if (!d || d === ',') return;
  if (g.input.length >= g.chain.answerStr.length) return;
  g.input += d;
  if (g.input.length === g.chain.answerStr.length) {
    checkKetteAnswer();
  } else {
    render();
  }
}

function checkKetteAnswer() {
  const g = state.game;
  if (g.type === 'rechenketten-endlos') {
    checkRechenkettenEndlessAnswer();
    return;
  }
  const ok = g.input === g.chain.answerStr;
  g.phase = 'feedback';
  if (ok) {
    g.correctCount += 1;
    if (!g.achievedLengths.includes(g.chainLength)) {
      g.achievedLengths.push(g.chainLength);
      g.achievedLengths.sort((a, b) => a - b);
    }
    g._feedbackSummary = g.chain.summary;
    g.feedback = 'ok';
    g.showingWrong = false;
    render();
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    g._feedbackTimeout = setTimeout(() => {
      if (!state.game || state.game !== g) return;
      if (g.chainLength >= g.cfg.goalLength) {
        finishRechenketten(true);
        return;
      }
      g.chainLength += 1;
      g.chain = generateChain(g.cfg, g.chainLength);
      g.phase = 'steps';
      g.input = '';
      g.feedback = null;
      g._feedbackSummary = '';
      startKetteStepPhase();
    }, 550);
  } else {
    g.attemptsUsed += 1;
    g._feedbackSummary = g.chain.summary;
    g.feedback = 'bad';
    g.showingWrong = true;
    render();
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    g._feedbackTimeout = setTimeout(() => {
      if (!state.game || state.game !== g) return;
      if (g.attemptsUsed >= 3) {
        finishRechenketten(false);
        return;
      }
      g.chain = generateChain(g.cfg, g.chainLength);
      g.phase = 'steps';
      g.input = '';
      g.feedback = null;
      g.showingWrong = false;
      g._feedbackSummary = '';
      startKetteStepPhase();
    }, 800);
  }
}

function checkRechenkettenEndlessAnswer() {
  const g = state.game;
  const ok = g.input === g.chain.answerStr;
  g.phase = 'feedback';
  if (ok) {
    g._feedbackSummary = g.chain.summary;
    g.feedback = 'ok';
    g.showingWrong = false;
    render();
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    g._feedbackTimeout = setTimeout(() => {
      if (!state.game || state.game !== g) return;
      g.completedScore = g.chainLength;
      if (g.completedScore > g.displayHighscore) {
        g.displayHighscore = g.completedScore;
        endlessHudSetHighscore(g, true);
      }
      rechenkettenEndlessUpdateHud(g);
      if (g.chainLength >= KETTE_ENDLESS_MAX_LENGTH) {
        finishRechenkettenEndless();
        return;
      }
      g.chainLength += 1;
      g.cfg = endlessChainConfig(g.chainLength);
      g.chain = generateChain(g.cfg, g.chainLength);
      g.phase = 'steps';
      g.input = '';
      g.feedback = null;
      g._feedbackSummary = '';
      startKetteStepPhase();
    }, 550);
  } else {
    g._feedbackSummary = g.chain.summary;
    g.feedback = 'bad';
    g.showingWrong = true;
    render();
    try {
      navigator.vibrate?.(40);
    } catch {
      /* ignore */
    }
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    g.heartsLost += 1;
    rechenkettenEndlessUpdateHud(g);
    g._feedbackTimeout = setTimeout(() => {
      if (!state.game || state.game !== g) return;
      if (g.heartsLost >= 2) {
        finishRechenkettenEndless();
        return;
      }
      g.chain = generateChain(g.cfg, g.chainLength);
      g.phase = 'steps';
      g.input = '';
      g.feedback = null;
      g.showingWrong = false;
      g._feedbackSummary = '';
      startKetteStepPhase();
    }, 800);
  }
}

function finishRechenketten(passed) {
  cleanupRechenketten();
  const g = state.game;
  const achievedMax = g.achievedLengths.length ? Math.max(...g.achievedLengths) : 0;
  state.result = {
    gameId: 'rechenketten',
    level: g.level,
    passed,
    longest: passed ? g.cfg.goalLength : achievedMax,
    goal: g.cfg.goalLength,
    correctCount: g.correctCount,
    attemptsUsed: g.attemptsUsed,
  };
  if (passed) {
    state.progress = markLevelPassed('rechenketten', g.level, state.progress);
  } else {
    saveProgress(state.progress);
  }
  state.game = null;
  navigate('ergebnis', { result: state.result });
}

const TRINKGELD_LEVEL_SEC = 45;

function createTrinkgeldGame(level) {
  const cfg = TRINKGELD_LEVELS[level - 1];
  return {
    type: 'trinkgeld',
    level,
    cfg,
    correct: 0,
    wrong: 0,
    segments: [],
    task: generateTrinkgeldTask(cfg),
    feedback: null,
    showingWrong: false,
    selectedEuro: null,
    _lastFeedback: '',
    timerPct: 100,
    timerSec: TRINKGELD_LEVEL_SEC,
    levelEndsAt: 0,
    _levelStarted: false,
    _feedbackBusy: false,
  };
}

function cleanupTrinkgeld() {
  const g = state.game;
  if (g?._timerRaf) cancelAnimationFrame(g._timerRaf);
  if (g?._feedbackTimeout) clearTimeout(g._feedbackTimeout);
}

function renderTrinkgeld() {
  const g = state.game;
  const stufe = stufeForLevel(g.level);
  const awaitingGo = state.startSignalActive;
  const task = g.task;

  let fb = '';
  if (g._lastFeedback && g.feedback === 'ok') {
    fb = `<div class="feedback-line ok">${g._lastFeedback} ✓</div>`;
  } else if (g._lastFeedback && g.feedback === 'bad') {
    fb = `<div class="feedback-line bad">${g._lastFeedback}</div>`;
  } else {
    fb = '<div class="feedback-line"></div>';
  }

  const capsules = !awaitingGo
    ? task.options
        .map((euro) => {
          let cls = 'trinkgeld-capsule';
          if (g.showingWrong && euro === task.correctEuro) cls += ' trinkgeld-capsule--reveal';
          if (g.selectedEuro === euro && g.feedback === 'ok') cls += ' trinkgeld-capsule--ok';
          if (g.selectedEuro === euro && g.feedback === 'bad') cls += ' trinkgeld-capsule--bad';
          return `<button type="button" class="${cls}" data-pay-euro="${euro}" data-testid="pay-${euro}">${formatPayEuro(euro)}</button>`;
        })
        .join('')
    : '';

  const playArea = !awaitingGo
    ? `
      <div class="trinkgeld-area">
        ${fb}
        <p class="trinkgeld-kicker">Rechnung</p>
        <p class="trinkgeld-bill">${task.billLabel}</p>
        <p class="trinkgeld-hint">ca. 10 % Trinkgeld</p>
        <p class="trinkgeld-prompt">Was zahlst du?</p>
        <div class="trinkgeld-capsules" id="trinkgeld-capsules">${capsules}</div>
        <div class="falsch-label">${g.showingWrong ? 'falsch' : ''}</div>
      </div>`
    : '<div class="trinkgeld-area trinkgeld-area--waiting"></div>';

  return `
    <div class="screen game-screen trinkgeld-screen" data-screen="trinkgeld">
      <div class="game-top">
        <button type="button" class="btn-close" id="close-game" aria-label="Schließen">×</button>
        <div class="game-top-center">
          <div class="game-name">Trinkgeld</div>
          <div class="game-badges">
            <span class="badge badge-level">LEVEL ${g.level}</span>
            <span class="badge badge-stufe ${stufe}">${STUFEN[stufe].label.toUpperCase()}</span>
          </div>
        </div>
      </div>
      <div class="game-progress-row">
        ${renderSegmentBar(g.segments, g.cfg.minCorrect)}
        <div class="game-stats">
          ${statLineGoal(g.correct, g.cfg.minCorrect, 'richtig')}
          ${statLine(g.wrong, 'falsch', true)}
        </div>
      </div>
      ${playArea}
    </div>
    <div class="timer-bar" aria-hidden="true">
      <div class="timer-bar__fill" id="trinkgeld-timer-fill" style="transform: scaleX(${(g.timerPct ?? 100) / 100})"></div>
      <span class="timer-bar__label">${g.timerSec ?? TRINKGELD_LEVEL_SEC} s</span>
    </div>`;
}

function bindTrinkgeld() {
  if (state.startSignalActive) {
    scheduleStartSignal(() => {
      render();
      bindTrinkgeldAfterSignal();
    });
    return;
  }
  bindTrinkgeldAfterSignal();
}

function bindTrinkgeldAfterSignal() {
  const g = state.game;
  if (!g || g.type !== 'trinkgeld') return;
  if (!g._levelStarted) {
    g._levelStarted = true;
    beginTrinkgeldLevel();
  }
}

function beginTrinkgeldLevel() {
  const g = state.game;
  const duration = TRINKGELD_LEVEL_SEC * 1000;
  g.levelEndsAt = performance.now() + duration;
  g.timerPct = 100;
  g.timerSec = TRINKGELD_LEVEL_SEC;
  startTrinkgeldLevelTimer();
}

function startTrinkgeldLevelTimer() {
  const g = state.game;
  const duration = TRINKGELD_LEVEL_SEC * 1000;
  const tick = () => {
    if (!state.game || state.game !== g || g.type !== 'trinkgeld') return;
    const left = g.levelEndsAt - performance.now();
    g.timerPct = Math.max(0, (left / duration) * 100);
    g.timerSec = Math.max(0, Math.ceil(left / 1000));
    const fill = document.getElementById('trinkgeld-timer-fill');
    const label = document.querySelector('.timer-bar__label');
    if (fill) fill.style.transform = `scaleX(${g.timerPct / 100})`;
    if (label) label.textContent = `${g.timerSec} s`;
    if (left <= 0) {
      finishTrinkgeld();
      return;
    }
    g._timerRaf = requestAnimationFrame(tick);
  };
  g._timerRaf = requestAnimationFrame(tick);
}

function handleTrinkgeldChoice(payEuro) {
  const g = state.game;
  if (!g || g.type !== 'trinkgeld' || state.startSignalActive) return;
  if (g._feedbackBusy) return;

  const ok = payEuro === g.task.correctEuro;
  g.selectedEuro = payEuro;
  g._feedbackBusy = true;

  if (ok) {
    g.correct += 1;
    g.segments.push('ok');
    g._lastFeedback = `${g.task.billLabel} → ${formatPayEuro(payEuro)}`;
    g.feedback = 'ok';
    g.showingWrong = false;
    render();
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    g._feedbackTimeout = setTimeout(() => {
      if (!state.game || state.game !== g) return;
      if (g.correct >= g.cfg.minCorrect) {
        finishTrinkgeld();
        return;
      }
      nextTrinkgeldTask();
    }, 500);
  } else {
    g.wrong += 1;
    g.segments.push('bad');
    g._lastFeedback = `${g.task.billLabel} → ${formatPayEuro(g.task.correctEuro)}`;
    g.feedback = 'bad';
    g.showingWrong = true;
    render();
    if (g._feedbackTimeout) clearTimeout(g._feedbackTimeout);
    g._feedbackTimeout = setTimeout(() => {
      if (!state.game || state.game !== g) return;
      nextTrinkgeldTask();
    }, 800);
  }
}

function nextTrinkgeldTask() {
  const g = state.game;
  if (g.levelEndsAt - performance.now() <= 0) {
    finishTrinkgeld();
    return;
  }
  g.task = generateTrinkgeldTask(g.cfg);
  g.feedback = null;
  g.showingWrong = false;
  g.selectedEuro = null;
  g._lastFeedback = '';
  g._feedbackBusy = false;
  render();
}

function finishTrinkgeld() {
  const g = state.game;
  if (!g || g.type !== 'trinkgeld' || g._finishOnce) return;
  g._finishOnce = true;
  cleanupTrinkgeld();
  const passed = g.correct >= g.cfg.minCorrect;
  state.result = {
    gameId: 'trinkgeld',
    level: g.level,
    passed,
    correct: g.correct,
    wrong: g.wrong,
    minCorrect: g.cfg.minCorrect,
  };
  if (passed) {
    state.progress = markLevelPassed('trinkgeld', g.level, state.progress);
  } else {
    saveProgress(state.progress);
  }
  state.game = null;
  navigate('ergebnis', { result: state.result });
}

const SIMON_ATTEMPTS_TOTAL = 2;
const SIMON_PLAYBACK_PAUSE_MS = 350;
const SIMON_TURN_DELAY_MS = 150;
const SIMON_TAP_LIT_MS = 250;
const SIMON_AFTER_OK_MS = 600;
const SIMON_ERROR_SHOW_MS = 1200;
const SIMON_ENDLESS_LIT_MS = 540;
const SIMON_ENDLESS_GAP_MS = 210;
const SIMON_ENDLESS_MAX_LENGTH = 512;
const ENDLESS_HIGHSCORE_BUMP_MS = 700;

function createSimonGame(level, opts = {}) {
  const cfg = SIMON_LEVELS[level - 1];
  const seed = opts.seed ?? ((Math.random() * 0xffffffff) >>> 0);
  const fullSequence = buildSimonSequence(cfg.goalLength, seed);
  return {
    type: 'simon',
    level,
    cfg,
    seed,
    fullSequence,
    currentLength: SIMON_START_LENGTH,
    achievedLengths: [],
    sequencesCompleted: 0,
    attemptsUsed: 0,
    phase: 'idle',
    inputIndex: 0,
    _timeouts: [],
    _playbackGen: 0,
    _levelStarted: false,
  };
}

function simonSchedule(g, fn, ms) {
  const id = setTimeout(() => {
    if (!state.game || state.game !== g) return;
    if (g.type !== 'simon' && g.type !== 'simon-endlos') return;
    fn();
  }, ms);
  g._timeouts.push(id);
  return id;
}

function simonPlaybackTiming(g) {
  if (g.type === 'simon-endlos') {
    return { litMs: SIMON_ENDLESS_LIT_MS, gapMs: SIMON_ENDLESS_GAP_MS };
  }
  return { litMs: g.cfg.litMs, gapMs: g.cfg.gapMs };
}

function cleanupSimon() {
  const g = state.game;
  if (g?.type !== 'simon' && g?.type !== 'simon-endlos') return;
  g._timeouts?.forEach((id) => clearTimeout(id));
  g._timeouts = [];
  g._playbackGen = (g._playbackGen ?? 0) + 1;
}

function simonCurrentSequence(g) {
  return sequencePrefix(g.fullSequence, g.currentLength);
}

function simonClearCells() {
  document.querySelectorAll('[data-simon-cell]').forEach((el) => {
    el.classList.remove('is-lit', 'is-tap', 'is-wrong', 'is-expected');
  });
}

function simonSetFrame(mode) {
  const frame = document.getElementById('simon-frame');
  if (!frame) return;
  frame.classList.remove('is-turn', 'is-error');
  if (mode === 'turn') frame.classList.add('is-turn');
  if (mode === 'error') frame.classList.add('is-error');
}

function simonUpdateHud(g) {
  const bar = document.getElementById('simon-length-bar');
  if (bar) {
    bar.innerHTML = renderKetteLengthBar(g.achievedLengths, SIMON_START_LENGTH, g.cfg.goalLength);
  }
  const counter = document.getElementById('simon-counter');
  if (counter) counter.innerHTML = statLineSlash(g.currentLength, g.cfg.goalLength);
  const attempts = document.getElementById('simon-attempts');
  if (attempts) attempts.innerHTML = ketteAttemptMarkers(g.attemptsUsed, SIMON_ATTEMPTS_TOTAL);
}

function simonFlashCell(cellIndex, extraClass, ms, g) {
  const el = document.querySelector(`[data-simon-cell="${cellIndex}"]`);
  if (!el) return;
  el.classList.add('is-lit', extraClass);
  simonSchedule(
    g,
    () => {
      el.classList.remove('is-lit', extraClass);
    },
    ms
  );
}

function simonBeginPlayback(g) {
  cleanupSimonTimeoutsOnly(g);
  g.phase = 'playback';
  g.inputIndex = 0;
  simonClearCells();
  simonSetFrame('dark');
  const gen = ++g._playbackGen;
  const seq = simonCurrentSequence(g);
  const { litMs, gapMs } = simonPlaybackTiming(g);
  let delay = SIMON_PLAYBACK_PAUSE_MS;
  seq.forEach((cell, idx) => {
    simonSchedule(
      g,
      () => {
        if (g._playbackGen !== gen) return;
        const el = document.querySelector(`[data-simon-cell="${cell}"]`);
        if (el) el.classList.add('is-lit');
        simonSchedule(
          g,
          () => {
            if (g._playbackGen !== gen) return;
            const node = document.querySelector(`[data-simon-cell="${cell}"]`);
            if (node) node.classList.remove('is-lit');
          },
          litMs
        );
      },
      delay
    );
    delay += litMs + gapMs;
  });
  simonSchedule(
    g,
    () => {
      if (g._playbackGen !== gen) return;
      g.phase = 'input';
      g.inputIndex = 0;
      simonSetFrame('turn');
    },
    delay - gapMs + SIMON_TURN_DELAY_MS
  );
}

function cleanupSimonTimeoutsOnly(g) {
  g._timeouts?.forEach((id) => clearTimeout(id));
  g._timeouts = [];
}

function onSimonCellTap(cellIndex) {
  const g = state.game;
  if (!g || g.type !== 'simon' || state.startSignalActive) return;
  if (g.phase !== 'input') return;

  const seq = simonCurrentSequence(g);
  const expected = seq[g.inputIndex];

  if (cellIndex === expected) {
    simonFlashCell(cellIndex, 'is-tap', SIMON_TAP_LIT_MS, g);
    g.inputIndex += 1;
    if (g.inputIndex >= seq.length) {
      g.phase = 'idle';
      simonSetFrame('dark');
      if (!g.achievedLengths.includes(g.currentLength)) {
        g.achievedLengths.push(g.currentLength);
        g.achievedLengths.sort((a, b) => a - b);
      }
      g.sequencesCompleted += 1;
      simonUpdateHud(g);
      if (g.currentLength >= g.cfg.goalLength) {
        simonSchedule(g, () => finishSimon(true), 80);
        return;
      }
      g.currentLength += 1;
      simonUpdateHud(g);
      simonSchedule(g, () => simonBeginPlayback(g), SIMON_AFTER_OK_MS);
    }
    return;
  }

  g.phase = 'error';
  simonSetFrame('error');
  try {
    navigator.vibrate?.(40);
  } catch {
    /* ignore */
  }
  simonClearCells();
  const wrongEl = document.querySelector(`[data-simon-cell="${cellIndex}"]`);
  const expEl = document.querySelector(`[data-simon-cell="${expected}"]`);
  wrongEl?.classList.add('is-wrong');
  expEl?.classList.add('is-expected');
  g.attemptsUsed += 1;
  simonUpdateHud(g);

  simonSchedule(g, () => {
    simonClearCells();
    simonSetFrame('dark');
    if (g.attemptsUsed >= SIMON_ATTEMPTS_TOTAL) {
      finishSimon(false);
      return;
    }
    g.inputIndex = 0;
    simonBeginPlayback(g);
  }, SIMON_ERROR_SHOW_MS);
}

function finishSimon(passed) {
  cleanupSimon();
  const g = state.game;
  const achievedMax = g.achievedLengths.length ? Math.max(...g.achievedLengths) : 0;
  const sequencesNeeded = g.cfg.goalLength - SIMON_START_LENGTH + 1;
  state.result = {
    gameId: 'simon',
    level: g.level,
    passed,
    longest: passed ? g.cfg.goalLength : achievedMax,
    goal: g.cfg.goalLength,
    sequencesCompleted: g.sequencesCompleted,
    sequencesNeeded,
    attemptsUsed: g.attemptsUsed,
  };
  if (passed) {
    state.progress = markLevelPassed('simon', g.level, state.progress);
  } else {
    saveProgress(state.progress);
  }
  state.game = null;
  navigate('ergebnis', { result: state.result });
}

/* ——— Endlos / Rangliste ——— */
function formatRanglisteTop3(runs) {
  const values = [0, 1, 2].map((i) => runs[i]?.score);
  if (values.every((v) => v == null)) {
    return '<span class="rangliste-top3__none">— · — · —</span>';
  }
  return values
    .map((v, i) => {
      const text = v != null ? String(v) : '—';
      return i === 0 && v != null
        ? `<span class="rangliste-top3__lead">${text}</span>`
        : `<span>${text}</span>`;
    })
    .join('<span class="rangliste-top3__sep"> · </span>');
}

function renderRanglisteGameCard(gameId, opts = {}) {
  const runs = topRuns(gameId, state.highscores);
  const high = getHighscore(gameId, state.highscores);
  const g = GAMES[gameId];
  const iconType = gameId === 'simon' ? 'grid' : 'math';
  const tag = opts.disabled ? 'div' : 'button';
  const attrs = opts.disabled
    ? ' class="rangliste-card rangliste-card--soon"'
    : ` type="button" class="rangliste-card" data-endlos-game="${gameId}"`;
  const soon = opts.disabled
    ? '<span class="rangliste-card__soon">Bald</span>'
    : '';
  return `
    <${tag}${attrs}>
      <div class="rangliste-card__icon">${gameIcon(iconType)}</div>
      <div class="rangliste-card__body">
        <div class="rangliste-card__title">${g.name}</div>
        <p class="rangliste-card__top3">Top 3: ${formatRanglisteTop3(runs)}</p>
        ${soon}
      </div>
      <div class="rangliste-card__high">
        <span class="rangliste-card__high-num">${high}</span>
        <span class="rangliste-card__high-label">Highscore</span>
      </div>
    </${tag}>`;
}

function renderRangliste() {
  return `
    <div class="screen rangliste-screen" data-screen="rangliste">
      <div class="nav-header">
        <button type="button" class="nav-back" id="crumb-spielmodus">&lt; SPIELMODUS</button>
      </div>
      <h1 class="screen-title">Rangliste</h1>
      <div class="rangliste-cards">
        ${renderRanglisteGameCard('simon')}
        ${renderRanglisteGameCard('rechenketten')}
      </div>
    </div>`;
}

function bindRangliste(root) {
  root.querySelector('#crumb-spielmodus')?.addEventListener('click', (e) => {
    if (uiClickShielded()) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    navigate('spielmodus');
  });
  root.querySelector('[data-endlos-game="simon"]')?.addEventListener('click', () => startSimonEndless());
  root.querySelector('[data-endlos-game="rechenketten"]')?.addEventListener('click', () =>
    startRechenkettenEndless()
  );
}

function createSimonEndlessGame() {
  const seed = (Math.random() * 0xffffffff) >>> 0;
  const storedHigh = getHighscore('simon', state.highscores);
  return {
    type: 'simon-endlos',
    seed,
    fullSequence: buildSimonSequence(SIMON_ENDLESS_MAX_LENGTH, seed),
    currentLength: SIMON_START_LENGTH,
    completedScore: 0,
    heartsLost: 0,
    storedHighscore: storedHigh,
    displayHighscore: storedHigh,
    phase: 'idle',
    inputIndex: 0,
    _timeouts: [],
    _playbackGen: 0,
    _runStarted: false,
    _bumpTimer: null,
  };
}

function startSimonEndless() {
  state.game = createSimonEndlessGame();
  state.result = null;
  state.startSignalActive = false;
  navigate('simon-endlos');
}

function createRechenkettenEndlessGame() {
  const storedHigh = getHighscore('rechenketten', state.highscores);
  const chainLength = KETTE_START_LENGTH;
  const cfg = endlessChainConfig(chainLength);
  return {
    type: 'rechenketten-endlos',
    chainLength,
    completedScore: 0,
    heartsLost: 0,
    storedHighscore: storedHigh,
    displayHighscore: storedHigh,
    cfg,
    chain: generateChain(cfg, chainLength),
    phase: 'steps',
    stepIndex: 0,
    input: '',
    feedback: null,
    showingWrong: false,
    _feedbackSummary: '',
    stepPct: 100,
    _runStarted: false,
    _bumpTimer: null,
  };
}

function startRechenkettenEndless() {
  state.game = createRechenkettenEndlessGame();
  state.result = null;
  state.startSignalActive = false;
  navigate('rechenketten-endlos');
}

function rechenkettenEndlessUpdateHud(g) {
  const scoreEl = document.getElementById('endlos-score');
  if (scoreEl) scoreEl.textContent = String(g.completedScore);
  endlessHudSetHighscore(g, false);
  const hearts = document.getElementById('endlos-hearts');
  if (hearts) hearts.innerHTML = renderEndlosHearts(g.heartsLost);
}

function finishRechenkettenEndless() {
  cleanupRechenketten();
  const g = state.game;
  const score = g?.completedScore ?? 0;
  const { data, isNewBest, rank, at } = recordEndlessRun('rechenketten', score, state.highscores);
  state.highscores = data;
  state.result = {
    endlos: true,
    gameId: 'rechenketten',
    score,
    isNewBest,
    rank,
    runAt: at,
    highscore: getHighscore('rechenketten', data),
  };
  state.game = null;
  armUiClickShield();
  navigate('ergebnis', { result: state.result });
}

function renderKetteEndlessPlayArea(g) {
  const inInput = g.phase === 'input' || g.phase === 'feedback';

  let center = '';
  if (inInput) {
    const digits = g.chain.answerStr.length;
    const filled = g.input.padEnd(digits, ' ').split('');
    const boxes = filled
      .map((ch) => {
        let cls = 'answer-box';
        if (g.showingWrong) cls += ' wrong';
        else if (g.feedback === 'ok') cls += ' correct';
        return `<div class="${cls}">${ch === ' ' ? '' : ch}</div>`;
      })
      .join('');
    center = `
      <div class="kette-equals">= ?</div>
      <div class="answer-boxes">${boxes}</div>
      <div class="falsch-label">${g.showingWrong ? 'falsch' : ''}</div>`;
  } else if (g.chain?.display) {
    const item = g.chain.display[g.stepIndex];
    const text = item?.text ?? '';
    center = `
      <div class="kette-step-display">${text}</div>
      <div class="kette-step-timer" aria-hidden="true">
        <div class="kette-step-timer__fill" id="kette-step-fill" style="transform: scaleX(${(g.stepPct ?? 100) / 100})"></div>
      </div>
      <p class="kette-step-hint">1,2 s pro Schritt</p>`;
  }

  const dots = g.chainLength
    ? Array.from({ length: g.chainLength }, (_, i) => {
        let cls = 'kette-dot';
        if (g.phase === 'steps' && i === g.stepIndex) cls += ' kette-dot--active';
        else if (inInput || (g.phase === 'steps' && i < g.stepIndex)) cls += ' kette-dot--done';
        return `<span class="${cls}"></span>`;
      }).join('')
    : '';

  let fb = '';
  if (g.feedback === 'ok' && g._feedbackSummary) {
    fb = `<div class="feedback-line ok">${g._feedbackSummary} ✓</div>`;
  } else if (g.feedback === 'bad' && g._feedbackSummary) {
    fb = `<div class="feedback-line bad">${g._feedbackSummary} ✘</div>`;
  } else {
    fb = '<div class="feedback-line"></div>';
  }

  const numpad =
    inInput
      ? `<div class="numpad" id="numpad">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9]
            .map((n) => `<button type="button" data-digit="${n}">${n}</button>`)
            .join('')}
          <button type="button" data-digit=",">,</button>
          <button type="button" data-digit="0">0</button>
          <button type="button" class="backspace" data-action="back" aria-label="Löschen">⌫</button>
        </div>`
      : '';

  return `
    ${fb}
    <div class="kette-dots">${dots}</div>
    ${center}
    ${numpad}`;
}

function renderRechenkettenEndless() {
  const g = state.game;
  return `
    <div class="screen game-screen kette-screen kette-endlos-screen" data-screen="rechenketten-endlos">
      <div class="endlos-head">
        <div class="endlos-head__left">
          <button type="button" class="btn-close" id="close-game" aria-label="Beenden">×</button>
          <span class="endlos-highscore" id="endlos-highscore">Highscore: ${g.displayHighscore}</span>
        </div>
        <div class="endlos-hearts" id="endlos-hearts" aria-label="Leben">${renderEndlosHearts(g.heartsLost)}</div>
      </div>
      <p class="endlos-score" id="endlos-score">${g.completedScore}</p>
      <div class="kette-area kette-area--endlos">${renderKetteEndlessPlayArea(g)}</div>
    </div>`;
}

function bindRechenkettenEndless() {
  const g = state.game;
  if (!g || g.type !== 'rechenketten-endlos') return;
  if (!g._runStarted) {
    g._runStarted = true;
    startKetteStepPhase();
  }
}

function renderEndlosHearts(heartsLost) {
  return [0, 1]
    .map(
      (i) =>
        `<span class="endlos-heart${heartsLost > i ? ' is-lost' : ''}" aria-hidden="true">♥</span>`
    )
    .join('');
}

function endlessHudSetHighscore(g, bump) {
  const el = document.getElementById('endlos-highscore');
  if (!el) return;
  el.textContent = `Highscore: ${g.displayHighscore}`;
  if (!bump) return;
  el.classList.remove('is-bump');
  void el.offsetWidth;
  el.classList.add('is-bump');
  if (g._bumpTimer) clearTimeout(g._bumpTimer);
  g._bumpTimer = setTimeout(() => el.classList.remove('is-bump'), ENDLESS_HIGHSCORE_BUMP_MS);
}

function simonEndlessUpdateHud(g) {
  const scoreEl = document.getElementById('endlos-score');
  if (scoreEl) scoreEl.textContent = String(g.completedScore);
  endlessHudSetHighscore(g, false);
  const hearts = document.getElementById('endlos-hearts');
  if (hearts) hearts.innerHTML = renderEndlosHearts(g.heartsLost);
}

function onSimonEndlessCellTap(cellIndex) {
  const g = state.game;
  if (!g || g.type !== 'simon-endlos') return;
  if (g.phase !== 'input') return;

  const seq = simonCurrentSequence(g);
  const expected = seq[g.inputIndex];

  if (cellIndex === expected) {
    simonFlashCell(cellIndex, 'is-tap', SIMON_TAP_LIT_MS, g);
    g.inputIndex += 1;
    if (g.inputIndex >= seq.length) {
      g.phase = 'idle';
      simonSetFrame('dark');
      g.completedScore = g.currentLength;
      if (g.completedScore > g.displayHighscore) {
        g.displayHighscore = g.completedScore;
        endlessHudSetHighscore(g, true);
      }
      simonEndlessUpdateHud(g);
      if (g.currentLength >= SIMON_ENDLESS_MAX_LENGTH) {
        simonSchedule(g, () => finishSimonEndless(), 80);
        return;
      }
      g.currentLength += 1;
      simonSchedule(g, () => simonBeginPlayback(g), SIMON_AFTER_OK_MS);
    }
    return;
  }

  g.phase = 'error';
  simonSetFrame('error');
  try {
    navigator.vibrate?.(40);
  } catch {
    /* ignore */
  }
  simonClearCells();
  const wrongEl = document.querySelector(`[data-simon-cell="${cellIndex}"]`);
  const expEl = document.querySelector(`[data-simon-cell="${expected}"]`);
  wrongEl?.classList.add('is-wrong');
  expEl?.classList.add('is-expected');
  g.heartsLost += 1;
  simonEndlessUpdateHud(g);

  simonSchedule(g, () => {
    simonClearCells();
    simonSetFrame('dark');
    if (g.heartsLost >= 2) {
      finishSimonEndless();
      return;
    }
    g.inputIndex = 0;
    simonBeginPlayback(g);
  }, SIMON_ERROR_SHOW_MS);
}

function finishSimonEndless() {
  cleanupSimon();
  const g = state.game;
  const score = g?.completedScore ?? 0;
  const { data, isNewBest, rank, at } = recordEndlessRun('simon', score, state.highscores);
  state.highscores = data;
  state.result = {
    endlos: true,
    gameId: 'simon',
    score,
    isNewBest,
    rank,
    runAt: at,
    highscore: getHighscore('simon', data),
  };
  state.game = null;
  armUiClickShield();
  navigate('ergebnis', { result: state.result });
}

function renderSimonEndless() {
  const g = state.game;
  const cells = Array.from({ length: 9 }, (_, i) => {
    return `<button type="button" class="cell" data-simon-cell="${i}" aria-label="Feld ${i + 1}"><span class="x-mark" aria-hidden="true">✕</span></button>`;
  }).join('');
  return `
    <div class="screen game-screen simon-screen simon-endlos-screen" data-screen="simon-endlos">
      <div class="endlos-head">
        <div class="endlos-head__left">
          <button type="button" class="btn-close" id="close-game" aria-label="Beenden">×</button>
          <span class="endlos-highscore" id="endlos-highscore">Highscore: ${g.displayHighscore}</span>
        </div>
        <div class="endlos-hearts" id="endlos-hearts" aria-label="Leben">${renderEndlosHearts(g.heartsLost)}</div>
      </div>
      <p class="endlos-score" id="endlos-score">${g.completedScore}</p>
      <div class="simon-stage">
        <div class="board-frame" id="simon-frame">
          <div class="cell-grid" id="simon-grid">${cells}</div>
        </div>
      </div>
    </div>`;
}

function bindSimonEndless() {
  const g = state.game;
  if (!g || g.type !== 'simon-endlos') return;
  if (!g._runStarted) {
    g._runStarted = true;
    simonBeginPlayback(g);
  }
}

function renderSimon() {
  const g = state.game;
  const stufe = stufeForLevel(g.level);
  const cells = Array.from({ length: 9 }, (_, i) => {
    return `<button type="button" class="cell" data-simon-cell="${i}" aria-label="Feld ${i + 1}"><span class="x-mark" aria-hidden="true">✕</span></button>`;
  }).join('');
  return `
    <div class="screen game-screen simon-screen" data-screen="simon">
      <div class="game-top">
        <button type="button" class="btn-close" id="close-game" aria-label="Schließen">×</button>
        <div class="game-top-center">
          <div class="game-name">Simon Says</div>
          <div class="game-badges">
            <span class="badge badge-level">LEVEL ${g.level}</span>
            <span class="badge badge-stufe ${stufe}">${STUFEN[stufe].label.toUpperCase()}</span>
          </div>
        </div>
      </div>
      <div class="game-progress-row">
        <div id="simon-length-bar">${renderKetteLengthBar(g.achievedLengths, SIMON_START_LENGTH, g.cfg.goalLength)}</div>
        <div class="game-stats game-stats--kette">
          <div id="simon-counter">${statLineSlash(g.currentLength, g.cfg.goalLength)}</div>
          <div class="kette-attempts" id="simon-attempts">${ketteAttemptMarkers(g.attemptsUsed, SIMON_ATTEMPTS_TOTAL)}</div>
        </div>
      </div>
      <div class="simon-stage">
        <div class="board-frame" id="simon-frame">
          <div class="cell-grid" id="simon-grid">${cells}</div>
        </div>
      </div>
    </div>`;
}

function bindSimon() {
  if (state.startSignalActive) {
    scheduleStartSignal(() => {
      render();
      bindSimonAfterSignal();
    });
    return;
  }
  bindSimonAfterSignal();
}

function bindSimonAfterSignal() {
  const g = state.game;
  if (!g || g.type !== 'simon') return;
  if (!g._levelStarted) {
    g._levelStarted = true;
    simonBeginPlayback(g);
  }
}

function renderResultLevelBar(r) {
  const next = Math.min(r.level + 1, 9);
  const fromPct = ((r.level - 1) / 8) * 100;
  const toPct = ((next - 1) / 8) * 100;
  const failPct = fromPct + (toPct - fromPct) * 0.25;
  return `
    <div class="result-level-journey ${r.passed ? 'is-pass' : 'is-fail'}">
      <div class="result-level-bar">
        <div class="result-level-bar__fill" style="--from:${fromPct}%;--to:${r.passed ? toPct : failPct}%"></div>
      </div>
    </div>`;
}

/* ——— Ergebnis ——— */
function renderErgebnis() {
  const r = state.result;

  if (r.endlos) {
    const name = GAMES[r.gameId]?.name ?? r.gameId;
    const runs = topRuns(r.gameId, state.highscores);
    return renderEndlessResultScreen(r, runs, name);
  }

  const next = r.level + 1;
  const levelBar = renderResultLevelBar(r);

  if (r.gameId === 'signal' || r.gameId === 'signalwahl') {
    const onlyHits = r.falsch === 0 ? 'nur Treffer' : '';
    const detail = r.hits > 0 || r.falsch > 0 ? `${r.hits}x Treffer · ${r.falsch}x falsch` : '';

    return `
      <div class="screen result-screen" data-screen="ergebnis">
        <p class="result-label">ERGEBNIS</p>
        <p class="result-big">${r.avgMs} ms</p>
        <p class="result-sub">im Schnitt${onlyHits ? `, ${onlyHits}` : ''}</p>
        <p class="result-detail">${detail}</p>
        <div class="progress-card progress-card--glass ${r.passed ? 'progress-card--pass' : ''}">
          <p class="progress-card__status ${r.passed ? 'success' : 'fail'}">${r.passed ? 'GESCHAFFT' : 'WEG ZUM NÄCHSTEN LEVEL'}</p>
          <p class="progress-card__levels">
            Level ${r.level} <span class="dim">→</span>
            <span class="${r.passed && next <= 9 ? 'bright' : 'dim'}">Level ${next <= 9 ? next : 9}</span>
          </p>
          ${levelBar}
          <p class="progress-card__hint">${r.passed ? (next <= 9 ? 'Level ' + next + ' ist freigeschaltet' : 'Alle Level geschafft') : 'Mindestscore nicht erreicht'}</p>
        </div>
        ${
          r.passed && next <= 9
            ? `<button type="button" class="btn-primary" id="btn-next">Level ${next} starten</button>`
            : `<button type="button" class="btn-primary" id="btn-retry">Nochmal</button>`
        }
        <button type="button" class="btn-link" id="btn-auswahl">Zur Auswahl</button>
      </div>`;
  }

  if (r.gameId === 'rechenketten') {
    return `
      <div class="screen result-screen" data-screen="ergebnis">
        <p class="result-label">ERGEBNIS</p>
        <p class="result-big">${r.longest} / ${r.goal}</p>
        <p class="result-sub">Längste Kette · Ziel</p>
        <p class="result-detail">${r.correctCount}x richtig</p>
        <div class="progress-card progress-card--glass ${r.passed ? 'progress-card--pass' : 'progress-card--fail'}">
          <p class="progress-card__status ${r.passed ? 'success' : 'fail'}">${r.passed ? 'GESCHAFFT' : 'NICHT GESCHAFFT'}</p>
          <p class="progress-card__levels">
            Level ${r.level} <span class="dim">→</span> <span class="${r.passed ? 'bright' : 'dim'}">Level ${next <= 9 ? next : 9}</span>
          </p>
          ${levelBar}
          <p class="progress-card__hint">${
            r.passed
              ? next <= 9
                ? 'Level ' + next + ' ist freigeschaltet'
                : 'Alle Level geschafft'
              : 'Ziellänge nicht erreicht'
          }</p>
        </div>
        ${
          r.passed && next <= 9
            ? `<button type="button" class="btn-primary" id="btn-next">Level ${next} starten</button>`
            : `<button type="button" class="btn-primary" id="btn-retry">Nochmal</button>`
        }
        <button type="button" class="btn-link" id="btn-auswahl">Zur Auswahl</button>
      </div>`;
  }

  if (r.gameId === 'simon') {
    return `
      <div class="screen result-screen" data-screen="ergebnis">
        <p class="result-label">ERGEBNIS</p>
        <p class="result-big">${r.longest} / ${r.goal}</p>
        <p class="result-sub">Längste Folge · Ziel</p>
        <p class="result-detail">${r.sequencesCompleted}/${r.sequencesNeeded} Folgen</p>
        <div class="progress-card progress-card--glass ${r.passed ? 'progress-card--pass' : 'progress-card--fail'}">
          <p class="progress-card__status ${r.passed ? 'success' : 'fail'}">${r.passed ? 'GESCHAFFT' : 'NICHT GESCHAFFT'}</p>
          <p class="progress-card__levels">
            Level ${r.level} <span class="dim">→</span> <span class="${r.passed ? 'bright' : 'dim'}">Level ${next <= 9 ? next : 9}</span>
          </p>
          ${levelBar}
          <p class="progress-card__hint">${
            r.passed
              ? next <= 9
                ? 'Level ' + next + ' ist freigeschaltet'
                : 'Alle Level geschafft'
              : 'Ziellänge nicht erreicht'
          }</p>
        </div>
        ${
          r.passed && next <= 9
            ? `<button type="button" class="btn-primary" id="btn-next">Level ${next} starten</button>`
            : `<button type="button" class="btn-primary" id="btn-retry">Nochmal</button>`
        }
        <button type="button" class="btn-link" id="btn-auswahl">Zur Auswahl</button>
      </div>`;
  }

  if (r.gameId === 'geoguess') {
    const over = r.totalKm > r.limitKm;
    const detailParts = [`${r.places} Orte`];
    if (r.jokersUsed > 0) detailParts.push(r.jokersUsed === 1 ? '1 Joker' : `${r.jokersUsed} Joker`);
    if (r.timeouts > 0) detailParts.push(r.timeouts === 1 ? '1x Zeit abgelaufen' : `${r.timeouts}x Zeit abgelaufen`);
    return `
      <div class="screen result-screen result-screen--geo" data-screen="ergebnis">
        <p class="result-label">ERGEBNIS · ${GAMES.geoguess.name.toUpperCase()}</p>
        <p class="result-big">${formatKmNumber(r.totalKm)} km</p>
        <p class="result-sub">Gesamt · Limit ${formatKmNumber(r.limitKm)} km</p>
        <p class="result-detail">${detailParts.join(' · ')}</p>
        <div class="progress-card progress-card--glass ${r.passed ? 'progress-card--pass' : 'progress-card--fail'}">
          <p class="progress-card__status ${r.passed ? 'success' : 'fail'}">${r.passed ? 'GESCHAFFT' : 'NICHT GESCHAFFT'}</p>
          <p class="progress-card__levels">
            Level ${r.level} <span class="dim">→</span> <span class="${r.passed && next <= 9 ? 'bright' : 'dim'}">Level ${next <= 9 ? next : 9}</span>
          </p>
          ${levelBar}
          <p class="progress-card__hint">${
            r.passed
              ? next <= 9
                ? 'Level ' + next + ' ist freigeschaltet'
                : 'Alle Level geschafft'
              : over
                ? `${formatKmNumber(r.totalKm - r.limitKm)} km über dem Limit`
                : 'Limit nicht erreicht'
          }</p>
        </div>
        ${
          r.passed && next <= 9
            ? `<button type="button" class="btn-primary" id="btn-next">Nächstes Level</button>
        <button type="button" class="btn-secondary btn-secondary--geo" id="btn-retry">Nochmal</button>`
            : `<button type="button" class="btn-primary" id="btn-retry">Nochmal</button>`
        }
        <button type="button" class="btn-link" id="btn-auswahl">Zurück</button>
      </div>`;
  }

  if (r.gameId === 'grundrechnen') {
    const zeitSumCls = 'signal-pill signal-pill--zeit-ok';
    const zeitAvgCls = r.timedOut
      ? 'signal-pill signal-pill--zeit-neutral'
      : 'signal-pill signal-pill--zeit-ok';
    const used = r.timeUsedSec ?? 0;
    const limit = r.timeLimitSec ?? 0;
    const avg = formatSecDe(r.avgSecPerTask ?? 0);
    return `
      <div class="screen result-screen" data-screen="ergebnis">
        <p class="result-label">ERGEBNIS</p>
        <p class="result-big">${r.correct}</p>
        <p class="result-sub">richtig</p>
        <p class="result-detail">${r.correct}x richtig · ${r.wrong}x falsch</p>
        <div class="signal-pills result-zeit-pills">
          <span class="${zeitSumCls}">${ZEIT_PILL_CLOCK_SVG}<span class="num">${used}</span> s von <span class="num">${limit}</span> s</span>
          <span class="${zeitAvgCls}">${ZEIT_PILL_CLOCK_SVG}Ø <span class="num">${avg}</span> s pro Aufgabe</span>
        </div>
        <div class="progress-card progress-card--glass ${r.passed ? 'progress-card--pass' : 'progress-card--fail'}">
          <p class="progress-card__status ${r.passed ? 'success' : 'fail'}">${r.passed ? 'GESCHAFFT' : 'NICHT GESCHAFFT'}</p>
          <p class="progress-card__levels">
            Level ${r.level} <span class="dim">→</span> <span class="${r.passed ? 'bright' : 'dim'}">Level ${next <= 9 ? next : 9}</span>
          </p>
          ${levelBar}
          <p class="progress-card__hint">${r.passed ? 'Mindestscore erreicht' : 'Mindestscore nicht erreicht'}</p>
        </div>
        ${
          r.passed && next <= 9
            ? `<button type="button" class="btn-primary" id="btn-next">Level ${next} starten</button>`
            : `<button type="button" class="btn-primary" id="btn-retry">Nochmal</button>`
        }
        <button type="button" class="btn-link" id="btn-auswahl">Zur Auswahl</button>
      </div>`;
  }

  return `
    <div class="screen result-screen" data-screen="ergebnis">
      <p class="result-label">ERGEBNIS</p>
      <p class="result-big">${r.correct}</p>
      <p class="result-sub">richtig</p>
      <p class="result-detail">${r.correct}x richtig · ${r.wrong}x falsch</p>
      <div class="progress-card progress-card--glass ${r.passed ? 'progress-card--pass' : 'progress-card--fail'}">
        <p class="progress-card__status ${r.passed ? 'success' : 'fail'}">${r.passed ? 'GESCHAFFT' : 'NICHT GESCHAFFT'}</p>
        <p class="progress-card__levels">
          Level ${r.level} <span class="dim">→</span> <span class="${r.passed ? 'bright' : 'dim'}">Level ${next <= 9 ? next : 9}</span>
        </p>
        ${levelBar}
        <p class="progress-card__hint">${r.passed ? 'Mindestscore erreicht' : 'Mindestscore nicht erreicht'}</p>
      </div>
      ${
        r.passed && next <= 9
          ? `<button type="button" class="btn-primary" id="btn-next">Level ${next} starten</button>`
          : `<button type="button" class="btn-primary" id="btn-retry">Nochmal</button>`
      }
      <button type="button" class="btn-link" id="btn-auswahl">Zur Auswahl</button>
    </div>`;
}

function bindErgebnis(root) {
  const r = state.result;
  if (r.endlos) {
    root.querySelector('#btn-retry')?.addEventListener('click', (e) => {
      if (uiClickShielded()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      armUiClickShield();
      if (r.gameId === 'simon') startSimonEndless();
      else if (r.gameId === 'rechenketten') startRechenkettenEndless();
    });
    root.querySelector('#btn-auswahl')?.addEventListener('click', (e) => {
      if (uiClickShielded()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      armUiClickShield();
      navigate('rangliste');
    });
    return;
  }
  root.querySelector('#btn-next')?.addEventListener('click', () => {
    startGame(r.gameId, r.level + 1);
  });
  root.querySelector('#btn-retry')?.addEventListener('click', () => {
    startGame(r.gameId, r.level);
  });
  root.querySelector('#btn-auswahl')?.addEventListener('click', () => {
    navigate('auswahl');
  });
}

function render() {
  let html = '';
  switch (state.route) {
    case 'spielmodus':
      html = renderSpielmodus();
      break;
    case 'auswahl':
      html = renderAuswahl();
      break;
    case 'rangliste':
      html = renderRangliste();
      break;
    case 'signal':
      html = renderSignal();
      break;
    case 'signalwahl':
      html = renderSignalwahl();
      break;
    case 'grundrechnen':
      html = renderGrundrechnen();
      break;
    case 'rechenketten':
      html = renderRechenketten();
      break;
    case 'trinkgeld':
      html = renderTrinkgeld();
      break;
    case 'simon':
      html = renderSimon();
      break;
    case 'simon-endlos':
      html = renderSimonEndless();
      break;
    case 'rechenketten-endlos':
      html = renderRechenkettenEndless();
      break;
    case 'geo-guess':
      html = geoScreen.renderHtml();
      break;
    case 'ergebnis':
      html = renderErgebnis();
      break;
    case 'duell-setup': {
      const slideIn = !!state.duellSetupSlideIn;
      if (slideIn) state.duellSetupSlideIn = false;
      const skipAnim = !!state.duellSetupHasOpened;
      state.duellSetupHasOpened = true;
      html = renderDuellSetup(state.duellSetup || loadDuellSetup(), slideIn, skipAnim);
      break;
    }
    case 'duell-spiel':
      html = state.duellMatch ? renderDuellPlay(state.duellMatch) : renderDuellSetup(loadDuellSetup());
      break;
    case 'duell-ergebnis':
      html = state.duellMatch ? renderDuellResult(state.duellMatch) : renderDuellSetup(loadDuellSetup());
      break;
    case 'remote-duell':
      html = renderRemoteDuellHub(state.remoteNewBusy, remoteHubRenderOpts());
      if (state.remoteJoinSheet?.phase === 'code') {
        html += renderRemoteCodeEntrySheet(state.remoteJoinSheet);
      } else if (state.remoteJoinSheet?.phase === 'accept') {
        const duel = state.remoteJoinSheet.duel || {};
        html += renderRemoteAcceptSheet({
          creatorName: state.remoteJoinSheet.creatorName,
          playerName: state.remoteJoinSheet.acceptName,
          hasStoredName: Boolean(loadRemotePlayer()),
          nameError: state.remoteJoinSheet.nameError,
          busy: state.remoteJoinSheet.busy,
          game: duel.game,
          stufe: duel.stufe,
        });
      }
      if (state.remoteGameSheet && remoteGameSheetView()) {
        html += renderRemoteGameSheet(remoteGameSheetView());
      }
      break;
    case 'remote-duell-spiel':
      html = state.remoteDuel?.run
        ? renderRemoteDuellPlay(state.remoteDuel.run)
        : `<div class="screen remote-duell-play-screen" data-screen="remote-duell-spiel"></div>`;
      break;
    case 'remote-duell-ergebnis':
      html = state.remoteResultView
        ? renderRemoteDuellResult(state.remoteResultView, {
            revancheBlocked: hasRemotePendingSubmit(),
            revancheBusy: remoteChallengeBusyRef.value,
          })
        : renderRemoteDuellHub(state.remoteNewBusy, remoteHubRenderOpts());
      if (state.remoteGameSheet && remoteGameSheetView()) {
        html += renderRemoteGameSheet(remoteGameSheetView());
      }
      break;
    case 'live-duell': {
      const liveHubOpts = liveHubRenderOpts();
      if (state.liveEntryMode === 'group') {
        html = groupHub.lobbyHtml(liveHubOpts);
      } else {
        html = renderLiveDuellLobby({
          ...liveHub.lobbyViewModel(),
          ...liveHubOpts,
          entrySegment: renderLiveEntrySegment('duel', { locked: liveEntrySegmentLocked() }),
        });
      }
      break;
    }
    case 'group-live-spiel':
      html = groupRun.renderPlay();
      break;
    case 'group-live-ergebnis':
      html = groupRun.renderErgebnis();
      break;
    case 'live-duell-versus':
      html = renderLiveDuellVersus(state.liveDuel?.stateJson, loadRemotePlayer() || 'Spieler');
      break;
    case 'live-duell-spiel':
      html = liveRun.renderPlay();
      break;
    case 'live-duell-geo':
      html = geoDuel.renderHtml();
      break;
    case 'live-duell-ergebnis':
      html = liveRun.renderErgebnis();
      break;
    case 'tageschallenge-start':
      html = tageschallengeHub.renderStart();
      break;
    case 'tageschallenge-play':
      html = tageschallengeRun.renderPlay();
      break;
    case 'tageschallenge-end':
      html = tageschallengeHub.renderEnd();
      break;
    case 'mix-start':
      html = mixHub.renderStart();
      break;
    case 'mix-play':
      html = mixRun.renderPlay();
      break;
    case 'mix-end':
      html = mixHub.renderEnd();
      break;
    case 'remote-duell-einladen':
      html = state.remoteDuel
        ? renderRemoteDuellInvite({
            code: state.remoteDuel.code,
            playerName: loadRemotePlayer() || 'Du',
            roundMs: state.remoteDuel.roundMs,
            stufe: state.remoteDuel.stufe,
            game: state.remoteDuel.game,
            submitPending: state.remoteDuel.submitPending,
            submitInFlight: state.remoteDuel.submitInFlight,
            submitOk: state.remoteDuel.submitOk,
            discardArmed: state.remoteDuel.discardArmed,
            opponents: state.remoteOpponents,
            challengeAsk: state.remoteChallengeAsk,
            blockOpponentActions: hasRemotePendingSubmit(),
            inviteRpcError: state.remoteInviteRpcError || '',
          })
        : renderRemoteDuellHub(state.remoteNewBusy, remoteHubRenderOpts());
      break;
    default:
      html = renderSpielmodus();
  }
  if (state.modal) html += renderLevelModal(state.modal);
  if (
    state.startSignalActive &&
    (state.route === 'signal' ||
      state.route === 'signalwahl' ||
      state.route === 'grundrechnen' ||
      state.route === 'rechenketten' ||
      state.route === 'trinkgeld' ||
      state.route === 'simon')
  ) {
    html += renderStartSignalOverlay();
  }
  if (state.route === 'remote-duell-spiel' && state.remoteDuel?.run?.phase === 'go') {
    html += renderStartSignalOverlay();
  }
  const showLiveBanner =
    state.liveIncomingInvite &&
    !(
      state.liveDuel?.duelId &&
      state.liveIncomingInvite.duelId === state.liveDuel.duelId
    );
  if (showLiveBanner) {
    html = renderLiveInviteBanner(state.liveIncomingInvite) + html;
  }
  app.innerHTML = html;

  const screen = app.querySelector('.screen');
  const rerender = lastRenderedRoute === state.route;
  lastRenderedRoute = state.route;
  if (!screen) return;
  if (rerender && LIVE_STILL_ROUTES.has(state.route)) screen.classList.add('screen--still');
  switch (state.route) {
    case 'spielmodus':
      break;
    case 'auswahl':
      bindAuswahl(app);
      break;
    case 'rangliste':
      bindRangliste(app);
      break;
    case 'signal':
      bindSignal();
      break;
    case 'signalwahl':
      bindSignalwahl();
      break;
    case 'grundrechnen':
      bindGrundrechnen();
      break;
    case 'rechenketten':
      bindRechenketten();
      break;
    case 'trinkgeld':
      bindTrinkgeld();
      break;
    case 'simon':
      bindSimon();
      break;
    case 'simon-endlos':
      bindSimonEndless();
      break;
    case 'rechenketten-endlos':
      bindRechenkettenEndless();
      break;
    case 'geo-guess':
      geoScreen.bind(app);
      break;
    case 'ergebnis':
      bindErgebnis(app);
      break;
    case 'duell-setup':
      bindDuellSetup(app);
      break;
    case 'duell-spiel':
      bindDuellSpiel(app);
      break;
    case 'duell-ergebnis':
      bindDuellErgebnis(app);
      break;
    case 'remote-duell':
      bindRemoteDuell(app);
      break;
    case 'remote-duell-spiel':
      bindRemoteDuellSpiel(app);
      break;
    case 'remote-duell-einladen':
      bindRemoteDuellInvite(app);
      break;
    case 'remote-duell-ergebnis':
      bindRemoteDuellErgebnis(app);
      break;
    case 'live-duell':
      if (state.liveEntryMode === 'group') groupHub.bindGroupLobby(app);
      else {
        liveHub.bindLobby(app);
        groupHub.bindLiveEntrySegment(app, { locked: liveEntrySegmentLocked() });
      }
      break;
    case 'group-live-spiel':
      groupRun.bind(app);
      break;
    case 'group-live-ergebnis':
      groupRun.bindErgebnis(app);
      break;
    case 'live-duell-spiel':
      liveRun.bind(app);
      break;
    case 'live-duell-geo':
      geoDuel.bind(app);
      break;
    case 'live-duell-ergebnis':
      liveRun.bindErgebnis(app);
      break;
    case 'tageschallenge-start':
      tageschallengeHub.bindStart(app);
      break;
    case 'tageschallenge-play':
      tageschallengeRun.bind(app);
      break;
    case 'tageschallenge-end':
      tageschallengeHub.bindEnd(app);
      break;
    case 'mix-start':
      mixHub.bindStart(app);
      break;
    case 'mix-play':
      mixRun.bind(app);
      break;
    case 'mix-end':
      mixHub.bindEnd(app);
      break;
  }
  if (showLiveBanner) liveHub.bindInviteBanner(app);
  if (state.modal) bindLevelModal(app, state.modal);
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    const base = import.meta.env.BASE_URL || '/';
    navigator.serviceWorker.register(`${base}sw.js`).catch(() => {});
  }
}

function initDelegatedBindings() {
  if (state._delegated) return;
  state._delegated = true;

  app.addEventListener(
    'pointerup',
    (e) => {
      if (
        (state.route === 'remote-duell-spiel' ||
          state.route === 'live-duell-spiel' ||
          state.route === 'group-live-spiel') &&
        e.target.closest('#close-game')
      ) {
        e.preventDefault();
      }
    },
    true
  );

  app.addEventListener(
    'click',
    (e) => {
      if (uiClickShielded() && e.target.closest('.nav-back, #crumb-spielmodus')) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (state.route === 'group-live-spiel') {
        if (e.target.closest('#close-game')) {
          e.preventDefault();
          groupRun.openLeaveSheet();
          return;
        }
        if (e.target.closest('#group-spiel-continue')) {
          e.preventDefault();
          groupRun.closeLeaveSheet();
          return;
        }
        if (e.target.closest('#group-spiel-leave')) {
          e.preventDefault();
          void groupRun.confirmLeave();
          return;
        }
        if (e.target.closest('#group-spiel-leave-scrim')) {
          e.preventDefault();
          groupRun.closeLeaveSheetFromScrim();
          return;
        }
      }
      if (state.route === 'live-duell-spiel') {
        if (e.target.closest('#close-game')) {
          e.preventDefault();
          liveRun.openLeaveSheet();
          return;
        }
        if (e.target.closest('#live-spiel-continue')) {
          e.preventDefault();
          liveRun.closeLeaveSheet();
          return;
        }
        if (e.target.closest('#live-spiel-forfeit')) {
          e.preventDefault();
          void liveRun.confirmForfeit();
          return;
        }
        if (e.target.closest('#live-spiel-leave-scrim')) {
          e.preventDefault();
          liveRun.closeLeaveSheetFromScrim();
          return;
        }
      }
      if (!remoteBackShielded()) return;
      if (state.route === 'remote-duell' && e.target.closest('#remote-duell-back')) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (state.route === 'live-duell' && e.target.closest('#live-duell-back')) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );

  app.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target.closest('[data-swipe-dismiss-sheet], .live-leave-sheet, .live-leave-scrim')) {
        e.stopPropagation();
        return;
      }
      if (e.target.closest('#close-game')) {
        if (state.route === 'live-duell-spiel' || state.route === 'group-live-spiel') {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        if (state.route === 'remote-duell-spiel' && state.remoteDuel?.run) {
          const run = state.remoteDuel.run;
          if (run.phase === 'go' || run.phase === 'finished') return;
          const cancelOnly = run.abortSubmits;
          if (!run.exitArmed) {
            run.exitArmed = true;
            showAppToast(
              cancelOnly ? 'Lauf abbrechen? Du kannst später neu starten' : 'Nochmal tippen zum Beenden',
              cancelOnly ? 'top' : 'run'
            );
            render();
            return;
          }
          run.exitArmed = false;
          const duel = state.remoteDuel;
          if (cancelOnly) {
            dismissRemoteRun(run);
            duel.run = null;
            armRemoteBackShield();
            navigate('remote-duell');
            void remoteHub.refreshHubLists();
          } else {
            abortRemoteRun(run, remoteOnUpdate, remoteRunFinished);
          }
          return;
        }
        if (state.route === 'signal') cleanupSignal();
        if (state.route === 'signalwahl') cleanupSignalwahl();
        if (state.route === 'rechenketten' || state.route === 'rechenketten-endlos') cleanupRechenketten();
        if (state.route === 'trinkgeld') cleanupTrinkgeld();
        if (state.route === 'grundrechnen') cleanupGrundrechnen();
        if (state.route === 'simon' || state.route === 'simon-endlos') cleanupSimon();
        state.game = null;
        state.startSignalActive = false;
        if (state.route === 'simon-endlos' || state.route === 'rechenketten-endlos') {
          armUiClickShield();
          navigate('rangliste');
        } else {
          navigate('auswahl');
        }
        return;
      }

      if (state.route === 'signal' && state.game?.type === 'signal') {
        state.game.fingerDown = true;
        onSignalPointerDown(e);
        return;
      }

      if (state.route === 'signalwahl') {
        const field = e.target.closest('[data-sw-side]');
        if (!field) return;
        e.preventDefault();
        onSignalwahlFieldPointerDown(field.dataset.swSide, e);
        return;
      }

      if (state.route === 'grundrechnen') {
        const btn = e.target.closest('#numpad button');
        if (!btn) return;
        e.preventDefault();
        handleNumpadPointer(btn);
      }

      if (state.route === 'rechenketten' || state.route === 'rechenketten-endlos') {
        const btn = e.target.closest('#numpad button');
        if (!btn) return;
        e.preventDefault();
        handleKetteNumpad(btn);
      }

      if (state.route === 'trinkgeld') {
        const btn = e.target.closest('[data-pay-euro]');
        if (!btn) return;
        e.preventDefault();
        handleTrinkgeldChoice(Number(btn.dataset.payEuro));
      }

      if (state.route === 'simon') {
        const cell = e.target.closest('[data-simon-cell]');
        if (!cell) return;
        e.preventDefault();
        onSimonCellTap(Number(cell.dataset.simonCell));
        return;
      }

      if (state.route === 'simon-endlos') {
        const cell = e.target.closest('[data-simon-cell]');
        if (!cell) return;
        e.preventDefault();
        onSimonEndlessCellTap(Number(cell.dataset.simonCell));
        return;
      }

      if (state.route === 'duell-spiel' && state.duellMatch) {
        const half = e.target.closest('[data-duell-half]');
        if (!half || e.target.closest('#duell-exit')) return;
        e.preventDefault();
        const side = Number(half.dataset.duellHalf);
        onDuellPointerDown(state.duellMatch, side, e, duellOnUpdate, duellOnFinished);
        return;
      }

      if (state.route === 'remote-duell-spiel' && state.remoteDuel?.run) {
        if (e.target.closest('#close-game')) return;
        e.preventDefault();
        onRemoteDuellPointerDown(state.remoteDuel.run, 1, remoteOnUpdate, remoteRunFinished);
        return;
      }

      if (state.route === 'group-live-spiel') {
        if (e.target.closest('#close-game, .live-leave-sheet, .live-leave-scrim, button')) return;
        e.preventDefault();
        groupRun.onPointerDown();
        return;
      }

      if (state.route === 'live-duell-spiel') {
        if (e.target.closest('#close-game, .live-leave-sheet, .live-leave-scrim, button')) return;
        e.preventDefault();
        liveRun.onPointerDown();
        return;
      }

      if (state.route === 'spielmodus') {
        const accountBtn = e.target.closest('#account-fab');
        if (accountBtn) {
          void accountFlow.openSheet();
          return;
        }
        const tageschallenge = e.target.closest('#card-tageschallenge');
        if (tageschallenge) {
          ripple(tageschallenge, e);
          setTimeout(() => tageschallengeHub.openTageschallenge(), 80);
          return;
        }
        const allgemein = e.target.closest('#card-allgemein');
        if (allgemein) {
          ripple(allgemein, e);
          setTimeout(() => navigate('auswahl'), 80);
          return;
        }
        const rangliste = e.target.closest('#card-rangliste');
        if (rangliste) {
          ripple(rangliste, e);
          setTimeout(() => navigate('rangliste'), 80);
          return;
        }
        const local = e.target.closest('#duell-local');
        if (local) {
          ripple(local, e);
          state.duellSetup = loadDuellSetup();
          setTimeout(() => navigate('duell-setup'), 80);
          return;
        }
        const online = e.target.closest('#duell-online');
        if (online && !online.disabled) {
          ripple(online, e);
          setTimeout(() => startOnlineDuell(), 80);
          return;
        }
        const live = e.target.closest('#duell-live');
        if (live && !live.disabled) {
          ripple(live, e);
          setTimeout(() => void startLiveDuell(), 80);
        }
      }
    },
    { passive: false }
  );

  const clearFinger = () => {
    if (state.game?.type === 'signal') state.game.fingerDown = false;
  };
  app.addEventListener('pointerup', clearFinger);
  app.addEventListener('pointercancel', clearFinger);
}

window.__skillcheck = {
  state,
  navigate,
  render,
  showAppToast,
  startGame,
  beginSignalWindow,
  finishSignal,
  onSignalPointerDown,
  beginSignalwahlWindow,
  finishSignalwahl,
  onSignalwahlFieldPointerDown,
  startSignalwahlSignal,
  queueSignalwahlPause,
  signalAvgScored,
  signalwahlAvgScored,
  handleSignalwahlSlow,
  beginRechenkettenLevel,
  finishRechenketten,
  checkKetteAnswer,
  beginTrinkgeldLevel,
  finishTrinkgeld,
  handleTrinkgeldChoice,
  beginGrundrechnenLevel,
  startGrundrechnenLevelTimer,
  finishGrundrechnen,
  nextGrundrechnenTask,
  checkGrundrechnenAnswer,
  cleanupGrundrechnen,
  freezeGrundrechnenTimer,
  ceilUsedSecFromMs,
  formatSecDe,
  createSimonGame,
  finishSimon,
  onSimonCellTap,
  simonBeginPlayback,
  cleanupSimon,
  buildSimonSequence,
  loadHighscores,
  getHighscore,
  recordEndlessRun,
  startSimonEndless,
  createSimonEndlessGame,
  finishSimonEndless,
  onSimonEndlessCellTap,
  startRechenkettenEndless,
  createRechenkettenEndlessGame,
  finishRechenkettenEndless,
  endlessChainConfig,
  loadDuellSetup,
  createDuellMatch,
  adjudicateRound,
  mulberry32,
  waitMsFromRng,
  winsNeeded,
  onDuellPointerDown,
  DUELL_TIE_THRESHOLD_MS,
  startOnlineDuell,
  openNameSheet,
  openAccountSheet: () => accountFlow.openSheet(),
  createRemoteDuellRun,
  onRemoteDuellPointerDown,
  beginRemoteDuellGo,
  abortRemoteRun,
  seedToRngSeed,
  parseSeed,
  classifyTapMs,
  validateRoundMsArray,
  waitsForDuelSeed,
  waitSequence,
  buildInviteShareText,
  copyInviteShareText,
  shareInviteCode,
  skillcheckAppUrl,
  REMOTE_DUEL_ROUNDS,
  submitRemoteResult,
  startNewRemoteDuell,
  finishRemoteRunAndSubmit,
  remoteRunFinished,
  tryFlushPendingSubmit,
  loadRemoteDuelPending,
  ensureRemoteDuelSession,
  discardPendingRemoteDuel,
  normalizeRemoteCodeInput,
  classifyJoinByCodeError,
  tryJoinByCodeInput: (code) => remoteHub.tryJoin(code),
  refreshRemoteOpponents: () => remoteHub.refreshOpponents(),
  rememberDuelSeed,
  loadDuelSeedMeta,
  challengeRemoteOpponent: (id, name) => remoteHub.challenge(id, name),
  adjudicateRemoteRound,
  summarizeRemoteDuel,
  remoteMsBest,
  _resetRemoteJoinBusy: () => remoteHub.resetJoinBusy(),
  openRemoteCodeSheet: () => remoteHub.openCodeSheet(),
  hasRemotePendingSubmit,
  rpcListRows,
  remoteHub,
  geoScreen,
  tageschallengeHub,
  tageschallengeRun,
  mixHub,
  mixRun,
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (state.route === 'spielmodus') {
    void refreshRemoteMenuBadge();
  } else if (state.route === 'live-duell') {
    void liveHub.refreshOpponents();
  } else if (state.route === 'remote-duell') {
    void remoteHub.refreshHubLists();
  }
  const g = state.game;
  if (!g || (g.type !== 'simon' && g.type !== 'simon-endlos')) return;
  if (g.phase === 'playback') {
    g._playbackGen = (g._playbackGen ?? 0) + 1;
    cleanupSimonTimeoutsOnly(g);
    g.phase = 'idle';
    g.inputIndex = 0;
    simonClearCells();
    simonSetFrame('dark');
    simonBeginPlayback(g);
  }
});

initDelegatedBindings();
render();
  if (state.route === 'spielmodus') void refreshRemoteMenuBadge();
  void accountFlow.refreshAccountAuth();
  void ensureLiveBootServices();
  if (!new URLSearchParams(location.search).has('screenshot')) registerSW();