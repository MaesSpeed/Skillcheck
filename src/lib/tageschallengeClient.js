/**
 * Tageschallenge: Server-RPC mit graceful degradation ohne Netzwerk/Backend.
 */
import { supabase } from './supabaseClient.js';

/** @param {unknown} e */
function swallowRpcError(e) {
  return null;
}

/**
 * @param {Record<string, unknown>} payload
 * @returns {Promise<object | null>}
 */
export async function submitTageschallengeResult(payload) {
  try {
    return await supabase.rpc('submit_tageschallenge_result', payload);
  } catch (e) {
    return swallowRpcError(e);
  }
}

/**
 * @param {string} dateKey YYYY-MM-DD
 * @returns {Promise<object | null>}
 */
export async function fetchTageschallengePlacement(dateKey) {
  try {
    return await supabase.rpc('fetch_tageschallenge_placement', { p_date_key: dateKey });
  } catch {
    return null;
  }
}