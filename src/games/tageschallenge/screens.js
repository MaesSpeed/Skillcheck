import { escapeHtml } from '../../ui/geoGuessScreen.js';
import { gameIcon } from '../../lib/icons.js';
import { renderLiveCountdown } from '../../lib/liveCountdown.js';
import { formatKmNumber } from '../geoGuessGen.js';
import { formatTageschallengePlacement } from '../../lib/tageschallengePlacement.js';

const STATION_META = [
  { key: 'signal', title: 'Signalwahl', altTitle: 'Signal', icon: 'signal' },
  { key: 'math', title: 'Grundrechnen', icon: 'math' },
  { key: 'simon', title: 'Simon Says', icon: 'grid' },
  { key: 'geo', title: 'Geo Guess', icon: 'globe' },
];

/** @param {string} dateKey YYYY-MM-DD */
export function formatBerlinDateLong(dateKey) {
  const [y, m, d] = String(dateKey || '').split('-').map(Number);
  if (!y || !m || !d) return '';
  const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(utc);
}

function stationTitle(row, config) {
  if (row.key === 'signal') {
    return config?.signal?.variant === 'signalwahl' ? row.title : row.altTitle;
  }
  return row.title;
}

function stationListHtml(config) {
  return STATION_META.map((row, i) => {
    const label = stationTitle(row, config);
    const tag =
      row.key === 'signal' && config?.signal?.variant === 'signalwahl'
        ? '<span class="tc-station-row__tag">mehrfarbig</span>'
        : '';
    return `
      <li class="tc-station-row" data-testid="tc-station-${row.key}">
        <span class="tc-station-row__no" aria-hidden="true">${i + 1}</span>
        <span class="tc-station-row__icon"><span class="tc-station-row__icon-ring">${gameIcon(row.icon)}</span></span>
        <span class="tc-station-row__text">
          <span class="tc-station-row__name">${escapeHtml(label)}</span>
        </span>
        ${tag}
      </li>`;
  }).join('');
}

/**
 * @param {import('../../lib/tageschallengeConfig.js').buildDailyChallengeConfig extends (k: string) => infer R ? R : never} config
 */
export function renderTageschallengeStart(config) {
  const dateLabel = formatBerlinDateLong(config?.dateKey);
  const rows = stationListHtml(config);
  return `
    <div class="screen tc-screen tc-start-screen" data-screen="tageschallenge-start" data-testid="tageschallenge-start">
      <button type="button" class="btn-close tc-start-close" id="tc-back-spielmodus" aria-label="Zurück">×</button>
      <p class="tc-kicker">SKILLCHECK</p>
      <h1 class="tc-title">Tageschallenge</h1>
      <p class="tc-date" data-testid="tc-date">${escapeHtml(dateLabel)}</p>
      <ol class="tc-station-list" aria-label="Stationen">${rows}</ol>
      <button type="button" class="btn-primary tc-start-btn" id="tc-start" data-testid="tc-start">Start</button>
    </div>`;
}

/**
 * @param {import('../../lib/tageschallengeConfig.js').buildMixConfig extends (s?: number) => infer R ? R : never} config
 */
export function renderMixStart(config) {
  const rows = stationListHtml(config);
  return `
    <div class="screen tc-screen tc-start-screen mix-start-screen" data-screen="mix-start" data-testid="mix-start">
      <button type="button" class="btn-close tc-start-close" id="mix-back-auswahl" aria-label="Zurück">×</button>
      <p class="tc-kicker">SKILLCHECK</p>
      <h1 class="tc-title">Mix</h1>
      <p class="tc-date mix-start-tagline" data-testid="mix-tagline">4 Stationen · beliebig oft</p>
      <ol class="tc-station-list" aria-label="Stationen">${rows}</ol>
      <button type="button" class="btn-primary tc-start-btn" id="mix-start-btn" data-testid="mix-start-btn">Start</button>
    </div>`;
}

/**
 * @param {Partial<Record<'signal'|'math'|'simon'|'geo', boolean>> | null | undefined} played
 */
