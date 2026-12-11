/**
 * Einheitlicher Seed-Parse für Remote-Duell (R2/R3).
 * Supabase liefert bigint oft als String; keine Konvertierung über Number für die Speicherung.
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