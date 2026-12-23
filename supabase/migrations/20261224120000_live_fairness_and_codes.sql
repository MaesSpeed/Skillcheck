-- Live-Spiele: Fairness und gemeinsames Codefeld (Feedback Gruppen-Geo-Duell).
-- Idempotent und abwärtskompatibel: alle bestehenden RPCs behalten Signatur und Rückgabe, die laufende App
-- funktioniert unverändert weiter. Neu ist nur join_live_code für das gemeinsame Codefeld.
--
--   1) Codes sind über 1v1-Live-Duelle und Gruppen-Räume hinweg eindeutig.
--   2) join_live_code: ein Code findet Gruppen-Lobby oder 1v1-Duell (ein Fehlversuch zählt einmal).
--   3) Punkte-Modus: „Kein Tipp“ (Geo-Timeout) und keine Reaktion bekommen immer 0 Punkte.
--   4) Gleichstand: fairer, pro Raum und Runde wechselnder Tie-Break statt immer derselbe Sitzplatz.
--   5) Verlässt jemand mitten in der Runde, wartet die Runde nicht mehr auf ihn.
--   6) Geo Guess Runde 1: 4 s Vorlauf, damit alle den vollen Countdown sehen (Ratezeit bleibt 25 s).

-- 1) Eindeutige Codes ------------------------------------------------------------
create or replace function public._live_code_in_use(p_code text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.live_duels l where l.code = p_code)
    or exists (select 1 from public.group_rooms r where r.code = p_code)
    or exists (select 1 from public.duels d where d.code = p_code);
$$;

create or replace function public.create_live_duel(p_game text default 'signal', p_stufe text default 'mittel')
returns public.live_duels language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._live_require_player();
  v_game text := coalesce(p_game, 'signal');
  v_stufe text := coalesce(p_stufe, 'mittel');
  v_code text; v_row public.live_duels; v_try int := 0;
begin
  if v_game !~ '^[a-z][a-z0-9_]{0,31}$' then raise exception 'Ungültiges Spiel'; end if;
  if v_stufe not in ('leicht', 'mittel', 'schwer') then raise exception 'Ungültige Stufe'; end if;
  perform public._live_expire_stale();
  perform public._live_touch(v_uid);
  -- Pro Spieler hoechstens ein offener Live-Code.
  update public.live_duels d set status = 'cancelled', code = null
  where d.creator_id = v_uid and d.status = 'open';
  loop
    v_try := v_try + 1;
    if v_try > 50 then raise exception 'Duell konnte nicht erstellt werden'; end if;
    v_code := public._random_duel_code();
    continue when public._live_code_in_use(v_code);
    begin
      insert into public.live_duels (code, seed, game, stufe, creator_id, status, code_expires_at, creator_last_seen_at)
      values (v_code, public._random_seed(), v_game, v_stufe, v_uid, 'open', now() + interval '10 minutes', now())
      returning * into v_row;
      return v_row;
    exception when unique_violation then null;
    end;
  end loop;
end; $$;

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
    continue when public._live_code_in_use(v_code);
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
    continue when public._live_code_in_use(v_code);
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

-- 2) Gemeinsames Codefeld --------------------------------------------------------
-- Ergebnis: { kind: 'group', state: <get_group_room_state> } | { kind: 'duel', duel: <live_duels> } | NULL.
-- Gruppen-Fehler (voll, Rate-Limit) kommen als Exception wie bei join_group_room.
create or replace function public.join_live_code(p_code text, p_display_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._group_require_player();
  v_norm text := upper(btrim(coalesce(p_code, '')));
  v_duel public.live_duels;
begin
  if exists (
    select 1 from public.group_rooms r
    where r.code = v_norm and (
      (r.status = 'lobby' and r.expires_at > now())
      or exists (
        select 1 from public.group_room_players gp
        where gp.room_id = r.id and gp.user_id = v_uid and gp.left_at is null
      )
    )
  ) then
    return jsonb_build_object('kind', 'group', 'state', public.join_group_room(v_norm, p_display_name));
  end if;

  v_duel := public.join_live_duel_by_code(v_norm);
  if v_duel.id is not null then
    return jsonb_build_object('kind', 'duel', 'duel', to_jsonb(v_duel));
  end if;
  return null;
end; $$;

-- 3) + 4) Wertung ------------------------------------------------------------------
-- Kein Tipp (Geo) bzw. keine Reaktion (ms fehlt oder 9999 vom Timeout).
create or replace function public._group_is_timeout(p_sub jsonb, p_game_id text)
returns boolean language sql immutable set search_path = public as $$
  select not public._group_false_start(p_sub, p_game_id) and case
    when p_game_id = 'geoguess' then public._group_perf_key(p_sub, p_game_id) >= 1000000000
    else public._group_perf_key(p_sub, p_game_id) >= 9999
  end;
$$;

-- Tie-Break pro Raum und Runde: deterministisch, aber nicht immer derselbe Sitzplatz.
create or replace function public._group_tiebreak(p_room_id uuid, p_round int, p_user_id uuid)
returns text language sql immutable set search_path = public as $$
  select md5(coalesce(p_room_id::text, '') || ':' || coalesce(p_round, 0)::text || ':' || coalesce(p_user_id::text, ''));
$$;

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
      coalesce(e->>'tiebreak', ''),
      (e->>'seat_order')::int
  loop
    sorted := array_append(sorted, rec.user_id);
  end loop;

  i := 1;
  while i <= coalesce(array_length(sorted, 1), 0) loop
    if public._group_false_start(p_submissions->(sorted[i]::text), p_game_id)
      or public._group_is_timeout(p_submissions->(sorted[i]::text), p_game_id) then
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

