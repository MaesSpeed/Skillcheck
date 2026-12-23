import { formatLiveMmr } from '../lib/liveDuellDisplay.js';
import { initialsFromName, isPlausibleEmail, mapOtpError, OTP_RESEND_COOLDOWN_SEC } from '../lib/accountAuth.js';
import {
  accountButtonHtml,
  spielmodusAccountButtonHtml as spielmodusAccountFabHtml,
  mountAccountSheet,
  updateAccountSheet,
  updateAccountResendButton,
  unmountAccountSheet,
} from './accountSheet.js';

const DEFAULT_PLAYER = 'Spieler';

export function createAccountFlow(ctx) {
  const {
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
  } = ctx;

  /** @type {HTMLElement | null} */
  let sheetRoot = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let resendTicker = null;
  let verifyInFlight = false;

  function defaultSheetState() {
    return {
      open: false,
      phase: 'guest',
      authMode: 'upgrade',
      emailInput: '',
      otpEmail: '',
      verifyType: 'email_change',
      busy: false,
      error: '',
      infoHint: null,
      resendSec: 0,
      otpCells: ['', '', '', '', '', ''],
      successTitle: '',
      successSub: '',
      renaming: false,
      renameValue: '',
      hadFallback: false,
    };
  }

  if (!state.accountSheet) state.accountSheet = defaultSheetState();
  if (!state.accountAuth) {
    state.accountAuth = { connected: false, email: null, isAnonymous: true, userId: null };
  }

  function stopResendTicker() {
    if (resendTicker) clearInterval(resendTicker);
    resendTicker = null;
  }

  function patchResendCooldownUi() {
    if (!sheetRoot || state.accountSheet.phase !== 'otp') return;
    updateAccountResendButton(sheetRoot, state.accountSheet.resendSec, state.accountSheet.busy);
  }

  function startResendCooldown(sec = OTP_RESEND_COOLDOWN_SEC) {
    state.accountSheet.resendSec = sec;
    stopResendTicker();
    patchResendCooldownUi();
    resendTicker = setInterval(() => {
      const next = Math.max(0, (state.accountSheet.resendSec || 0) - 1);
      state.accountSheet.resendSec = next;
      patchResendCooldownUi();
      if (next <= 0) stopResendTicker();
    }, 1000);
  }

  function playerName() {
    return loadRemotePlayer() || DEFAULT_PLAYER;
  }

  function mmrLabel() {
    return formatLiveMmr(state.accountSheet.mmr ?? state.accountProfileMmr);
  }

  async function refreshAccountAuth() {
    try {
      if (!supabase.hasStoredSession()) await supabase.ensureSession();
      const auth = await supabase.getAuthState();
      const prevId = state.accountAuth.userId;
      state.accountAuth = {
        connected: auth.connected,
        email: auth.email,
        isAnonymous: auth.isAnonymous,
        userId: auth.userId,
      };
      const profile = await supabase.fetchPlayerProfile(auth.userId);
      if (profile.name) saveRemotePlayer(profile.name);
      state.accountProfileMmr = profile.mmr;
      if (auth.userId && auth.userId !== prevId && auth.connected) {
        void remoteHub?.refreshHubLists?.();
        void refreshRemoteMenuBadge?.();
      }
    } catch {
      /* optional */
    }
    patchAccountFab();
  }

  function patchAccountFab() {
    const fab = document.getElementById('account-fab');
    if (!fab) return;
    const initialText = fab.querySelector('.account-fab__initial text');
    if (initialText) {
      initialText.textContent = initialsFromName(playerName());
      return;
    }
    const dot = fab.querySelector('[data-testid="account-fab-dot"]');
    if (!dot) return;
    if (state.accountAuth.connected) {
      dot.className = 'account-fab__dot account-fab__dot--connected';
      dot.textContent = '✓';
    } else {
      dot.className = 'account-fab__dot account-fab__dot--guest';
      dot.textContent = '';
    }
  }

  function sheetViewModel() {
    const s = state.accountSheet;
    const connected = state.accountAuth.connected && s.phase !== 'success' && s.phase !== 'otp';
    if (state.accountAuth.connected && s.phase === 'guest') {
      return {
        phase: 'guest',
        connected: true,
        playerName: playerName(),
        mmrLabel: mmrLabel(),
        email: state.accountAuth.email,
        renaming: s.renaming,
        renameValue: s.renameValue,
        error: s.error,
        busy: s.busy,
      };
    }
    return {
      phase: s.phase,
      connected,
      playerName: playerName(),
      mmrLabel: mmrLabel(),
      email: state.accountAuth.email,
      emailInput: s.emailInput,
      authMode: s.authMode,
      otpEmail: s.otpEmail,
      busy: s.busy,
      error: s.error,
      infoHint: s.infoHint,
      resendSec: s.resendSec,
      renaming: s.renaming,
      renameValue: s.renameValue,
      successTitle: s.successTitle,
      successSub: s.successSub,
    };
  }

  const handlers = {
    onDismiss: () => closeSheet(),
    onEmailInput: (value) => {
      state.accountSheet.emailInput = value;
      state.accountSheet.error = '';
      paintSheet();
    },
    onAuthMode: (mode) => {
      state.accountSheet.authMode = mode === 'signin' ? 'signin' : 'upgrade';
      state.accountSheet.infoHint = null;
      state.accountSheet.error = '';
      paintSheet();
    },
    onSendCode: (raw) => sendCode(raw),
    onBackEmail: () => {
      state.accountSheet.phase = 'guest';
      state.accountSheet.error = '';
      state.accountSheet.busy = false;
      stopResendTicker();
      paintSheet();
    },
    onResend: () => void resendCode(),
    onOtpCells: () => {},
    onOtpComplete: (code) => void verifyCode(code),
    onSignOut: () => void doSignOut(),
    onRenameStart: () => {
      state.accountSheet.renaming = true;
      state.accountSheet.renameValue = playerName();
      state.accountSheet.error = '';
      paintSheet();
      sheetRoot?.querySelector('#account-rename-input')?.focus({ preventScroll: true });
    },
    onRenameSave: (raw) => void saveRename(raw),
  };

  function paintSheet() {
    if (!state.accountSheet.open) return;
    const vm = sheetViewModel();
    if (!sheetRoot) sheetRoot = mountAccountSheet(app, vm, handlers);
    else updateAccountSheet(sheetRoot, vm, handlers);
  }

  async function openSheet() {
    state.accountSheet.open = true;
    state.accountSheet.error = '';
    await refreshAccountAuth();
    if (state.accountAuth.connected) {
      state.accountSheet.phase = 'guest';
      state.accountSheet.renaming = false;
    }
    paintSheet();
  }

  function closeSheet() {
    stopResendTicker();
    verifyInFlight = false;
    state.accountSheet = { ...defaultSheetState(), open: false };
    sheetRoot = null;
    unmountAccountSheet(app);
  }

  async function sendCode(raw) {
    const email = String(raw || state.accountSheet.emailInput || '').trim();
    if (!isPlausibleEmail(email)) {
      state.accountSheet.error = 'Bitte eine gültige E-Mail eingeben.';
      paintSheet();
      return;
    }
    state.accountSheet.busy = true;
    state.accountSheet.error = '';
    paintSheet();
    try {
      let result;
      if (state.accountSheet.authMode === 'signin') {
        await supabase.requestEmailSignIn(email, { createUser: false });
        result = { verifyType: 'email', email, usedFallback: false };
      } else {
        result = await supabase.requestEmailLinkOrSignIn(email);
        if (result.usedFallback) {
          state.accountSheet.authMode = 'signin';
          state.accountSheet.infoHint = `Bestehendes Konto erkannt — Anmelde-Code an ${email} gesendet`;
        }
      }
      state.accountSheet.phase = 'otp';
      state.accountSheet.otpEmail = result.email || email;
      state.accountSheet.verifyType = result.verifyType;
      state.accountSheet.hadFallback = result.usedFallback;
      startResendCooldown();
    } catch (e) {
      state.accountSheet.error = mapOtpError(e);
    } finally {
      state.accountSheet.busy = false;
      paintSheet();
      if (state.accountSheet.phase === 'otp') {
        sheetRoot?.querySelector('[data-otp-idx="0"]')?.focus({ preventScroll: true });
      }
    }
  }

  async function resendCode() {
    if ((state.accountSheet.resendSec || 0) > 0 || state.accountSheet.busy) return;
    await sendCode(state.accountSheet.otpEmail);
  }

  async function afterAuthSuccess(wasConnectedBefore, prevUserId) {
    await refreshAccountAuth();
    const upgraded = state.accountSheet.verifyType === 'email_change';
  const switched = prevUserId && state.accountAuth.userId && prevUserId !== state.accountAuth.userId;
    if (switched) {
      showAppToast('Daten synchronisiert', 'bottom');
      void remoteHub?.refreshHubLists?.();
      void remoteHub?.refreshOpponents?.();
      void refreshRemoteMenuBadge?.();
      void ensureLiveBootServices?.();
    }
    state.accountSheet.successTitle = upgraded ? 'E-Mail verknüpft!' : 'Angemeldet!';
    state.accountSheet.successSub = upgraded
      ? 'Dein Fortschritt ist gesichert.'
      : 'Dein Konto ist auf diesem Gerät aktiv.';
    state.accountSheet.phase = 'success';
    paintSheet();
    patchAccountFab();
    setTimeout(() => {
      if (!state.accountSheet.open) return;
      state.accountSheet.phase = 'guest';
      state.accountSheet.renaming = false;
      paintSheet();
    }, 1600);
  }

  async function verifyCode(code) {
    if (verifyInFlight || state.accountSheet.busy) return;
    if (!/^\d{6}$/.test(code)) return;
    verifyInFlight = true;
    state.accountSheet.busy = true;
    state.accountSheet.error = '';
    paintSheet();
    const prevUserId = state.accountAuth.userId;
    const wasConnected = state.accountAuth.connected;
    try {
      await supabase.verifyEmailOtp(
        state.accountSheet.otpEmail,
        code,
        state.accountSheet.verifyType || 'email'
      );
      await afterAuthSuccess(wasConnected, prevUserId);
    } catch (e) {
      state.accountSheet.error = mapOtpError(e);
      paintSheet();
    } finally {
      state.accountSheet.busy = false;
      verifyInFlight = false;
    }
  }

  async function doSignOut() {
    state.accountSheet.busy = true;
    state.accountSheet.error = '';
    paintSheet();
    try {
      await supabase.signOut();
      state.accountAuth = { connected: false, email: null, isAnonymous: true, userId: null };
      state.accountProfileMmr = null;
      patchAccountFab();
      closeSheet();
      void ensureLiveBootServices?.();
    } catch (e) {
      state.accountSheet.busy = false;
      state.accountSheet.error = isRemoteConnError(e) ? REMOTE_CONN_MSG : mapOtpError(e);
      paintSheet();
    }
  }

  async function saveRename(raw) {
    const name = normalizePlayerName(raw);
    if (!name) {
      state.accountSheet.error = NAME_LEN_MSG;
      paintSheet();
      return;
    }
    state.accountSheet.busy = true;
    state.accountSheet.error = '';
    paintSheet();
    try {
      await supabase.rpc('upsert_player', { p_name: name, p_color: null });
      saveRemotePlayer(name);
      state.accountSheet.renaming = false;
      state.accountSheet.busy = false;
      paintSheet();
    } catch (e) {
      state.accountSheet.busy = false;
      state.accountSheet.error = isRemoteConnError(e) ? REMOTE_CONN_MSG : REMOTE_FAIL_MSG;
      paintSheet();
    }
  }

  function spielmodusAccountButtonHtml() {
    return spielmodusAccountFabHtml(playerName());
  }

  return {
    refreshAccountAuth,
    patchAccountFab,
    openSheet,
    closeSheet,
    spielmodusAccountButtonHtml,
  };
}