function formatStationMetric(key, raw, played) {
  if (played && played[key] !== true) return 'nicht gespielt';
  if (!raw || typeof raw !== 'object') return '–';
  switch (key) {
    case 'signal':
      return raw.signalAvgMs != null && Number.isFinite(raw.signalAvgMs)
        ? `Ø ${Math.round(raw.signalAvgMs)} ms`
        : '–';
    case 'math':
      return `${Number(raw.mathCorrect) || 0} richtig`;
    case 'simon':
      return `Folge ${Number(raw.simonBestLength) || 0}`;
    case 'geo':
      return `${formatKmNumber(Number(raw.geoTotalKm) || 0)} km`;
    default:
      return '–';
  }
}

function placementLine(placement) {
  return formatTageschallengePlacement(placement);
}

/**
 * @param {{
 *   dateKey: string,
 *   total: number,
 *   maxTotal?: number,
 *   placement?: object | null,
 *   stations?: { scores?: Record<string, number>, raw?: Record<string, unknown>, config?: object },
 * }} opts
 */
export function renderTageschallengeEnd(opts) {
  const maxTotal = opts.maxTotal ?? 1000;
  const total = Math.round(Number(opts.total) || 0);
  const scores = opts.stations?.scores ?? {};
  const raw = opts.stations?.raw ?? {};
  const stationsPlayed = opts.stations?.played ?? null;
  const config = opts.stations?.config;
  const placeLine = placementLine(opts.placement);

  const rows = STATION_META.map((row) => {
    const label = stationTitle(row, config);
    const pts = Math.round(Number(scores[row.key]) || 0);
    const metric = formatStationMetric(row.key, raw, stationsPlayed);
    return `
      <li class="tc-end-row" data-testid="tc-end-${row.key}">
        <span class="tc-end-row__icon">${gameIcon(row.icon)}</span>
        <div class="tc-end-row__body">
          <span class="tc-end-row__name">${escapeHtml(label)}</span>
          <span class="tc-end-row__metric">${escapeHtml(metric)}</span>
        </div>
        <span class="tc-end-row__pts geo-num">${pts} <span class="tc-end-row__pts-max">/ 250</span></span>
      </li>`;
  }).join('');

  return `
    <div class="screen tc-screen tc-end-screen" data-screen="tageschallenge-end" data-testid="tageschallenge-end">
      <p class="tc-kicker">SKILLCHECK</p>
      <h1 class="tc-title">Tageschallenge</h1>
      <p class="tc-date tc-date--muted">${escapeHtml(formatBerlinDateLong(opts.dateKey))}</p>
      <div class="tc-score-hero" data-testid="tc-score-hero">
        <p class="tc-score-hero__value geo-num" data-testid="tc-total">${total}</p>
        <p class="tc-score-hero__max">von ${maxTotal}</p>
        ${placeLine ? `<p class="tc-score-hero__place" data-testid="tc-placement">${escapeHtml(placeLine)}</p>` : ''}
      </div>
      <ul class="tc-end-list" aria-label="Stationen">${rows}</ul>
      <div class="tc-friends-slot" id="tc-friends-slot" data-testid="tc-friends-slot" hidden></div>
      <button type="button" class="btn-primary tc-end-done" id="tc-end-done" data-testid="tc-end-done">Fertig</button>
    </div>`;
}

function stationEndRows(scores, raw, stationsPlayed, config) {
  return STATION_META.map((row) => {
    const label = stationTitle(row, config);
    const pts = Math.round(Number(scores[row.key]) || 0);
    const metric = formatStationMetric(row.key, raw, stationsPlayed);
    return `
      <li class="tc-end-row" data-testid="tc-end-${row.key}">
        <span class="tc-end-row__icon">${gameIcon(row.icon)}</span>
        <div class="tc-end-row__body">
          <span class="tc-end-row__name">${escapeHtml(label)}</span>
          <span class="tc-end-row__metric">${escapeHtml(metric)}</span>
        </div>
        <span class="tc-end-row__pts geo-num">${pts} <span class="tc-end-row__pts-max">/ 250</span></span>
      </li>`;
  }).join('');
}

