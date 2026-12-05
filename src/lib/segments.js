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