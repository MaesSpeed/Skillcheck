-- Paket 3a: Geo Guess im 1v1-Live-Duell, dazu die Datenbank-Vorbereitung für Geo Guess in Gruppen-Räumen
-- (3–6 Spieler, Paket 3b). Idempotent und abwärtskompatibel: 'signal'-Duelle und 'reaktion'-Räume verhalten
-- sich exakt wie bisher, alte Aufrufer ohne die neuen optionalen Parameter funktionieren unverändert.
--
-- Speicherung eines Geo-Tipps (bewusste Entscheidung):
--   * Ein Tipp ist { lat, lon, dist_km } (WGS84, Kilometer). *_ms bleibt bei Geo Guess immer NULL, damit die
--     100..3000-ms-Prüfungen für 'signal' unverändert gelten und keine Spalte zweckentfremdet wird.
--   * Live-Duell: live_duel_rounds.creator_payload / opponent_payload. 'valid' = Pin gesetzt (Payload Pflicht),
--     'timeout' = kein Pin (kein Payload). 'false_start' gibt es bei Geo Guess nicht.
--   * Gruppe: verdeckt in group_round_pins (kein Lesezugriff für Clients), erst beim Auflösen in
--     round_state.submissions und rounds_history.
--   * dist_km rechnet der Client (die Zielorte werden aus dem Seed im Client gezogen); der Server prüft
--     Wertebereiche, wertet aber nur die gespeicherten Distanzen aus. Kleinere Distanz gewinnt.

-- 1) Gemeinsame Helfer ----------------------------------------------------------
create or replace function public._geo_payload_valid(p jsonb)
returns boolean language sql immutable set search_path = public as $$
  select case
    when jsonb_typeof(p) = 'object'
      and jsonb_typeof(p->'lat') = 'number'
      and jsonb_typeof(p->'lon') = 'number'
      and jsonb_typeof(p->'dist_km') = 'number'
    then (p->>'lat')::numeric between -90 and 90
      and (p->>'lon')::numeric between -180 and 180
      and (p->>'dist_km')::numeric between 0 and 20040
    else false
  end;
$$;

-- Nur die drei Felder, gerundet (Pin ~1 m, Distanz 0,1 km).
create or replace function public._geo_payload_clean(p jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'lat', round((p->>'lat')::numeric, 5),
    'lon', round((p->>'lon')::numeric, 5),
    'dist_km', round((p->>'dist_km')::numeric, 1));
$$;

-- 2) Live-Duell: Schema -------------------------------------------------------
alter table public.live_duel_rounds add column if not exists creator_payload jsonb;
alter table public.live_duel_rounds add column if not exists opponent_payload jsonb;

-- 'valid' heißt entweder Signal (ms 100..3000, kein Payload) oder Geo Guess (gültiger Payload, kein ms).
-- coalesce(…, false): ein NULL-Ergebnis darf die Prüfung nicht passieren.
alter table public.live_duel_rounds drop constraint if exists live_duel_rounds_creator_check;
alter table public.live_duel_rounds add constraint live_duel_rounds_creator_check check (
  (creator_outcome is null or creator_outcome in ('valid', 'false_start', 'timeout'))
  and case when creator_outcome = 'valid' then coalesce(
      (creator_ms between 100 and 3000 and creator_payload is null)
      or (creator_ms is null and public._geo_payload_valid(creator_payload)), false)
    else creator_ms is null and creator_payload is null end);
alter table public.live_duel_rounds drop constraint if exists live_duel_rounds_opponent_check;
alter table public.live_duel_rounds add constraint live_duel_rounds_opponent_check check (
  (opponent_outcome is null or opponent_outcome in ('valid', 'false_start', 'timeout'))
  and case when opponent_outcome = 'valid' then coalesce(
      (opponent_ms between 100 and 3000 and opponent_payload is null)
      or (opponent_ms is null and public._geo_payload_valid(opponent_payload)), false)
    else opponent_ms is null and opponent_payload is null end);

-- 3) Live-Duell: Wertung --------------------------------------------------------
-- Spielabhängige Rundenwertung; die bisherige 4-Parameter-Variante bleibt für 'signal' die Referenz.
-- Geo Guess: kleinere dist_km gewinnt, Timeout verliert gegen einen Pin, beide Timeout oder gleiche km = 'none'.
create or replace function public._live_round_winner(
  p_game text,
  p_creator_outcome text, p_creator_ms int, p_creator_payload jsonb,
  p_opponent_outcome text, p_opponent_ms int, p_opponent_payload jsonb)
returns text language sql immutable set search_path = public as $$
  select case
    when coalesce(p_game, 'signal') <> 'geoguess' then
      public._live_round_winner(p_creator_outcome, p_creator_ms, p_opponent_outcome, p_opponent_ms)
    when p_creator_outcome is null or p_opponent_outcome is null then null
    when p_creator_outcome = 'timeout' and p_opponent_outcome = 'timeout' then 'none'
    when p_creator_outcome = 'timeout' then 'opponent'
    when p_opponent_outcome = 'timeout' then 'creator'
    when (p_creator_payload->>'dist_km')::numeric = (p_opponent_payload->>'dist_km')::numeric then 'none'
    when (p_creator_payload->>'dist_km')::numeric < (p_opponent_payload->>'dist_km')::numeric then 'creator'
    else 'opponent'
  end;
$$;

