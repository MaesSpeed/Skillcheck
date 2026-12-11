-- Ablauf-Test Remote-Duell. Migration muss vorher eingespielt sein (siehe local_bootstrap.sql).
begin;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', null, '', now(),
   '{"provider":"anonymous"}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', 'b@ex.com', extensions.crypt('x', extensions.gen_salt('bf')), now(),
   '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000003',
   'authenticated', 'authenticated', null, '', now(),
   '{"provider":"anonymous"}'::jsonb, '{}'::jsonb, now(), now());

do $test$
declare
  v_a uuid := 'a0000000-0000-4000-8000-000000000001';
  v_b uuid := 'a0000000-0000-4000-8000-000000000002';
  v_c uuid := 'a0000000-0000-4000-8000-000000000003';
  v_duel_id uuid; v_code text; v_rows int; v_avg int; v_dr int; v_neu int; v_status text;
  v_creator_seen boolean; v_opponent_seen boolean;
  v_join_id uuid; v_expired_id uuid; v_exp_code text; v_ro_duel_id uuid; i int; v_blocked boolean := false;
begin
  -- A: Profil + Duell
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  perform public.upsert_player('GastA', 'turquoise');
  select c.id, c.code into v_duel_id, v_code from public.create_duel() c;
  if v_code is null or length(v_code) <> 4 then raise exception 'create_duel fehlgeschlagen'; end if;

  -- Fremder C: duels, players, duel_results
  perform set_config('request.jwt.claims', json_build_object('sub', v_c)::text, true);
  execute 'set local role authenticated';
  perform public.upsert_player('Fremd');
  select count(*) into v_rows from public.duels where id = v_duel_id;
  if v_rows <> 0 then raise exception 'Fremder darf offenes Duell nicht lesen'; end if;
  select count(*) into v_rows from public.players where id = v_a;
  if v_rows <> 0 then raise exception 'Fremder darf Spieler A nicht lesen'; end if;
  select count(*) into v_rows from public.duel_results where duel_id = v_duel_id;
  if v_rows <> 0 then raise exception 'Fremder darf duel_results nicht lesen'; end if;

  -- Eigenes Duell beitreten -> NULL
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  select (public.join_by_code(v_code)).id into v_join_id;
  if v_join_id is not null then raise exception 'Eigenes Duell beitreten muss NULL liefern'; end if;

  -- B tritt bei
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  perform public.upsert_player('SpielerB');
  select (public.join_by_code(v_code)).id into v_join_id;
  if v_join_id is null then raise exception 'join_by_code fehlgeschlagen'; end if;
  select status into v_status from public.duels where id = v_join_id;
  if v_status <> 'active' then raise exception 'join_by_code: status nicht active'; end if;

  select dran, neu into v_dr, v_neu from public.my_counts();
  if v_dr <> 1 then raise exception 'my_counts.dran für B erwartet 1, ist %', v_dr; end if;

  -- A submit; B sieht Gegner noch nicht
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  perform public.submit_result(v_duel_id, array[250, 300, -1, 400, 350]);
  select dr.avg_ms into v_avg from public.duel_results dr where dr.duel_id = v_duel_id and dr.player_id = v_a;
  if v_avg is distinct from 325 then raise exception 'avg_ms falsch'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  select count(*) into v_rows from public.duel_results where duel_id = v_duel_id and player_id = v_a;
  if v_rows <> 0 then raise exception 'Gegner-Ergebnis vor eigenem Submit unsichtbar'; end if;

  -- NULL in round_ms
  begin
    perform public.submit_result(v_duel_id, array[200, null::int, 220, 230, 240]);
    raise exception 'NULL round_ms hätte abgelehnt werden müssen';
  exception when others then
    if sqlerrm not like '%Ungültige%' then raise; end if;
  end;

  -- B submit; beide sichtbar, done, seen A false / B true
  perform public.submit_result(v_duel_id, array[200, 210, 220, -1, 230]);
  select count(*) into v_rows from public.duel_results where duel_id = v_duel_id;
  if v_rows <> 2 then raise exception 'Beide Ergebnisse nicht sichtbar'; end if;
  select status, creator_seen, opponent_seen into v_status, v_creator_seen, v_opponent_seen
  from public.duels where id = v_duel_id;
  if v_status <> 'done' then raise exception 'status nicht done'; end if;
  if v_creator_seen or not v_opponent_seen then raise exception 'seen nach Abschluss: B true, A false erwartet'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  select neu into v_neu from public.my_counts();
  if v_neu <> 1 then raise exception 'my_counts.neu für A erwartet 1'; end if;

  -- Doppeltes Submit
  begin
    perform public.submit_result(v_duel_id, array[100, 100, 100, 100, 100]);
    raise exception 'doppeltes submit hätte fehlschlagen müssen';
  exception when others then
    if sqlerrm not like '%bereits%' and sqlerrm not like '%nicht gefunden%' then raise; end if;
  end;

  -- Revanche
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  perform public.challenge_player(v_a);
  select count(*) into v_rows from public.last_opponents(10) where id = v_a;
  if v_rows <> 1 then raise exception 'last_opponents fehlt A'; end if;

  -- Abgelaufener Code
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  select c.id, c.code into v_expired_id, v_exp_code from public.create_duel() c;
  reset role;
  update public.duels set code_expires_at = now() - interval '1 hour' where id = v_expired_id;
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  execute 'set local role authenticated';
  select (public.join_by_code(v_exp_code)).id into v_join_id;
  if v_join_id is not null then raise exception 'abgelaufener Code muss NULL liefern'; end if;
  select status into v_status from public.duels where id = v_expired_id;
  if v_status <> 'expired' then raise exception 'abgelaufener Code muss Duell expired setzen'; end if;

  -- 11 falsche Codes (C)
  perform set_config('request.jwt.claims', json_build_object('sub', v_c)::text, true);
  execute 'set local role authenticated';
  for i in 1..10 loop
    select (public.join_by_code('FAKE')).id into v_join_id;
    if v_join_id is not null then raise exception 'falscher Code soll NULL sein'; end if;
  end loop;
  begin
    perform public.join_by_code('FAKE');
    raise exception '11. Fehlversuch hätte sperren müssen';
  exception when others then
    v_blocked := sqlerrm like '%Zu viele%';
  end;
  if not v_blocked then raise exception '11. Fehlversuch ohne Sperr-Meldung'; end if;

  -- Direktes DML scheitert
  begin
    insert into public.duels (seed, creator_id, status) values (1, v_a, 'open');
    raise exception 'INSERT duels hätte fehlschlagen müssen';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.players set name = 'Hack' where id = v_a;
    raise exception 'UPDATE players hätte fehlschlagen müssen';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.duel_results where duel_id = v_duel_id;
    raise exception 'DELETE duel_results hätte fehlschlagen müssen';
  exception when insufficient_privilege then null;
  end;

  -- anon keine RPC
  perform set_config('request.jwt.claims', '{}', true);
  execute 'set local role anon';
  begin
    perform public.create_duel();
    raise exception 'anon darf keine RPC ausführen';
  exception when insufficient_privilege then null;
  end;

  -- Read-only: my_duels/my_counts mit virtuellem Status expired (kein UPDATE)
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  select c.id into v_ro_duel_id from public.create_duel() c;
  reset role;
  update public.duels set code_expires_at = now() - interval '1 hour' where id = v_ro_duel_id;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  execute 'set local role authenticated';
  execute 'set transaction read only';
  select md.status into v_status from public.my_duels() md where md.duel_id = v_ro_duel_id;
  if v_status is distinct from 'expired' then
    raise exception 'my_duels in read-only: erwartet expired, ist %', v_status;
  end if;
  perform public.my_counts();

  raise notice 'remote_duel_test: alle Prüfungen bestanden';
end;
$test$;

rollback;