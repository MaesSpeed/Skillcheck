/**
 * Ein Codefeld für 1v1-Live-Duell und Gruppen-Raum.
 * Vertrag: supabase/migrations/20261224120000_live_fairness_and_codes.sql (join_live_code).
 */
import { supabase } from './supabaseClient.js';
import { normalizeLiveCodeInput } from './liveDuellDisplay.js';

/** @param {unknown} e */
function isMissingRpc(e) {
  return e?.pgCode === 'PGRST202' || (e?.code === 'rpc' && e?.status === 404);
}

/** @param {unknown} e */
function isUnknownGroupCode(e) {
  return String(e?.message || '').includes('Code ungültig oder abgelaufen');
}

/**
 * @param {{ rpc: (name: string, params?: object) => Promise<any> }} sb
 * @param {string} raw
 * @param {{ displayName?: string | null }} [opts]
 * @returns {Promise<{ kind: 'group', state: any } | { kind: 'duel', duel: any } | null>}
 */
export async function joinLiveCodeWith(sb, raw, { displayName = null } = {}) {
  const code = normalizeLiveCodeInput(raw);
  const groupParams = { p_code: code };
  if (displayName != null) groupParams.p_display_name = displayName;
  try {
    const res = await sb.rpc('join_live_code', groupParams);
    if (res?.kind === 'group' && res.state) return { kind: 'group', state: res.state };
    if (res?.kind === 'duel' && res.duel?.id) return { kind: 'duel', duel: res.duel };
    return null;
  } catch (e) {
    if (!isMissingRpc(e)) throw e;
  }

  // Server ohne join_live_code: erst Gruppe, dann 1v1.
  try {
    const state = await sb.rpc('join_group_room', groupParams);
    if (state?.room?.id) return { kind: 'group', state };
  } catch (e) {
    if (!isUnknownGroupCode(e)) throw e;
  }
  const duel = await sb.rpc('join_live_duel_by_code', { p_code: code });
  return duel?.id ? { kind: 'duel', duel } : null;
}

/** @param {string} raw @param {{ displayName?: string | null }} [opts] */
export function joinLiveCode(raw, opts) {
  return joinLiveCodeWith(supabase, raw, opts);
}
