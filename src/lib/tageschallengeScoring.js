/**
 * Tageschallenge: Rohwerte → Z-Score → 0–250 Punkte pro Station.
 * Rohdaten kommen aus dem Gameplay; Strafen (z. B. Signal-Ø) werden dort eingerechnet.
 */

export const E_SIGNAL_SIMPLE = 350;
export const E_SIGNAL_MULTI = 450;
/** Zusatz ms pro Fehltipp / Frühstart auf die Roh-Summe vor dem Mittelwert (Signal). */
export const SIGNAL_AVG_PENALTY_MS = 500;
export const SIGNAL_Z_SIGMA = 0.15;

export const E_SIMON = 8;
/** Z pro Folgeschritt über/unter der Erwartung E_SIMON. */
export const SIMON_Z_PER_STEP = 0.48;

export const MATH_Z_SIGMA = 0.32;

export const GEO_Z_SIGMA = 0.35;

/** Logistische Abbildung auf 0–250 Punkte. */
export function pointsFromZ(z) {
  if (!Number.isFinite(z)) return 0;
  return 250 / (1 + Math.exp(-1.2 * z));
}

/**
 * Ø-Reaktionszeit inkl. Strafe: (Summe Roh-ms + Fehler × Strafe) / Treffer.
 * @param {{ sumMs: number, hits: number, misses?: number }} raw
 */
export function signalAvgMsFromRaw({ sumMs, hits, misses = 0 }) {
  const n = Number(hits) || 0;
  if (n <= 0) return Infinity;
  const total = (Number(sumMs) || 0) + (Number(misses) || 0) * SIGNAL_AVG_PENALTY_MS;
  return total / n;
}

/**
 * @param {{ variant: 'signal' | 'signalwahl', avgMs: number }} opts
 */
export function scoreSignalStation({ variant, avgMs, played = true }) {
  if (played === false) return 0;
  const E = variant === 'signalwahl' ? E_SIGNAL_MULTI : E_SIGNAL_SIMPLE;
  if (!Number.isFinite(avgMs) || avgMs <= 0) return 0;
  const z = Math.log(E / avgMs) / SIGNAL_Z_SIGMA;
  return pointsFromZ(z);
}

/**
 * Gewicht pro Aufgabe für die Erwartung (ops/digits/op aus generateTaskSeeded).
 * @param {{ ops?: string[], digits?: number, op?: string }} cfg
 */
export function mathTaskWeight(cfg) {
  const op = cfg.op ?? cfg.ops?.[0] ?? '+';
  const opFactor =
    { '+': 1, '-': 1.12, '×': 1.42, '÷': 1.52, '%': 1.72 }[op] ?? 1.2;
  const digits = Number(cfg.digits) || 1;
  const digitFactor = { 1: 1, 2: 1.32, 3: 1.65 }[digits] ?? 1.1 + (digits - 1) * 0.3;
  return opFactor * digitFactor;
}

/**
 * Erwartete richtige Antworten über Log-Verhältnis zur mittleren Aufgabenschwierigkeit.
 * @param {Array<{ ops?: string[], digits?: number, op?: string }>} taskConfigs
 */
export function expectedMathCorrect(taskConfigs) {
  if (!Array.isArray(taskConfigs) || !taskConfigs.length) return 0;
  const weights = taskConfigs.map((c) => Math.max(0.05, mathTaskWeight(c)));
  const logMean = weights.reduce((a, w) => a + Math.log(w), 0) / weights.length;
  return weights.reduce((sum, w) => {
    const logRatio = Math.log(w) - logMean;
    return sum + Math.min(1, 2 / (1 + Math.exp(logRatio)));
  }, 0);
}

/** Erwartete richtige Antworten in der Tageschallenge-Zeit (Kalibrierung: 45 s ≈ 11,5 bei Level 5). */
export function expectedMathCorrectForRun(taskConfigs, timeSec = 45) {
  const len = Array.isArray(taskConfigs) ? taskConfigs.length : 0;
  const n = Math.min(len, 12);
  if (!n) return 0;
  const slice = taskConfigs.slice(0, n);
  const perTask = expectedMathCorrect(slice) / n;
  const secPerTaskRef = 45 / 11.5;
  return Math.max(0.5, perTask * (timeSec / secPerTaskRef));
}

/**
 * @param {{ correct: number, tasks?: number, taskConfigs?: object[] }} opts
 */
export function scoreMathStation({ correct, tasks, taskConfigs, timeSec = 45, played = true }) {
  if (played === false) return 0;
  const configs = Array.isArray(taskConfigs) ? taskConfigs : [];
  const n = configs.length || Number(tasks) || 0;
  const expected = configs.length
    ? expectedMathCorrectForRun(configs, timeSec)
    : (timeSec / 45) * 11.5;
  if (!n || !Number.isFinite(correct)) return 0;
  const z = Math.log((correct + 0.5) / (expected + 0.5)) / MATH_Z_SIGMA;
  return pointsFromZ(z);
}

/** @param {{ bestLength?: number | null }} opts */
export function scoreSimonStation({ bestLength, played = true }) {
  if (played === false) return 0;
  const len = Number(bestLength);
  if (!Number.isFinite(len) || len < 0) return 0;
  const z = (len - E_SIMON) * SIMON_Z_PER_STEP;
  return pointsFromZ(z);
}

/**
 * @param {{ totalKm: number, expectedKm: number }} opts
 */
export function scoreGeoStation({ totalKm, expectedKm, played = true }) {
  if (played === false) return 0;
  const E = Math.max(1, Number(expectedKm) || 1);
  const km = Number(totalKm);
  if (!Number.isFinite(km) || km < 0 || km === 0) return 0;
  const z = Math.log(E / km) / GEO_Z_SIGMA;
  return pointsFromZ(z);
}

/**
 * @param {Record<string, unknown>} raw Gameplay-Rohwerte
 * @param {Record<string, unknown>} config Aus buildDailyChallengeConfig
 */
/**
 * @param {Record<string, unknown>} raw
 * @param {Record<string, unknown>} config
 * @param {Partial<Record<'signal'|'math'|'simon'|'geo', boolean>> | null} [stationsPlayed]
 */
export function computeAllStationScores(raw, config, stationsPlayed = null) {
  const signalCfg = config?.signal ?? {};
  const mathCfg = config?.math ?? {};
  const geoCfg = config?.geo ?? {};
  const played = (key) => (stationsPlayed == null ? true : stationsPlayed[key] === true);

  return {
    signal: scoreSignalStation({
      variant: signalCfg.variant === 'signalwahl' ? 'signalwahl' : 'signal',
      avgMs: Number(raw?.signalAvgMs),
      played: played('signal'),
    }),
    math: scoreMathStation({
      correct: Number(raw?.mathCorrect),
      tasks: mathCfg.tasks?.length ?? mathCfg.taskCount,
      taskConfigs: mathCfg.taskDifficultyMeta ?? mathCfg.tasks,
      timeSec: Number(mathCfg.timeSec) || 45,
      played: played('math'),
    }),
    simon: scoreSimonStation({
      bestLength: raw?.simonBestLength,
      played: played('simon'),
    }),
    geo: scoreGeoStation({
      totalKm: Number(raw?.geoTotalKm),
      expectedKm: Number(geoCfg.expectedKm),
      played: played('geo'),
    }),
  };
}