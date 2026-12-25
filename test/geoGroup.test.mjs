import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import {
  geoGroupPayload,
  geoGroupPlaceAt,
  geoGroupPlaces,
  geoGroupRevealPins,
  geoGroupResultRow,
  parseGroupGeoLiveSubmissions,
  sortGeoGroupRoundResults,
  geoGroupDistanceStats,
} from '../src/games/geoGroup.js';
import { geoDuelPlaces } from '../src/games/geoDuel.js';
import {
  bestGeoUserIdFromResults,
  formatGroupResultLabel,
  GROUP_GEO_ROUND_FREEZE_MS,
  groupRoundTransitionMs,
  shouldScheduleRoundTimeout,
} from '../src/lib/groupRoomGame.js';
import {
  createGeoGroupController,
  groupGeoActionMode,
  groupGeoScreenPhase,
  renderGroupGeoStageShell,
  shouldShowGeoTargetName,
  syncGroupGeoActionDom,
} from '../src/games/geoGroupRun.js';
import { groupGameLabel } from '../src/lib/groupRoomDisplay.js';
import { buildGroupRoundDetail, buildGroupEndscreenView } from '../src/lib/groupRoomEndscreen.js';
import { renderGroupLobbyInRoom, renderGroupLobbyPreRoom } from '../src/ui/groupLobby.js';
import { renderGroupLiveGeoSpiel } from '../src/ui/groupGameScreen.js';
import { createGroupRoomClient } from '../src/lib/groupRoomClient.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

{
  const places = geoGroupPlaces(4242, 'mittel', 8);
  record('Gruppe: gleicher Seed wie 1v1-Duell', places[0].id === geoDuelPlaces(4242, 'mittel', 8)[0].id);
  record('Gruppe: Ort pro Runde deterministisch', geoGroupPlaceAt(places, 3).id === places[2].id);
  record('Gruppe: keine Wiederholung in 8 Runden', new Set(places.map((p) => p.id)).size === 8);
}

{
  const p = geoGroupPayload([10, 50], [11, 51]);
  record('Payload dist_km', Number.isFinite(p.dist_km));
  const row = geoGroupResultRow({
    user_id: 'u1',
    dist_km: 12.3,
    lat: 1,
    lon: 2,
    points_awarded: 2,
    timeout: false,
  });
  record('Result-Row km', row.distKm === 12.3 && !row.timeout);
  const to = geoGroupResultRow({ user_id: 'u2', timeout: true, dist_km: null });
  record('Timeout-Row', to.timeout && to.distKm == null);
}

{
  const results = [
    { user_id: 'a', dist_km: 500, lat: 1, lon: 1, timeout: false },
    { user_id: 'b', dist_km: 12, lat: 2, lon: 2, timeout: false },
    { user_id: 'c', timeout: true },
  ];
  const sorted = sortGeoGroupRoundResults(results);
  record('Ranking nach Distanz', sorted[0].userId === 'b' && sorted[2].timeout);
  record('bestGeoUserIdFromResults', bestGeoUserIdFromResults(results) === 'b');
  const pins = geoGroupRevealPins(results, [{ user_id: 'b', display_name: 'Ben', color_index: 1 }], 'b');
  record('Reveal-Pins', pins.length === 2 && pins.find((x) => x.id === 'b')?.isSelf);
}

{
  const subs = parseGroupGeoLiveSubmissions({ u1: { submitted: true }, u2: { submitted: true, timeout: true } });
  record('Live-Submissions parse', subs.u1.submitted && subs.u2.timeout);
}

{
  record(
    'formatGroupResultLabel Geo',
    formatGroupResultLabel({ distKm: 1200.4, timedOut: false }, { gameId: 'geoguess' }) === '1.200 km',
  );
  record(
    'vor Abgabe: – km statt Kein Tipp',
    formatGroupResultLabel(null, { gameId: 'geoguess' }) === '– km' &&
      formatGroupResultLabel({ timedOut: false }, { gameId: 'geoguess' }) === '– km',
  );
  record('nach Timeout: Kein Tipp', formatGroupResultLabel({ timedOut: true }, { gameId: 'geoguess' }) === 'Kein Tipp');
  record('Geo Freeze >= 7.5 s', GROUP_GEO_ROUND_FREEZE_MS >= 7500);
  record('Geo Transition', groupRoundTransitionMs('geoguess').freezeMs === GROUP_GEO_ROUND_FREEZE_MS);
  record('gesuchter Ort in Ratephase', shouldShowGeoTargetName('guess', 'geo') && shouldShowGeoTargetName('waiting', 'geo'));
  record('Zuschauer-Phase', groupGeoScreenPhase({ geo: { geoPhase: 'spectate' }, view: { phase: 'geo' } }, {}, { isSpectator: () => true }) === 'spectate');
  record('Stage-Shell hat Canvas-Host', renderGroupGeoStageShell().includes('group-geo-canvas-host'));
  record('geoCtrl exportiert syncGeoDom', typeof createGeoGroupController({}).syncGeoDom === 'function');
  const actionMode = groupGeoActionMode(
    { geo: { geoPhase: 'guess', pin: { lat: 1, lon: 2 } } },
    {},
    { isActiveThisRound: () => true },
  );
  record('groupGeoActionMode guess', actionMode.mode === 'guess' && actionMode.pin);
  const { document: actionDoc } = parseHTML('<div class="group-geo-action" id="group-geo-action"></div>');
  const actionEl = actionDoc.getElementById('group-geo-action');
  syncGroupGeoActionDom(actionEl, { mode: 'guess', pin: false });
  const btnA = actionEl.querySelector('#group-geo-confirm');
  syncGroupGeoActionDom(actionEl, { mode: 'guess', pin: true });
  const btnB = actionEl.querySelector('#group-geo-confirm');
  record('Festlegen-Button bleibt im DOM', btnA === btnB && btnB && !btnB.disabled);
  record('Timeout 30s Geo', shouldScheduleRoundTimeout(0, 29_999, 'geoguess') === false);
  record('Timeout 30s Geo erreicht', shouldScheduleRoundTimeout(0, 30_000, 'geoguess') === true);
  record('Reaktion 12s', shouldScheduleRoundTimeout(0, 12_000, 'reaktion') === true);
}

