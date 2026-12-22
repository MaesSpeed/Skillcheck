function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
}

/**
 * Live-Signal-Kreis wie „Allgemein“, eingebettet im Flex-Layout (nicht fixed).
 * @param {{
 *   centerMode?: string,
 *   centerText?: string,
 *   signalActive?: boolean,
 *   showOwnBallResult?: boolean,
 *   centerBallText?: string,
 *   ripple?: boolean,
 * }} view
 * @param {{ signalTestId?: string, resultTestId?: string, size?: 'live' | 'group' }} [opts]
 * @returns {{ html: string, locked: boolean } | null}
 */
export function renderInlineSignalCircle(view, opts = {}) {
  const signalTestId = opts.signalTestId || 'live-signal';
  const resultTestId = opts.resultTestId || 'live-signal-result';
  const sizeMod = opts.size === 'group' ? ' signal-circle--inline-group' : '';

  const rawText = view.showOwnBallResult ? view.centerBallText : view.centerText;
  const text = String(rawText ?? '').trim();
  const normalized = text.toLowerCase();
  const centerMode = view.centerMode;

  let circleCls = `signal-circle signal-circle--inline wait${sizeMod}`;
  let content = 'Warte …';
  let testId = signalTestId;
  let hint = '';
  let locked = false;

  if (normalized === 'zu früh') {
    circleCls = `signal-circle signal-circle--inline wait shake${sizeMod}`;
    content = '';
    hint = '<p class="signal-hint signal-hint--early signal-hint--inline">Zu früh</p>';
  } else if (view.signalActive || centerMode === 'signal') {
    circleCls = `signal-circle signal-circle--inline active${view.ripple ? ' ripple' : ''}${sizeMod}`;
    content = '';
  } else if (/^\d+\s*ms$/i.test(text) || text === '– ms' || (centerMode === 'result' && text && text !== 'Warte …')) {
    const label = /ms$/i.test(text) || text === '– ms' ? text : text;
    circleCls = `signal-circle signal-circle--inline active${sizeMod}`;
    content = `<span class="time-ms">${escapeHtml(label)}</span>`;
    testId = resultTestId;
    locked = true;
  } else if (view.showOwnBallResult && text) {
    circleCls = `signal-circle signal-circle--inline active${sizeMod}`;
    content = `<span class="time-ms">${escapeHtml(text)}</span>`;
    testId = resultTestId;
    locked = true;
  } else if (centerMode === 'wait' || !text || text === 'Warte …') {
    circleCls = `signal-circle signal-circle--inline wait${sizeMod}`;
    content = 'Warte …';
  } else {
    circleCls = `signal-circle signal-circle--inline active${sizeMod}`;
    content = `<span class="time-ms">${escapeHtml(text)}</span>`;
    testId = resultTestId;
    locked = true;
  }

  return {
    html: `<div class="live-inline-signal">${hint}<div class="${circleCls}" data-testid="${testId}">${content}</div></div>`,
    locked,
  };
}