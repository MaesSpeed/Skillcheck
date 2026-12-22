import assert from 'node:assert/strict';
import { renderInlineSignalCircle } from '../src/ui/inlineSignalCircle.js';
import { renderLiveDuellSpiel } from '../src/games/liveDuellScreens.js';
import { renderGroupLiveSpiel } from '../src/ui/groupGameScreen.js';
import { createLiveGameViewModel } from '../src/lib/liveDuellGame.js';
import { createGroupGameViewModel } from '../src/lib/groupRoomGame.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const wait = renderInlineSignalCircle({ centerMode: 'wait', centerText: 'Warte …', signalActive: false });
record('wait: gestrichelter Kreis', wait.html.includes('signal-circle--inline wait'));
record('wait: Text im Kreis', wait.html.includes('Warte'));

const signal = renderInlineSignalCircle({ centerMode: 'signal', signalActive: true, centerText: '' });
record('signal: blauer Glow', signal.html.includes('signal-circle--inline active'));

const result = renderInlineSignalCircle({ centerMode: 'result', centerText: '214 ms', signalActive: false });
record('result: time-ms', result.html.includes('time-ms') && result.html.includes('214 ms'));
record('result: locked', result.locked === true);

const early = renderInlineSignalCircle({ centerMode: 'result', centerText: 'zu früh', signalActive: false });
record('früh: shake', early.html.includes('shake'));
record('früh: Hinweis', early.html.includes('Zu früh'));

const liveWait = createLiveGameViewModel();
liveWait.phase = 'wait';
liveWait.centerMode = 'wait';
const liveHtml = renderLiveDuellSpiel(liveWait);
record('live-duell wait testid', liveHtml.includes('data-testid="live-signal"'));
record('live-duell signal-circle', liveHtml.includes('signal-circle--inline'));

const liveSig = { ...liveWait, phase: 'signal', centerMode: 'signal', signalActive: true };
record('live-duell aktiv', renderLiveDuellSpiel(liveSig).includes('signal-circle--inline active'));

const groupWait = createGroupGameViewModel();
groupWait.centerMode = 'wait';
const groupHtml = renderGroupLiveSpiel(groupWait);
record('group wait', groupHtml.includes('data-testid="group-signal"'));
record('group größe', groupHtml.includes('signal-circle--inline-group'));

console.log('liveSignalCircle tests passed');