function randIntRng(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function pickRng(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

/**
 * @param {object} config Level-Konfiguration (ops, digits, …)
 * @param {() => number} rng Zufall 0..1
 */
export function generateTaskSeeded(config, rng) {
  const { ops, digits } = config;
  const op = pickRng(rng, ops);
  let a, b, answer, displayOp;

  const max = digits === 1 ? 9 : digits === 2 ? 99 : 999;
  const min = digits === 1 ? 1 : digits === 2 ? 10 : 100;

  switch (op) {
    case '+':
      a = randIntRng(rng, min, max);
      b = randIntRng(rng, min, max);
      answer = a + b;
      displayOp = '+';
      break;
    case '-':
      a = randIntRng(rng, min, max);
      b = randIntRng(rng, min, Math.min(a, max));
      answer = a - b;
      displayOp = '−';
      break;
    case '×':
      a = randIntRng(rng, digits === 1 ? 2 : 10, digits === 1 ? 9 : 24);
      b = randIntRng(rng, 2, digits === 1 ? 9 : 12);
      answer = a * b;
      displayOp = '×';
      break;
    case '÷':
      b = randIntRng(rng, 2, 12);
      answer = randIntRng(rng, 2, digits === 1 ? 9 : 24);
      a = b * answer;
      displayOp = '÷';
      break;
    case '%': {
      const pct = pickRng(rng, [10, 20, 25, 50]);
      a = randIntRng(rng, 10, 200) * 10;
      answer = Math.round((a * pct) / 100);
      return {
        text: `${a} · ${pct} %`,
        answer,
        answerStr: String(answer),
        op,
        digits,
      };
    }
    default:
      a = 1;
      b = 1;
      answer = 2;
      displayOp = '+';
      op = '+';
  }

  return {
    text: `${a} ${displayOp} ${b}`,
    answer,
    answerStr: String(answer),
    op,
    digits,
  };
}

export function generateTask(config) {
  return generateTaskSeeded(config, Math.random);
}