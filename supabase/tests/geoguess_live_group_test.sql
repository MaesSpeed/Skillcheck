-- Ablauf-Test Geo Guess: 1v1-Live-Duell und Gruppen-Räume (Migration 20261223010000).
-- Alle Migrationen müssen vorher eingespielt sein (siehe docs/live-duel-db.md).
begin;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', 'd0000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', null, '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd0000000-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', null, '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd0000000-0000-4000-8000-000000000003',
   'authenticated', 'authenticated', null, '', now(), '{}'::jsonb, '{}'::jsonb, now(), now());

create function pg_temp.act(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true);
  execute 'set local role authenticated';
end; $$;

create function pg_temp.pin(p_lat numeric, p_lon numeric, p_km numeric) returns jsonb language sql as $$
  select jsonb_build_object('lat', p_lat, 'lon', p_lon, 'dist_km', p_km);
$$;

do $test$
declare
  v_a uuid := 'd0000000-0000-4000-8000-000000000001';
  v_b uuid := 'd0000000-0000-4000-8000-000000000002';
  v_c uuid := 'd0000000-0000-4000-8000-000000000003';
  v_duel public.live_duels; v_tmp public.live_duels; v_stats public.live_player_stats;
  v_state jsonb; v_room uuid; v_round jsonb; v_res jsonb; v_rows int; v_ts timestamptz;
