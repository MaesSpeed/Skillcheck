import { buildMixConfig, randomMixSeed } from '../../lib/tageschallengeConfig.js';
import { createTageschallengeRun } from '../tageschallenge/run.js';

/**
 * @param {Parameters<typeof createTageschallengeRun>[0]} ctx
 * @param {() => { applyMixResult: (r: Record<string, unknown>) => void }} getHub
 */
export function createMixRun(ctx, getHub) {
  return createTageschallengeRun(ctx, {
    mode: 'mix',
    badge: 'MIX',
    playRoute: 'mix-play',
    endRoute: 'mix-end',
    exitRoute: 'auswahl',
    stateRunKey: 'mixRun',
    buildConfig: () => buildMixConfig(randomMixSeed()),
    onComplete: (result) => {
      getHub().applyMixResult(result);
    },
    playShell: {
      screen: 'mix-play',
      testId: 'mix-play',
      closeId: 'mix-close',
      progressTestId: 'mix-progress',
    },
  });
}