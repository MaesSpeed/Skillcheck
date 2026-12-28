/**
 * Spiegel der SQL-Logik in submit_tageschallenge_result (p_stations_played + Evidence).
 * Signal abgeschlossen = Treffer + Fehler + ignorierte Ablenkungen >= 8.
 */
export const TAGESCHALLENGE_SIGNAL_TRIALS = 8;

/**
 * @param {{
 *   stationsPlayed?: Partial<Record<'signal'|'math'|'simon'|'geo', boolean>> | null,
 *   signalRaw?: { hits?: number, misses?: number, ignored?: number },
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
  const hits = Math.max(0, Number(signalRaw.hits) || 0);
  const misses = Math.max(0, Number(signalRaw.misses) || 0);
  const ignored = Math.max(0, Number(signalRaw.ignored) || 0);
  const signalEvidence = hits + misses + ignored;
  const signalComplete =
    signalEvidence >= TAGESCHALLENGE_SIGNAL_TRIALS &&
    !(hits === 0 && misses === 0 && ignored === 0);

  const signal = claim('signal') && signalComplete;
  const math = claim('math') && signal;
  const simon = claim('simon') && math;
  const geo = claim('geo') && simon && (Number(geoKm) || 0) > 0;

  return { signal, math, simon, geo };
}