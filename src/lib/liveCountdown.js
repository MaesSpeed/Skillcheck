/**
 * Animated 3 · 2 · 1 · GO countdown for Live-Duell & Gruppen-Live (shared markup/CSS).
 */

/** @param {string | null | undefined} label Step from LIVE_COUNTDOWN_STEPS / group steps */
export function liveCountdownStepKey(label) {
  if (label == null || label === '') return null;
  const raw = String(label).trim();
  if (raw.toLowerCase() === 'go') return 'go';
  if (raw === '3' || raw === '2' || raw === '1') return raw;
  return null;
}

/** @param {string | null | undefined} label */
export function liveCountdownDisplayText(label) {
  const key = liveCountdownStepKey(label);
  if (key === 'go') return 'GO';
  if (key) return key;
  return String(label ?? '');
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
}

/**
 * @param {string} label Active countdown step label (e.g. from countdownLabelAt)
 * @param {{ testId?: string }} [opts]
 */
export function renderLiveCountdown(label, opts = {}) {
  const stepKey = liveCountdownStepKey(label);
  if (!stepKey) return '';

  const testId = opts.testId ?? 'live-countdown';
  const display = liveCountdownDisplayText(label);
  const isGo = stepKey === 'go';
  const mod = isGo ? 'live-countdown--go' : `live-countdown--digit live-countdown--${stepKey}`;

  const arcSvg = isGo
    ? ''
    : `<svg class="live-countdown__arc" viewBox="0 0 220 220" aria-hidden="true">
        <circle class="live-countdown__arc-path" cx="110" cy="110" r="107" fill="none" stroke="#8bf3ff" stroke-width="3" stroke-linecap="round"></circle>
      </svg>`;

  const goFx = isGo
    ? `<div class="live-countdown__shockwave" aria-hidden="true"></div>
       <div class="live-countdown__streak" aria-hidden="true"></div>`
    : '';

  return `<div class="live-countdown ${mod}" data-testid="${esc(testId)}" data-step="${esc(stepKey)}" aria-hidden="true">
      <div class="live-countdown__frame" aria-hidden="true">
        <div class="live-countdown__ring"></div>
        ${arcSvg}
      </div>
      ${goFx}
      <p class="live-countdown__label">${esc(display)}</p>
    </div>`;
}