import './styles/fonts.css';
import './styles/main.css';

if (new URLSearchParams(location.search).has('screenshot')) {
  document.documentElement.classList.add('no-anim');
}
import {
  GAMES,
  LOCKED_GAMES,
  SIGNAL_LEVELS,
  GRUNDRECHNEN_LEVELS,
  LEVEL_LIST_HINTS,
  STUFEN,
  stufeForLevel,
  SIGNAL_PENALTY_MS,
} from './config/levels.js';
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

const app = document.getElementById('app');

const state = {
  route: 'spielmodus',
  progress: loadProgress(),
  modal: null,
  game: null,
  result: null,
};

function navigate(route, opts = {}) {
  state.route = route;
  Object.assign(state, opts);
  if (opts.progress) state.progress = opts.progress;
  render();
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
  return `
    <div class="screen spielmodus-screen" data-screen="spielmodus">
      <h1 class="spielmodus-title">Spielmodus</h1>
      <div class="spielmodus-cards">
        <button type="button" class="mode-card mode-card--active" id="card-allgemein" data-testid="card-allgemein">
          <span class="mode-card__label">Allgemein</span>
        </button>
        <div class="mode-card mode-card--locked" aria-disabled="true">
          <span class="mode-card__label mode-card__label--muted">Rangliste</span>
          <span class="mode-card__bald">Bald</span>
        </div>
      </div>
      <p class="spielmodus-footer"><span class="footer-pill">Navigation vorläufig</span></p>
    </div>`;
}

function bindSpielmodus(root) {
  root.querySelector('#card-allgemein')?.addEventListener('click', (e) => {
    ripple(e.currentTarget, e);
    setTimeout(() => navigate('auswahl'), 80);
  });
}

/* ——— Auswahl ——— */
function sections() {
  return [
    { key: 'reaktion', label: 'REAKTION', games: ['signal', ...LOCKED_GAMES.filter((g) => g.section === 'reaktion')] },
    {
      key: 'rechnen',
      label: 'RECHNEN',
      games: ['grundrechnen', ...LOCKED_GAMES.filter((g) => g.section === 'rechnen')],
    },
    { key: 'merken', label: 'MERKEN', baldMehr: true, games: LOCKED_GAMES.filter((g) => g.section === 'merken') },
    { key: 'schaetzen', label: 'SCHÄTZEN', baldMehr: true, games: LOCKED_GAMES.filter((g) => g.section === 'schaetzen') },
  ];
}

