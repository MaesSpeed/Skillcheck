import assert from 'node:assert/strict';
import { renderLiveDuellLobby } from '../src/games/liveDuellScreens.js';
import { renderGroupLiveLobbyScreen } from '../src/ui/groupLobby.js';

function liveHubRenderOpts(state) {
  const slideIn = !!state.liveHubSlideIn;
  state.liveHubSlideIn = false;
  return { slideIn };
}

const lobbyNoAnim = renderLiveDuellLobby({ slideIn: false });
assert.ok(!/\blive-duell-screen slide-in\b/.test(lobbyNoAnim));
assert.ok(lobbyNoAnim.includes('live-duell-screen'));

const lobbyAnim = renderLiveDuellLobby({ slideIn: true });
assert.ok(/\blive-duell-screen slide-in\b/.test(lobbyAnim));

const groupNoAnim = renderGroupLiveLobbyScreen({ entrySegment: '', bodyHtml: '', slideIn: false });
assert.ok(!groupNoAnim.includes('slide-in'));

const state = { liveHubSlideIn: true };
const first = liveHubRenderOpts(state);
assert.equal(first.slideIn, true);
assert.equal(state.liveHubSlideIn, false);
const second = liveHubRenderOpts(state);
assert.equal(second.slideIn, false);

const rerender = renderLiveDuellLobby({ ...second });
assert.ok(!/\blive-duell-screen slide-in\b/.test(rerender));

console.log('liveDuellScreens tests passed');