{
  record('groupGameLabel', groupGameLabel('geoguess', 'leicht') === 'Geo Guess · Leicht');
  const html = renderGroupLobbyPreRoom({ gamePref: 'geoguess', stufePref: 'schwer' });
  const { document } = parseHTML(html);
  record('Lobby Pre: Geo + Stufe', document.querySelector('[data-testid="group-pref-game-geoguess"]'));
  const roomHtml = renderGroupLobbyInRoom({
    code: 'WXYZ',
    gameId: 'geoguess',
    stufe: 'mittel',
    mode: 'points',
    hostId: 'h1',
    myUserId: 'h1',
    players: [{ user_id: 'h1', display_name: 'Host', seat_order: 0, color_index: 0 }],
  });
  const dom = parseHTML(roomHtml).document;
  record('Lobby Raum: Setup-Hinweis', dom.querySelector('[data-testid="group-lobby-setup-hint"]')?.textContent?.includes('Geo Guess'));
}

{
  const history = [
    {
      round: 1,
      results: [
        { user_id: 'a', dist_km: 100, lat: 0, lon: 0, points_awarded: 2 },
        { user_id: 'b', dist_km: 200, lat: 1, lon: 1, points_awarded: 1 },
      ],
    },
  ];
  const detail = buildGroupRoundDetail(1, history, [{ user_id: 'a', display_name: 'A' }, { user_id: 'b', display_name: 'B' }], 'points', 'geoguess');
  record('Round-Detail km', detail.rows[0].msLabel.includes('km') || detail.rows[0].msLabel.includes('100'));
  const stats = geoGroupDistanceStats([{ user_id: 'a' }, { user_id: 'b' }], history);
  record('Distanz-Stats', stats.a.best === 100 && stats.b.best === 200);
  const end = buildGroupEndscreenView(
    {
      room: { mode: 'points', game_id: 'geoguess', total_rounds: 5, rounds_history: history, winner_id: 'a' },
      players: [
        { user_id: 'a', display_name: 'A', score: 2, seat_order: 0 },
        { user_id: 'b', display_name: 'B', score: 1, seat_order: 1 },
      ],
    },
    'a',
  );
  record('Endscreen Geo', end.isGeo && end.stats.fastest.includes('km'));
}

{
  const calls = [];
  const client = createGroupRoomClient(
    { rpc: async (name, params) => (calls.push({ name, params }), {}), ensureSession: async () => ({}) },
    { WebSocket: null, getDocument: () => undefined },
  );
  await client.createGroupRoom({ gameId: 'geoguess', stufe: 'schwer', mode: 'lms' });
  record('create_group_room p_game_id', calls[0].params.p_game_id === 'geoguess' && calls[0].params.p_stufe === 'schwer');
  await client.submitGroupRoundResult('r', 1, { payload: { lat: 1, lon: 2, dist_km: 3 } });
  record('submit p_payload', calls[1].params.p_payload?.dist_km === 3);
  await client.rematchGroupRoom('r', { gameId: 'geoguess', stufe: 'leicht' });
  record('rematch game+stufe', calls[2].params.p_game_id === 'geoguess' && calls[2].params.p_stufe === 'leicht');
}

{
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const css = readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
  record('CSS: Sternenhimmel auf .geo-screen', /\.geo-screen\s*\{[\s\S]*?geo-space-a\.webp/.test(css));
  record('CSS: .group-geo-screen ohne Vollbild-Hintergrund', !/\.group-geo-screen\s*\{[^}]*background\s*:/.test(css));
  const geoDom = parseHTML(
    renderGroupLiveGeoSpiel({ mode: 'points', pointsSegments: [], topPlayers: [] }),
  ).window.document;
  const shell = geoDom.querySelector('[data-testid="group-live-spiel-geo"]');
  record(
    'Gruppen-Geo: geo-screen + group-geo-screen',
    shell?.classList.contains('geo-screen') && shell.classList.contains('group-geo-screen'),
  );
  record('Gruppen-Geo: keine group-geo-meta Zeile', geoDom.querySelector('[data-testid="group-geo-meta"]') === null);
  record('Gruppen-Geo: LMS-Pill/segmente bleiben', geoDom.querySelector('.group-round-seg') !== null);
}

console.log('geoGroup.test.mjs: alle Tests bestanden');