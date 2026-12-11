import assert from 'node:assert/strict';
import { createSupabaseClient } from '../src/lib/supabaseClient.js';

const storage = {
  _map: new Map(),
  getItem(k) {
    return this._map.get(k) ?? null;
  },
  setItem(k, v) {
    this._map.set(k, v);
  },
  removeItem(k) {
    this._map.delete(k);
  },
};

const client = createSupabaseClient({ storage });
const testName = `R1Test${Date.now().toString(36).slice(-4)}`;

console.log('Smoke: anonyme Anmeldung…');
const session = await client.signUpAnonymous();
assert.ok(session.access_token, 'access_token fehlt');

console.log('Smoke: upsert_player…');
await client.rpc('upsert_player', { p_name: testName, p_color: null });

console.log('Smoke: my_counts…');
const counts = await client.rpc('my_counts', {});
assert.ok(counts && typeof counts === 'object' && !Array.isArray(counts), 'my_counts Antwort ungültig');
assert.equal(typeof counts.dran, 'number', 'dran fehlt');
assert.equal(typeof counts.neu, 'number', 'neu fehlt');

console.log(`OK — ${testName}, dran=${counts.dran}, neu=${counts.neu}`);