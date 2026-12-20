import assert from 'node:assert/strict';
import {
  liveCountdownDisplayText,
  liveCountdownStepKey,
  renderLiveCountdown,
} from '../src/lib/liveCountdown.js';
import { renderLiveDuellSpiel } from '../src/games/liveDuellScreens.js';
import { renderGroupLiveSpiel } from '../src/ui/groupGameScreen.js';
import { createLiveGameViewModel } from '../src/lib/liveDuellGame.js';
import { createGroupGameViewModel } from '../src/lib/groupRoomGame.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

record('step key digits', liveCountdownStepKey('3') === '3' && liveCountdownStepKey('1') === '1');
record('step key go', liveCountdownStepKey('Go') === 'go');
record('display GO uppercase', liveCountdownDisplayText('Go') === 'GO');
record('display digit', liveCountdownDisplayText('2') === '2');

const digit3 = renderLiveCountdown('3', { testId: 'live-countdown' });
record('digit markup root', digit3.includes('class="live-countdown live-countdown--digit live-countdown--3"'));
record('digit has ring and arc', digit3.includes('live-countdown__ring') && digit3.includes('live-countdown__arc-path'));
record('digit no go fx', !digit3.includes('live-countdown__shockwave') && !digit3.includes('live-countdown__streak'));
record('digit data-step', digit3.includes('data-step="3"'));

const go = renderLiveCountdown('Go', { testId: 'live-countdown' });
record('go modifier', go.includes('live-countdown--go') && go.includes('data-step="go"'));
record('go label text', go.includes('>GO</p>'));
record('go shockwave and streak', go.includes('live-countdown__shockwave') && go.includes('live-countdown__streak'));
record('go no arc', !go.includes('live-countdown__arc-path'));

const intensity2 = renderLiveCountdown('2');
record('intensity class 2', intensity2.includes('live-countdown--2'));

const liveView = createLiveGameViewModel();
liveView.phase = 'countdown';
liveView.countdownLabel = 'Go';
const liveScreen = renderLiveDuellSpiel(liveView);
record(
  'live duell screen embeds animated countdown',
  liveScreen.includes('data-testid="live-countdown"') && liveScreen.includes('live-countdown--go'),
);

const groupView = createGroupGameViewModel();
groupView.phase = 'countdown';
groupView.countdownLabel = '1';
const groupScreen = renderGroupLiveSpiel(groupView);
record(
  'group screen embeds animated countdown',
  groupScreen.includes('data-testid="group-countdown"') && groupScreen.includes('live-countdown--1'),
);

console.log('liveCountdown tests passed');