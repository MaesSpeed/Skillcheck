import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import {
  GEO_DUEL_ROUND_MS,
  GEO_DUEL_STUFE_TIERS,
  geoDuelDistanceStats,
  geoDuelPayload,
  geoDuelPlaces,
  geoDuelResultLabel,
  geoDuelRevealPins,
  resolveGeoDuelRound,
} from '../src/games/geoDuel.js';
import { haversineKm } from '../src/games/geoMath.js';
import { normalizeLiveGame } from '../src/lib/liveDuellRules.js';
import { createLiveDuellClient } from '../src/lib/liveDuellClient.js';
import { buildLiveEndscreenView } from '../src/lib/liveDuellEndscreen.js';
import {
  liveGameLabel,
  renderLiveDuellErgebnis,
  renderLiveDuellLobby,
  renderLiveDuellVersus,
  renderLiveInviteBanner,
} from '../src/games/liveDuellScreens.js';
import { isLivePlayRoute, liveSpielRoute } from '../src/games/liveDuellHub.js';

function record(name, cond) {
  assert.ok(cond, name);
  console.log(`ok: ${name}`);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ——— Orte aus dem Duell-Seed ——— */
{
  const a = geoDuelPlaces('9007199254740993', 'mittel');
  const b = geoDuelPlaces('9007199254740993', 'mittel');
  record('gleicher Seed + Stufe → gleiche 5 Orte', a.length === 5 && a.every((p, i) => p.id === b[i].id));
  record('Orte ohne Wiederholung', new Set(a.map((p) => p.id)).size === 5);
  record('Seed als Zahl und als Ziffernfolge gleich', geoDuelPlaces(424242, 'leicht').every((p, i) => p.id === geoDuelPlaces('424242', 'leicht')[i].id));
  for (const [stufe, tiers] of Object.entries(GEO_DUEL_STUFE_TIERS)) {
    const places = geoDuelPlaces(77, stufe);
    record(`Stufe ${stufe} → Tiers ${tiers.join('/')}`, places.every((p) => tiers.includes(p.tier)));
  }
  const seeds = [1, 2, 3, 4, 5].map((s) => geoDuelPlaces(s, 'schwer').map((p) => p.id).join(','));
  record('andere Seeds → andere Orte', new Set(seeds).size >= 4);
  record('unbekannte Stufe → Mittel', geoDuelPlaces(9, 'extrem').every((p) => GEO_DUEL_STUFE_TIERS.mittel.includes(p.tier)));
}

/* ——— Abgabe & Wertung (wie _live_round_winner) ——— */
{
  const p = geoDuelPayload([2.3522219, 48.856614], [13.405, 52.52]);
  record('Payload gerundet wie der Server', p.lat === 48.85661 && p.lon === 2.35222 && Number.isInteger(p.dist_km * 10));
  record('Payload-Distanz stimmt', Math.abs(p.dist_km - haversineKm([2.3522219, 48.856614], [13.405, 52.52])) < 0.1);
  record('Längengrad normalisiert', geoDuelPayload([190, 0], [0, 0]).lon === -170);

  const pin = (km) => ({ outcome: 'valid', distKm: km });
  const none = { outcome: 'timeout', distKm: null };
  record('kleinere Distanz gewinnt', resolveGeoDuelRound(pin(120.4), pin(950)) === 'creator' && resolveGeoDuelRound(pin(800), pin(12)) === 'opponent');
  record('Timeout verliert gegen Pin', resolveGeoDuelRound(none, pin(15000)) === 'opponent' && resolveGeoDuelRound(pin(19999), none) === 'creator');
  record('beide Timeout → kein Punkt', resolveGeoDuelRound(none, none) === 'none');
  record('gleiche km → kein Punkt', resolveGeoDuelRound(pin(333.3), pin(333.3)) === 'none');
  record('fehlende Abgabe → offen', resolveGeoDuelRound(pin(1), null) === null);
  record('Labels km / Kein Tipp', geoDuelResultLabel(1234.4) === '1.234 km' && geoDuelResultLabel(null) === 'Kein Tipp');

  const row = {
    round_no: 1,
    winner_side: 'opponent',
    resolved_at: '2026-12-23T10:00:00Z',
    creator_outcome: 'valid',
    creator_payload: { lat: 48.1, lon: 11.6, dist_km: 504 },
    opponent_outcome: 'valid',
    opponent_payload: { lat: 52.5, lon: 13.4, dist_km: 12.3 },
  };
  const pins = geoDuelRevealPins(row, {
    mySide: 'creator',
    names: { creator: 'Domi', opponent: 'Julia' },
    colors: { creator: '#2ed3c6', opponent: '#a78bfa' },
  });
  record(
    'Reveal-Pins mit Name, Farbe, Distanz, Sieger',
    pins.length === 2 && pins[0].isSelf && !pins[0].isWinner && pins[1].isWinner && pins[1].label === 'Julia' && pins[1].distKm === 12.3 && pins[1].color === '#a78bfa',
  );
  const noPin = geoDuelRevealPins({ ...row, creator_outcome: 'timeout', creator_payload: null }, {
    mySide: 'creator',
    names: { creator: 'Domi', opponent: 'Julia' },
    colors: { creator: '#2ed3c6', opponent: '#a78bfa' },
  });
  record('ohne Tipp kein Pin', noPin.length === 1 && noPin[0].id === 'opponent');
  const stats = geoDuelDistanceStats([row, { ...row, round_no: 2, creator_payload: { lat: 0, lon: 0, dist_km: 100 } }]);
  record('Bester Tipp / Ø Distanz', stats.creator.best === 100 && stats.creator.average === 302 && stats.opponent.best === 12.3);
}

/* ——— Spielwahl, Client, Screens ——— */
{
  record('Live-Spiele: signal + geoguess', normalizeLiveGame('geoguess') === 'geoguess' && normalizeLiveGame('GeoGuess') === 'geoguess' && normalizeLiveGame('tetris') === 'signal');
  record('Spielscreen-Route je Spiel', liveSpielRoute('geoguess') === 'live-duell-geo' && liveSpielRoute('signal') === 'live-duell-spiel' && isLivePlayRoute('live-duell-geo'));

  const calls = [];
  const client = createLiveDuellClient({ rpc: async (name, params) => (calls.push({ name, params }), { id: 'd' }), ensureSession: async () => ({}) }, { WebSocket: null, getDocument: () => undefined });
  await client.createLiveDuel({ game: 'geoguess', stufe: 'schwer' });
  record('create_live_duel mit geoguess', calls[0].params.p_game === 'geoguess' && calls[0].params.p_stufe === 'schwer');
  await client.challengeLiveOpponent('o', { game: 'geoguess', stufe: 'leicht' });
  record('challenge_live_opponent mit geoguess', calls[1].params.p_game === 'geoguess');
  await client.submitLiveRound('d', 2, 'valid', null, { lat: 1, lon: 2, dist_km: 3 });
  record('submit_live_round mit Payload ohne ms', calls[2].params.p_payload.dist_km === 3 && !('p_ms' in calls[2].params));
  await client.submitLiveRound('d', 3, 'timeout');
  record('Geo-Timeout ohne Payload/ms', !('p_payload' in calls[3].params) && !('p_ms' in calls[3].params));
  await client.submitLiveRound('d', 4, 'valid', 250);
  record('Signal unverändert mit p_ms', calls[4].params.p_ms === 250 && !('p_payload' in calls[4].params));

  const signalLobby = renderLiveDuellLobby({});
  record('Lobby Signal: Kicker unverändert, keine Stufen', signalLobby.includes('Signal · Best of 5') && !signalLobby.includes('live-stufe-pick') && signalLobby.includes('data-live-game="geoguess"'));
  const geoLobby = renderLiveDuellLobby({ game: 'geoguess', stufe: 'schwer' });
  record('Lobby Geo Guess: Kicker + Stufen', geoLobby.includes('Geo Guess · Schwer · Best of 5') && /data-live-stufe="schwer"[^>]*aria-pressed="true"/.test(geoLobby));
  const waitingLobby = renderLiveDuellLobby({ game: 'geoguess', stufe: 'mittel', waiting: true, code: 'ABCD' });
  record('Spielwahl gesperrt solange ein Code offen ist', /data-live-game="signal"[^>]*disabled/.test(waitingLobby));
  record('Spiel-Label', liveGameLabel('geoguess', 'leicht') === 'Geo Guess · Leicht' && liveGameLabel('signal') === 'Signal');
  const banner = renderLiveInviteBanner({ duelId: 'x', creatorName: 'Domi', game: 'geoguess', stufe: 'mittel' });
  record('Einladung nennt Geo Guess', banner.includes('Geo Guess · Mittel'));
  record('Signal-Einladung unverändert', !renderLiveInviteBanner({ duelId: 'x', creatorName: 'Domi' }).includes('live-invite-banner__game'));
  const versus = renderLiveDuellVersus({ my_side: 'creator', creator: { name: 'A' }, opponent: { name: 'B' }, duel: { game: 'geoguess', stufe: 'schwer' } }, 'A');
  record('Versus zeigt Geo Guess statt Reaktion', versus.includes('GEO GUESS · SCHWER') && !versus.includes('REAKTION'));
  record('Versus Signal unverändert', renderLiveDuellVersus({ my_side: 'creator', creator: { name: 'A' }, opponent: { name: 'B' }, duel: {} }, 'A').includes('REAKTION'));

  const geoJson = {
    my_side: 'creator',
    creator: { id: 'a', name: 'Domi' },
    opponent: { id: 'b', name: 'Julia' },
    duel: { id: 'd', game: 'geoguess', creator_score: 3, opponent_score: 1, winner_id: 'a', finish_reason: 'completed', creator_mmr_before: 1000, creator_mmr_delta: 16, opponent_mmr_before: 1000, opponent_mmr_delta: -16 },
    rounds: [
      { round_no: 1, resolved_at: 'x', winner_side: 'creator', creator_outcome: 'valid', creator_payload: { lat: 0, lon: 0, dist_km: 120.4 }, opponent_outcome: 'valid', opponent_payload: { lat: 1, lon: 1, dist_km: 950 } },
      { round_no: 2, resolved_at: 'x', winner_side: 'opponent', creator_outcome: 'timeout', creator_payload: null, opponent_outcome: 'valid', opponent_payload: { lat: 1, lon: 1, dist_km: 15000 } },
    ],
  };
  const view = buildLiveEndscreenView(geoJson, 'Domi', { selectedRoundNo: 1 });
  record('Endscreen Geo: Sieg + Elo', view.title === 'Sieg!' && view.creator.mmr.deltaText === '+16');
  record('Endscreen Geo: Bester Tipp / Durchschnitt in km', view.stats.fastestLabel === 'Bester Tipp' && view.stats.fastest.creator === '120 km' && view.stats.average.opponent === '7.975 km');
  record('Endscreen Geo: Runden-Detail in km', view.selectedRound.creatorLabel === '120 km' && view.selectedRound.opponentLabel === '950 km' && view.selectedRound.deltaLabel === '+830 km');
  const detail2 = buildLiveEndscreenView(geoJson, 'Domi', { selectedRoundNo: 2 }).selectedRound;
  record('Endscreen Geo: Kein Tipp', detail2.creatorLabel === 'Kein Tipp' && detail2.pointLabel === 'Punkt Julia');
  const ergebnisHtml = renderLiveDuellErgebnis(view);
  record('Ergebnis-Screen zeigt km-Statistik', ergebnisHtml.includes('Bester Tipp') && ergebnisHtml.includes('data-testid="live-ergebnis-stat-fastest"'));
  const signalView = buildLiveEndscreenView({ ...geoJson, duel: { ...geoJson.duel, game: 'signal' }, rounds: [] }, 'Domi');
  record('Endscreen Signal unverändert', signalView.stats.fastestLabel === 'Schnellste Zeit' && renderLiveDuellErgebnis(signalView).includes('Schnellste Zeit'));
}

/* ——— Spielablauf (DOM, gemockter Globus und Server) ——— */
{
  const { document, window } = parseHTML('<!doctype html><html class="no-anim"><body><div id="app"></div></body></html>');
  globalThis.document = document;
  globalThis.window = window;
  globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const { createGeoDuelRun } = await import('../src/games/geoDuelRun.js');

  const t0 = Date.parse('2026-12-23T12:00:00Z');
  let clock = t0;
  const iso = (ms) => new Date(ms).toISOString();
  const seed = '123456789';
  const places = geoDuelPlaces(seed, 'schwer');
  const g = { pins: [], userPins: [], interactive: [], targets: [] };
  let tapHandler = null;
  const fakeGlobe = {
    setView() {},
    getView: () => ({ rotate: [0, 0, 0], zoom: 1, shiftY: 0 }),
    animateTo: async () => {},
    cancelAnimation() {},
    setUserPin: (p) => g.userPins.push(p),
    setTargetPin: (p) => g.targets.push(p),
    setGuessPins: (pins, opts) => g.pins.push({ pins, opts }),
    setDistanceArc() {},
    setLabels() {},
    setLabelOpacity() {},
    setInteractive: (v) => g.interactive.push(v),
    getSize: () => ({ width: 360, height: 720, baseScale: 170, center: [180, 360] }),
    setLayout() {},
    project: () => [180, 300],
    countryLabelsNear: () => [],
    resize() {},
    destroy() {},
  };

  const submits = [];
  let handlers = null;
  let score = { creator: 0, opponent: 0 };
  const resolvedRows = [];
  const duelBase = {
    id: 'geo-duel',
    game: 'geoguess',
    stufe: 'schwer',
    seed,
    rounds: 5,
    status: 'active',
    started_at: iso(t0),
    creator_score: 0,
    opponent_score: 0,
    creator_last_seen_at: iso(t0),
    opponent_last_seen_at: iso(t0),
  };
  const stateJson = () => ({
    server_time: iso(clock),
    my_side: 'creator',
    creator: { id: 'a', name: 'Domi' },
    opponent: { id: 'b', name: 'Julia' },
    duel: { ...duelBase, creator_score: score.creator, opponent_score: score.opponent },
    rounds: resolvedRows,
  });
  let finishedJson = null;
  const navigations = [];
  const state = { liveDuel: { duelId: 'geo-duel', stateJson: stateJson() } };
  const app = document.getElementById('app');
  const run = createGeoDuelRun({
    state,
    render: () => {
      app.innerHTML = run.renderHtml();
      run.bind(app);
    },
    navigate: (r) => navigations.push(r),
    loadRemotePlayer: () => 'Domi',
    armUiClickShield() {},
    showAppToast() {},
    now: () => clock,
    setInterval: () => 0,
    clearInterval() {},
    loadGlobe: async () => ({
      worldData: {},
      createGeoGlobe: (_c, _w, opts) => {
        tapHandler = opts.onTap;
        return fakeGlobe;
      },
    }),
    api: {
      submitLiveRound: async (duelId, roundNo, outcome, ms, payload) => {
        submits.push({ duelId, roundNo, outcome, ms, payload });
        return { ...stateJson(), rounds: [...resolvedRows, { round_no: roundNo, creator_outcome: outcome, creator_payload: payload, resolved_at: null }] };
      },
      getLiveDuelState: async () => finishedJson ?? stateJson(),
      subscribeLiveDuel: (_id, h) => {
        handlers = h;
        return { unsubscribe() {} };
      },
      startLivePresenceHeartbeat: () => ({ stop() {} }),
      claimLiveDisconnectWin: async () => {
        throw new Error('nicht erwartet');
      },
      forfeitLiveDuel: async () => {},
    },
  });
  const $ = (id) => document.getElementById(id);
  const setClock = (ms) => {
    clock = ms;
    handlers.onDuelChange({ status: 'active', creator_last_seen_at: iso(ms), opponent_last_seen_at: iso(ms) });
    run._tick();
  };
  const resolveRound = (no, mine, theirs, winner) => {
    if (winner !== 'none') score[winner] += 1;
    const row = {
      round_no: no,
      resolved_at: iso(clock),
      winner_side: winner,
      creator_outcome: mine ? 'valid' : 'timeout',
      creator_payload: mine,
      opponent_outcome: theirs ? 'valid' : 'timeout',
      opponent_payload: theirs,
    };
    resolvedRows.push(row);
    handlers.onRoundChange(row);
  };

  run.start();
  app.innerHTML = run.renderHtml();
  run.bind(app);
  await wait(5);
  const s = run._session();
  record('Orte = geoDuelPlaces(seed, stufe)', s.places.map((p) => p.id).join() === places.map((p) => p.id).join());
  record('nach dem Laden: Countdown vor Runde 1', s.phase === 'countdown' && $('geo-screen').dataset.phase === 'countdown');
  record('Kopfzeile: Ort 1/5 · Schwer, Stand 0:0', $('geo-meta').textContent === 'Ort 1/5 · Schwer' && $('geo-duel-score').textContent.replace(/\s/g, '') === '0:0');
  record('Gesuchter Ort vor dem Countdown verdeckt', $('geo-target-name').textContent === '' && $('geo-target').classList.contains('is-pending'));
  record('Timer-Kapsel 0:25 SEK', $('geo-timer-value').textContent === '0:25' && app.innerHTML.includes('SEK'));
  record('kein Joker im Duell', !app.innerHTML.includes('geo-joker'));
  setClock(t0 + 3000);
  record('Countdown 3-2-1 über dem Globus', $('geo-duel-countdown').innerHTML.includes('live-countdown'));
  record('Gesuchter Ort ab dem Countdown sichtbar', $('geo-target-name').textContent === places[0].name && !$('geo-target').classList.contains('is-pending'));
  tapHandler([0, 0]);
  record('Tippen im Countdown setzt keinen Pin', s.pin === null);

  setClock(t0 + 2200 + 120 + 3000 + 1000);
  record('Rate-Phase nach dem Countdown', s.phase === 'guess' && $('geo-duel-countdown').innerHTML === '');
  record('Timer läuft (0:24)', $('geo-timer-value').textContent === '0:24');
  record('Festlegen zentriert, ohne Pin inaktiv', $('geo-confirm').disabled === true && $('geo-confirm').textContent === 'Festlegen');
  const target1 = places[0].coord;
  tapHandler([target1[0], target1[1] + 1]);
  record('Pin gesetzt → Festlegen aktiv', $('geo-confirm').disabled === false && g.userPins.at(-1)?.[1] === target1[1] + 1);
  run._confirm();
  record('nach Festlegen: „Warte auf Julia …“', s.phase === 'waiting' && $('geo-duel-action').textContent.includes('Warte auf Julia …'));
  await wait(1);
  const sub1 = submits[0];
  record('Abgabe mit Payload ohne ms', sub1.roundNo === 1 && sub1.outcome === 'valid' && sub1.ms === null && sub1.payload.dist_km > 0 && sub1.payload.dist_km < 200);
  tapHandler([10, 10]);
  record('nach Festlegen kein Umsetzen', g.userPins.at(-1)?.[1] === target1[1] + 1);
  record('Gegner-Pin vor der Auflösung unbekannt', g.pins.every((c) => c.pins.length === 0));

  resolveRound(1, sub1.payload, { lat: target1[1] + 5, lon: target1[0], dist_km: 556 }, 'creator');
  const revealCall = g.pins.find((c) => c.pins.length === 2);
  record('Auflösung: beide Pins mit Namen und Farben', revealCall && revealCall.pins[0].label === 'Domi' && revealCall.pins[1].label === 'Julia' && revealCall.pins[0].color !== revealCall.pins[1].color && revealCall.pins[0].isSelf);
  record('erst Pins ohne Distanz, dann Linien mit km', revealCall.opts.lineProgress === 0 && !revealCall.opts.showDistance && g.pins.at(-1).opts.lineProgress === 1 && g.pins.at(-1).opts.showDistance);
  record('Rundensieger markiert', g.pins.at(-1).pins[0].isWinner === true);
  record('Ziel-Pin fliegt ein', g.targets.some((t) => t && t[0] === target1[0]));
  record('Overlay: Distanzen + Sieger', s.phase === 'info' && $('geo-info').textContent.includes('556 km') && $('geo-info').textContent.includes('Punkt für Domi'));
  record('Stand 1:0', $('geo-duel-score').textContent.replace(/\s/g, '') === '1:0');
  record('Button „Nächster Ort“', $('geo-next').textContent === 'Nächster Ort');

  run._next();
  record('Runde 2: Pins weg, Ort bis zum gemeinsamen Countdown verdeckt', s.roundNo === 2 && s.phase === 'countdown' && $('geo-target-name').textContent === '' && $('geo-duel-action').textContent.includes('Nächster Ort gleich') && g.pins.at(-1).pins.length === 0);
  const r1Resolved = Date.parse(resolvedRows[0].resolved_at);
  record('Runde 2 startet für beide fest ab der Auflösung (nicht ab Klick)', s.guessStartMs === r1Resolved + 12_000 && s.countdownStartMs === r1Resolved + 12_000 - 3000);
  setClock(r1Resolved + 12_000 - 3000 + 10);
  record('Runde 2: Countdown zeigt den neuen Ort', s.phase === 'countdown' && $('geo-target-name').textContent === places[1].name);
  setClock(r1Resolved + 12_000 + 10);
  record('Runde 2: Ratezeit läuft', s.phase === 'guess');
  setClock(clock + GEO_DUEL_ROUND_MS + 50);
  await wait(1);
  record('Zeit abgelaufen ohne Pin → timeout ohne Payload', submits[1].roundNo === 2 && submits[1].outcome === 'timeout' && submits[1].payload === null);
  resolveRound(2, null, { lat: 0, lon: 0, dist_km: 9000 }, 'opponent');
  record('Overlay zeigt „Kein Tipp“', $('geo-info').textContent.includes('Kein Tipp') && $('geo-duel-score').textContent.replace(/\s/g, '') === '1:1');

  setClock(Date.parse(resolvedRows[1].resolved_at) + 12_000 - 3000);
  record('nächster Ort: automatisch Countdown vor dem gemeinsamen Start', s.roundNo === 3 && s.phase === 'countdown');
  setClock(Date.parse(resolvedRows[1].resolved_at) + 12_000);
  record('nächster Ort startet automatisch', s.roundNo === 3 && s.phase === 'guess');
  tapHandler(places[2].coord);
  setClock(clock + GEO_DUEL_ROUND_MS + 50);
  await wait(1);
  record('Zeitablauf mit gesetztem Pin → Pin zählt', submits[2].outcome === 'valid' && submits[2].payload.dist_km === 0);
  resolveRound(3, submits[2].payload, { lat: 0, lon: 0, dist_km: 10 }, 'creator');
  run._next();
  setClock(Date.parse(resolvedRows[2].resolved_at) + 12_000);
  tapHandler(places[3].coord);
  run._confirm();
  await wait(1);
  resolveRound(4, submits[3].payload, null, 'creator');
  record('3:1 → Button „Ergebnis“', $('geo-next').textContent === 'Ergebnis' && $('geo-duel-score').textContent.replace(/\s/g, '') === '3:1');
  finishedJson = { ...stateJson(), duel: { ...stateJson().duel, status: 'finished', finish_reason: 'completed', winner_id: 'a' } };
  handlers.onDuelChange({ status: 'finished', creator_last_seen_at: iso(clock), opponent_last_seen_at: iso(clock) });
  await wait(1);
  record('Auflösung der letzten Runde bleibt stehen', navigations.length === 0 && s.phase === 'info');
  run._next();
  record('Ergebnis → Live-Endscreen', navigations.at(-1) === 'live-duell-ergebnis' && state.liveDuel.stateJson.duel.status === 'finished');
  run.cleanup();
  record('cleanup räumt ab', run._session() === null);
}

console.log('geoDuel tests passed');
