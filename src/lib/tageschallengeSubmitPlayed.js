/**
 * Spiegel der SQL-Logik in submit_tageschallenge_result (p_stations_played + Evidence).
 * Signal abgeschlossen = alle Versuche (Treffer + Fehler) >= 10.
 */
export const TAGESCHALLENGE_SIGNAL_TRIALS = 10;

/**
 * @param {{
 *   stationsPlayed?: Partial<Record<'signal'|'math'|'simon'|'geo', boolean>> | null,
 *   signalRaw?: { hits?: number, misses?: number },
 *   geoKm?: number,
 * }} opts
 */
export function verifyTageschallengeStationsPlayed({
  stationsPlayed = null,
  signalRaw = {},
  geoKm = 0,
}) {
  const claim = (key) =>
    stationsPlayed == null ? true : stationsPlayed[key] === true;
  const hits = Number(signalRaw.hits) || 0;
  const misses = Number(signalRaw.misses) || 0;
  const signalComplete = hits + misses >= TAGESCHALLENGE_SIGNAL_TRIALS;

  const signal = claim('signal') && signalComplete;
  const math = claim('math') && signal;
  const simon = claim('simon') && math;
  const geo = claim('geo') && simon && (Number(geoKm) || 0) > 0;

  return { signal, math, simon, geo };
}