/**
 * @param {{
 *   total: number,
 *   maxTotal?: number,
 *   isNewBest?: boolean,
 *   previousBest?: number | null,
 *   stations?: { scores?: Record<string, number>, raw?: Record<string, unknown>, config?: object, played?: object },
 * }} opts
 */
export function renderMixEnd(opts) {
  const maxTotal = opts.maxTotal ?? 1000;
  const total = Math.round(Number(opts.total) || 0);
  const scores = opts.stations?.scores ?? {};
  const raw = opts.stations?.raw ?? {};
  const stationsPlayed = opts.stations?.played ?? null;
  const config = opts.stations?.config;
  const rows = stationEndRows(scores, raw, stationsPlayed, config);
  const bestVal = opts.previousBest;
  const bestLabel = opts.isNewBest
    ? `<p class="mix-end-best mix-end-best--new" data-testid="mix-best">Neuer Bestwert!</p>`
    : bestVal != null
      ? `<p class="mix-end-best" data-testid="mix-best">Bestwert: ${Math.round(bestVal)} Pkt.</p>`
      : '';

  return `
    <div class="screen tc-screen tc-end-screen mix-end-screen" data-screen="mix-end" data-testid="mix-end">
      <p class="tc-kicker">SKILLCHECK</p>
      <h1 class="tc-title">Mix</h1>
      <p class="tc-date tc-date--muted mix-end-tagline">4 Stationen</p>
      <div class="tc-score-hero" data-testid="mix-score-hero">
        <p class="tc-score-hero__value geo-num" data-testid="mix-total">${total}</p>
        <p class="tc-score-hero__max">von ${maxTotal}</p>
        ${bestLabel}
      </div>
      <ul class="tc-end-list" aria-label="Stationen">${rows}</ul>
      <div class="mix-end-actions">
        <button type="button" class="btn-primary mix-end-again" id="mix-again" data-testid="mix-again">Nochmal</button>
        <button type="button" class="btn-secondary mix-end-back" id="mix-back" data-testid="mix-back">Zurück</button>
      </div>
    </div>`;
}

/**
 * @param {{
 *   gameName: string,
 *   badge?: string,
 *   progress: string,
 *   countdownLabel?: string | null,
 *   bodyHtml: string,
 *   screen?: string,
 *   testId?: string,
 *   closeId?: string,
 *   progressTestId?: string,
 * }} shell
 */
export function renderTageschallengePlayShell(shell) {
  const badge = shell.badge ?? 'Tageschallenge';
  const screen = shell.screen ?? 'tageschallenge-play';
  const testId = shell.testId ?? 'tageschallenge-play';
  const closeId = shell.closeId ?? 'tc-close';
  const progressTestId = shell.progressTestId ?? 'tc-progress';
  const countdown =
    shell.countdownLabel != null
      ? `<div class="tc-countdown-overlay" data-testid="tc-countdown">${renderLiveCountdown(shell.countdownLabel, { testId: 'tc-live-countdown' })}</div>`
      : '';

  return `
    <div class="screen tc-screen tc-play-screen" data-screen="${escapeHtml(screen)}" data-testid="${escapeHtml(testId)}">
      <div class="tc-play-top">
        <button type="button" class="btn-close" id="${escapeHtml(closeId)}" aria-label="Beenden">×</button>
        <p class="tc-play-game" data-testid="tc-game-name">${escapeHtml(shell.gameName)}</p>
        <div class="tc-play-meta">
          <span class="tc-play-badge">${escapeHtml(badge)}</span>
          <span class="tc-play-progress" data-testid="${escapeHtml(progressTestId)}">${escapeHtml(shell.progress)}</span>
        </div>
      </div>
      <div class="tc-play-body" id="tc-play-body">${shell.bodyHtml}</div>
      ${countdown}
    </div>`;
}