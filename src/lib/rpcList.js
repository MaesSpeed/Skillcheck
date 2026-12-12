/** Normalisiert PostgREST/RPC-Listen (rpcRow liefert oft ein einzelnes Objekt). */
export function rpcListRows(body) {
  if (body == null) return [];
  if (Array.isArray(body)) return body;
  if (typeof body === 'object') return [body];
  return [];
}