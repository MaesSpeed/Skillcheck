function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

const DISPLAY_OP = { '+': '+', '-': '−', '×': '×', '÷': '÷' };

export function applyOp(current, op, operand) {
  switch (op) {
    case '+':
      return current + operand;
    case '-':
      return current - operand;
    case '×':
      return current * operand;
    case '÷':
      return current / operand;
    default:
      return current;
  }
}

function tryStep(current, op, config) {
  let operand;
  switch (op) {
    case '+':
      operand = randInt(config.stepMin, config.stepMax);
      break;
    case '-':
      operand = randInt(config.stepMin, Math.min(config.stepMax, current - 1));
      if (operand < config.stepMin) return null;
      break;
    case '×':
      operand = randInt(config.mulMin, config.mulMax);
      break;
    case '÷': {
      const divisors = [];
      for (let d = config.divMin; d <= config.divMax; d++) {
        if (current % d === 0 && current / d >= 1) divisors.push(d);
      }
      if (!divisors.length) return null;
      operand = pick(divisors);
      break;
    }
    default:
      return null;
  }
  const next = applyOp(current, op, operand);
  if (!Number.isInteger(next) || next <= 0) return null;
  if (config.maxIntermediate != null && next > config.maxIntermediate) return null;
  return { op, operand, displayOp: DISPLAY_OP[op], next };
}

function buildSummary(start, steps, answer) {
  let line = String(start);
  for (const s of steps) {
    line += ` ${s.displayOp} ${s.operand}`;
  }
  return `${line} = ${answer}`;
}

function buildDisplay(start, steps) {
  const items = [{ kind: 'num', text: String(start) }];
  for (const s of steps) {
    items.push({ kind: 'step', text: `${s.displayOp} ${s.operand}` });
  }
  return items;
}

/**
 * Erzeugt eine Kette mit `length` sichtbaren Schritten (Startzahl zählt mit).
 * Linke-nach-rechts-Auswertung; Zwischenergebnisse positiv und ganzzahlig.
 */
export function generateChain(config, length) {
  const ops = config.ops;
  for (let attempt = 0; attempt < 600; attempt++) {
    const steps = [];
    let start = randInt(config.startMin, config.startMax);
    let current = start;
  let ok = true;
    for (let i = 1; i < length; i++) {
      const shuffled = [...ops].sort(() => Math.random() - 0.5);
      let step = null;
      for (const op of shuffled) {
        step = tryStep(current, op, config);
        if (step) break;
      }
      if (!step) {
        ok = false;
        break;
      }
      steps.push({
        op: step.op,
        operand: step.operand,
        displayOp: step.displayOp,
      });
      current = step.next;
    }
    if (!ok || steps.length !== length - 1) continue;
    const answer = current;
    return {
      start,
      steps,
      answer,
      answerStr: String(answer),
      display: buildDisplay(start, steps),
      summary: buildSummary(start, steps, answer),
    };
  }
  return generateChainFallback(config, length);
}

function generateChainFallback(config, length) {
  const ops = config.ops.filter((o) => o === '+' || o === '-');
  const useOps = ops.length ? ops : ['+'];
  const steps = [];
  let start = randInt(config.startMin, Math.min(config.startMax, 9));
  let current = start;
  for (let i = 1; i < length; i++) {
    const op = pick(useOps);
    let step = tryStep(current, op, config);
    if (!step && op === '-') step = tryStep(current, '+', config);
    if (!step) {
      step = { op: '+', operand: 1, displayOp: '+', next: current + 1 };
    }
    steps.push({ op: step.op, operand: step.operand, displayOp: step.displayOp });
    current = step.next ?? applyOp(current, step.op, step.operand);
  }
  const answer = current;
  return {
    start,
    steps,
    answer,
    answerStr: String(answer),
    display: buildDisplay(start, steps),
    summary: buildSummary(start, steps, answer),
  };
}

/** Schwierigkeit für Rechenketten Endlos nach Kettenlänge (Draft-Kurve). */
export function endlessChainConfig(length) {
  const len = Math.max(3, Math.floor(length));
  if (len <= 4) {
    return {
      ops: ['+', '-'],
      startMin: 2,
      startMax: 9,
      stepMin: 1,
      stepMax: 9,
      maxIntermediate: 20,
    };
  }
  if (len <= 6) {
    return {
      ops: ['+', '-'],
      startMin: 2,
      startMax: 9,
      stepMin: 1,
      stepMax: 9,
      maxIntermediate: 25,
    };
  }
  if (len <= 8) {
    return {
      ops: ['+', '-', '×'],
      startMin: 2,
      startMax: 12,
      stepMin: 1,
      stepMax: 12,
      mulMin: 2,
      mulMax: 5,
      maxIntermediate: 40,
    };
  }
  if (len <= 10) {
    return {
      ops: ['+', '-', '×'],
      startMin: 2,
      startMax: 12,
      stepMin: 1,
      stepMax: 14,
      mulMin: 2,
      mulMax: 5,
      maxIntermediate: 48,
    };
  }
  if (len <= 12) {
    return {
      ops: ['+', '-', '×'],
      startMin: 2,
      startMax: 14,
      stepMin: 1,
      stepMax: 16,
      mulMin: 2,
      mulMax: 6,
      maxIntermediate: 55,
    };
  }
  if (len <= 14) {
    return {
      ops: ['+', '-', '×', '÷'],
      startMin: 4,
      startMax: 25,
      stepMin: 1,
      stepMax: 20,
      mulMin: 2,
      mulMax: 6,
      divMin: 2,
      divMax: 6,
      maxIntermediate: 80,
    };
  }
  if (len <= 16) {
    return {
      ops: ['+', '-', '×', '÷'],
      startMin: 4,
      startMax: 28,
      stepMin: 1,
      stepMax: 22,
      mulMin: 2,
      mulMax: 7,
      divMin: 2,
      divMax: 6,
      maxIntermediate: 90,
    };
  }
  if (len <= 18) {
    return {
      ops: ['+', '-', '×', '÷'],
      startMin: 4,
      startMax: 30,
      stepMin: 1,
      stepMax: 24,
      mulMin: 2,
      mulMax: 8,
      divMin: 2,
      divMax: 6,
      maxIntermediate: 100,
    };
  }
  const extraPairs = Math.floor((len - 19) / 2);
  const stepMax = Math.min(32, 24 + extraPairs);
  const mulMax = len >= 21 ? Math.min(9, 8 + Math.floor((len - 21) / 2)) : 8;
  const divMax = len >= 21 ? Math.min(9, 6 + Math.floor((len - 21) / 2)) : 6;
  const maxIntermediate = Math.min(200, 100 + extraPairs * 10);
  return {
    ops: ['+', '-', '×', '÷'],
    startMin: 4,
    startMax: 30,
    stepMin: 1,
    stepMax,
    mulMin: 2,
    mulMax,
    divMin: 2,
    divMax,
    maxIntermediate,
  };
}

/** Prüft eine Kette auf gültige Zwischenwerte (für Tests). */
export function validateChain(chain, config) {
  let current = chain.start;
  if (current <= 0 || !Number.isInteger(current)) return false;
  for (const s of chain.steps) {
    const prev = current;
    current = applyOp(current, s.op, s.operand);
    if (!Number.isInteger(current) || current <= 0) return false;
    if (config.maxIntermediate != null && current > config.maxIntermediate) return false;
    if (s.op === '÷' && prev % s.operand !== 0) return false;
  }
  return current === chain.answer && chain.answerStr === String(chain.answer);
}