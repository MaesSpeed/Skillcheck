/**
 * Gemeinsame Segment-Fortschrittsleiste (Signal + Grundrechnen).
 * @param {('ok'|'bad')[]} items
 */
export function renderSegmentBar(items) {
  if (!items.length) return '';
  const dense = items.length > 8;
  const gapClass = dense ? 'segment-bar--dense' : '';
  const segs = items
    .map((status) => {
      const cls = status === 'ok' ? 'segment segment--ok' : 'segment segment--bad';
      return `<div class="${cls}" aria-hidden="true"></div>`;
    })
    .join('');
  return `<div class="segment-bar ${gapClass}">${segs}</div>`;
}