begin
  perform pg_temp.act(v_a);
  perform public.upsert_player('GeoA');
  perform pg_temp.act(v_b);
  perform public.upsert_player('GeoB');
  perform pg_temp.act(v_c);
  perform public.upsert_player('GeoC');

  -- ========== 1v1 Live: Geo Guess ==========
  perform pg_temp.act(v_a);
  v_duel := public.create_live_duel('geoguess', 'schwer');
  if v_duel.game <> 'geoguess' or v_duel.stufe <> 'schwer' or v_duel.rounds <> 5 then
    raise exception 'Geo-Duell falsch angelegt: %', to_jsonb(v_duel);
  end if;
  perform pg_temp.act(v_b);
  perform public.join_live_duel_by_code(v_duel.code);

  -- Runde 1: A 120,4 km, B 950 km -> creator. Anti-Cheat vor der Abgabe von B.
  perform pg_temp.act(v_a);
  begin
    perform public.submit_live_round(v_duel.id, 1, 'false_start');
    raise exception 'Frühstart bei Geo Guess hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Ungültiges Ergebnis%' then raise; end if;
  end;
  begin
    perform public.submit_live_round(v_duel.id, 1, 'valid', 250, pg_temp.pin(48.8, 2.3, 10));
    raise exception 'ms bei Geo Guess hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Ungültiges Ergebnis%' then raise; end if;
  end;
  begin
    perform public.submit_live_round(v_duel.id, 1, 'valid', null, pg_temp.pin(95, 2.3, 10));
    raise exception 'Breite 95 hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Ungültiger Tipp%' then raise; end if;
  end;
  begin
    perform public.submit_live_round(v_duel.id, 1, 'valid', null, '{"lat": 1, "lon": 2}'::jsonb);
    raise exception 'Tipp ohne dist_km hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Ungültiger Tipp%' then raise; end if;
  end;
  begin
    perform public.submit_live_round(v_duel.id, 1, 'valid', null, '{"lat": "x", "lon": 2, "dist_km": 1}'::jsonb);
    raise exception 'Text-Breite hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Ungültiger Tipp%' then raise; end if;
  end;
  v_state := public.submit_live_round(v_duel.id, 1, 'valid', null,
    pg_temp.pin(48.123456789, 2.987654321, 120.44) || '{"extra": true}'::jsonb);
  v_round := v_state->'rounds'->0;
  if v_round->'creator_payload' <> '{"lat": 48.12346, "lon": 2.98765, "dist_km": 120.4}'::jsonb
     or v_round->>'creator_ms' is not null or v_round->'opponent_payload' <> 'null'::jsonb then
    raise exception 'eigener Pin bereinigt sichtbar, Gegner leer erwartet: %', v_round;
  end if;

  perform pg_temp.act(v_b);
  select count(*) into v_rows from public.live_duel_rounds where duel_id = v_duel.id;
  if v_rows <> 0 then raise exception 'Anti-Cheat: B sieht unaufgelöste Runde per SELECT'; end if;
  v_state := public.get_live_duel_state(v_duel.id);
  if jsonb_array_length(v_state->'rounds') <> 0 then raise exception 'Anti-Cheat: B sieht Pin von A im Status'; end if;
  v_state := public.submit_live_round(v_duel.id, 1, 'valid', null, pg_temp.pin(40, 10, 950));
  v_round := v_state->'rounds'->0;
  if v_round->>'winner_side' <> 'creator' or (v_round->'creator_payload'->>'dist_km')::numeric <> 120.4
     or (v_round->'opponent_payload'->>'dist_km')::numeric <> 950 or (v_state->'duel'->>'creator_score')::int <> 1 then
    raise exception 'Runde 1: creator erwartet, beide Pins sichtbar %', v_state;
  end if;

  -- Runde 2: A Timeout, B Pin -> opponent
  perform public.submit_live_round(v_duel.id, 2, 'valid', null, pg_temp.pin(1, 1, 15000));
  perform pg_temp.act(v_a);
  v_state := public.submit_live_round(v_duel.id, 2, 'timeout');
  if v_state->'rounds'->1->>'winner_side' <> 'opponent' or v_state->'rounds'->1->'creator_payload' <> 'null'::jsonb then
    raise exception 'Runde 2: Timeout verliert gegen Pin %', v_state->'rounds'->1;
  end if;

  -- Runde 3: beide Timeout -> none
  perform public.submit_live_round(v_duel.id, 3, 'timeout');
  perform pg_temp.act(v_b);
  v_state := public.submit_live_round(v_duel.id, 3, 'timeout');
  if v_state->'rounds'->2->>'winner_side' <> 'none' then raise exception 'Runde 3: none erwartet'; end if;

  -- Runde 4: gleiche km -> none
  perform public.submit_live_round(v_duel.id, 4, 'valid', null, pg_temp.pin(10, 10, 333.3));
  perform pg_temp.act(v_a);
  v_state := public.submit_live_round(v_duel.id, 4, 'valid', null, pg_temp.pin(-10, -10, 333.3));
  if v_state->'rounds'->3->>'winner_side' <> 'none' then raise exception 'Runde 4: none erwartet'; end if;

  -- Runde 5: A 0 km -> A gewinnt 2:1, Elo wie Signal, Ø-Reaktion bleibt unberührt
  perform public.submit_live_round(v_duel.id, 5, 'valid', null, pg_temp.pin(0, 0, 0));
  perform pg_temp.act(v_b);
  v_state := public.submit_live_round(v_duel.id, 5, 'valid', null, pg_temp.pin(0, 1, 111.2));
  select * into v_tmp from public.live_duels where id = v_duel.id;
  if v_tmp.status <> 'finished' or v_tmp.winner_id <> v_a or v_tmp.creator_score <> 2 or v_tmp.opponent_score <> 1
     or v_tmp.creator_mmr_delta <> 16 or v_tmp.opponent_mmr_delta <> -16 then
    raise exception 'Geo-Duell-Abschluss falsch: %', to_jsonb(v_tmp);
  end if;
  select * into v_stats from public.live_player_stats where player_id = v_a;
  if v_stats.avg_reaction_ms is not null or v_stats.reaction_samples <> 0 or v_stats.games_played <> 1 then
    raise exception 'Geo-Runden dürfen die Ø-Reaktionszeit nicht verändern: %', to_jsonb(v_stats);
  end if;

  -- Früher Sieg bei 3 Punkten, Revanche übernimmt Spiel und Stufe
  v_tmp := public.request_live_rematch(v_duel.id);
  perform pg_temp.act(v_a);
  v_tmp := public.request_live_rematch(v_duel.id);
  if v_tmp.status <> 'active' or v_tmp.game <> 'geoguess' or v_tmp.stufe <> 'schwer' then
    raise exception 'Geo-Revanche falsch: %', to_jsonb(v_tmp);
  end if;
  for i in 1..3 loop
    perform pg_temp.act(v_a);
    perform public.submit_live_round(v_tmp.id, i, 'valid', null, pg_temp.pin(0, 0, 5));
    perform pg_temp.act(v_b);
    perform public.submit_live_round(v_tmp.id, i, 'valid', null, pg_temp.pin(0, 0, 50));
  end loop;
  select * into v_tmp from public.live_duels where id = v_tmp.id;
  if v_tmp.status <> 'finished' or v_tmp.opponent_score <> 3 then
    raise exception 'Früher Sieg 3:0 erwartet: %', to_jsonb(v_tmp);
  end if;

  -- Signal ignoriert p_payload, Schema verweigert Mischformen
  perform pg_temp.act(v_a);
  v_duel := public.create_live_duel();
  perform pg_temp.act(v_b);
  perform public.join_live_duel_by_code(v_duel.code);
  v_state := public.submit_live_round(v_duel.id, 1, 'valid', 300, pg_temp.pin(1, 1, 1));
  if v_state->'rounds'->0->'opponent_payload' <> 'null'::jsonb or (v_state->'rounds'->0->>'opponent_ms')::int <> 300 then
    raise exception 'Signal-Abgabe darf keinen Payload speichern: %', v_state->'rounds'->0;
  end if;
  reset role;
  begin
    update public.live_duel_rounds set opponent_ms = null where duel_id = v_duel.id and round_no = 1;
    raise exception 'valid ohne ms und ohne Payload hätte die Prüfung verletzen müssen';
  exception when check_violation then null;
  end;
  begin
    update public.live_duel_rounds set opponent_payload = pg_temp.pin(1, 1, 1) where duel_id = v_duel.id and round_no = 1;
    raise exception 'ms und Payload zugleich hätte die Prüfung verletzen müssen';
  exception when check_violation then null;
  end;

  -- ========== Gruppe: alte Aufrufer unverändert ==========
  perform pg_temp.act(v_a);
  v_state := public.create_group_room('points', null);
  if v_state->'room'->>'game_id' <> 'reaktion' or v_state->'room'->>'stufe' <> 'mittel'
     or v_state->'room'->>'seed' is null or v_state ? 'my_submission' then
    raise exception 'Alter create_group_room-Aufruf falsch: %', v_state->'room';
  end if;
  v_room := (v_state->'room'->>'id')::uuid;
  perform pg_temp.act(v_b);
  perform public.join_group_room(v_state->'room'->>'code', null);
  perform pg_temp.act(v_a);
  v_state := public.start_group_room(v_room);
  if v_state->'room'->'round_state' ? 'guess_ms'
     or (v_state->'room'->'round_state'->>'started_at')::timestamptz <> now() then
    raise exception 'Reaktion-Rundenzustand muss unverändert sein: %', v_state->'room'->'round_state';
  end if;
  perform public.submit_group_round_result(v_room, 1, 250, false);
  perform pg_temp.act(v_b);
  v_state := public.submit_group_round_result(v_room, 1, null, true);
  v_res := v_state->'room'->'rounds_history'->0->'results';
  if v_res->0 <> jsonb_build_object('user_id', v_a, 'ms', 250, 'false_start', false, 'points_awarded', 1, 'eliminated', false)
     or v_res->1 <> jsonb_build_object('user_id', v_b, 'ms', null, 'false_start', true, 'points_awarded', 0, 'eliminated', false) then
    raise exception 'Reaktion-Wertung verändert: %', v_res;
  end if;

  -- ========== Gruppe: Geo Guess, Punkte-Modus ==========
  perform pg_temp.act(v_a);
  begin
    perform public.create_group_room('points', null, 'tetris');
    raise exception 'unbekanntes Spiel hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Ungültiges Spiel%' then raise; end if;
  end;
  v_state := public.create_group_room('points', null, 'geoguess', 'leicht');
  v_room := (v_state->'room'->>'id')::uuid;
  if v_state->'room'->>'game_id' <> 'geoguess' or v_state->'room'->>'stufe' <> 'leicht' then
    raise exception 'Geo-Raum falsch: %', v_state->'room';
  end if;
  perform pg_temp.act(v_b);
  perform public.join_group_room(v_state->'room'->>'code', null);
  begin
    perform public.set_group_room_game(v_room, 'geoguess', 'schwer');
    raise exception 'nur der Gastgeber darf das Spiel ändern';
  exception when others then if sqlerrm not like '%Nur der Gastgeber%' then raise; end if;
  end;
  perform pg_temp.act(v_c);
  perform public.join_group_room(v_state->'room'->>'code', null);
  perform pg_temp.act(v_a);
  v_state := public.set_group_room_game(v_room, 'geoguess', 'mittel');
  v_state := public.start_group_room(v_room);
  v_ts := (v_state->'room'->'round_state'->>'started_at')::timestamptz;
  if v_ts <> now() + interval '4 seconds' or (v_state->'room'->'round_state'->>'guess_ms')::int <> 25000 then
    raise exception 'Geo-Runde 1: Ratezeit ab Countdown-Ende erwartet: %', v_state->'room'->'round_state';
  end if;

  begin
    perform public.submit_group_round_result(v_room, 1, 300, false);
    raise exception 'ms bei Geo Guess hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Ungültige Abgabe%' then raise; end if;
  end;
  v_state := public.submit_group_round_result(v_room, 1, null, false, pg_temp.pin(52.5, 13.4, 12.3));
  if v_state->'room'->'round_state'->'submissions'->(v_a::text) <> '{"submitted": true}'::jsonb
     or (v_state->'my_submission'->>'dist_km')::numeric <> 12.3 then
    raise exception 'Abgabe A: nur Marker im Raum, eigener Pin separat: %', v_state;
  end if;
  begin
    perform 1 from public.group_round_pins;
    raise exception 'group_round_pins darf für Clients nicht lesbar sein';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.act(v_b);
  select count(*) into v_rows from public.group_rooms r
  where r.id = v_room and r.round_state::text like '%52.5%';
  if v_rows <> 0 then raise exception 'Anti-Cheat: Pin von A im Raum-Zustand lesbar'; end if;
  v_state := public.get_group_room_state(v_room);
  if v_state->'my_submission' <> 'null'::jsonb then raise exception 'B darf keinen fremden Pin bekommen'; end if;
  perform public.submit_group_round_result(v_room, 1, null, false, pg_temp.pin(48.1, 11.6, 504));
  perform pg_temp.act(v_c);
  v_state := public.submit_group_round_result(v_room, 1, null, false, '{"timeout": true}'::jsonb);
  v_res := v_state->'room'->'rounds_history'->0->'results';
  if (v_res->0->>'user_id')::uuid <> v_a or (v_res->0->>'points_awarded')::int <> 2
     or (v_res->0->>'dist_km')::numeric <> 12.3 or (v_res->0->>'lat')::numeric <> 52.5
     or (v_res->1->>'user_id')::uuid <> v_b or (v_res->1->>'points_awarded')::int <> 1
     or (v_res->2->>'user_id')::uuid <> v_c or (v_res->2->>'points_awarded')::int <> 0
     or (v_res->2->>'timeout')::boolean is not true or v_res->2->'dist_km' <> 'null'::jsonb
     or v_res->0->'ms' <> 'null'::jsonb then
    raise exception 'Geo-Punkte falsch: %', v_res;
  end if;
  reset role;
  select count(*) into v_rows from public.group_round_pins where room_id = v_room;
  if v_rows <> 0 then raise exception 'verdeckte Pins müssen nach dem Auflösen weg sein'; end if;
  perform pg_temp.act(v_c);
  v_state := public.get_group_room_state(v_room);
  if (v_state->'room'->>'current_round')::int <> 2
     or (v_state->'room'->'round_state'->>'started_at')::timestamptz <> now() + interval '10 seconds' then
    raise exception 'Geo-Runde 2: Ratezeit nach der Auflösung erwartet: %', v_state->'room'->'round_state';
  end if;

  -- Timeout: erst nach 30 s ab Beginn der Ratezeit; alle ohne Pin bekommen 0 Punkte
  begin
    perform public.advance_group_round_timeout(v_room, 2);
    raise exception 'Timeout zu früh';
  exception when others then if sqlerrm not like '%noch nicht erreicht%' then raise; end if;
  end;
  perform public.submit_group_round_result(v_room, 2, null, false, pg_temp.pin(0, 0, 9000));
  reset role;
  update public.group_rooms set round_state = jsonb_set(round_state, '{started_at}',
    to_jsonb(now() - interval '29 seconds')) where id = v_room;
  perform pg_temp.act(v_a);
  begin
    perform public.advance_group_round_timeout(v_room, 2);
    raise exception 'Timeout nach 29 s zu früh';
  exception when others then if sqlerrm not like '%noch nicht erreicht%' then raise; end if;
  end;
  reset role;
  update public.group_rooms set round_state = jsonb_set(round_state, '{started_at}',
    to_jsonb(now() - interval '31 seconds')) where id = v_room;
  perform pg_temp.act(v_a);
  v_state := public.advance_group_round_timeout(v_room, 2);
  v_res := v_state->'room'->'rounds_history'->1->'results';
  -- „Kein Tipp“ bekommt nie Punkte, auch nicht als geteilter Rang (Migration 20261224120000).
  if (v_res->0->>'user_id')::uuid <> v_c or (v_res->0->>'points_awarded')::int <> 2
     or (v_res->1->>'points_awarded')::int <> 0 or (v_res->2->>'points_awarded')::int <> 0
     or (v_res->1->>'timeout')::boolean is not true then
    raise exception 'Geo-Timeout-Wertung falsch: %', v_res;
  end if;

  -- ========== Gruppe: Geo Guess, Last Man Standing ==========
  v_state := public.create_group_room('lms', null, 'geoguess', 'schwer');
  v_room := (v_state->'room'->>'id')::uuid;
  perform pg_temp.act(v_b);
  perform public.join_group_room(v_state->'room'->>'code', null);
  perform pg_temp.act(v_c);
  perform public.join_group_room(v_state->'room'->>'code', null);
  perform pg_temp.act(v_a);
  perform public.start_group_room(v_room);
  perform public.submit_group_round_result(v_room, 1, null, false, pg_temp.pin(1, 1, 4000));
  perform pg_temp.act(v_b);
  perform public.submit_group_round_result(v_room, 1, null, false, pg_temp.pin(1, 1, 100));
  perform pg_temp.act(v_c);
  v_state := public.submit_group_round_result(v_room, 1, null, false, pg_temp.pin(1, 1, 3999.9));
  if (v_state->'room'->'rounds_history'->0->>'eliminated_id')::uuid <> v_a then
    raise exception 'LMS: größte Distanz muss fliegen: %', v_state->'room'->'rounds_history'->0;
  end if;
  perform public.submit_group_round_result(v_room, 2, null, false, '{"timeout": true}'::jsonb);
  perform pg_temp.act(v_b);
  v_state := public.submit_group_round_result(v_room, 2, null, false, pg_temp.pin(1, 1, 19999));
  if (v_state->'room'->'rounds_history'->1->>'eliminated_id')::uuid <> v_c
     or v_state->'room'->>'status' <> 'finished' or (v_state->'room'->>'winner_id')::uuid <> v_b then
    raise exception 'LMS: Timeout fliegt vor jedem Pin, B gewinnt: %', v_state->'room';
  end if;

  -- Revanche übernimmt Spiel und Stufe; mit Parametern umstellbar
  v_state := public.rematch_group_room(v_room);
  if v_state->'room'->>'game_id' <> 'geoguess' or v_state->'room'->>'stufe' <> 'schwer'
     or v_state->'room'->>'seed' is null then
    raise exception 'Geo-Revanche muss Spiel und Stufe übernehmen: %', v_state->'room';
  end if;

  raise notice 'geoguess_live_group_test: alle Prüfungen bestanden';
end;
$test$;

rollback;
