/** Startsignal A1 (Glas/Chrom), vollflächig: 0,1 s Pause + 0,7 s Animation */
export const START_SIGNAL_DELAY_MS = 100;
export const START_SIGNAL_ANIM_MS = 700;
export const START_SIGNAL_TOTAL_MS = START_SIGNAL_DELAY_MS + START_SIGNAL_ANIM_MS;

export function renderStartSignalOverlay() {
  return `
    <div class="start-signal" aria-hidden="true" data-testid="start-signal">
      <div class="start-signal__scrim"></div>
      <div class="start-signal__streak"></div>
      <div class="start-signal__ghost start-signal__ghost--1">GO</div>
      <div class="start-signal__ghost start-signal__ghost--2">GO</div>
      <div class="start-signal__ghost start-signal__ghost--3">GO</div>
      <p class="start-signal__go">GO</p>
    </div>`;
}