function renderGameRow(gameId) {
  if (gameId === 'signal' || gameId === 'grundrechnen') {
    const g = GAMES[gameId];
    const lvl = highestPlayableLevel(gameId, state.progress);
    return `
      <div class="game-row" data-game="${gameId}" data-testid="row-${gameId}">
        <div class="game-row__icon">${gameIcon(gameId === 'signal' ? 'signal' : 'math')}</div>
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
      ${body}
      <p class="footer-hint">Navigation vorläufig</p>
    </div>`;
}

function bindAuswahl(root) {
  root.querySelector('#crumb-allgemein')?.addEventListener('click', () => navigate('spielmodus'));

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
      let right = '';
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
            ${sub ? `<div class="level-info__sub">${sub}</div>` : ''}
          </div>
          <div class="level-row__right">${right}</div>
        </div>`);
    }
  }

  return `
    <div class="modal-overlay" id="level-modal" data-testid="level-modal">
      <div class="modal-sheet">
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
  if (gameId === 'signal') {
    state.game = createSignalGame(level);
    navigate('signal');
  } else {
    state.game = createGrundrechnenGame(level);
    navigate('grundrechnen');
  }
}

/* ——— Signal ——— */
function createSignalGame(level) {
  const cfg = SIGNAL_LEVELS[level - 1];
  return {
    type: 'signal',
    level,
    cfg,
    round: 0,
    times: [],
    falseStarts: 0,
    penalties: 0,
    phase: 'idle',
    listeners: [],
  };
}

function renderSignal() {
  const g = state.game;
  const stufe = stufeForLevel(g.level);
  const stufeLabel = STUFEN[stufe].label.toUpperCase();
  const hits = g.times.length;
  const falsch = g.falseStarts;
  const avg =
    g.times.length > 0
      ? Math.round(g.times.reduce((a, b) => a + b, 0) / g.times.length + g.penalties * SIGNAL_PENALTY_MS)
      : 0;

  const dashes = Array.from({ length: g.cfg.rounds }, (_, i) => {
    let cls = 'progress-dash';
    if (i < g.round) cls += g._roundMiss?.[i] ? ' miss' : ' done';
    return `<div class="${cls}"></div>`;
  }).join('');

  let circleContent = 'Warte …';
  let circleCls = 'signal-circle wait';
  if (g.phase === 'active') {
    circleCls = 'signal-circle active';
    circleContent = '';
  } else if (g.phase === 'shown' && g.lastMs != null) {
    circleCls = 'signal-circle active';
    circleContent = `<span class="time-ms">${g.lastMs} ms</span>`;
  } else if (g.phase === 'early') {
    circleCls = 'signal-circle too-early wait';
    circleContent = '';
  }

  const hint =
    g.phase === 'early'
      ? '<p class="signal-hint red">Zu früh</p>'
      : '<p class="signal-hint">Blau? Irgendwo tippen.</p>';

  return `
    <div class="screen game-screen" data-screen="signal">
      <div class="game-top">
        <button type="button" class="btn-close" id="close-game" aria-label="Schließen">×</button>
        <div class="game-top-center">
          <div class="game-name">Signal</div>
          <div class="game-badges">
            <span class="badge badge-level">LEVEL ${g.level}</span>
            <span class="badge badge-stufe ${stufe}">${stufeLabel}</span>
          </div>
        </div>
        <div class="game-stats">
          <div><span class="num">${hits}</span> Treffer</div>
          <div><span class="num">${falsch}</span> falsch</div>
          ${avg > 0 ? `<div>Ø <span class="num">${avg}</span> ms</div>` : '<div>+ Strafzeit</div>'}
        </div>
      </div>
      <div class="progress-dashes">${dashes}</div>
      <div class="signal-area" id="signal-tap">
        <div class="penalty-toast ${g.showPenalty ? 'show' : ''}">+ 0,5 s Strafzeit</div>
        <div class="${circleCls}" id="signal-circle">${circleContent}</div>
        ${hint}
      </div>
    </div>
    <div class="timer-bar" aria-hidden="true"><div class="timer-bar__fill" id="signal-timer-fill" style="transform: scaleX(${(g.timerPct ?? 100) / 100})"></div></div>`;
}

function bindSignal(root) {
  const g = state.game;
  g._roundMiss = g._roundMiss || [];
  if (!g._listenersBound) {
    g._listenersBound = true;
    root.querySelector('#close-game')?.addEventListener('click', () => {
      cleanupSignal();
      navigate('auswahl');
    });
    root.querySelector('#signal-tap')?.addEventListener('click', onSignalTap);
  }
  if (!g._started) {
    g._started = true;
    queueSignalRound();
  }
}

function cleanupSignal() {
  const g = state.game;
  if (g?._timeout) clearTimeout(g._timeout);
  if (g?._timerRaf) cancelAnimationFrame(g._timerRaf);
}

function updateSignalTimerDom() {
  const el = document.getElementById('signal-timer-fill');
  if (el && state.game) {
    el.style.transform = `scaleX(${(state.game.timerPct ?? 100) / 100})`;
  }
}

function startSignalRoundTimer() {
  const g = state.game;
  const duration = 10000;
  g.roundEndsAt = performance.now() + duration;
  g.timerPct = 100;
  const tick = () => {
    if (!state.game || state.game !== g) return;
    const left = g.roundEndsAt - performance.now();
    g.timerPct = Math.max(0, (left / duration) * 100);
    updateSignalTimerDom();
    if (left <= 0) {
      handleSignalRoundTimeout();
      return;
    }
    g._timerRaf = requestAnimationFrame(tick);
  };
  g._timerRaf = requestAnimationFrame(tick);
}

function stopSignalRoundTimer() {
  const g = state.game;
  if (g?._timerRaf) cancelAnimationFrame(g._timerRaf);
}

function handleSignalRoundTimeout() {
  const g = state.game;
  if (!g || g.phase === 'shown') return;
  stopSignalRoundTimer();
  if (g.phase === 'active') {
    g.falseStarts += 1;
    g._roundMiss[g.round] = true;
  }
  g.round += 1;
  queueSignalRound();
}

function queueSignalRound() {
  const g = state.game;
  if (g.round >= g.cfg.rounds) {
    finishSignal();
    return;
  }
  g.phase = 'wait';
  g.lastMs = null;
  g.showPenalty = false;
  render();
  startSignalRoundTimer();
  const pause = g.cfg.pauseMin + Math.random() * (g.cfg.pauseMax - g.cfg.pauseMin);
  g._timeout = setTimeout(() => {
    g.phase = 'active';
    g._activatedAt = performance.now();
    render();
    reattachSignalUi();
  }, pause);
}

function reattachSignalUi() {
  const root = app.querySelector('[data-screen="signal"]')?.parentElement === app ? app : app;
  const screen = app.querySelector('[data-screen="signal"]');
  if (!screen) return;
  screen.querySelector('#close-game')?.addEventListener('click', () => {
    cleanupSignal();
    navigate('auswahl');
  });
  screen.querySelector('#signal-tap')?.addEventListener('click', onSignalTap);
}

function onSignalTap() {
  const g = state.game;
  if (g.phase === 'wait') {
    g.phase = 'early';
    g.falseStarts += 1;
    g.penalties += 1;
    g.showPenalty = true;
    g._roundMiss[g.round] = true;
    render();
    reattachSignalUi();
    setTimeout(() => {
      g.showPenalty = false;
      stopSignalRoundTimer();
      g.round += 1;
      queueSignalRound();
    }, 900);
    return;
  }
  if (g.phase === 'active') {
    stopSignalRoundTimer();
    const ms = Math.round(performance.now() - g._activatedAt);
    g.lastMs = ms;
    g.times.push(ms);
    g.phase = 'shown';
    g._roundMiss[g.round] = false;
    render();
    reattachSignalUi();
    setTimeout(() => {
      g.round += 1;
      queueSignalRound();
    }, 700);
  }
}

function finishSignal() {
  stopSignalRoundTimer();
  cleanupSignal();
  const g = state.game;
  const avgRaw =
    g.times.length > 0 ? g.times.reduce((a, b) => a + b, 0) / g.times.length : 9999;
  const avg = Math.round(avgRaw + g.penalties * SIGNAL_PENALTY_MS);
  const passed =
    g.round >= g.cfg.rounds &&
    g.falseStarts <= g.cfg.maxFalse &&
    g.times.length > 0 &&
    avg <= g.cfg.maxAvgMs;

  state.result = {
    gameId: 'signal',
    level: g.level,
    passed,
    avgMs: avg,
    hits: g.times.length,
    falsch: g.falseStarts,
    penalties: g.penalties,
  };
  if (passed) {
    state.progress = markLevelPassed('signal', g.level, state.progress);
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
    taskIndex: 0,
    input: '',
    feedback: null,
    showingWrong: false,
    currentTask: generateTask(cfg),
  };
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

  return `
    <div class="screen game-screen" data-screen="grundrechnen">
      <div class="game-top">
        <button type="button" class="btn-close" id="close-game">×</button>
        <div class="game-top-center">
          <div class="game-name">Grundrechnen</div>
          <div class="game-badges">
            <span class="badge badge-level">LEVEL ${g.level}</span>
            <span class="badge badge-stufe ${stufe}">${STUFEN[stufe].label.toUpperCase()}</span>
          </div>
        </div>
        <div class="game-stats">
          <div><span class="num">${g.correct}</span> richtig</div>
          <div><span class="num">${g.wrong}</span> falsch</div>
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
    </div>`;
}

function bindGrundrechnen(root) {
  root.querySelector('#close-game')?.addEventListener('click', () => navigate('auswahl'));
  root.querySelector('#numpad')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const g = state.game;
    if (g.showingWrong) return;
    if (btn.dataset.action === 'back') {
      g.input = g.input.slice(0, -1);
      render();
      bindGrundrechnen(app.querySelector('[data-screen="grundrechnen"]'));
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
      bindGrundrechnen(app.querySelector('[data-screen="grundrechnen"]'));
    }
  });
}

