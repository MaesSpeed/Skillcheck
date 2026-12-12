/** @param {Array<Record<string, unknown>>} rows */
export function groupMyDuels(rows) {
  const dran = [];
  const waiting = [];
  const done = [];
  for (const d of rows) {
    const st = String(d.status ?? '');
    if (st === 'done' || st === 'expired') {
      done.push(d);
      continue;
    }
    if (st === 'active') {
      if (!d.i_played) dran.push(d);
      else waiting.push(d);
      continue;
    }
    if (st === 'open') {
      waiting.push(d);
      continue;
    }
    done.push(d);
  }
  return { dran, waiting, done };
}

export function normalizeMyCounts(body) {
  if (body == null) return { dran: 0, neu: 0 };
  if (Array.isArray(body)) {
    const row = body[0];
    return {
      dran: Number(row?.dran ?? 0),
      neu: Number(row?.neu ?? 0),
    };
  }
  if (typeof body === 'object') {
    return {
      dran: Number(body.dran ?? 0),
      neu: Number(body.neu ?? 0),
    };
  }
  return { dran: 0, neu: 0 };
}

export function formatRemoteMenuCounts({ dran = 0, neu = 0 } = {}) {
  const d = Math.max(0, Number(dran) || 0);
  const n = Math.max(0, Number(neu) || 0);
  if (d <= 0 && n <= 0) return '';
  if (d > 0 && n > 0) return `${d} dran · ${n} neu`;
  if (d > 0) return `${d} dran`;
  return `${n} neu`;
}

function relTimeDE(iso) {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'gerade eben';
  if (mins < 60) return `vor ${mins} Min.`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `vor ${hrs} Std.`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'gestern';
  return `vor ${days} Tagen`;
}

export function duelRowSubtitle(d, section) {
  const game = d.game === 'signal' || !d.game ? 'Signal' : String(d.game);
  if (section === 'dran') return `Dein Zug · ${game}`;
  if (section === 'waiting') {
    if (d.status === 'open') return `Offen · Code läuft`;
    return `Wartet · ${game}`;
  }
  if (d.status === 'expired') return 'Abgelaufen';
  const t = d.finished_at || d.created_at;
  return t ? `Beendet ${relTimeDE(t)}` : 'Beendet';
}

export function isDuelUnseen(d) {
  return String(d.status) === 'done' && !d.seen;
}

export function duelsListKey(list) {
  if (!list?.length) return '';
  return list
    .map((d) => `${d.duel_id}:${d.status}:${d.i_played}:${d.seen}:${d.finished_at || ''}`)
    .join('|');
}

export function hubHasDuels(groups) {
  if (!groups) return false;
  return (groups.dran?.length || 0) + (groups.waiting?.length || 0) + (groups.done?.length || 0) > 0;
}