import { duelRowSubtitle, isDuelUnseen } from '../lib/remoteDuelGroups.js';

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function duelRow(d, { section, action, disabled, loadFailed, testId }) {
  const name = escapeHtml(String(d.opponent_name || 'Gegner').trim() || 'Gegner');
  const initial = escapeHtml(
    String(d.opponent_name || 'G').trim().charAt(0).toUpperCase() || 'G'
  );
  const neu = isDuelUnseen(d) ? '<span class="remote-duel-neu" data-testid="remote-duel-neu">NEU</span>' : '';
  let sub = duelRowSubtitle(d, section);
  if (loadFailed && section === 'dran') sub = 'Konnte nicht laden · Tippen';
  const dis = disabled ? ' disabled' : '';
  const id = d.duel_id;
  const retryCls = loadFailed ? ' remote-duel-row--retry' : '';
  const aria = section === 'dran' ? `Du bist dran gegen ${d.opponent_name || 'Gegner'}` : undefined;
  return `<button type="button" class="remote-duel-row progress-card${retryCls}" data-remote-duel-id="${id}" data-remote-duel-action="${action}" data-testid="${testId}"${dis}${aria ? ` aria-label="${escapeHtml(aria)}"` : ''}>
    <div class="remote-run-card__row">
      <div class="remote-run-card__avatar remote-run-card__avatar--opp" aria-hidden="true">${initial}</div>
      <div class="remote-run-card__text">
        <div class="remote-run-card__title remote-duel-row__title">${name}${neu}</div>
        <div class="remote-run-card__sub">${escapeHtml(sub)}</div>
      </div>
    </div>
  </button>`;
}

function sectionBlock(title, rowsHtml, testId) {
  if (!rowsHtml) return '';
  return `<section class="remote-hub-section" data-testid="${testId}">
    <h2 class="remote-hub-section__title">${escapeHtml(title)}</h2>
    <div class="remote-hub-section__list">${rowsHtml}</div>
  </section>`;
}

export function renderRemoteDuelOverviewSections(groups, { blockActions = false, turnMeta = {} } = {}) {
  const dranRows = (groups.dran || [])
    .map((d) => {
      const meta = turnMeta[d.duel_id] || {};
      return duelRow(d, {
        section: 'dran',
        action: 'play',
        disabled: blockActions,
        loadFailed: meta.loadFailed,
        testId: 'remote-turn-row',
      });
    })
    .join('');
  const waitRows = (groups.waiting || [])
    .map((d) =>
      duelRow(d, {
        section: 'waiting',
        action: 'none',
        disabled: false,
        loadFailed: false,
        testId: 'remote-duel-wait-row',
      })
    )
    .join('');
  const doneRows = (groups.done || [])
    .map((d) =>
      duelRow(d, {
        section: 'done',
        action: 'result',
        disabled: blockActions,
        loadFailed: false,
        testId: 'remote-duel-done-row',
      })
    )
    .join('');
  return (
    sectionBlock('Du bist dran', dranRows, 'remote-hub-section-dran') +
    sectionBlock('Wartet auf Gegner', waitRows, 'remote-hub-section-waiting') +
    sectionBlock('Beendet', doneRows, 'remote-hub-section-done')
  );
}

export function renderRemoteHubListState({ state = 'idle', onRetry = true } = {}) {
  if (state === 'loading') {
    return '<p class="remote-hub-list-hint" data-testid="remote-hub-list-loading">Lade Duelle …</p>';
  }
  if (state === 'error') {
    const retry = onRetry
      ? ' <span class="remote-hub-list-hint__tap">Tippen zum Erneut laden</span>'
      : '';
    return `<button type="button" class="remote-hub-list-hint remote-hub-list-hint--error" data-testid="remote-hub-list-error" id="remote-hub-retry">Liste nicht geladen.${retry}</button>`;
  }
  return '';
}

export function renderRemoteHubEmpty() {
  return '<p class="remote-hub-empty" data-testid="remote-hub-empty">Noch keine Online-Duelle.</p>';
}