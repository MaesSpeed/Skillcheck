-- Ablauf-Test Migration 20261224120000: eindeutige Codes, gemeinsames Codefeld, „Kein Tipp“ = 0 Punkte,
-- fairer Gleichstand, Verlassen mitten in der Runde, Geo-Vorlauf. Alle Migrationen vorher einspielen.
begin;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', 'e0000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', null, '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'e0000000-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', null, '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'e0000000-0000-4000-8000-000000000003',
   'authenticated', 'authenticated', null, '', now(), '{}'::jsonb, '{}'::jsonb, now(), now());

create function pg_temp.act(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true);
  execute 'set local role authenticated';
end; $$;

create function pg_temp.pin(p_lat numeric, p_lon numeric, p_km numeric) returns jsonb language sql as $$
  select jsonb_build_object('lat', p_lat, 'lon', p_lon, 'dist_km', p_km);
$$;

-- Zufallscodes für den Test vorgeben: erst ein bereits vergebener, dann ein freier.
create temp table forced_codes (n int generated always as identity, code text);
grant all on forced_codes to authenticated;
create or replace function public._random_duel_code()
returns text language plpgsql volatile set search_path = public, extensions as $$
declare v text;
begin
  delete from forced_codes where n = (select min(n) from forced_codes) returning code into v;
  if v is not null then return v; end if;
  return string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + (get_byte(extensions.gen_random_bytes(1), 0) & 31), 1), '')
    from generate_series(1, 4);
end; $$;

do $test$
declare
  v_a uuid := 'e0000000-0000-4000-8000-000000000001';
  v_b uuid := 'e0000000-0000-4000-8000-000000000002';
  v_c uuid := 'e0000000-0000-4000-8000-000000000003';
  v_duel public.live_duels;
  v_state jsonb; v_res jsonb; v_room uuid; v_code text; v_rows int; v_before int; v_ts timestamptz;
  v_pick uuid; v_first int := 0; v_second int := 0; i int;
