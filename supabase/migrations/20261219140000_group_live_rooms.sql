-- Paket M0: Gruppen-Live-Räume (3–6 Spieler), Punkte-Runde & Last Man Standing.
-- Idempotent; Live-Duell, Remote-Duell und players bleiben unverändert.
-- Auswertung spiegelt src/lib/groupRoomRules.js.

-- 1) Tabellen ----------------------------------------------------------------
create table if not exists public.group_rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  host_id uuid not null,
  mode text not null default 'points',
  game_id text not null default 'reaktion',
  status text not null default 'lobby',
  total_rounds int not null default 5,
  current_round int not null default 0,
  round_state jsonb not null default '{}'::jsonb,
  rounds_history jsonb not null default '[]'::jsonb,
  winner_id uuid,
  next_room_id uuid references public.group_rooms (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  constraint group_rooms_code_check check (code ~ '^[A-Z2-9]{4}$'),
  constraint group_rooms_mode_check check (mode in ('points', 'lms')),
  constraint group_rooms_game_check check (game_id ~ '^[a-z][a-z0-9_]{0,31}$'),
  constraint group_rooms_status_check check (status in ('lobby', 'playing', 'finished', 'cancelled')),
  constraint group_rooms_total_rounds_check check (total_rounds between 1 and 15),
  constraint group_rooms_current_round_check check (current_round >= 0)
);

create index if not exists group_rooms_host_id_idx on public.group_rooms (host_id);
create index if not exists group_rooms_status_idx on public.group_rooms (status);
create index if not exists group_rooms_expires_at_idx on public.group_rooms (expires_at);

create table if not exists public.group_room_players (
  room_id uuid not null references public.group_rooms (id) on delete cascade,
  user_id uuid not null,
  display_name text not null,
  color_index int not null,
  seat_order int not null,
  score int not null default 0,
  eliminated_round int,
  is_ready boolean not null default true,
  left_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id),
  constraint group_room_players_color_check check (color_index between 0 and 5),
  constraint group_room_players_seat_check check (seat_order >= 0),
  constraint group_room_players_score_check check (score >= 0)
);

create index if not exists group_room_players_user_id_idx on public.group_room_players (user_id);
create unique index if not exists group_room_players_color_active_key
  on public.group_room_players (room_id, color_index) where left_at is null;

-- 2) Interne Helfer ----------------------------------------------------------
create or replace function public._group_require_player()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if not exists (select 1 from public.players p where p.id = v_uid) then raise exception 'Profil fehlt'; end if;
  return v_uid;
end; $$;

create or replace function public._group_resolve_display_name(p_display_name text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_trim text := btrim(coalesce(p_display_name, ''));
  v_name text;
begin
  if v_trim <> '' then
    if char_length(v_trim) < 1 or char_length(v_trim) > 12 then raise exception 'Name muss 1–12 Zeichen haben'; end if;
    return v_trim;
  end if;
  select p.name into v_name from public.players p where p.id = v_uid;
  if v_name is null then raise exception 'Profil fehlt'; end if;
  return v_name;
end; $$;

create or replace function public._group_signal_delay_ms(p_room_id uuid, p_round int)
returns int language sql immutable set search_path = public as $$
  select 1500 + (abs(hashtext(p_room_id::text || ':' || p_round::text)) % 2701);
$$;

create or replace function public._group_is_member(p_room_id uuid, p_user_id uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.group_room_players gp
    where gp.room_id = p_room_id and gp.user_id = p_user_id and gp.left_at is null
  );
$$;

create or replace function public._group_active_player_ids(p_room_id uuid)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(gp.user_id order by gp.seat_order), array[]::uuid[])
  from public.group_room_players gp
  join public.group_rooms r on r.id = gp.room_id
  where gp.room_id = p_room_id and gp.left_at is null
    and (r.mode = 'points' or gp.eliminated_round is null);
$$;

