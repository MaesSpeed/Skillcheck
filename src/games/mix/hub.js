import { buildMixConfig, randomMixSeed } from '../../lib/tageschallengeConfig.js';
import { loadMixBest, saveMixBest } from '../../lib/mixStorage.js';
import { renderMixEnd, renderMixStart } from '../tageschallenge/screens.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   navigate: (r: string, o?: object) => void,
 *   render: () => void,
 *   run: { startNew: () => void, cleanup: () => void },
 * }} ctx
 */
export function createMixHub(ctx) {
  function previewConfig() {
    return buildMixConfig(randomMixSeed());
  }

  function openMix() {
    ctx.state.mix = { config: previewConfig() };
    ctx.navigate('mix-start');
  }

  function applyMixResult(result) {
    const prev = loadMixBest();
    const total = Math.round(Number(result.total) || 0);
    const isNewBest = prev == null || total > prev;
    if (isNewBest) saveMixBest(total);
    const enriched = {
      ...result,
      isNewBest,
      previousBest: isNewBest ? prev : prev,
      bestValue: isNewBest ? total : prev,
    };
    ctx.state.mix = enriched;
    return enriched;
  }

  function renderStart() {
    const config = ctx.state.mix?.config ?? previewConfig();
    return renderMixStart(config);
  }

  function renderEnd() {
    const t = ctx.state.mix;
    if (!t?.scores) return renderMixStart(previewConfig());
    return renderMixEnd({
      total: t.total ?? 0,
      maxTotal: 1000,
      isNewBest: t.isNewBest,
      previousBest: t.bestValue ?? loadMixBest(),
      stations: {
        scores: t.scores,
        raw: t.raw,
        played: t.stationsPlayed ?? null,
        config: t.config,
      },
    });
  }

  function bindStart(root) {
    root.querySelector('#mix-back-auswahl')?.addEventListener('click', () => ctx.navigate('auswahl'));
    root.querySelector('#mix-start-btn')?.addEventListener('click', () => ctx.run.startNew());
  }

  function bindEnd(root) {
    root.querySelector('#mix-again')?.addEventListener('click', () => ctx.run.startNew());
    root.querySelector('#mix-back')?.addEventListener('click', () => ctx.navigate('auswahl'));
  }

  return {
    openMix,
    applyMixResult,
    renderStart,
    renderEnd,
    bindStart,
    bindEnd,
  };
}