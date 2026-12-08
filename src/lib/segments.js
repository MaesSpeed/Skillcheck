/**
 * Gemeinsame Segment-Fortschrittsleiste (Signal + Grundrechnen).
 * @param {('ok'|'bad')[]} items
 * @param {number} [goal] — Mindestanzahl Treffer/richtige (leere Felder + Zielmarke)
 */
export function renderSegmentBar(items, goal) {
  const list = items ?? [];
  const hasGoal = goal != null && goal > 0;
  const okCount = list.filter((s) => s === 'ok').length;
  const todo = hasGoal ? Math.max(0, goal - okCount) : 0;
  const totalFields = list.length + todo;
  const dense = totalFields > 8;
  const gapClass = dense ? 'segment-bar--dense' : '';
  if (!list.length && !hasGoal) {
    return `<div class="segment-bar segment-bar--empty ${gapClass}" aria-hidden="true"></div>`;
  }
  const segs = list
    .map((status) => {
      const cls = status === 'ok' ? 'segment segment--ok' : 'segment segment--bad';
      return `<div class="${cls}" aria-hidden="true"></div>`;
    })
    .join('');
  const todoSegs = hasGoal
    ? Array.from({ length: todo }, () => '<div class="segment segment--todo" aria-hidden="true"></div>').join('')
    : '';
  const mark = hasGoal ? '<span class="lz-goal-mark" aria-hidden="true"></span>' : '';
  return `<div class="segment-bar ${gapClass}">${segs}${todoSegs}${mark}</div>`;
}

/**
 * Rechenketten: ein Segment pro Ziellänge (3 … goal), beschriftet.
 * @param {number[]} achievedLengths — geschaffte Kettenlängen
 * @param {number} minLen — Startlänge (immer 3)
 * @param {number} goalLen — Ziellänge des Levels
 */
export function renderKetteLengthBar(achievedLengths, minLen, goalLen) {
  const achieved = new Set(achievedLengths ?? []);
  const segs = [];
  for (let len = minLen; len <= goalLen; len++) {
    const cls = achieved.has(len) ? 'segment segment--ok' : 'segment';
    const wrapCls = len === goalLen ? 'kette-seg-wrap kette-seg-wrap--goal' : 'kette-seg-wrap';
    segs.push(
      `<div class="${wrapCls}"><div class="${cls}" aria-hidden="true"></div><span class="kette-seg-label">${len}</span></div>`
    );
  }
  const dense = goalLen - minLen + 1 > 5 ? 'segment-bar--dense' : '';
  return `<div class="segment-bar segment-bar--kette ${dense}">${segs.join('')}</div>`;
}