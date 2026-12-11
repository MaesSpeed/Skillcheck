/**
 * Einheitlicher Seed-Parse für Remote-Duell (R2/R3) – alle Clients müssen dieselbe Funktion nutzen.
 * Supabase/PostgREST liefert `seed` meist als JSON-Zahl; ab ~2^53 ist dabei Genauigkeit weg,
 * aber für alle Spieler identisch → fürs Duell fair. `storage` hält die kanonische Ziffernfolge;
 * `rngSeed` nutzt nur die unteren 32 Bit für `mulberry32`/`waitSequence`.
 */
export function parseSeed(seed) {
  if (seed == null || seed === '') {
    return { storage: '0', rngSeed: 0 };
  }
  if (typeof seed === 'bigint') {
    return {
      storage: seed.toString(),
      rngSeed: Number(seed & 0xffffffffn) >>> 0,
    };
  }
  if (typeof seed === 'string') {
    const trimmed = seed.trim();
    if (!trimmed) return { storage: '0', rngSeed: 0 };
    try {
      const bi = BigInt(trimmed);
      return { storage: bi.toString(), rngSeed: Number(bi & 0xffffffffn) >>> 0 };
    } catch {
      return { storage: '0', rngSeed: 0 };
    }
  }
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    const bi = BigInt(Math.trunc(seed));
    return { storage: bi.toString(), rngSeed: Math.trunc(seed) >>> 0 };
  }
  return { storage: '0', rngSeed: 0 };
}