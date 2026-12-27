import { buildDailyChallengeConfig } from '../../lib/tageschallengeConfig.js';
import { berlinDateKey } from '../../lib/tageschallengeDate.js';
import {
  isTageschallengeDayConsumed,
  loadTageschallengeResult,
} from '../../lib/tageschallengeStorage.js';
import { renderTageschallengeEnd, renderTageschallengeStart } from './screens.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   navigate: (r: string, o?: object) => void,
 *   render: () => void,
 *   run: { startNew: () => void, cleanup: () => void },
 * }} ctx
 */
export function createTageschallengeHub(ctx) {
  function dayConfig() {
    const key = berlinDateKey();
    return buildDailyChallengeConfig(key);
  }

  function openTageschallenge() {
    const dateKey = berlinDateKey();
    const saved = loadTageschallengeResult(dateKey);
    if (saved && isTageschallengeDayConsumed(dateKey)) {
      ctx.state.tageschallenge = saved;
      ctx.navigate('tageschallenge-end');
      return;
    }
    ctx.state.tageschallenge = { config: dayConfig() };
    ctx.navigate('tageschallenge-start');
  }

  function renderStart() {
    const config = ctx.state.tageschallenge?.config ?? dayConfig();
    return renderTageschallengeStart(config);
  }

  function renderEnd() {
    const t = ctx.state.tageschallenge;
    if (!t) return renderTageschallengeStart(dayConfig());
    return renderTageschallengeEnd({
      dateKey: t.dateKey ?? berlinDateKey(),
      total: t.total ?? 0,
      maxTotal: 1000,
      placement: t.placement ?? null,
      stations: {
        scores: t.scores,
        raw: t.raw,
        played: t.stationsPlayed ?? null,
        config: t.config ?? dayConfig(),
      },
    });
  }

  function bindStart(root) {
    root.querySelector('#tc-back-spielmodus')?.addEventListener('click', () => ctx.navigate('spielmodus'));
    root.querySelector('#tc-start')?.addEventListener('click', () => ctx.run.startNew());
  }

  function bindEnd(root) {
    root.querySelector('#tc-end-done')?.addEventListener('click', () => ctx.navigate('spielmodus'));
  }

  return {
    openTageschallenge,
    renderStart,
    renderEnd,
    bindStart,
    bindEnd,
  };
}