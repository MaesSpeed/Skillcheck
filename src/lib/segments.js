/**
 * Gemeinsame Segment-Fortschrittsleiste (Signal + Grundrechnen).
 * @param {('ok'|'bad')[]} items
 */
export function renderSegmentBar(items) {
  const list = items ?? [];
  const dense = list.length > 8;
  const gapClass = dense ? 'segment-bar--dense' : '';
  if (!list.length) {
    return `<div class="segment-bar segment-bar--empty ${gapClass}" aria-hidden="true"></div>`;
  }
  const segs = list
    .map((status) => {
      const cls = status === 'ok' ? 'segment segment--ok' : 'segment segment--bad';
      return `<div class="${cls}" aria-hidden="true"></div>`;
    })
    .join('');
  return `<div class="segment-bar ${gapClass}">${segs}</div>`;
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
    segs.push(
      `<div class="kette-seg-wrap"><div class="${cls}" aria-hidden="true"></div><span class="kette-seg-label">${len}</span></div>`
    );
  }
  const dense = goalLen - minLen + 1 > 5 ? 'segment-bar--dense' : '';
  return `<div class="segment-bar segment-bar--kette ${dense}">${segs.join('')}</div>`;
}