-- Wie 20261218120000_live_duel.sql, aber die Ø-Reaktionszeit zählt nur Runden mit Millisekunden
-- (Geo-Guess-Runden sind 'valid' ohne ms und dürfen den Schnitt nicht verfälschen).
create or replace function public._live_finish(p_duel_id uuid, p_winner_id uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_duel public.live_duels;
  v_c public.live_player_stats;
  v_o public.live_player_stats;
  v_score numeric;
  v_c_after int; v_o_after int;
  v_c_n int; v_c_sum bigint; v_o_n int; v_o_sum bigint;
begin
  select * into v_duel from public.live_duels d where d.id = p_duel_id for update;
  if not found or v_duel.status <> 'active' or v_duel.creator_mmr_before is not null then return false; end if;
  if p_reason not in ('completed', 'forfeit', 'disconnect') then raise exception 'Ungültiger Abschluss'; end if;
  if p_winner_id is not null and p_winner_id not in (v_duel.creator_id, v_duel.opponent_id) then
    raise exception 'Ungültiger Sieger';
  end if;

  perform public._live_ensure_stats(v_duel.creator_id);
  perform public._live_ensure_stats(v_duel.opponent_id);
  perform 1 from public.live_player_stats s
  where s.player_id in (v_duel.creator_id, v_duel.opponent_id) order by s.player_id for update;
  select * into v_c from public.live_player_stats s where s.player_id = v_duel.creator_id;
  select * into v_o from public.live_player_stats s where s.player_id = v_duel.opponent_id;

  v_score := case when p_winner_id = v_duel.creator_id then 1
                  when p_winner_id = v_duel.opponent_id then 0 else 0.5 end;
  v_c_after := greatest(0, v_c.mmr + public._live_elo_delta(v_c.mmr, v_o.mmr, v_score));
  v_o_after := greatest(0, v_o.mmr + public._live_elo_delta(v_o.mmr, v_c.mmr, 1 - v_score));

  update public.live_duels d set
    status = 'finished', winner_id = p_winner_id, finish_reason = p_reason, finished_at = now(),
    code = null, code_expires_at = null,
    creator_mmr_before = v_c.mmr, creator_mmr_delta = v_c_after - v_c.mmr,
    opponent_mmr_before = v_o.mmr, opponent_mmr_delta = v_o_after - v_o.mmr
  where d.id = p_duel_id and d.status = 'active' and d.creator_mmr_before is null;
  if not found then return false; end if;

  select count(r.creator_ms)::int, coalesce(sum(r.creator_ms), 0) into v_c_n, v_c_sum
  from public.live_duel_rounds r where r.duel_id = p_duel_id and r.creator_outcome = 'valid';
  select count(r.opponent_ms)::int, coalesce(sum(r.opponent_ms), 0) into v_o_n, v_o_sum
  from public.live_duel_rounds r where r.duel_id = p_duel_id and r.opponent_outcome = 'valid';

  update public.live_player_stats s set
    mmr = v_c_after,
    games_played = s.games_played + 1,
    wins = s.wins + case when p_winner_id = v_duel.creator_id then 1 else 0 end,
    avg_reaction_ms = case when v_c_n = 0 then s.avg_reaction_ms else
      round((coalesce(s.avg_reaction_ms, 0)::numeric * s.reaction_samples + v_c_sum) / (s.reaction_samples + v_c_n))::int end,
    reaction_samples = s.reaction_samples + v_c_n,
    updated_at = now()
  where s.player_id = v_duel.creator_id;

  update public.live_player_stats s set
    mmr = v_o_after,
    games_played = s.games_played + 1,
    wins = s.wins + case when p_winner_id = v_duel.opponent_id then 1 else 0 end,
    avg_reaction_ms = case when v_o_n = 0 then s.avg_reaction_ms else
      round((coalesce(s.avg_reaction_ms, 0)::numeric * s.reaction_samples + v_o_sum) / (s.reaction_samples + v_o_n))::int end,
    reaction_samples = s.reaction_samples + v_o_n,
    updated_at = now()
  where s.player_id = v_duel.opponent_id;

  return true;
end; $$;

-- 4) Live-Duell: RPCs -----------------------------------------------------------
-- Anti-Spoiler wie bisher, jetzt auch für Pins: der Gegner-Tipp kommt erst mit, wenn die Runde aufgelöst ist
-- (das passiert in derselben Transaktion, in der beide gesetzt haben).
create or replace function public.get_live_duel_state(p_duel_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_duel public.live_duels; v_side text; v_rounds jsonb;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  select * into v_duel from public.live_duels d
  where d.id = p_duel_id and (d.creator_id = v_uid or d.opponent_id = v_uid);
  if not found then raise exception 'Duell nicht gefunden'; end if;
  v_side := case when v_duel.creator_id = v_uid then 'creator' else 'opponent' end;

  select coalesce(jsonb_agg(jsonb_build_object(
      'round_no', r.round_no,
      'creator_outcome', case when r.resolved_at is not null or v_side = 'creator' then r.creator_outcome end,
      'creator_ms', case when r.resolved_at is not null or v_side = 'creator' then r.creator_ms end,
      'creator_payload', case when r.resolved_at is not null or v_side = 'creator' then r.creator_payload end,
      'opponent_outcome', case when r.resolved_at is not null or v_side = 'opponent' then r.opponent_outcome end,
      'opponent_ms', case when r.resolved_at is not null or v_side = 'opponent' then r.opponent_ms end,
      'opponent_payload', case when r.resolved_at is not null or v_side = 'opponent' then r.opponent_payload end,
      'winner_side', r.winner_side,
      'resolved_at', r.resolved_at
    ) order by r.round_no), '[]'::jsonb)
  into v_rounds
  from public.live_duel_rounds r
  where r.duel_id = p_duel_id
    and (r.resolved_at is not null
      or (v_side = 'creator' and r.creator_outcome is not null)
      or (v_side = 'opponent' and r.opponent_outcome is not null));

  return jsonb_build_object(
    'server_time', clock_timestamp(),
    'my_side', v_side,
    'duel', to_jsonb(v_duel)
      || jsonb_build_object('status', public._live_effective_status(v_duel.status, v_duel.code_expires_at)),
    'creator', public._live_player_json(v_duel.creator_id),
    'opponent', case when v_duel.opponent_id is not null then public._live_player_json(v_duel.opponent_id) end,
    'rounds', v_rounds);
end; $$;

-- Neue Signatur mit optionalem p_payload. Die alte (uuid, int, text, int) wird ersetzt, damit PostgREST
-- Aufrufe ohne p_payload eindeutig dieser Funktion zuordnet.
drop function if exists public.submit_live_round(uuid, int, text, int);
create or replace function public.submit_live_round(
  p_duel_id uuid, p_round_no int, p_outcome text, p_ms int default null, p_payload jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._live_require_player();
  v_duel public.live_duels; v_round public.live_duel_rounds;
  v_side text; v_ms int; v_payload jsonb; v_next int; v_winner text;
begin
  select * into v_duel from public.live_duels d
  where d.id = p_duel_id and (d.creator_id = v_uid or d.opponent_id = v_uid) for update;
  if not found then raise exception 'Duell nicht gefunden'; end if;
  if v_duel.status <> 'active' then raise exception 'Duell ist nicht aktiv'; end if;
  v_side := case when v_duel.creator_id = v_uid then 'creator' else 'opponent' end;

  if p_outcome is null or p_outcome not in ('valid', 'false_start', 'timeout') then
    raise exception 'Ungültiges Ergebnis';
  end if;
  if v_duel.game = 'geoguess' then
    if p_outcome = 'false_start' or p_ms is not null then raise exception 'Ungültiges Ergebnis'; end if;
    if p_outcome = 'valid' then
      if not public._geo_payload_valid(p_payload) then raise exception 'Ungültiger Tipp'; end if;
      v_payload := public._geo_payload_clean(p_payload);
    end if;
  elsif p_outcome = 'valid' then
    if p_ms is null or p_ms < 100 or p_ms > 3000 then raise exception 'Ungültige Rundenzeit'; end if;
    v_ms := p_ms;
  end if;

  select coalesce(max(r.round_no), 0) + 1 into v_next
  from public.live_duel_rounds r where r.duel_id = p_duel_id and r.resolved_at is not null;
  if p_round_no is distinct from v_next or v_next > v_duel.rounds then raise exception 'Falsche Runde'; end if;

  insert into public.live_duel_rounds (duel_id, round_no) values (p_duel_id, p_round_no)
  on conflict (duel_id, round_no) do nothing;
  select * into v_round from public.live_duel_rounds r
  where r.duel_id = p_duel_id and r.round_no = p_round_no for update;
  if (v_side = 'creator' and v_round.creator_outcome is not null)
     or (v_side = 'opponent' and v_round.opponent_outcome is not null) then
    raise exception 'Runde bereits abgegeben';
  end if;

  update public.live_duel_rounds r set
    creator_outcome = case when v_side = 'creator' then p_outcome else r.creator_outcome end,
    creator_ms = case when v_side = 'creator' then v_ms else r.creator_ms end,
    creator_payload = case when v_side = 'creator' then v_payload else r.creator_payload end,
    opponent_outcome = case when v_side = 'opponent' then p_outcome else r.opponent_outcome end,
    opponent_ms = case when v_side = 'opponent' then v_ms else r.opponent_ms end,
    opponent_payload = case when v_side = 'opponent' then v_payload else r.opponent_payload end
  where r.duel_id = p_duel_id and r.round_no = p_round_no
  returning * into v_round;

  if v_round.creator_outcome is not null and v_round.opponent_outcome is not null then
    v_winner := public._live_round_winner(v_duel.game,
      v_round.creator_outcome, v_round.creator_ms, v_round.creator_payload,
      v_round.opponent_outcome, v_round.opponent_ms, v_round.opponent_payload);
    update public.live_duel_rounds r set winner_side = v_winner, resolved_at = now()
    where r.duel_id = p_duel_id and r.round_no = p_round_no;
    update public.live_duels d set
      creator_score = d.creator_score + case when v_winner = 'creator' then 1 else 0 end,
      opponent_score = d.opponent_score + case when v_winner = 'opponent' then 1 else 0 end
    where d.id = p_duel_id
    returning * into v_duel;
    if p_round_no >= v_duel.rounds
       or greatest(v_duel.creator_score, v_duel.opponent_score) >= (v_duel.rounds / 2) + 1 then
      perform public._live_finish(p_duel_id,
        case when v_duel.creator_score > v_duel.opponent_score then v_duel.creator_id
             when v_duel.opponent_score > v_duel.creator_score then v_duel.opponent_id end,
        'completed');
    end if;
  end if;

  return public.get_live_duel_state(p_duel_id);
end; $$;

-- 5) Gruppen-Räume: Schema ------------------------------------------------------
alter table public.group_rooms add column if not exists seed bigint;
alter table public.group_rooms add column if not exists stufe text not null default 'mittel';
alter table public.group_rooms drop constraint if exists group_rooms_stufe_check;
alter table public.group_rooms add constraint group_rooms_stufe_check check (stufe in ('leicht', 'mittel', 'schwer'));

-- Verdeckte Geo-Tipps der laufenden Runde. Ohne Policy und ohne Grants: nur SECURITY-DEFINER-RPCs lesen hier,
-- nicht in Realtime. Sichtbar werden die Pins erst beim Auflösen (round_state.submissions, rounds_history).
create table if not exists public.group_round_pins (
  room_id uuid not null references public.group_rooms (id) on delete cascade,
  round_no int not null,
  user_id uuid not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key (room_id, round_no, user_id),
  constraint group_round_pins_payload_check check (public._geo_payload_valid(payload))
);
alter table public.group_round_pins enable row level security;
revoke all on table public.group_round_pins from public, anon, authenticated;

-- 6) Gruppen-Räume: Helfer ------------------------------------------------------
-- Abgabe-Timeout ab started_at: Reaktion 12 s, Geo Guess 25 s Ratezeit + 5 s Puffer.
create or replace function public._group_round_timeout(p_game_id text)
returns interval language sql immutable set search_path = public as $$
  select case when p_game_id = 'geoguess' then interval '30 seconds' else interval '12 seconds' end;