function checkGrundrechnenAnswer() {
  const g = state.game;
  const ok = g.input === g.currentTask.answerStr;
  if (ok) {
    g.correct += 1;
    g._lastSolved = `${g.currentTask.text} = ${g.currentTask.answer}`;
    g.feedback = 'ok';
    g.showingWrong = false;
    render();
    bindGrundrechnen(app.querySelector('[data-screen="grundrechnen"]'));
    setTimeout(nextGrundrechnenTask, 500);
  } else {
    g.wrong += 1;
    g._lastWrongLine = `${g.currentTask.text} = ${g.currentTask.answer}`;
    g.feedback = 'bad';
    g.showingWrong = true;
    render();
    bindGrundrechnen(app.querySelector('[data-screen="grundrechnen"]'));
    setTimeout(() => finishGrundrechnen(), 800);
  }
}

function nextGrundrechnenTask() {
  const g = state.game;
  g.taskIndex += 1;
  g.input = '';
  g.feedback = null;
  if (g.taskIndex >= g.cfg.tasks) {
    finishGrundrechnen();
    return;
  }
  g.currentTask = generateTask(g.cfg);
  render();
  bindGrundrechnen(app.querySelector('[data-screen="grundrechnen"]'));
}

function finishGrundrechnen() {
  const g = state.game;
  const passed = g.correct >= g.cfg.minCorrect && g.wrong === 0;
  state.result = {
    gameId: 'grundrechnen',
    level: g.level,
    passed,
    correct: g.correct,
    wrong: g.wrong,
  };
  if (passed) {
    state.progress = markLevelPassed('grundrechnen', g.level, state.progress);
  } else {
    saveProgress(state.progress);
  }
  state.game = null;
  navigate('ergebnis', { result: state.result });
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
  const next = r.level + 1;
  const levelBar = renderResultLevelBar(r);

  if (r.gameId === 'signal') {
    const onlyHits = r.falsch === 0 ? 'nur Treffer' : '';
    const detail = [
      r.hits > 0 ? `${r.hits} Treffer · ${r.falsch} falsch` : '',
      r.penalties > 0 ? `Frühstart: + 0,5 s Strafzeit` : '',
    ]
      .filter(Boolean)
      .join('<br/>');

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
        <p class="storage-note">Fortschritt auf dem Gerät gespeichert</p>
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
      <p class="result-detail">${r.wrong} falsch</p>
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
    case 'signal':
      html = renderSignal();
      break;
    case 'grundrechnen':
      html = renderGrundrechnen();
      break;
    case 'ergebnis':
      html = renderErgebnis();
      break;
    default:
      html = renderSpielmodus();
  }
  if (state.modal) html += renderLevelModal(state.modal);
  app.innerHTML = html;

  const screen = app.querySelector('.screen');
  if (!screen) return;
  switch (state.route) {
    case 'spielmodus':
      bindSpielmodus(app);
      break;
    case 'auswahl':
      bindAuswahl(app);
      break;
    case 'signal':
      bindSignal(app);
      break;
    case 'grundrechnen':
      bindGrundrechnen(app);
      break;
    case 'ergebnis':
      bindErgebnis(app);
      break;
  }
  if (state.modal) bindLevelModal(app, state.modal);
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    const base = import.meta.env.BASE_URL || '/';
    navigator.serviceWorker.register(`${base}sw.js`).catch(() => {});
  }
}

window.__skillcheck = { state, navigate, render, startGame };

render();
registerSW();