let world50mPromise = null;
let globeBundlePromise = null;

/**
 * Lazy-loads TopoJSON `countries-50m` (no 110m fallback).
 * @returns {Promise<import('topojson-specification').Topology>}
 */
export function loadWorld50m() {
  if (!world50mPromise) {
    world50mPromise = import('world-atlas/countries-50m.json').then((m) => m.default ?? m);
  }
  return world50mPromise;
}

/**
 * Lazy-loads globe renderer + 50m world data in a separate chunk.
 * @returns {Promise<{ createGeoGlobe: typeof import('./geoGlobe.js').createGeoGlobe, worldData: object }>}
 */
export async function loadGeoGlobe() {
  if (!globeBundlePromise) {
    globeBundlePromise = Promise.all([import('./geoGlobe.js'), loadWorld50m()]).then(
      ([mod, worldData]) => ({
        createGeoGlobe: mod.createGeoGlobe,
        worldData,
      }),
      (err) => {
        // Netzfehler nicht dauerhaft cachen, damit „Erneut versuchen“ wirklich neu lädt.
        globeBundlePromise = null;
        world50mPromise = null;
        throw err;
      },
    );
  }
  return globeBundlePromise;
}