$$;

-- Neuer Rundenzustand. Bei Geo Guess ist started_at der Beginn der Ratezeit und liegt um p_lead_ms in der
-- Zukunft (Countdown vor Runde 1, Auflösungs-Animation vor jeder weiteren Runde). Reaktion: unverändert.
create or replace function public._group_new_round_state(p_room_id uuid, p_round int, p_game_id text, p_lead_ms int)
returns jsonb language sql volatile security definer set search_path = public as $$
  select jsonb_build_object(
    'round_number', p_round,
    'signal_delay_ms', public._group_signal_delay_ms(p_room_id, p_round),
    'started_at', now() + case when p_game_id = 'geoguess' then make_interval(secs => p_lead_ms / 1000.0)
      else interval '0' end,
    'active_player_ids', to_jsonb(public._group_active_player_ids(p_room_id)),
    'submissions', '{}'::jsonb,
    'resolved_at', null
  ) || case when p_game_id = 'geoguess' then jsonb_build_object('guess_ms', 25000) else '{}'::jsonb end;
$$;

create or replace function public._group_false_start(p_sub jsonb, p_game_id text)
returns boolean language sql immutable set search_path = public as $$
  select p_game_id is distinct from 'geoguess' and coalesce((p_sub->>'false_start')::boolean, false);
