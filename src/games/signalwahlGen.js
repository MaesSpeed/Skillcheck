/** Ziel- und Ablenkfaben für Signalwahl */
export const TARGET_LEFT = 'left';
export const TARGET_RIGHT = 'right';
export const KIND_DISTRACT = 'distract';

export const COLOR_LEFT = '#FF8A3D';
export const COLOR_RIGHT = '#4F86FF';
export const DISTRACT_COLORS = ['#A66BFF', '#FF7EB9', '#5EEBC6'];

const MAX_SAME_TARGET_RUN = 3;

/**
 * @param {number} distractShare 0..1
 * @param {{ lastTargets: string[], rng?: () => number }} state
 * @returns {{ kind: 'left'|'right'|'distract', color: string }}
 */
export function pickNextSignal(distractShare, state = { lastTargets: [] }) {
  const rng = state.rng ?? Math.random;
  const roll = rng();

  if (roll < distractShare) {
    const idx = Math.floor(rng() * DISTRACT_COLORS.length);
    return { kind: KIND_DISTRACT, color: DISTRACT_COLORS[idx] };
  }

  const side = pickTargetSide(state.lastTargets, rng);
  return {
    kind: side,
    color: side === TARGET_LEFT ? COLOR_LEFT : COLOR_RIGHT,
  };
}

function pickTargetSide(lastTargets, rng) {
  const recent = lastTargets.filter((k) => k === TARGET_LEFT || k === TARGET_RIGHT);
  let left = 0;
  let right = 0;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    if (recent[i] === TARGET_LEFT) {
      if (right) break;
      left += 1;
    } else if (recent[i] === TARGET_RIGHT) {
      if (left) break;
      right += 1;
    }
  }

  const candidates = [];
  if (left < MAX_SAME_TARGET_RUN) candidates.push(TARGET_LEFT);
  if (right < MAX_SAME_TARGET_RUN) candidates.push(TARGET_RIGHT);
  if (!candidates.length) {
    return rng() < 0.5 ? TARGET_LEFT : TARGET_RIGHT;
  }
  return candidates[Math.floor(rng() * candidates.length)];
}

/** Record target kind for streak tracking (distracts do not break alternation logic). */
export function noteSignal(state, signal) {
  if (signal.kind === TARGET_LEFT || signal.kind === TARGET_RIGHT) {
    state.lastTargets = [...(state.lastTargets || []), signal.kind];
  }
}

export function validateGeneratorStats(samples, distractShare, tolerance = 0.08) {
  let distracts = 0;
  let left = 0;
  let right = 0;
  let maxRun = 0;
  let run = 0;
  let last = null;

  const state = { lastTargets: [] };
  for (let i = 0; i < samples; i += 1) {
    const sig = pickNextSignal(distractShare, state);
    noteSignal(state, sig);
    if (sig.kind === KIND_DISTRACT) distracts += 1;
    else if (sig.kind === TARGET_LEFT) left += 1;
    else right += 1;

    if (sig.kind === TARGET_LEFT || sig.kind === TARGET_RIGHT) {
      if (sig.kind === last) run += 1;
      else run = 1;
      last = sig.kind;
      if (run > maxRun) maxRun = run;
    }
  }

  const distractRatio = distracts / samples;
  const okShare = Math.abs(distractRatio - distractShare) <= tolerance;
  const okSides = left > 0 && right > 0;
  const okRun = maxRun <= MAX_SAME_TARGET_RUN;
  return { okShare, okSides, okRun, distractRatio, left, right, maxRun };
}