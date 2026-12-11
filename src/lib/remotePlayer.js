const KEY = 'skillcheck-remote-player-v1';

export function loadRemotePlayer() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (typeof data?.name !== 'string' || !data.name.trim()) return null;
    return { name: data.name.trim().slice(0, 12), registeredAt: data.registeredAt ?? null };
  } catch {
    return null;
  }
}

export function saveRemotePlayer(name) {
  const trimmed = String(name).trim().slice(0, 12);
  localStorage.setItem(
    KEY,
    JSON.stringify({ name: trimmed, registeredAt: new Date().toISOString() })
  );
  return trimmed;
}

export function hasRemotePlayer() {
  return loadRemotePlayer() !== null;
}

export function defaultNameFromDuell(duellSetup) {
  const n = duellSetup?.names?.[0];
  if (typeof n === 'string' && n.trim()) return n.trim().slice(0, 12);
  return '';
}

export function normalizePlayerName(raw) {
  const trimmed = String(raw ?? '').trim();
  if (trimmed.length < 1 || trimmed.length > 12) return null;
  return trimmed;
}