$$;

-- Leistungs-Schlüssel, kleiner ist besser. Reaktion: ms (fehlend 9999). Geo Guess: dist_km, Timeout 1e9.
create or replace function public._group_perf_key(p_sub jsonb, p_game_id text)
returns numeric language sql immutable set search_path = public as $$
  select case
    when p_game_id = 'geoguess' then
      case when coalesce(p_sub->>'timeout', 'false') = 'true' or jsonb_typeof(p_sub->'dist_km') <> 'number'
        or p_sub->'dist_km' is null then 1000000000::numeric
      else (p_sub->>'dist_km')::numeric end
    else coalesce((p_sub->>'ms')::int, 9999)::numeric
  end;
$$;

create or replace function public._group_result_entry(
  p_user_id uuid, p_sub jsonb, p_game_id text, p_points int, p_eliminated boolean)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'user_id', p_user_id,
    'ms', case when p_game_id = 'geoguess' or public._group_false_start(p_sub, p_game_id) then null
      else (p_sub->>'ms')::int end,
    'false_start', public._group_false_start(p_sub, p_game_id),
    'points_awarded', p_points,
    'eliminated', p_eliminated
  ) || case when p_game_id = 'geoguess' then jsonb_build_object(
    'lat', p_sub->'lat', 'lon', p_sub->'lon', 'dist_km', p_sub->'dist_km',
    'timeout', public._group_perf_key(p_sub, p_game_id) >= 1000000000)
  else '{}'::jsonb end;
$$;

drop function if exists public._group_points_award(jsonb, jsonb);
create or replace function public._group_points_award(
  p_active jsonb, p_submissions jsonb, p_game_id text default 'reaktion'
) returns jsonb language plpgsql immutable set search_path = public as $$
declare
  n int := jsonb_array_length(p_active);
  sorted uuid[] := array[]::uuid[];
  rec record;
  i int; j int; start_i int; v_key numeric; next_rank int := 1; points int;
  results jsonb := '[]'::jsonb;
