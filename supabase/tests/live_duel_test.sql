-- Ablauf-Test Live-Duell. Migrationen muessen vorher eingespielt sein (siehe docs/live-duel-db.md).
begin;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', null, '', now(),
   '{"provider":"anonymous"}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', 'lb@ex.com', '', now(),
   '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000003',
   'authenticated', 'authenticated', null, '', now(),
   '{"provider":"anonymous"}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000004',
   'authenticated', 'authenticated', null, '', now(),
   '{"provider":"anonymous"}'::jsonb, '{}'::jsonb, now(), now());

do $test$
declare
  v_a uuid := 'b0000000-0000-4000-8000-000000000001';
  v_b uuid := 'b0000000-0000-4000-8000-000000000002';
  v_c uuid := 'b0000000-0000-4000-8000-000000000003';
  v_d uuid := 'b0000000-0000-4000-8000-000000000004';
  v_duel public.live_duels; v_duel2 public.live_duels; v_tmp public.live_duels;
  v_state jsonb; v_rows int; v_ok boolean; v_text text; v_ts timestamptz;
  v_stats public.live_player_stats;
begin
  -- Ohne Profil keine Live-RPCs
  perform set_config('request.jwt.claims', json_build_object('sub', v_d)::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_live_duel();
    raise exception 'create_live_duel ohne Profil hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Profil fehlt%' then raise; end if;
  end;

  -- A (Gast) erstellt Code-Duell
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  perform public.upsert_player('LiveA', 'turquoise');
  begin
    perform public.create_live_duel('signal', 'extrem');
    raise exception 'ungültige Stufe hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Ungültige Stufe%' then raise; end if;
  end;
  v_tmp := public.create_live_duel('signal', 'leicht');
  v_duel := public.create_live_duel();
  if v_duel.code !~ '^[A-Z2-9]{4}$' or v_duel.status <> 'open' or v_duel.game <> 'signal'
     or v_duel.stufe <> 'mittel' or v_duel.rounds <> 5 then
    raise exception 'create_live_duel: falsche Werte %', to_jsonb(v_duel);
  end if;
  if v_duel.code_expires_at <> now() + interval '10 minutes' then raise exception 'Code muss 10 Minuten gelten'; end if;
  select status into v_text from public.live_duels where id = v_tmp.id;
  if v_text <> 'cancelled' then raise exception 'älterer offener Code muss cancelled sein, ist %', v_text; end if;

  -- Fremder C sieht nichts
  perform set_config('request.jwt.claims', json_build_object('sub', v_c)::text, true);
  execute 'set local role authenticated';
  perform public.upsert_player('LiveC');
  select count(*) into v_rows from public.live_duels where id = v_duel.id;
  if v_rows <> 0 then raise exception 'Fremder darf Live-Duell nicht lesen'; end if;
  select count(*) into v_rows from public.live_player_stats where player_id = v_a;
  if v_rows <> 0 then raise exception 'Fremder darf Stats von A nicht lesen'; end if;
  begin
    perform public.get_live_duel_state(v_duel.id);
    raise exception 'Fremder darf Duell-Status nicht lesen';
  exception when others then if sqlerrm not like '%nicht gefunden%' then raise; end if;
  end;
  select count(*) into v_rows from public.get_live_opponents();
  if v_rows <> 0 then raise exception 'C hat keine Gegner'; end if;

  -- Eigener Code -> NULL
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  if (public.join_live_duel_by_code(v_duel.code)).id is not null then
    raise exception 'eigener Code muss NULL liefern';
  end if;

  -- B tritt mit Code (klein geschrieben) bei
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  perform public.upsert_player('LiveB', 'violet');
  v_tmp := public.join_live_duel_by_code(' ' || lower(v_duel.code) || ' ');
  if v_tmp.id is distinct from v_duel.id or v_tmp.status <> 'active' or v_tmp.code is not null
     or v_tmp.started_at is null or v_tmp.opponent_id <> v_b then
    raise exception 'join_live_duel_by_code fehlgeschlagen %', to_jsonb(v_tmp);
  end if;
  select count(*) into v_rows from public.players where id = v_a;
  if v_rows <> 1 then raise exception 'B muss Live-Gegner A in players sehen'; end if;

  -- Runde 1: A 250, B 260 -> creator. Anti-Spoiler vor der Abgabe von B.
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_state := public.submit_live_round(v_duel.id, 1, 'valid', 250);
  if v_state->'rounds'->0->>'creator_ms' <> '250' or v_state->'rounds'->0->>'opponent_outcome' is not null then
    raise exception 'eigene Abgabe sichtbar, Gegner leer erwartet: %', v_state->'rounds';
  end if;
  begin
    perform public.submit_live_round(v_duel.id, 1, 'valid', 240);
    raise exception 'doppelte Abgabe hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%bereits abgegeben%' then raise; end if;
  end;
  begin
    perform public.submit_live_round(v_duel.id, 2, 'valid', 240);
    raise exception 'Runde 2 vor Ende von Runde 1 hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%Falsche Runde%' then raise; end if;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  select count(*) into v_rows from public.live_duel_rounds where duel_id = v_duel.id;
  if v_rows <> 0 then raise exception 'Spoiler: B sieht unaufgelöste Runde per SELECT'; end if;
  v_state := public.get_live_duel_state(v_duel.id);
  if jsonb_array_length(v_state->'rounds') <> 0 then raise exception 'Spoiler: B sieht Runde im Status'; end if;
  begin
    perform public.submit_live_round(v_duel.id, 1, 'valid', 99);
    raise exception '99 ms hätte abgelehnt werden müssen';
  exception when others then if sqlerrm not like '%Ungültige Rundenzeit%' then raise; end if;
  end;
  begin
    perform public.submit_live_round(v_duel.id, 1, 'valid', 3001);
    raise exception '3001 ms hätte abgelehnt werden müssen';
  exception when others then if sqlerrm not like '%Ungültige Rundenzeit%' then raise; end if;
  end;
  begin
    perform public.submit_live_round(v_duel.id, 1, 'zu_frueh', null);
    raise exception 'unbekanntes Ergebnis hätte abgelehnt werden müssen';
  exception when others then if sqlerrm not like '%Ungültiges Ergebnis%' then raise; end if;
  end;
  v_state := public.submit_live_round(v_duel.id, 1, 'valid', 260);
  if v_state->'rounds'->0->>'winner_side' <> 'creator' or v_state->'rounds'->0->>'creator_ms' <> '250'
     or (v_state->'duel'->>'creator_score')::int <> 1 then
    raise exception 'Runde 1: creator erwartet %', v_state;
  end if;
  select count(*) into v_rows from public.live_duel_rounds where duel_id = v_duel.id;
  if v_rows <> 1 then raise exception 'aufgelöste Runde muss für B lesbar sein'; end if;

  -- Runde 2: A Frühstart, B Timeout -> opponent (Frühstart verliert immer)
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  perform public.submit_live_round(v_duel.id, 2, 'false_start', 180);
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  v_state := public.submit_live_round(v_duel.id, 2, 'timeout', null);
  if v_state->'rounds'->1->>'winner_side' <> 'opponent' or v_state->'rounds'->1->>'creator_ms' is not null then
    raise exception 'Runde 2: opponent erwartet, ms bei Frühstart NULL %', v_state->'rounds'->1;
  end if;

  -- Runde 3: beide Timeout -> none
  perform public.submit_live_round(v_duel.id, 3, 'timeout');
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_state := public.submit_live_round(v_duel.id, 3, 'timeout');
  if v_state->'rounds'->2->>'winner_side' <> 'none' then raise exception 'Runde 3: none erwartet'; end if;

  -- Runde 4: gleiche Millisekunde -> none
  perform public.submit_live_round(v_duel.id, 4, 'valid', 300);
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  v_state := public.submit_live_round(v_duel.id, 4, 'valid', 300);
  if v_state->'rounds'->3->>'winner_side' <> 'none' then raise exception 'Runde 4: none erwartet'; end if;

  -- Runde 5: A 280, B 300 -> A gewinnt 2:1, Abschluss mit Elo 1000 vs 1000 -> +16 / -16
  perform public.submit_live_round(v_duel.id, 5, 'valid', 300);
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_state := public.submit_live_round(v_duel.id, 5, 'valid', 280);
  select * into v_tmp from public.live_duels where id = v_duel.id;
  if v_tmp.status <> 'finished' or v_tmp.finish_reason <> 'completed' or v_tmp.winner_id <> v_a
     or v_tmp.creator_score <> 2 or v_tmp.opponent_score <> 1
     or v_tmp.creator_mmr_before <> 1000 or v_tmp.creator_mmr_delta <> 16
     or v_tmp.opponent_mmr_before <> 1000 or v_tmp.opponent_mmr_delta <> -16 then
    raise exception 'Abschluss falsch: %', to_jsonb(v_tmp);
  end if;
  if (v_state->'creator'->>'mmr')::int <> 1016 or (v_state->'opponent'->>'mmr')::int <> 984 then
    raise exception 'Status-MMR falsch: %', v_state;
  end if;
  select * into v_stats from public.live_player_stats where player_id = v_a;
  if v_stats.mmr <> 1016 or v_stats.games_played <> 1 or v_stats.wins <> 1
     or v_stats.avg_reaction_ms <> 277 or v_stats.reaction_samples <> 3 then
    raise exception 'Stats A falsch: %', to_jsonb(v_stats);
  end if;
  select * into v_stats from public.live_player_stats where player_id = v_b;
  if v_stats.mmr <> 984 or v_stats.games_played <> 1 or v_stats.wins <> 0
     or v_stats.avg_reaction_ms <> 287 or v_stats.reaction_samples <> 3 then
    raise exception 'Stats B falsch: %', to_jsonb(v_stats);
  end if;

  -- Keine Mehrfach-Abrechnung
  begin
    perform public.submit_live_round(v_duel.id, 5, 'valid', 200);
    raise exception 'Abgabe nach Ende hätte fehlschlagen müssen';
  exception when others then if sqlerrm not like '%nicht aktiv%' then raise; end if;
  end;
  v_tmp := public.forfeit_live_duel(v_duel.id);
  v_tmp := public.claim_live_disconnect_win(v_duel.id);
  begin
    perform public._live_finish(v_duel.id, v_b, 'forfeit');
    raise exception '_live_finish darf für authenticated nicht aufrufbar sein';
  exception when insufficient_privilege then null;
  end;
  reset role;
  if public._live_finish(v_duel.id, v_b, 'forfeit') then raise exception '_live_finish zweimal gebucht'; end if;
  select * into v_tmp from public.live_duels where id = v_duel.id;
  select * into v_stats from public.live_player_stats where player_id = v_a;
  if v_tmp.winner_id <> v_a or v_tmp.creator_mmr_delta <> 16 or v_stats.mmr <> 1016 or v_stats.games_played <> 1 then
    raise exception 'Mehrfach-Abrechnung: %, %', to_jsonb(v_tmp), to_jsonb(v_stats);
  end if;

  -- Revanche: B fordert, erneuter Tipp liefert dieselbe Einladung, A nimmt mit einem Tipp an
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  v_duel2 := public.request_live_rematch(v_duel.id);
  if v_duel2.status <> 'invited' or v_duel2.creator_id <> v_b or v_duel2.opponent_id <> v_a then
    raise exception 'Revanche-Einladung falsch %', to_jsonb(v_duel2);
  end if;
  if (public.request_live_rematch(v_duel.id)).id <> v_duel2.id then raise exception 'Revanche doppelt angelegt'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_tmp := public.request_live_rematch(v_duel.id);
  if v_tmp.id <> v_duel2.id or v_tmp.status <> 'active' then raise exception 'Revanche nicht angenommen'; end if;
  select rematch_duel_id into v_tmp.rematch_duel_id from public.live_duels where id = v_duel.id;
  if v_tmp.rematch_duel_id <> v_duel2.id then raise exception 'rematch_duel_id fehlt'; end if;

  -- Revanche Runde 1: beide Frühstart -> none; dann gibt A auf -> B gewinnt, 1016 vs 984 -> -17 / +17
  perform public.submit_live_round(v_duel2.id, 1, 'false_start');
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  v_state := public.submit_live_round(v_duel2.id, 1, 'false_start');
  if v_state->'rounds'->0->>'winner_side' <> 'none' then raise exception 'Doppel-Frühstart: none erwartet'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_tmp := public.forfeit_live_duel(v_duel2.id);
  if v_tmp.status <> 'finished' or v_tmp.finish_reason <> 'forfeit' or v_tmp.winner_id <> v_b
     or v_tmp.creator_mmr_before <> 984 or v_tmp.creator_mmr_delta <> 17
     or v_tmp.opponent_mmr_before <> 1016 or v_tmp.opponent_mmr_delta <> -17 then
    raise exception 'Aufgabe falsch: %', to_jsonb(v_tmp);
  end if;
  select * into v_stats from public.live_player_stats where player_id = v_a;
  if v_stats.reaction_samples <> 3 or v_stats.avg_reaction_ms <> 277 then
    raise exception 'Frühstarts dürfen Ø nicht ändern: %', to_jsonb(v_stats);
  end if;

  -- Direkte Herausforderung, Disconnect-Sieg nach 15 s
  v_duel := public.challenge_live_opponent(v_b);
  if v_duel.status <> 'invited' or v_duel.code is not null then raise exception 'Herausforderung falsch'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  v_duel := public.respond_live_invite(v_duel.id, true);
  if v_duel.status <> 'active' then raise exception 'Einladung nicht angenommen'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_ts := public.touch_live_presence(v_duel.id);
  if v_ts is null then raise exception 'touch_live_presence liefert keine Serverzeit'; end if;
  begin
    perform public.claim_live_disconnect_win(v_duel.id);
    raise exception 'Disconnect-Sieg trotz verbundenem Gegner';
  exception when others then if sqlerrm not like '%noch verbunden%' then raise; end if;
  end;
  reset role;
  update public.live_duels set opponent_last_seen_at = now() - interval '16 seconds' where id = v_duel.id;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_tmp := public.claim_live_disconnect_win(v_duel.id);
  if v_tmp.status <> 'finished' or v_tmp.finish_reason <> 'disconnect' or v_tmp.winner_id <> v_a then
    raise exception 'Disconnect-Sieg falsch: %', to_jsonb(v_tmp);
  end if;

  -- Gleichzeitige Herausforderung: Gegen-Einladung wird angenommen; Ablehnen -> cancelled
  v_duel := public.challenge_live_opponent(v_b, 'signal', 'schwer');
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  v_tmp := public.challenge_live_opponent(v_a);
  if v_tmp.id <> v_duel.id or v_tmp.status <> 'active' or v_tmp.stufe <> 'schwer' then
    raise exception 'Gegen-Einladung nicht angenommen: %', to_jsonb(v_tmp);
  end if;
  v_tmp := public.forfeit_live_duel(v_duel.id);
  v_duel := public.challenge_live_opponent(v_a);
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  if (public.respond_live_invite(v_duel.id, false)).status <> 'cancelled' then raise exception 'Ablehnen falsch'; end if;

  -- Abgelaufene Einladung
  v_duel := public.challenge_live_opponent(v_b);
  reset role;
  update public.live_duels set code_expires_at = now() - interval '1 second' where id = v_duel.id;
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  if (public.respond_live_invite(v_duel.id, true)).status <> 'expired' then raise exception 'Einladung muss ablaufen'; end if;

  -- Offline-Gegner und Fremde können nicht direkt gefordert werden
  reset role;
  update public.live_player_stats set last_seen_at = now() - interval '46 seconds' where player_id = v_a;
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  select is_online into v_ok from public.get_live_opponents() where id = v_a;
  if v_ok then raise exception 'A muss offline sein'; end if;
  begin
    perform public.challenge_live_opponent(v_a);
    raise exception 'Offline-Gegner hätte abgelehnt werden müssen';
  exception when others then if sqlerrm not like '%nicht online%' then raise; end if;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_c)::text, true);
  execute 'set local role authenticated';
  begin
    perform public.challenge_live_opponent(v_b);
    raise exception 'Fremder hätte nicht fordern dürfen';
  exception when others then if sqlerrm not like '%kein gemeinsames Duell%' then raise; end if;
  end;

  -- get_live_opponents für A: B mit MMR, Ø und Online-Punkt
  -- B: 1001 nach Revanche, Disconnect-Niederlage 1001 -> 985, Aufgabe 985 -> 970
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  select count(*) into v_rows from public.get_live_opponents() o
  where o.id = v_b and o.name = 'LiveB' and o.is_online and o.mmr = 970 and o.games_played = 4
    and o.wins = 1 and o.avg_reaction_ms = 287;
  if v_rows <> 1 then raise exception 'get_live_opponents falsch: %',
    (select jsonb_agg(to_jsonb(o)) from public.get_live_opponents() o); end if;

  -- Abgelaufener Code
  v_duel := public.create_live_duel();
  reset role;
  update public.live_duels set code_expires_at = now() - interval '1 second' where id = v_duel.id;
  perform set_config('request.jwt.claims', json_build_object('sub', v_c)::text, true);
  execute 'set local role authenticated';
  if (public.join_live_duel_by_code(v_duel.code)).id is not null then raise exception 'abgelaufener Code muss NULL liefern'; end if;
  select count(*) into v_rows from public.live_duels where id = v_duel.id;
  if v_rows <> 0 then raise exception 'C darf abgelaufenes Duell nicht sehen'; end if;
  reset role;
  select status into v_text from public.live_duels where id = v_duel.id;
  if v_text <> 'expired' then raise exception 'abgelaufener Code muss expired sein, ist %', v_text; end if;

  -- Beispiel 1240 vs 1215 (+15 / -15) und Boden 0 (5 vs 5, Verlierer -5 statt -16)
  insert into public.live_player_stats (player_id, mmr) values (v_a, 1240), (v_c, 1215)
  on conflict (player_id) do update set mmr = excluded.mmr;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_duel := public.create_live_duel();
  perform set_config('request.jwt.claims', json_build_object('sub', v_c)::text, true);
  execute 'set local role authenticated';
  perform public.join_live_duel_by_code(v_duel.code);
  select count(*) into v_rows from public.live_player_stats where player_id = v_a;
  if v_rows <> 1 then raise exception 'C muss Stats von Live-Gegner A sehen'; end if;
  v_tmp := public.forfeit_live_duel(v_duel.id);
  if v_tmp.creator_mmr_delta <> 15 or v_tmp.opponent_mmr_delta <> -15 then
    raise exception '1240 vs 1215: +15/-15 erwartet, %', to_jsonb(v_tmp);
  end if;

  reset role;
  update public.live_player_stats set mmr = 5 where player_id in (v_a, v_c);
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  v_duel := public.create_live_duel();
  perform set_config('request.jwt.claims', json_build_object('sub', v_c)::text, true);
  execute 'set local role authenticated';
  perform public.join_live_duel_by_code(v_duel.code);
  v_tmp := public.forfeit_live_duel(v_duel.id);
  select * into v_stats from public.live_player_stats where player_id = v_c;
  if v_tmp.opponent_mmr_delta <> -5 or v_stats.mmr <> 0 or v_tmp.creator_mmr_delta <> 16 then
    raise exception 'Boden 0 falsch: %, %', to_jsonb(v_tmp), to_jsonb(v_stats);
  end if;

  -- Direktes DML scheitert, anon hat keine RPCs
  begin
    insert into public.live_duels (seed, creator_id) values (1, v_c);
    raise exception 'INSERT live_duels hätte fehlschlagen müssen';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.live_player_stats set mmr = 9999 where player_id = v_c;
    raise exception 'UPDATE live_player_stats hätte fehlschlagen müssen';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.live_duel_rounds;
    raise exception 'DELETE live_duel_rounds hätte fehlschlagen müssen';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', '{}', true);
  execute 'set local role anon';
  begin
    perform public.create_live_duel();
    raise exception 'anon darf keine Live-RPC ausführen';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.live_duels;
    raise exception 'anon darf live_duels nicht lesen';
  exception when insufficient_privilege then null;
  end;

  -- Remote-Duell-RPCs unverändert nutzbar
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  perform public.create_duel();
  perform public.my_duels();
  perform public.my_counts();
  perform public.last_opponents(10);

  raise notice 'live_duel_test: alle Prüfungen bestanden';
end;
$test$;

rollback;
