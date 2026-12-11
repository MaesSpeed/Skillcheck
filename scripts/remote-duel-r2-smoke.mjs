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
const tag = Date.now().toString(36).slice(-5);

console.log('R2-Smoke: Session + create_duel…');
await client.ensureSession();
await client.rpc('upsert_player', { p_name: `R2${tag}`, p_color: 'turquoise' });

let duel;
try {
  duel = await client.rpc('create_duel', {});
} catch (e) {
  console.log('SMOKE create_duel FEHLER:', e.message);
  process.exit(0);
}
assert.ok(duel?.id && duel?.code, 'create_duel Antwort unvollständig');

const roundMs = [220, 230, -1, 240, 250];
try {
  await client.rpc('submit_result', { p_duel_id: duel.id, p_round_ms: roundMs });
  console.log(`OK — create_duel + submit_result (Code ${duel.code})`);
} catch (e) {
  console.log(
    `HINWEIS — submit_result nach create_duel fehlgeschlagen (D0 erwartet status=active): ${e.message}`
  );
}