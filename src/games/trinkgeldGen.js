/**
 * Trinkgeld: Rechnung mit Cent, Zahlung in vollen Euro, Trinkgeld 8–12 %.
 */

export function tipPercent(billCents, payEuro) {
  const tip = payEuro * 100 - billCents;
  if (tip <= 0) return -1;
  return (tip / billCents) * 100;
}

export function isValidTip(billCents, payEuro) {
  const pct = tipPercent(billCents, payEuro);
  return pct >= 8 && pct <= 12;
}

export function formatBillEuro(billCents) {
  const euros = Math.floor(billCents / 100);
  const cents = billCents % 100;
  return `${euros},${String(cents).padStart(2, '0')} €`;
}

export function formatPayEuro(payEuro) {
  return `${payEuro} €`;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function minPayEuro(billCents) {
  return Math.ceil((billCents * 1.08) / 100);
}

function maxPayEuro(billCents) {
  return Math.floor((billCents * 1.12) / 100);
}

function validPayEuros(billCents) {
  const lo = minPayEuro(billCents);
  const hi = maxPayEuro(billCents) + 3;
  const out = [];
  for (let e = lo; e <= hi; e++) {
    if (isValidTip(billCents, e)) out.push(e);
  }
  return out;
}

function pickDistractors(billCents, correct) {
  const order = [];
  for (let d = 1; d <= 6; d++) {
    order.push(correct - d, correct + d);
  }
  const picks = [];
  for (const e of order) {
    if (e <= 0) continue;
    if (e === correct) continue;
    if (!isValidTip(billCents, e) && !picks.includes(e)) picks.push(e);
    if (picks.length >= 2) break;
  }
  if (picks.length < 2) {
    for (let e = Math.max(1, correct - 10); e <= correct + 10; e++) {
      if (e === correct) continue;
      if (!isValidTip(billCents, e) && !picks.includes(e)) picks.push(e);
      if (picks.length >= 2) break;
    }
  }
  return picks.slice(0, 2);
}

function randomBillCents(cfg) {
  const min = Math.round(cfg.billMin * 100);
  const max = Math.round(cfg.billMax * 100);
  for (let attempt = 0; attempt < 80; attempt++) {
    let cents = min + Math.floor(Math.random() * (max - min + 1));
    if (cents % 100 === 0) {
      cents += 10 + Math.floor(Math.random() * 89);
      if (cents > max) cents -= 100;
    }
    if (cents < min || cents > max) continue;
    const valids = validPayEuros(cents);
    if (!valids.length) continue;
    const correct = valids[Math.floor(Math.random() * valids.length)];
    const distractors = pickDistractors(cents, correct);
    if (distractors.length < 2) continue;
    return { billCents: cents, correct, distractors };
  }
  return null;
}

export function buildTask(billCents, correctEuro, wrongEuros) {
  const options = shuffle([correctEuro, wrongEuros[0], wrongEuros[1]]);
  return {
    billCents,
    billLabel: formatBillEuro(billCents),
    options,
    correctEuro,
    correctIndex: options.indexOf(correctEuro),
  };
}

export function generateTrinkgeldTask(cfg) {
  const raw = randomBillCents(cfg);
  if (!raw) {
    const billCents = Math.round(4.6 * 100);
    return buildTask(billCents, 5, [6, 7]);
  }
  return buildTask(raw.billCents, raw.correct, raw.distractors);
}

/** Prüft: genau eine Option im 8–12-%-Bereich. */
export function validateTrinkgeldTask(task) {
  if (!task?.options || task.options.length !== 3) return false;
  const valid = task.options.filter((e) => isValidTip(task.billCents, e));
  if (valid.length !== 1) return false;
  if (valid[0] !== task.correctEuro) return false;
  return task.correctIndex === task.options.indexOf(task.correctEuro);
}