create or replace function public._group_touch_room(p_room_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.group_rooms set updated_at = now() where id = p_room_id;
$$;

create or replace function public._group_room_json(p_room_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(r) from public.group_rooms r where r.id = p_room_id;
$$;

create or replace function public._group_players_json(p_room_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'room_id', gp.room_id,
      'user_id', gp.user_id,
      'display_name', gp.display_name,
      'color_index', gp.color_index,
      'seat_order', gp.seat_order,
      'score', gp.score,
      'eliminated_round', gp.eliminated_round,
      'is_ready', gp.is_ready,
      'left_at', gp.left_at,
      'joined_at', gp.joined_at
    ) order by gp.seat_order
  ), '[]'::jsonb)
  from public.group_room_players gp
  where gp.room_id = p_room_id and gp.left_at is null;
$$;

create or replace function public._group_points_award(
  p_active jsonb, p_submissions jsonb
) returns jsonb language plpgsql immutable set search_path = public as $$
declare
  n int := jsonb_array_length(p_active);
  sorted uuid[] := array[]::uuid[];
  rec record;
  i int; j int; start_i int; ms_key int; next_rank int := 1; points int;
  results jsonb := '[]'::jsonb;
  sub jsonb;
  uid uuid;
begin
  for rec in
    select (e->>'user_id')::uuid as user_id, (e->>'seat_order')::int as seat_order
    from jsonb_array_elements(p_active) e
    order by
      case when coalesce((p_submissions->(e->>'user_id')->>'false_start')::boolean, false) then 1 else 0 end,
      case when coalesce((p_submissions->(e->>'user_id')->>'false_start')::boolean, false) then 0
           else coalesce((p_submissions->(e->>'user_id')->>'ms')::int, 9999) end,
      (e->>'seat_order')::int
  loop
    sorted := array_append(sorted, rec.user_id);
  end loop;

  i := 1;
  while i <= array_length(sorted, 1) loop
    uid := sorted[i];
    sub := p_submissions->uid::text;
    if coalesce((sub->>'false_start')::boolean, false) then
      while i <= array_length(sorted, 1)
        and coalesce((p_submissions->(sorted[i])::text->>'false_start')::boolean, false) loop
        results := results || jsonb_build_array(jsonb_build_object(
          'user_id', sorted[i],
          'ms', null,
          'false_start', true,
          'points_awarded', 0,
          'eliminated', false
        ));
        i := i + 1;
      end loop;
      continue;
    end if;
    start_i := i;
    ms_key := coalesce((p_submissions->(uid::text)->>'ms')::int, 9999);
    while i <= array_length(sorted, 1)
      and not coalesce((p_submissions->(sorted[i]::text)->>'false_start')::boolean, false)
      and coalesce((p_submissions->(sorted[i]::text)->>'ms')::int, 9999) = ms_key loop
      i := i + 1;
    end loop;
    points := greatest(0, n - next_rank);
    for j in start_i..i - 1 loop
      sub := p_submissions->(sorted[j]::text);
      results := results || jsonb_build_array(jsonb_build_object(
        'user_id', sorted[j],
        'ms', (sub->>'ms')::int,
        'false_start', false,
        'points_awarded', points,
        'eliminated', false
      ));
    end loop;
    next_rank := i;
  end loop;
  return results;
end; $$;

create or replace function public._group_lms_eliminee(
  p_active jsonb, p_submissions jsonb
) returns uuid language plpgsql immutable set search_path = public as $$
declare
  pick uuid;
begin
  select (e->>'user_id')::uuid into pick
  from jsonb_array_elements(p_active) e
  where coalesce((p_submissions->(e->>'user_id')->>'false_start')::boolean, false)
  order by (e->>'seat_order')::int desc
  limit 1;
  if pick is not null then return pick; end if;

  select (e->>'user_id')::uuid into pick
  from jsonb_array_elements(p_active) e
  order by
    coalesce((p_submissions->(e->>'user_id')->>'ms')::int, 9999) desc,
    (e->>'seat_order')::int desc
  limit 1;
  return pick;