begin
  for rec in
    select (e->>'user_id')::uuid as user_id
    from jsonb_array_elements(p_active) e
    order by
      case when public._group_false_start(p_submissions->(e->>'user_id'), p_game_id) then 1 else 0 end,
      case when public._group_false_start(p_submissions->(e->>'user_id'), p_game_id) then 0
           else public._group_perf_key(p_submissions->(e->>'user_id'), p_game_id) end,
      (e->>'seat_order')::int
  loop
    sorted := array_append(sorted, rec.user_id);
  end loop;

  i := 1;
  while i <= coalesce(array_length(sorted, 1), 0) loop
    if public._group_false_start(p_submissions->(sorted[i]::text), p_game_id) then
      results := results || jsonb_build_array(
        public._group_result_entry(sorted[i], p_submissions->(sorted[i]::text), p_game_id, 0, false));
      i := i + 1;
      continue;
    end if;
    start_i := i;
    v_key := public._group_perf_key(p_submissions->(sorted[i]::text), p_game_id);
    while i <= array_length(sorted, 1)
      and not public._group_false_start(p_submissions->(sorted[i]::text), p_game_id)
      and public._group_perf_key(p_submissions->(sorted[i]::text), p_game_id) = v_key loop
      i := i + 1;
    end loop;
    -- Gleichstand teilt sich den Rang; der Nächste bzw. Schnellste bekommt n - 1 Punkte.
    points := greatest(0, n - next_rank);
    for j in start_i..i - 1 loop
      results := results || jsonb_build_array(
        public._group_result_entry(sorted[j], p_submissions->(sorted[j]::text), p_game_id, points, false));
    end loop;
    next_rank := i;
  end loop;
  return results;
end; $$;

-- LMS: Frühstart fliegt zuerst, sonst die schlechteste Leistung (größte Distanz / Timeout); Gleichstand: höherer Sitz.
drop function if exists public._group_lms_eliminee(jsonb, jsonb);
create or replace function public._group_lms_eliminee(
  p_active jsonb, p_submissions jsonb, p_game_id text default 'reaktion'
) returns uuid language plpgsql immutable set search_path = public as $$
declare pick uuid;
begin
  select (e->>'user_id')::uuid into pick
  from jsonb_array_elements(p_active) e
  where public._group_false_start(p_submissions->(e->>'user_id'), p_game_id)
  order by (e->>'seat_order')::int desc
  limit 1;
  if pick is not null then return pick; end if;

  select (e->>'user_id')::uuid into pick
  from jsonb_array_elements(p_active) e
  order by public._group_perf_key(p_submissions->(e->>'user_id'), p_game_id) desc,
    (e->>'seat_order')::int desc
  limit 1;
  return pick;
end; $$;

-- Ø-Distanz für den Gleichstand im Punkte-Modus; Timeout zählt als halber Erdumfang.
create or replace function public._group_avg_dist(p_history jsonb, p_user_id uuid)
returns numeric language sql immutable set search_path = public as $$
  select avg(case when coalesce(r->>'timeout', 'false') = 'true' or jsonb_typeof(r->'dist_km') <> 'number'
      then 20038 else (r->>'dist_km')::numeric end)
  from jsonb_array_elements(coalesce(p_history, '[]'::jsonb)) round_row,
    jsonb_array_elements(round_row->'results') r
  where (r->>'user_id')::uuid = p_user_id;
$$;

create or replace function public._group_pick_points_winner(p_room_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select gp.user_id
  from public.group_room_players gp
  join public.group_rooms r on r.id = gp.room_id
  where gp.room_id = p_room_id and gp.left_at is null
  order by gp.score desc,
    case when r.game_id = 'geoguess' then public._group_avg_dist(r.rounds_history, gp.user_id)
      else public._group_avg_reaction(r.rounds_history, gp.user_id)::numeric end asc nulls last,
    gp.seat_order asc
  limit 1;
$$;

create or replace function public._group_resolve_round(p_room_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_room public.group_rooms;
  v_game text;
  v_round int;
  v_sub jsonb;
  v_active jsonb;
  v_active_ids uuid[];
  v_results jsonb;
  v_history_entry jsonb;
  v_elim uuid;
  v_survivors int;
  v_entry jsonb;
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found or v_room.status <> 'playing' then return; end if;
  if coalesce(v_room.round_state->>'resolved_at', '') <> '' then return; end if;

  v_game := v_room.game_id;
  v_round := (v_room.round_state->>'round_number')::int;
  v_sub := coalesce(v_room.round_state->'submissions', '{}'::jsonb);
  v_active_ids := public._group_active_player_ids(p_room_id);

  -- Geo Guess: jetzt erst die verdeckten Pins aufdecken. Abgabe ohne Pin = Timeout.
  if v_game = 'geoguess' then
    select coalesce(jsonb_object_agg(k.key, coalesce(
        (select gp.payload || jsonb_build_object('timeout', false)
         from public.group_round_pins gp
         where gp.room_id = p_room_id and gp.round_no = v_round and gp.user_id = k.key::uuid),
        jsonb_build_object('lat', null, 'lon', null, 'dist_km', null, 'timeout', true))), '{}'::jsonb)
    into v_sub
    from jsonb_object_keys(v_sub) as k(key);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', gp.user_id, 'seat_order', gp.seat_order,
    'display_name', gp.display_name, 'color_index', gp.color_index
  ) order by gp.seat_order), '[]'::jsonb)
  into v_active
  from public.group_room_players gp
  where gp.room_id = p_room_id and gp.user_id = any (v_active_ids);

  if v_room.mode = 'points' then
    v_results := public._group_points_award(v_active, v_sub, v_game);
    for v_entry in select * from jsonb_array_elements(v_results) loop
      update public.group_room_players set score = score + (v_entry->>'points_awarded')::int
      where room_id = p_room_id and user_id = (v_entry->>'user_id')::uuid;
    end loop;
    v_history_entry := jsonb_build_object(
      'round', v_round, 'results', v_results, 'winner_id', null, 'eliminated_id', null
    );
  else
    v_elim := public._group_lms_eliminee(v_active, v_sub, v_game);
    v_results := (
      select coalesce(jsonb_agg(public._group_result_entry(
        (e->>'user_id')::uuid, v_sub->(e->>'user_id'), v_game, 0, (e->>'user_id')::uuid = v_elim
      )), '[]'::jsonb)
      from jsonb_array_elements(v_active) e
    );
    update public.group_room_players set eliminated_round = v_round
    where room_id = p_room_id and user_id = v_elim;
    v_history_entry := jsonb_build_object(
      'round', v_round, 'results', v_results, 'winner_id', null, 'eliminated_id', v_elim
    );
  end if;

  update public.group_rooms set
    rounds_history = rounds_history || v_history_entry,
    round_state = round_state || jsonb_build_object('resolved_at', now(), 'submissions', v_sub),
    updated_at = now()
  where id = p_room_id;
  delete from public.group_round_pins where room_id = p_room_id and round_no = v_round;

  select * into v_room from public.group_rooms where id = p_room_id;

  if v_room.mode = 'points' then
    if v_round >= v_room.total_rounds then
      update public.group_rooms set
        status = 'finished',
        winner_id = public._group_pick_points_winner(p_room_id),
        updated_at = now()
      where id = p_room_id;
      return;
    end if;
  else
    select count(*)::int into v_survivors
    from public.group_room_players gp
    where gp.room_id = p_room_id and gp.left_at is null and gp.eliminated_round is null;

    if v_survivors <= 1 then
      select gp.user_id into v_elim
      from public.group_room_players gp
      where gp.room_id = p_room_id and gp.left_at is null and gp.eliminated_round is null
      limit 1;
      update public.group_rooms set status = 'finished', winner_id = v_elim, updated_at = now()
      where id = p_room_id;
      return;
    end if;
  end if;

  update public.group_rooms set
    current_round = v_round + 1,
    round_state = public._group_new_round_state(p_room_id, v_round + 1, v_game, 10000),
    updated_at = now()
  where id = p_room_id;