begin
  perform pg_temp.act(v_a);
  perform public.upsert_player('FairA');
  perform pg_temp.act(v_b);
  perform public.upsert_player('FairB');
  perform pg_temp.act(v_c);
  perform public.upsert_player('FairC');

  -- ========== Codes über beide Spielarten eindeutig ==========
  perform pg_temp.act(v_a);
  reset role;
  insert into forced_codes (code) values ('QQQQ');
  perform pg_temp.act(v_a);
  v_state := public.create_group_room('points', null, 'geoguess', 'leicht');
  v_code := v_state->'room'->>'code';
  if v_code <> 'QQQQ' then raise exception 'Vorgabe-Code nicht genutzt: %', v_code; end if;
  reset role;
  insert into forced_codes (code) values ('QQQQ'), ('WWWW');
  perform pg_temp.act(v_b);
  v_duel := public.create_live_duel('signal', 'mittel');
  if v_duel.code <> 'WWWW' then
    raise exception '1v1-Code darf keinen Gruppen-Code wiederverwenden: %', v_duel.code;
  end if;
  reset role;
  insert into forced_codes (code) values ('WWWW'), ('EEEE');
  perform pg_temp.act(v_c);
  v_state := public.create_group_room('points', null);
  if v_state->'room'->>'code' <> 'EEEE' then
    raise exception 'Gruppen-Code darf keinen 1v1-Code wiederverwenden: %', v_state->'room'->>'code';
  end if;
  perform public.leave_group_room((v_state->'room'->>'id')::uuid);

  -- ========== Gemeinsames Codefeld ==========
  perform pg_temp.act(v_c);
  v_state := public.join_live_code('qqqq', null);
  if v_state->>'kind' <> 'group' or v_state->'state'->'room'->>'code' <> 'QQQQ'
     or jsonb_array_length(v_state->'state'->'players') <> 2 then
    raise exception 'Gruppen-Code muss in die Gruppen-Lobby führen: %', v_state;
  end if;
  v_room := (v_state->'state'->'room'->>'id')::uuid;
  v_state := public.join_live_code('QQQQ', null);
  if v_state->>'kind' <> 'group' or jsonb_array_length(v_state->'state'->'players') <> 2 then
    raise exception 'erneuter Beitritt mit demselben Code darf keinen Platz doppeln: %', v_state;
  end if;

  perform pg_temp.act(v_a);
  v_state := public.join_live_code('WWWW', null);
  if v_state->>'kind' <> 'duel' or v_state->'duel'->>'status' <> 'active'
     or (v_state->'duel'->>'opponent_id')::uuid <> v_a then
    raise exception '1v1-Code muss das Duell starten: %', v_state;
  end if;
  perform public.forfeit_live_duel((v_state->'duel'->>'id')::uuid);

  reset role;
  select count(*)::int into v_before from public.code_attempts where player_id = v_a;
  perform pg_temp.act(v_a);
  v_state := public.join_live_code('ZZZZ', null);
  if v_state is not null then raise exception 'unbekannter Code muss NULL liefern: %', v_state; end if;
  reset role;
  select count(*)::int into v_rows from public.code_attempts where player_id = v_a;
  if v_rows <> v_before + 1 then raise exception 'Fehlversuch muss genau einmal zählen: % -> %', v_before, v_rows; end if;

  -- ========== Geo: 4 s Vorlauf, Verlassen mitten in der Runde ==========
  perform pg_temp.act(v_a);
  v_state := public.start_group_room(v_room);
  v_ts := (v_state->'room'->'round_state'->>'started_at')::timestamptz;
  if v_ts <> now() + interval '4 seconds' then
    raise exception 'Geo-Runde 1: 4 s Vorlauf erwartet: %', v_state->'room'->'round_state';
  end if;
  -- B war nicht in der Lobby: laufendes Spiel ist über den Code nicht mehr erreichbar.
  perform pg_temp.act(v_b);
  if public.join_live_code('QQQQ', null) is not null then
    raise exception 'laufender Raum darf Fremden nicht beitreten lassen';
  end if;
  perform pg_temp.act(v_c);
  perform public.submit_group_round_result(v_room, 1, null, false, pg_temp.pin(1, 1, 80));
  perform pg_temp.act(v_a);
  v_state := public.get_group_room_state(v_room);
  if (v_state->'room'->>'current_round')::int <> 1 then
    raise exception 'Runde 1 darf ohne A nicht aufgelöst sein: %', v_state->'room'->'round_state';
  end if;
  v_state := public.leave_group_room(v_room);
  perform pg_temp.act(v_c);
  v_state := public.get_group_room_state(v_room);
  if v_state->'room'->>'status' <> 'finished' then
    raise exception 'nur noch einer übrig: Spiel muss enden: %', v_state->'room';
  end if;

  -- Drei Spieler, einer verlässt nach zwei Abgaben: Runde wird sofort aufgelöst.
  perform pg_temp.act(v_a);
  v_state := public.create_group_room('points', null, 'geoguess', 'mittel');
  v_room := (v_state->'room'->>'id')::uuid;
  v_code := v_state->'room'->>'code';
  perform pg_temp.act(v_b);
  perform public.join_live_code(v_code, null);
  perform pg_temp.act(v_c);
  perform public.join_live_code(v_code, null);
  perform pg_temp.act(v_a);
  perform public.start_group_room(v_room);
  perform public.submit_group_round_result(v_room, 1, null, false, pg_temp.pin(1, 1, 10));
  perform pg_temp.act(v_b);
  perform public.submit_group_round_result(v_room, 1, null, false, pg_temp.pin(1, 1, 20));
  perform pg_temp.act(v_c);
  perform public.leave_group_room(v_room);
  perform pg_temp.act(v_a);
  v_state := public.get_group_room_state(v_room);
  if (v_state->'room'->>'current_round')::int <> 2 or jsonb_array_length(v_state->'room'->'rounds_history') <> 1
     or v_state->'room'->'round_state'->'active_player_ids' @> to_jsonb(v_c::text) then
    raise exception 'Runde darf nicht auf den Verlassenden warten: %', v_state->'room';
  end if;
  v_res := v_state->'room'->'rounds_history'->0->'results';
  if jsonb_array_length(v_res) <> 2 or (v_res->0->>'points_awarded')::int <> 1 then
    raise exception 'Wertung ohne den Verlassenden falsch: %', v_res;
  end if;

  -- ========== „Kein Tipp“ / keine Reaktion = 0 Punkte ==========
  reset role;
  v_res := public._group_points_award(
    '[{"user_id":"e0000000-0000-4000-8000-000000000001","seat_order":0},
      {"user_id":"e0000000-0000-4000-8000-000000000002","seat_order":1},
      {"user_id":"e0000000-0000-4000-8000-000000000003","seat_order":2}]'::jsonb,
    jsonb_build_object(
      v_a::text, jsonb_build_object('lat', null, 'lon', null, 'dist_km', null, 'timeout', true),
      v_b::text, jsonb_build_object('lat', null, 'lon', null, 'dist_km', null, 'timeout', true),
      v_c::text, jsonb_build_object('lat', null, 'lon', null, 'dist_km', null, 'timeout', true)),
    'geoguess');
  if exists (select 1 from jsonb_array_elements(v_res) e where (e->>'points_awarded')::int <> 0) then
    raise exception 'alle ohne Tipp: niemand darf Punkte bekommen: %', v_res;
  end if;
  v_res := public._group_points_award(
    '[{"user_id":"e0000000-0000-4000-8000-000000000001","seat_order":0},
      {"user_id":"e0000000-0000-4000-8000-000000000002","seat_order":1},
      {"user_id":"e0000000-0000-4000-8000-000000000003","seat_order":2}]'::jsonb,
    jsonb_build_object(
      v_a::text, jsonb_build_object('ms', 300, 'false_start', false),
      v_b::text, jsonb_build_object('ms', 9999, 'false_start', false),
      v_c::text, jsonb_build_object('ms', 9999, 'false_start', false)),
    'reaktion');
  if (v_res->0->>'points_awarded')::int <> 2 or (v_res->1->>'points_awarded')::int <> 0
     or (v_res->2->>'points_awarded')::int <> 0 then
    raise exception 'Reaktion ohne Tipp muss 0 Punkte geben: %', v_res;
  end if;

  -- ========== Gleichstand: nicht immer derselbe Sitzplatz ==========
  for i in 1..40 loop
    v_pick := public._group_lms_eliminee(
      jsonb_build_array(
        jsonb_build_object('user_id', v_a, 'seat_order', 0, 'tiebreak', public._group_tiebreak(gen_random_uuid(), i, v_a)),
        jsonb_build_object('user_id', v_b, 'seat_order', 1, 'tiebreak', public._group_tiebreak(gen_random_uuid(), i, v_b))),
      jsonb_build_object(v_a::text, pg_temp.pin(1, 1, 500), v_b::text, pg_temp.pin(1, 1, 500)),
      'geoguess');
    if v_pick = v_a then v_first := v_first + 1; else v_second := v_second + 1; end if;
  end loop;
  if v_first = 0 or v_second = 0 then
    raise exception 'Gleichstand trifft immer denselben Sitzplatz (% / %)', v_first, v_second;
  end if;

  raise notice 'live_fairness_test: alle Prüfungen bestanden';
end;
$test$;

rollback;
