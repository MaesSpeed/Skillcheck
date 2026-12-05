function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function generateTask(config) {
  const { ops, digits } = config;
  const op = pick(ops);
  let a, b, answer, displayOp;

  const max = digits === 1 ? 9 : digits === 2 ? 99 : 999;
  const min = digits === 1 ? 1 : digits === 2 ? 10 : 100;

  switch (op) {
    case '+':
      a = randInt(min, max);
      b = randInt(min, max);
      answer = a + b;
      displayOp = '+';
      break;
    case '-':
      a = randInt(min, max);
      b = randInt(min, Math.min(a, max));
      answer = a - b;
      displayOp = '−';
      break;
    case '×':
      a = randInt(digits === 1 ? 2 : 10, digits === 1 ? 9 : 24);
      b = randInt(2, digits === 1 ? 9 : 12);
      answer = a * b;
      displayOp = '×';
      break;
    case '÷':
      b = randInt(2, 12);
      answer = randInt(2, digits === 1 ? 9 : 24);
      a = b * answer;
      displayOp = '÷';
      break;
  case '%': {
      const pct = pick([10, 20, 25, 50]);
      a = randInt(10, 200) * 10;
      answer = Math.round((a * pct) / 100);
      return {
        text: `${a} · ${pct} %`,
        answer,
        answerStr: String(answer),
      };
    }
    default:
      a = 1;
      b = 1;
      answer = 2;
      displayOp = '+';
  }

  return {
    text: `${a} ${displayOp} ${b}`,
    answer,
    answerStr: String(answer),
  };
}