end; $$;

create or replace function public._group_avg_reaction(p_history jsonb, p_user_id uuid)
returns int language sql immutable set search_path = public as $$
  select case when count(*) = 0 then null
    else round(avg((r->>'ms')::numeric))::int end
  from jsonb_array_elements(coalesce(p_history, '[]'::jsonb)) round_row,
    jsonb_array_elements(round_row->'results') r
  where (r->>'user_id')::uuid = p_user_id
    and coalesce((r->>'false_start')::boolean, false) = false
    and (r->>'ms')::int between 100 and 3000;
$$;

create or replace function public._group_pick_points_winner(p_room_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select gp.user_id
  from public.group_room_players gp
  join public.group_rooms r on r.id = gp.room_id
  where gp.room_id = p_room_id and gp.left_at is null
  order by gp.score desc,
    public._group_avg_reaction(r.rounds_history, gp.user_id) asc nulls last,
    gp.seat_order asc
  limit 1;
$$;

create or replace function public._group_resolve_round(p_room_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_room public.group_rooms;
  v_round int;
  v_sub jsonb;
  v_active jsonb;
  v_active_ids uuid[];
  v_results jsonb;
  v_history_entry jsonb;
  v_elim uuid;
  v_survivors int;
  v_entry jsonb;
  v_uid uuid;
  v_pts int;
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found or v_room.status <> 'playing' then return; end if;
  if coalesce(v_room.round_state->>'resolved_at', '') <> '' then return; end if;

  v_round := (v_room.round_state->>'round_number')::int;
  v_sub := coalesce(v_room.round_state->'submissions', '{}'::jsonb);
  v_active_ids := public._group_active_player_ids(p_room_id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', gp.user_id, 'seat_order', gp.seat_order,
    'display_name', gp.display_name, 'color_index', gp.color_index
  ) order by gp.seat_order), '[]'::jsonb)
  into v_active
  from public.group_room_players gp
  where gp.room_id = p_room_id and gp.user_id = any (v_active_ids);

  if v_room.mode = 'points' then
    v_results := public._group_points_award(v_active, v_sub);
    for v_entry in select * from jsonb_array_elements(v_results) loop
      v_uid := (v_entry->>'user_id')::uuid;
      v_pts := (v_entry->>'points_awarded')::int;
      update public.group_room_players set score = score + v_pts
      where room_id = p_room_id and user_id = v_uid;
    end loop;
    v_history_entry := jsonb_build_object(
      'round', v_round, 'results', v_results, 'winner_id', null, 'eliminated_id', null
    );
  else
    v_elim := public._group_lms_eliminee(v_active, v_sub);
    v_results := (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', (e->>'user_id')::uuid,
        'ms', coalesce((v_sub->(e->>'user_id')->>'ms')::int, null),
        'false_start', coalesce((v_sub->(e->>'user_id')->>'false_start')::boolean, false),
        'points_awarded', 0,
        'eliminated', (e->>'user_id')::uuid = v_elim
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
    round_state = round_state || jsonb_build_object('resolved_at', now()),
    updated_at = now()
  where id = p_room_id;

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
    v_round := v_round + 1;
    v_active_ids := public._group_active_player_ids(p_room_id);
    update public.group_rooms set
      current_round = v_round,
      round_state = jsonb_build_object(
        'round_number', v_round,
        'signal_delay_ms', public._group_signal_delay_ms(p_room_id, v_round),
        'started_at', now(),
        'active_player_ids', to_jsonb(v_active_ids),
        'submissions', '{}'::jsonb,
        'resolved_at', null
      ),
      updated_at = now()
    where id = p_room_id;
    return;
  end if;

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

  v_round := v_round + 1;
  v_active_ids := public._group_active_player_ids(p_room_id);
  update public.group_rooms set
    current_round = v_round,
    round_state = jsonb_build_object(
      'round_number', v_round,
      'signal_delay_ms', public._group_signal_delay_ms(p_room_id, v_round),
      'started_at', now(),
      'active_player_ids', to_jsonb(v_active_ids),
      'submissions', '{}'::jsonb,
      'resolved_at', null
    ),
    updated_at = now()
  where id = p_room_id;
end; $$;

create or replace function public._group_try_finish_after_leave(p_room_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_room public.group_rooms; v_winner uuid; v_count int;
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found or v_room.status <> 'playing' then return; end if;
  select count(*)::int into v_count
  from public.group_room_players gp
  where gp.room_id = p_room_id and gp.left_at is null
    and (v_room.mode = 'points' or gp.eliminated_round is null);
  if v_count > 1 then return; end if;
  select gp.user_id into v_winner
  from public.group_room_players gp
  where gp.room_id = p_room_id and gp.left_at is null
    and (v_room.mode = 'points' or gp.eliminated_round is null)
  limit 1;
  update public.group_rooms set status = 'finished', winner_id = v_winner, updated_at = now()
  where id = p_room_id;
end; $$;

-- 3) RPCs --------------------------------------------------------------------
create or replace function public.get_group_room_state(p_room_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if not public._group_is_member(p_room_id, v_uid) then raise exception 'Raum nicht gefunden'; end if;
  return jsonb_build_object(
    'server_time', clock_timestamp(),
    'room', public._group_room_json(p_room_id),
    'players', public._group_players_json(p_room_id)
  );
end; $$;

create or replace function public.create_group_room(p_mode text default 'points', p_display_name text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._group_require_player();
  v_mode text := coalesce(p_mode, 'points');
  v_name text := public._group_resolve_display_name(p_display_name);
  v_code text; v_try int := 0; v_room public.group_rooms;
begin
  if v_mode not in ('points', 'lms') then raise exception 'Ungültiger Modus'; end if;
  loop
    v_try := v_try + 1;
    if v_try > 50 then raise exception 'Raum konnte nicht erstellt werden'; end if;
    v_code := public._random_duel_code();
    begin
      insert into public.group_rooms (code, host_id, mode, status, expires_at)
      values (v_code, v_uid, v_mode, 'lobby', now() + interval '10 minutes')
      returning * into v_room;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  insert into public.group_room_players (room_id, user_id, display_name, color_index, seat_order)
  values (v_room.id, v_uid, v_name, 0, 0);
  return public.get_group_room_state(v_room.id);
end; $$;

create or replace function public.join_group_room(p_code text, p_display_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._group_require_player();
  v_norm text := upper(btrim(coalesce(p_code, '')));
  v_name text := public._group_resolve_display_name(p_display_name);
  v_room public.group_rooms;
  v_count int; v_color int; v_seat int; v_existing public.group_room_players;
  v_fails int; v_global int;
begin
  select count(*)::int into v_fails from public.code_attempts
  where player_id = v_uid and attempted_at > now() - interval '1 hour';
  if v_fails >= 10 then raise exception 'Zu viele Fehlversuche, bitte später erneut versuchen'; end if;
  select count(*)::int into v_global from public.code_attempts where attempted_at > now() - interval '1 minute';
  if v_global >= 200 then raise exception 'Zu viele Fehlversuche, bitte später erneut versuchen'; end if;
  delete from public.code_attempts where attempted_at < now() - interval '1 day';

  select * into v_existing from public.group_room_players gp
  join public.group_rooms r on r.id = gp.room_id
  where r.code = v_norm and gp.user_id = v_uid and gp.left_at is null;
  if found then return public.get_group_room_state(v_existing.room_id); end if;

  select * into v_room from public.group_rooms r
  where r.code = v_norm and r.status = 'lobby' and r.expires_at > now()
  for update;
  if not found then
    insert into public.code_attempts (player_id) values (v_uid);
    raise exception 'Code ungültig oder abgelaufen';
  end if;

  select count(*)::int into v_count from public.group_room_players gp
  where gp.room_id = v_room.id and gp.left_at is null;
  if v_count >= 6 then raise exception 'Raum ist voll'; end if;

  select gs.idx into v_color from generate_series(0, 5) gs(idx)
  where not exists (
    select 1 from public.group_room_players gp
    where gp.room_id = v_room.id and gp.left_at is null and gp.color_index = gs.idx
  )
  order by gs.idx limit 1;

  select coalesce(max(gp.seat_order), -1) + 1 into v_seat
  from public.group_room_players gp where gp.room_id = v_room.id;

  select * into v_existing from public.group_room_players gp
  where gp.room_id = v_room.id and gp.user_id = v_uid;
  if found then
    update public.group_room_players set
      display_name = v_name, color_index = coalesce(v_color, v_existing.color_index),
      seat_order = case when v_existing.left_at is not null then v_seat else v_existing.seat_order end,
      left_at = null, is_ready = true
    where room_id = v_room.id and user_id = v_uid;
  else
    insert into public.group_room_players (room_id, user_id, display_name, color_index, seat_order)
    values (v_room.id, v_uid, v_name, v_color, v_seat);
  end if;

  perform public._group_touch_room(v_room.id);
  return public.get_group_room_state(v_room.id);
end; $$;

create or replace function public.set_group_room_mode(p_room_id uuid, p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._group_require_player(); v_room public.group_rooms;
begin
  if p_mode not in ('points', 'lms') then raise exception 'Ungültiger Modus'; end if;
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found then raise exception 'Raum nicht gefunden'; end if;
  if v_room.host_id <> v_uid then raise exception 'Nur der Gastgeber kann den Modus ändern'; end if;
  if v_room.status <> 'lobby' then raise exception 'Raum ist nicht in der Lobby'; end if;
  update public.group_rooms set mode = p_mode, total_rounds = case when p_mode = 'points' then 5 else total_rounds end,
    updated_at = now()
  where id = p_room_id;
  return public.get_group_room_state(p_room_id);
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
  end if;

  perform public._group_touch_room(p_room_id);
  if public._group_is_member(p_room_id, v_uid) then
    return public.get_group_room_state(p_room_id);
  end if;
  return jsonb_build_object('left', true, 'room_id', p_room_id);
end; $$;

create or replace function public.start_group_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._group_require_player();
  v_room public.group_rooms;
  v_count int;
  v_active uuid[];
begin
  select * into v_room from public.group_rooms where id = p_room_id for update;
  if not found then raise exception 'Raum nicht gefunden'; end if;
  if v_room.host_id <> v_uid then raise exception 'Nur der Gastgeber kann starten'; end if;
  if v_room.status <> 'lobby' then raise exception 'Raum ist nicht in der Lobby'; end if;

  select count(*)::int into v_count from public.group_room_players gp
  where gp.room_id = p_room_id and gp.left_at is null;
  if v_count < 2 then raise exception 'Mindestens zwei Spieler nötig'; end if;

  v_active := public._group_active_player_ids(p_room_id);
  update public.group_rooms set
    status = 'playing',
    current_round = 1,
    total_rounds = case when mode = 'points' then 5 else total_rounds end,
    round_state = jsonb_build_object(
      'round_number', 1,
      'signal_delay_ms', public._group_signal_delay_ms(p_room_id, 1),
      'started_at', now(),
      'active_player_ids', to_jsonb(v_active),
      'submissions', '{}'::jsonb,
      'resolved_at', null
    ),
    expires_at = greatest(expires_at, now() + interval '2 hours'),
    updated_at = now()
  where id = p_room_id;

  return public.get_group_room_state(p_room_id);
end; $$;

create or replace function public.submit_group_round_result(
  p_room_id uuid, p_round int, p_ms int, p_false_start boolean default false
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

  if coalesce(p_false_start, false) then
    if p_ms is not null then raise exception 'Ungültige Abgabe'; end if;
  else
    if p_ms is null or p_ms < 100 or p_ms > 3000 then raise exception 'Ungültige Rundenzeit'; end if;
  end if;

  v_sub := coalesce(v_state->'submissions', '{}'::jsonb);
  v_key := v_uid::text;
  if v_sub ? v_key then raise exception 'Runde bereits abgegeben'; end if;

  v_sub := v_sub || jsonb_build_object(v_key, jsonb_build_object(
    'ms', case when p_false_start then null else p_ms end,
    'false_start', coalesce(p_false_start, false)
  ));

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
  if v_started is null or v_started > now() - interval '12 seconds' then
    raise exception 'Timeout noch nicht erreicht';
  end if;

  select array_agg((x)::uuid) into v_active
  from jsonb_array_elements_text(coalesce(v_state->'active_player_ids', '[]'::jsonb)) x;

  v_sub := coalesce(v_state->'submissions', '{}'::jsonb);
  foreach aid in array v_active loop
    v_key := aid::text;
    if not (v_sub ? v_key) then
      v_sub := v_sub || jsonb_build_object(v_key, jsonb_build_object('ms', 9999, 'false_start', false));
    end if;
  end loop;

  update public.group_rooms set round_state = v_state || jsonb_build_object('submissions', v_sub), updated_at = now()
  where id = p_room_id;

  perform public._group_resolve_round(p_room_id);
  return public.get_group_room_state(p_room_id);
end; $$;

create or replace function public.rematch_group_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._group_require_player();
  v_old public.group_rooms;
  v_new public.group_rooms;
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

  loop
    v_try := v_try + 1;
    if v_try > 50 then raise exception 'Raum konnte nicht erstellt werden'; end if;
    v_code := public._random_duel_code();
    begin
      insert into public.group_rooms (code, host_id, mode, status, expires_at)
      values (v_code, v_old.host_id, v_old.mode, 'lobby', now() + interval '10 minutes')
      returning * into v_new;
      exit;
    exception when unique_violation then null;
    end;
  end loop;

  v_color := 0;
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

-- 4) RLS ---------------------------------------------------------------------
alter table public.group_rooms enable row level security;
alter table public.group_room_players enable row level security;

drop policy if exists group_rooms_select_member on public.group_rooms;
create policy group_rooms_select_member on public.group_rooms for select to authenticated
  using (exists (
    select 1 from public.group_room_players gp
    where gp.room_id = group_rooms.id and gp.user_id = auth.uid() and gp.left_at is null
  ));

drop policy if exists group_room_players_select_member on public.group_room_players;
create policy group_room_players_select_member on public.group_room_players for select to authenticated
  using (exists (
    select 1 from public.group_room_players gp
    where gp.room_id = group_room_players.room_id and gp.user_id = auth.uid() and gp.left_at is null
  ));

revoke all on table public.group_rooms, public.group_room_players from public, anon, authenticated;
grant select on table public.group_rooms, public.group_room_players to authenticated;

do $grants$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_group_require_player', '_group_resolve_display_name', '_group_signal_delay_ms', '_group_is_member',
      '_group_active_player_ids', '_group_touch_room', '_group_room_json', '_group_players_json',
      '_group_points_award', '_group_lms_eliminee', '_group_avg_reaction', '_group_pick_points_winner',
      '_group_resolve_round', '_group_try_finish_after_leave'
    ) loop execute format('revoke all on function %s from public, anon, authenticated', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'get_group_room_state', 'create_group_room', 'join_group_room', 'set_group_room_mode',
      'leave_group_room', 'start_group_room', 'submit_group_round_result', 'advance_group_round_timeout',
      'rematch_group_room'
    ) loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end; $grants$;

-- 5) Realtime ----------------------------------------------------------------
alter table public.group_rooms replica identity full;
alter table public.group_room_players replica identity full;

do $realtime$ declare v_table text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['group_rooms', 'group_room_players'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end; $realtime$;