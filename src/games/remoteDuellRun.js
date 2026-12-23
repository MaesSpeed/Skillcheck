import { skillcheckAppUrl } from '../lib/appUrl.js';
import { parseSeed } from '../lib/parseSeed.js';
import { START_SIGNAL_TOTAL_MS } from '../lib/startSignal.js';
import { DUELL_COLORS, DUELL_ROUND_END_MS, mulberry32 } from './duell.js';
import { gameStufeTag, normalizeStufe, signalPauseRange } from './remoteGames.js';
import {
  inviteOpponentLimit,
  renderRemoteOpponentsList,
} from './remoteDuellJoin.js';
import { duelRowSubtitle, isDuelUnseen } from '../lib/remoteDuelGroups.js';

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

export function waitsForDuelSeed(seed, stufe = 'mittel') {
  const { pauseMin, pauseMax } = signalPauseRange(stufe);
  const rng = mulberry32(parseSeed(seed).rngSeed);
  return Array.from({ length: REMOTE_DUEL_ROUNDS }, () => pauseMin + rng() * (pauseMax - pauseMin));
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

export function remoteMsBest(roundMs) {
  if (!Array.isArray(roundMs)) return null;
  const hits = roundMs.filter((v) => v !== -1);
  return hits.length ? Math.min(...hits) : null;
}

/** Async-Rundenwertung (analog Duell/R2: Frühstart, exakter Gleichstand) */
export function adjudicateRemoteRound(myMs, oppMs) {
  const mine = myMs === -1 ? -1 : Math.round(Number(myMs));
  const opp = oppMs === -1 ? -1 : Math.round(Number(oppMs));
  if (mine === -1 && opp === -1) return { kind: 'neutral', winner: null };
  if (mine === -1) return { kind: 'early', winner: 'opp' };
  if (opp === -1) return { kind: 'early', winner: 'me' };
  if (mine === opp) return { kind: 'tie', winner: null };
  return mine < opp ? { kind: 'win', winner: 'me' } : { kind: 'win', winner: 'opp' };
}

export function summarizeRemoteDuel(myRoundMs, oppRoundMs) {
  const rounds = [];
  let myPts = 0;
  let oppPts = 0;
  for (let i = 0; i < REMOTE_DUEL_ROUNDS; i++) {
    const myMs = myRoundMs?.[i] ?? -1;
    const oppMs = oppRoundMs?.[i] ?? -1;
    const verdict = adjudicateRemoteRound(myMs, oppMs);
    rounds.push({ round: i + 1, myMs, oppMs, verdict });
    if (verdict.winner === 'me') myPts += 1;
    else if (verdict.winner === 'opp') oppPts += 1;
  }
  const myAvg = remoteRunAvgMs(myRoundMs);
  const oppAvg = remoteRunAvgMs(oppRoundMs);
  let title = 'Unentschieden';
  let titleTone = 'draw';
  if (myPts > oppPts) {
    title = 'Gewonnen!';
    titleTone = 'win';
  } else if (myPts < oppPts) {
    title = 'Verloren';
    titleTone = 'lose';
  } else if (myAvg != null && oppAvg != null) {
    if (myAvg < oppAvg) {
      title = 'Gewonnen!';
      titleTone = 'win';
    } else if (myAvg > oppAvg) {
      title = 'Verloren';
      titleTone = 'lose';
    }
  }
  return {
    rounds,
    myPts,
    oppPts,
    title,
    titleTone,
    myAvg,
    oppAvg,
    myBest: remoteMsBest(myRoundMs),
    oppBest: remoteMsBest(oppRoundMs),
  };
}

const REMOTE_ME_COL = DUELL_COLORS.turquoise;
const REMOTE_OPP_COL = DUELL_COLORS.violet;

function fmtRemoteMsCell(v) {
  if (v === -1) return 'zu früh';
  if (v == null || !Number.isFinite(Number(v))) return '–';
  return `${Math.round(Number(v))} ms`;
}

function fmtRemoteStatMs(v) {
  if (v == null || !Number.isFinite(Number(v))) return '–';
  return `${Math.round(Number(v))} ms`;
}

function resultWrap(body) {
  return `<div class="screen remote-duell-result-screen" data-screen="remote-duell-ergebnis">
    <header class="nav-header"><button type="button" class="nav-back" id="remote-result-back" data-testid="remote-result-back">&lt; ONLINE-DUELL</button></header>
    <div class="remote-result-scroll" data-testid="remote-result-scroll">${body}</div></div>`;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function hubSection(title, rows, testId) {
  if (!rows) return '';
  return `<section class="remote-hub-section" data-testid="${testId}">
    <h2 class="remote-hub-section__title">${escapeHtml(title)}</h2>
    <div class="remote-hub-section__list">${rows}</div>
  </section>`;
}

function hubRow(d, { section, action, blockDran, loadFailed, testId }) {
  const name = escapeHtml(String(d.opponent_name || 'Gegner').trim() || 'Gegner');
  const initial = escapeHtml(String(d.opponent_name || 'G').trim().charAt(0).toUpperCase() || 'G');
  const neu = isDuelUnseen(d) ? '<span class="remote-duel-neu" data-testid="remote-duel-neu">NEU</span>' : '';
  const subHtml = (() => {
    if (loadFailed && section === 'dran') return escapeHtml('Konnte nicht laden · Tippen');
    const sub = duelRowSubtitle(d, section);
    if (section === 'dran' && sub.startsWith('Dein Zug · ')) {
      const game = d.game === 'signal' || !d.game ? 'Signal' : String(d.game);
      return `<span class="remote-duel-sub__main">Dein Zug</span><span class="remote-duel-sub__game"> · ${escapeHtml(game)}</span>`;
    }
    return escapeHtml(sub);
  })();
  const blocked = blockDran && section === 'dran';
  const dis = blocked ? ' disabled' : '';
  const pill =
    section === 'dran'
      ? '<span class="remote-duel-pill">Spielen</span>'
      : section === 'waiting'
        ? action === 'invite'
          ? '<span class="remote-duel-pill">Einladen</span>'
          : '<span class="remote-duel-pill remote-duel-pill--mute">Wartet</span>'
        : '<span class="remote-duel-pill remote-duel-pill--mute">Ansehen</span>';
  return `<button type="button" class="remote-duel-row progress-card${blocked ? ' remote-duel-row--blocked' : ''}${loadFailed ? ' remote-duel-row--retry' : ''}" data-remote-duel-id="${d.duel_id}" data-remote-duel-action="${action}" data-testid="${testId}"${dis}>
    <div class="remote-run-card__row">
      <div class="remote-run-card__avatar remote-run-card__avatar--opp" aria-hidden="true">${initial}</div>
      <div class="remote-run-card__text">
        <div class="remote-run-card__title remote-duel-row__title">${name}${neu}</div>
        <div class="remote-run-card__sub">${subHtml}</div>
      </div>
      ${pill}
    </div>
  </button>`;
}

function hubOverviewSections(groups, { blockDran = false, turnMeta = {} } = {}) {
  const dranRows = (groups.dran || [])
    .map((d) =>
      hubRow(d, {
        section: 'dran',
        action: 'play',
        blockDran,
        loadFailed: turnMeta[d.duel_id]?.loadFailed,
        testId: 'remote-turn-row',
      })
    )
    .join('');
  const waitRows = (groups.waiting || [])
    .map((d) =>
      hubRow(d, {
        section: 'waiting',
        action: d.status === 'open' ? 'invite' : 'none',
        blockDran: false,
        loadFailed: false,
        testId: 'remote-duel-wait-row',
      })
    )
    .join('');
  const doneRows = (groups.done || [])
    .map((d) =>
      hubRow(d, { section: 'done', action: 'result', blockDran: false, loadFailed: false, testId: 'remote-duel-done-row' })
    )
    .join('');
  return (
    hubSection(dranRows ? `Du bist dran · ${(groups.dran || []).length}` : '', dranRows, 'remote-hub-section-dran') +
    hubSection(waitRows ? `Wartet auf Gegner · ${(groups.waiting || []).length}` : '', waitRows, 'remote-hub-section-waiting') +
    hubSection(doneRows ? `Beendet · ${(groups.done || []).length}` : '', doneRows, 'remote-hub-section-done')
  );
}

export function renderRemoteDuellResult(view, opts = {}) {
  const oppName = escapeHtml(String(view.opponentName || 'Gegner').trim() || 'Gegner');
  const myName = escapeHtml(String(view.myName || 'Du').trim() || 'Du');
  const myInitial = myName.charAt(0).toUpperCase();
  const pendingBlock = opts.revancheBlocked ? ' remote-result-revanche--blocked' : '';
  const revancheBusy = opts.revancheBusy ? ' disabled aria-busy="true"' : '';
  const revancheDis = opts.revancheBlocked || opts.revancheBusy || !view.opponentId ? ' disabled' : '';
  const revBtn = `<button type="button" class="btn-primary remote-result-revanche${pendingBlock}" id="remote-result-revanche" data-testid="remote-result-revanche"${revancheDis}${revancheBusy}>Revanche</button>`;
  const otherDis = opts.revancheBlocked || opts.revancheBusy || !view.opponentId ? ' disabled' : '';
  const otherLink = view.opponentId
    ? `<button type="button" class="mk-link" id="remote-result-other-game" data-testid="remote-result-other-game"${otherDis}>Anderes Spiel wählen</button>`
    : '';

  const tagLine = (g, s) => escapeHtml(gameStufeTag(g ?? 'signal', s ?? 'mittel'));

  if (view.loading) {
    return resultWrap('<p class="remote-result-loading" data-testid="remote-result-loading">Lade Ergebnis …</p>');
  }
  if (view.error) {
    return resultWrap(
      `<p class="remote-result-error" data-testid="remote-result-error">${escapeHtml(view.error)}</p>${revBtn}${otherLink}`
    );
  }

  if (view.waiting) {
    const avg = remoteRunAvgMs(view.myRoundMs);
    const avgBlock =
      avg == null
        ? '<span class="remote-run-card__avg-val">–</span>'
        : `<span class="remote-run-card__avg-val">${avg}</span><span class="remote-run-card__avg-unit"> ms</span>`;
    return resultWrap(`<p class="remote-result-tag">${tagLine(view.game, view.stufe)}</p>
      <div class="progress-card remote-run-card" data-testid="remote-result-wait-card"><div class="remote-run-card__row">
        <div class="remote-run-card__avatar" aria-hidden="true">${myInitial}</div>
        <div class="remote-run-card__text"><div class="remote-run-card__title">Dein Lauf steht</div><div class="remote-run-card__sub">${myName}</div></div>
        <div class="remote-run-card__avg"><span class="remote-run-card__avg-label">Ø</span>${avgBlock}</div>
      </div></div>
      <p class="remote-result-wait" data-testid="remote-result-wait">Wartet auf ${oppName}</p>${revBtn}${otherLink}`);
  }

  const summary = summarizeRemoteDuel(view.myRoundMs, view.oppRoundMs);
  const titleCls =
    summary.titleTone === 'lose' ? ' remote-result-title--lose' : summary.titleTone === 'draw' ? ' remote-result-title--draw' : '';
  const pips = summary.rounds
    .map((r) => {
      let cls = 'remote-result-pip--neutral';
      if (r.verdict.winner === 'me') cls = 'remote-result-pip--me';
      else if (r.verdict.winner === 'opp') cls = 'remote-result-pip--opp';
      const neutral = r.verdict.kind === 'tie' || r.verdict.kind === 'neutral';
      return `<i class="remote-result-pip ${cls}${neutral ? ' remote-result-pip--tie' : ''}" aria-hidden="true"></i>`;
    })
    .join('');
  const tableOpen = Boolean(view.roundsOpen);
  const tableRows = summary.rounds
    .map((r) => {
      const myCell = fmtRemoteMsCell(r.myMs);
      const oppCell = fmtRemoteMsCell(r.oppMs);
      const myWin = r.verdict.winner === 'me' ? ' remote-result-td--win-me' : '';
      const oppWin = r.verdict.winner === 'opp' ? ' remote-result-td--win-opp' : '';
      return `<tr><th scope="row">Runde ${r.round}</th><td class="remote-result-td${myWin}">${escapeHtml(myCell)}</td><td class="remote-result-td${oppWin}">${escapeHtml(oppCell)}</td></tr>`;
    })
    .join('');
  const toggleLabel = tableOpen ? 'Runden ausblenden' : 'Runden ansehen';

  return resultWrap(`<p class="remote-result-tag">${tagLine(view.game, view.stufe)}</p>
      <p class="remote-result-title${titleCls}" data-testid="remote-result-title">${escapeHtml(summary.title)}</p>
      <div class="remote-result-score" data-testid="remote-result-score">
        <div class="remote-result-score__player remote-result-score__player--me">
          <div class="remote-result-score__nums">
            <span class="remote-result-score__avatar" aria-hidden="true">${myInitial}</span>
            <span class="remote-result-score__pts" data-testid="remote-result-my-pts">${summary.myPts}</span>
          </div>
          <span class="remote-result-score__name">Du</span>
        </div>
        <span class="remote-result-score__colon">:</span>
        <div class="remote-result-score__player remote-result-score__player--opp">
          <div class="remote-result-score__nums">
            <span class="remote-result-score__pts" data-testid="remote-result-opp-pts">${summary.oppPts}</span>
            <span class="remote-result-score__avatar remote-result-score__avatar--opp" aria-hidden="true">${oppName.charAt(0).toUpperCase()}</span>
          </div>
          <span class="remote-result-score__name">${oppName}</span>
        </div>
      </div>
      <div class="remote-result-pips" data-testid="remote-result-pips" aria-label="Rundenpunkte">${pips}</div>
      <div class="remote-result-metrics" data-testid="remote-result-metrics">
        <div class="remote-result-metric-card progress-card">
          <span class="remote-result-metric-card__title">Schnellste Zeit</span>
          <div class="remote-result-metric-card__row"><span class="remote-result-metric-card__who remote-result-metric-card__who--me">Du</span><b>${fmtRemoteStatMs(summary.myBest)}</b></div>
          <div class="remote-result-metric-card__row"><span class="remote-result-metric-card__who remote-result-metric-card__who--opp">${oppName}</span><b>${fmtRemoteStatMs(summary.oppBest)}</b></div>
        </div>
        <div class="remote-result-metric-card progress-card">
          <span class="remote-result-metric-card__title">Ø Schnitt</span>
          <div class="remote-result-metric-card__row"><span class="remote-result-metric-card__who remote-result-metric-card__who--me">Du</span><b>${fmtRemoteStatMs(summary.myAvg)}</b></div>
          <div class="remote-result-metric-card__row"><span class="remote-result-metric-card__who remote-result-metric-card__who--opp">${oppName}</span><b>${fmtRemoteStatMs(summary.oppAvg)}</b></div>
        </div>
      </div>
      <button type="button" class="btn-secondary remote-result-rounds-toggle" id="remote-result-rounds-toggle" data-testid="remote-result-rounds-toggle" aria-expanded="${tableOpen ? 'true' : 'false'}">${toggleLabel}</button>
      <div class="remote-result-table-wrap${tableOpen ? '' : ' remote-result-table-wrap--hidden'}" data-testid="remote-result-table-wrap">
        <table class="remote-result-table"><thead><tr><th></th><th scope="col">${myName}</th><th scope="col">${oppName}</th></tr></thead><tbody>${tableRows}</tbody></table>
      </div>
      ${revBtn}${otherLink}`);
}

export function createRemoteDuellRun({ playerName, seed, duelId, code, stufe = 'mittel' }) {
  const normStufe = normalizeStufe(stufe);
  const waits = waitsForDuelSeed(seed, normStufe);
  return {
    type: 'remote-duell-run',
    duelId,
    code,
    seed: parseSeed(seed).storage,
    stufe: normStufe,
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
  const blockDran = pendingSubmit;
  const disabled = busy || pendingSubmit ? ' disabled' : '';
  const busyAttr = busy ? ' aria-busy="true"' : '';
  const label = busy ? 'Wird gestartet …' : 'Neues Duell';
  const codeBtnDisabled = busy || pendingSubmit || opts.joinBusy ? ' disabled' : '';
  const groups = opts.duelGroups || { dran: [], waiting: [], done: [] };
  const hasDuels =
    (groups.dran?.length || 0) + (groups.waiting?.length || 0) + (groups.done?.length || 0) > 0;
  const listState = opts.hubListState || 'idle';
  const staleHint = opts.hubStale
    ? '<button type="button" class="remote-hub-stale-hint" data-testid="remote-hub-stale-hint" id="remote-hub-stale-hint">Nicht aktualisiert · Tippen</button>'
    : '';
  let listBody = '';
  if (listState === 'loading' && !hasDuels) {
    listBody = '<p class="remote-hub-list-hint" data-testid="remote-hub-list-loading">Lade Duelle …</p>';
  } else if (listState === 'error' && !hasDuels) {
    listBody =
      '<button type="button" class="remote-hub-list-hint remote-hub-list-hint--error" data-testid="remote-hub-list-error" id="remote-hub-retry">Liste nicht geladen. <span class="remote-hub-list-hint__tap">Tippen zum Erneut laden</span></button>';
  } else if (!hasDuels) {
    listBody = '<p class="remote-hub-empty" data-testid="remote-hub-empty">Noch keine Asynchron-Duelle.</p>';
  } else {
    listBody = staleHint + hubOverviewSections(groups, { blockDran, turnMeta: opts.turnMeta || {} });
  }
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
  const newHint = pendingSubmit
    ? '<p class="remote-hub-new-hint">Erst das offene Duell senden oder verwerfen.</p>'
    : '';
  const dimCls = pendingSubmit ? ' remote-duell-hub-footer--blocked' : '';
  const slideCls = opts.slideIn ? ' slide-in' : '';
  return `
    <div class="screen remote-duell-screen remote-duell-screen--hub${slideCls}" data-screen="remote-duell">
      <header class="nav-header">
        <button type="button" class="nav-back" id="remote-duell-back" data-testid="remote-duell-back">&lt; SPIELMODUS</button>
      </header>
      <h1 class="screen-title remote-duell-screen__title">Asynchron-Duell</h1>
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
  stufe = 'mittel',
  game = 'signal',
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
            <div class="remote-run-card__sub">${escapeHtml(gameStufeTag(game, stufe))}</div>
          </div>
          <div class="remote-run-card__avg"><span class="remote-run-card__avg-label">Ø</span>${avgBlock}</div>
        </div>
      </div>`
    : '';

  const rpcErrorBlock = inviteRpcError
    ? `<p class="remote-invite-rpc-error" data-testid="remote-invite-rpc-error" role="status">${escapeHtml(inviteRpcError)}</p>`
    : '';

  const codeBlock = code
    ? `<p class="remote-invite-hint">Teile den Code mit deinem Gegner.</p>
      <div class="remote-code-row" data-testid="remote-invite-code">${boxes}</div>`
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
      ${codeBlock}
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