-- LMS: Frühstart fliegt zuerst, sonst die schlechteste Leistung; Gleichstand: Tie-Break der Runde.
create or replace function public._group_lms_eliminee(
  p_active jsonb, p_submissions jsonb, p_game_id text default 'reaktion'
) returns uuid language plpgsql immutable set search_path = public as $$
declare pick uuid;
begin
  select (e->>'user_id')::uuid into pick
  from jsonb_array_elements(p_active) e
  where public._group_false_start(p_submissions->(e->>'user_id'), p_game_id)
  order by coalesce(e->>'tiebreak', '') desc, (e->>'seat_order')::int desc
  limit 1;
  if pick is not null then return pick; end if;

  select (e->>'user_id')::uuid into pick
  from jsonb_array_elements(p_active) e
  order by public._group_perf_key(p_submissions->(e->>'user_id'), p_game_id) desc,
    coalesce(e->>'tiebreak', '') desc,
    (e->>'seat_order')::int desc
  limit 1;
  return pick;
end; $$;

create or replace function public._group_pick_points_winner(p_room_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select gp.user_id
  from public.group_room_players gp
  join public.group_rooms r on r.id = gp.room_id
  where gp.room_id = p_room_id and gp.left_at is null
  order by gp.score desc,
    case when r.game_id = 'geoguess' then public._group_avg_dist(r.rounds_history, gp.user_id)
      else public._group_avg_reaction(r.rounds_history, gp.user_id)::numeric end asc nulls last,
    public._group_tiebreak(p_room_id, 0, gp.user_id)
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
    'display_name', gp.display_name, 'color_index', gp.color_index,
    'tiebreak', public._group_tiebreak(p_room_id, v_round, gp.user_id)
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

-- 6) Geo-Start mit 4 s Vorlauf (Reaktion unverändert) ---------------------------------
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
    round_state = public._group_new_round_state(p_room_id, 1, game_id, 4000),
    expires_at = greatest(expires_at, now() + interval '2 hours'),
    updated_at = now()
  where id = p_room_id;

  return public.get_group_room_state(p_room_id);
end; $$;

-- 5) Verlassen mitten in der Runde ---------------------------------------------------
-- Der Spieler fällt aus active_player_ids der laufenden Runde; haben alle übrigen abgegeben, wird aufgelöst.
create or replace function public._group_drop_leaver_from_round(p_room_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_room public.group_rooms;
  v_active jsonb;
  v_sub jsonb;
  v_pending int;
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found or v_room.status <> 'playing' then return; end if;
  if coalesce(v_room.round_state->>'resolved_at', '') <> '' then return; end if;

  select coalesce(jsonb_agg(t.x order by t.i), '[]'::jsonb) into v_active
  from jsonb_array_elements_text(coalesce(v_room.round_state->'active_player_ids', '[]'::jsonb))
    with ordinality as t(x, i)
  where t.x <> p_user_id::text;
  if v_active = coalesce(v_room.round_state->'active_player_ids', '[]'::jsonb) then return; end if;

  update public.group_rooms set
    round_state = round_state || jsonb_build_object('active_player_ids', v_active),
    updated_at = now()
  where id = p_room_id;

  v_sub := coalesce(v_room.round_state->'submissions', '{}'::jsonb);
  select count(*)::int into v_pending
  from jsonb_array_elements_text(v_active) aid
  where not (v_sub ? aid);
  if jsonb_array_length(v_active) > 0 and v_pending = 0 then
    perform public._group_resolve_round(p_room_id);
  end if;
end; $$;

create or replace function public.leave_group_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._group_require_player();
  v_room public.group_rooms;
  v_next_host uuid;
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found then raise exception 'Raum nicht gefunden'; end if;
  if not public._group_is_member(p_room_id, v_uid) then raise exception 'Nicht im Raum'; end if;

  update public.group_room_players set left_at = now()
  where room_id = p_room_id and user_id = v_uid and left_at is null;

  if v_room.status = 'lobby' and v_room.host_id = v_uid then
    select gp.user_id into v_next_host
    from public.group_room_players gp
    where gp.room_id = p_room_id and gp.left_at is null
    order by gp.seat_order limit 1;
    if v_next_host is null then
      update public.group_rooms set status = 'cancelled', updated_at = now() where id = p_room_id;
    else
      update public.group_rooms set host_id = v_next_host, updated_at = now() where id = p_room_id;
    end if;
  elsif v_room.status = 'playing' then
    perform public._group_try_finish_after_leave(p_room_id);
    perform public._group_drop_leaver_from_round(p_room_id, v_uid);
  end if;

  perform public._group_touch_room(p_room_id);
  if public._group_is_member(p_room_id, v_uid) then
    return public.get_group_room_state(p_room_id);
  end if;
  return jsonb_build_object('left', true, 'room_id', p_room_id);
end; $$;

-- Rechte ----------------------------------------------------------------------------
do $grants$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_live_code_in_use', '_group_is_timeout', '_group_tiebreak',
      '_group_points_award', '_group_lms_eliminee', '_group_pick_points_winner', '_group_resolve_round',
      '_group_drop_leaver_from_round'
    ) loop execute format('revoke all on function %s from public, anon, authenticated', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'create_live_duel', 'create_group_room', 'rematch_group_room', 'join_live_code',
      'start_group_room', 'leave_group_room'
    ) loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end; $grants$;