end; $$;

-- 7) Gruppen-Räume: RPCs --------------------------------------------------------
-- Bei Geo Guess bekommt der Aufrufer zusätzlich seinen eigenen verdeckten Pin (Reload während der Runde).
create or replace function public.get_group_room_state(p_room_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_room public.group_rooms; v_mine jsonb;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if not public._group_is_member(p_room_id, v_uid) then raise exception 'Raum nicht gefunden'; end if;
  select * into v_room from public.group_rooms where id = p_room_id;
  if v_room.game_id = 'geoguess' then
    select gp.payload into v_mine from public.group_round_pins gp
    where gp.room_id = p_room_id and gp.user_id = v_uid
      and gp.round_no = (v_room.round_state->>'round_number')::int;
    return jsonb_build_object(
      'server_time', clock_timestamp(),
      'room', public._group_room_json(p_room_id),
      'players', public._group_players_json(p_room_id),
      'my_submission', v_mine
    );
  end if;
  return jsonb_build_object(
    'server_time', clock_timestamp(),
    'room', public._group_room_json(p_room_id),
    'players', public._group_players_json(p_room_id)
  );
end; $$;

drop function if exists public.create_group_room(text, text);
create or replace function public.create_group_room(
  p_mode text default 'points', p_display_name text default null,
  p_game_id text default 'reaktion', p_stufe text default 'mittel')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._group_require_player();
  v_mode text := coalesce(p_mode, 'points');
  v_game text := coalesce(p_game_id, 'reaktion');
  v_stufe text := coalesce(p_stufe, 'mittel');
  v_name text := public._group_resolve_display_name(p_display_name);
  v_code text; v_try int := 0; v_room public.group_rooms;
begin
  if v_mode not in ('points', 'lms') then raise exception 'Ungültiger Modus'; end if;
  if v_game not in ('reaktion', 'geoguess') then raise exception 'Ungültiges Spiel'; end if;
  if v_stufe not in ('leicht', 'mittel', 'schwer') then raise exception 'Ungültige Stufe'; end if;
  loop
    v_try := v_try + 1;
    if v_try > 50 then raise exception 'Raum konnte nicht erstellt werden'; end if;
    v_code := public._random_duel_code();
    begin
      insert into public.group_rooms (code, host_id, mode, game_id, stufe, seed, status, expires_at)
      values (v_code, v_uid, v_mode, v_game, v_stufe, public._random_seed(), 'lobby', now() + interval '10 minutes')
      returning * into v_room;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  insert into public.group_room_players (room_id, user_id, display_name, color_index, seat_order)
  values (v_room.id, v_uid, v_name, 0, 0);
  return public.get_group_room_state(v_room.id);
end; $$;

-- Gastgeber wählt in der Lobby Spiel und Stufe (Paket 3b).
create or replace function public.set_group_room_game(p_room_id uuid, p_game_id text, p_stufe text default 'mittel')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._group_require_player(); v_room public.group_rooms;
begin
  if p_game_id is null or p_game_id not in ('reaktion', 'geoguess') then raise exception 'Ungültiges Spiel'; end if;
  if coalesce(p_stufe, 'mittel') not in ('leicht', 'mittel', 'schwer') then raise exception 'Ungültige Stufe'; end if;
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found then raise exception 'Raum nicht gefunden'; end if;
  if v_room.host_id <> v_uid then raise exception 'Nur der Gastgeber kann das Spiel ändern'; end if;
  if v_room.status <> 'lobby' then raise exception 'Raum ist nicht in der Lobby'; end if;
  update public.group_rooms set game_id = p_game_id, stufe = coalesce(p_stufe, 'mittel'),
    seed = coalesce(seed, public._random_seed()), updated_at = now()
  where id = p_room_id;
  return public.get_group_room_state(p_room_id);
end; $$;

create or replace function public.start_group_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._group_require_player();
  v_room public.group_rooms;
  v_count int;
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found then raise exception 'Raum nicht gefunden'; end if;
  if v_room.host_id <> v_uid then raise exception 'Nur der Gastgeber kann starten'; end if;
  if v_room.status <> 'lobby' then raise exception 'Raum ist nicht in der Lobby'; end if;

  select count(*)::int into v_count from public.group_room_players gp
  where gp.room_id = p_room_id and gp.left_at is null;
  if v_count < 2 then raise exception 'Mindestens zwei Spieler nötig'; end if;

  update public.group_rooms set
    status = 'playing',
    current_round = 1,
    total_rounds = case when mode = 'points' then 5 else total_rounds end,
    seed = coalesce(seed, public._random_seed()),
    round_state = public._group_new_round_state(p_room_id, 1, game_id, 3000),
    expires_at = greatest(expires_at, now() + interval '2 hours'),
    updated_at = now()
  where id = p_room_id;

  return public.get_group_room_state(p_room_id);
end; $$;

-- Neue Signatur mit optionalem p_payload ({ lat, lon, dist_km } oder { timeout: true } bei Geo Guess).
-- p_ms bekommt einen Default, damit auch Frühstart-Abgaben ohne p_ms eindeutig auflösen.
drop function if exists public.submit_group_round_result(uuid, int, int, boolean);
create or replace function public.submit_group_round_result(
  p_room_id uuid, p_round int, p_ms int default null, p_false_start boolean default false,
  p_payload jsonb default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._group_require_player();
  v_room public.group_rooms;
  v_state jsonb;
  v_round int;
  v_active uuid[];
  v_sub jsonb;
  v_key text;
  v_pending int;
  v_timeout boolean;
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found then raise exception 'Raum nicht gefunden'; end if;
  if v_room.status <> 'playing' then raise exception 'Spiel läuft nicht'; end if;
  if not public._group_is_member(p_room_id, v_uid) then raise exception 'Nicht im Raum'; end if;

  v_state := v_room.round_state;
  v_round := (v_state->>'round_number')::int;
  if p_round is distinct from v_round then raise exception 'Falsche Runde'; end if;
  if coalesce(v_state->>'resolved_at', '') <> '' then raise exception 'Runde ist bereits aufgelöst'; end if;

  select array_agg((x)::uuid) into v_active
  from jsonb_array_elements_text(coalesce(v_state->'active_player_ids', '[]'::jsonb)) x;

  if not (v_uid = any (v_active)) then raise exception 'In dieser Runde nicht aktiv'; end if;
  if v_room.mode = 'lms' and exists (
    select 1 from public.group_room_players gp
    where gp.room_id = p_room_id and gp.user_id = v_uid and gp.eliminated_round is not null
  ) then raise exception 'Bereits ausgeschieden'; end if;

  v_sub := coalesce(v_state->'submissions', '{}'::jsonb);
  v_key := v_uid::text;
  if v_sub ? v_key then raise exception 'Runde bereits abgegeben'; end if;

  if v_room.game_id = 'geoguess' then
    if coalesce(p_false_start, false) or p_ms is not null then raise exception 'Ungültige Abgabe'; end if;
    v_timeout := p_payload is null or coalesce(p_payload->>'timeout', 'false') = 'true';
    if not v_timeout then
      if not public._geo_payload_valid(p_payload) then raise exception 'Ungültiger Tipp'; end if;
      insert into public.group_round_pins (room_id, round_no, user_id, payload)
      values (p_room_id, v_round, v_uid, public._geo_payload_clean(p_payload));
    end if;
    -- Für alle sichtbar ist nur, dass abgegeben wurde – nicht wo.
    v_sub := v_sub || jsonb_build_object(v_key, jsonb_build_object('submitted', true));
  else
    if coalesce(p_false_start, false) then
      if p_ms is not null then raise exception 'Ungültige Abgabe'; end if;
    else
      if p_ms is null or p_ms < 100 or p_ms > 3000 then raise exception 'Ungültige Rundenzeit'; end if;
    end if;
    v_sub := v_sub || jsonb_build_object(v_key, jsonb_build_object(
      'ms', case when p_false_start then null else p_ms end,
      'false_start', coalesce(p_false_start, false)
    ));
  end if;

  update public.group_rooms set round_state = v_state || jsonb_build_object('submissions', v_sub), updated_at = now()
  where id = p_room_id;

  select count(*)::int into v_pending
  from unnest(v_active) aid
  where not (v_sub ? (aid::text));

  if v_pending = 0 then
    perform public._group_resolve_round(p_room_id);
  end if;

  return public.get_group_room_state(p_room_id);
end; $$;

create or replace function public.advance_group_round_timeout(p_room_id uuid, p_round int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._group_require_player();
  v_room public.group_rooms;
  v_state jsonb;
  v_started timestamptz;
  v_active uuid[];
  v_sub jsonb;
  aid uuid;
  v_key text;
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found then raise exception 'Raum nicht gefunden'; end if;
  if not public._group_is_member(p_room_id, v_uid) then raise exception 'Nicht im Raum'; end if;
  if v_room.status <> 'playing' then raise exception 'Spiel läuft nicht'; end if;

  v_state := v_room.round_state;
  if (v_state->>'round_number')::int is distinct from p_round then raise exception 'Falsche Runde'; end if;
  if coalesce(v_state->>'resolved_at', '') <> '' then return public.get_group_room_state(p_room_id); end if;

  v_started := (v_state->>'started_at')::timestamptz;
  if v_started is null or v_started > now() - public._group_round_timeout(v_room.game_id) then
    raise exception 'Timeout noch nicht erreicht';
  end if;

  select array_agg((x)::uuid) into v_active
  from jsonb_array_elements_text(coalesce(v_state->'active_player_ids', '[]'::jsonb)) x;

  v_sub := coalesce(v_state->'submissions', '{}'::jsonb);
  foreach aid in array v_active loop
    v_key := aid::text;
    if not (v_sub ? v_key) then
      v_sub := v_sub || jsonb_build_object(v_key, case when v_room.game_id = 'geoguess'
        then jsonb_build_object('submitted', true, 'timeout', true)
        else jsonb_build_object('ms', 9999, 'false_start', false) end);
    end if;
  end loop;

  update public.group_rooms set round_state = v_state || jsonb_build_object('submissions', v_sub), updated_at = now()
  where id = p_room_id;

  perform public._group_resolve_round(p_room_id);
  return public.get_group_room_state(p_room_id);
end; $$;

-- Ohne Parameter übernimmt die Revanche Spiel und Stufe des alten Raums (bisherige Aufrufer: 'reaktion').
drop function if exists public.rematch_group_room(uuid);
create or replace function public.rematch_group_room(
  p_room_id uuid, p_game_id text default null, p_stufe text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._group_require_player();
  v_old public.group_rooms;
  v_new public.group_rooms;
  v_game text; v_stufe text;
  v_code text; v_try int := 0;
  rec record;
  v_color int := 0;
begin
  select * into v_old from public.group_rooms where id = p_room_id for update;
  if not found then raise exception 'Raum nicht gefunden'; end if;
  if v_old.status <> 'finished' then raise exception 'Spiel ist noch nicht beendet'; end if;
  if not exists (
    select 1 from public.group_room_players gp where gp.room_id = p_room_id and gp.user_id = v_uid
  ) then
    raise exception 'Nicht im Raum';
  end if;

  if v_old.next_room_id is not null then
    return public.get_group_room_state(v_old.next_room_id);
  end if;

  v_game := coalesce(p_game_id, v_old.game_id, 'reaktion');
  v_stufe := coalesce(p_stufe, v_old.stufe, 'mittel');
  if v_game not in ('reaktion', 'geoguess') then raise exception 'Ungültiges Spiel'; end if;
  if v_stufe not in ('leicht', 'mittel', 'schwer') then raise exception 'Ungültige Stufe'; end if;

  loop
    v_try := v_try + 1;
    if v_try > 50 then raise exception 'Raum konnte nicht erstellt werden'; end if;
    v_code := public._random_duel_code();
    begin
      insert into public.group_rooms (code, host_id, mode, game_id, stufe, seed, status, expires_at)
      values (v_code, v_old.host_id, v_old.mode, v_game, v_stufe, public._random_seed(), 'lobby',
        now() + interval '10 minutes')
      returning * into v_new;
      exit;
    exception when unique_violation then null;
    end;
  end loop;

  for rec in
    select gp.user_id, gp.display_name, gp.seat_order
    from public.group_room_players gp
    where gp.room_id = p_room_id and gp.left_at is null
    order by gp.seat_order
  loop
    insert into public.group_room_players (room_id, user_id, display_name, color_index, seat_order, score, eliminated_round)
    values (v_new.id, rec.user_id, rec.display_name, v_color, rec.seat_order, 0, null);
    v_color := v_color + 1;
  end loop;

  update public.group_rooms set next_room_id = v_new.id, updated_at = now() where id = p_room_id;
  return public.get_group_room_state(v_new.id);
end; $$;

-- 8) Rechte -----------------------------------------------------------------------
do $grants$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_geo_payload_valid', '_geo_payload_clean', '_live_round_winner', '_live_finish',
      '_group_round_timeout', '_group_new_round_state', '_group_false_start', '_group_perf_key',
      '_group_result_entry', '_group_points_award', '_group_lms_eliminee', '_group_avg_dist',
      '_group_pick_points_winner', '_group_resolve_round'
    ) loop execute format('revoke all on function %s from public, anon, authenticated', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'get_live_duel_state', 'submit_live_round',
      'get_group_room_state', 'create_group_room', 'set_group_room_game', 'start_group_room',
      'submit_group_round_result', 'advance_group_round_timeout', 'rematch_group_room'
    ) loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end; $grants$;
