-- Ablauf-Test Remote-Duell (frische Supabase-DB mit angewendeter Migration)
-- Simuliert zwei authenticated-Nutzer per JWT-Claims; am Ende ROLLBACK.

begin;

create extension if not exists pgcrypto;

-- Testnutzer in auth.users (Supabase-kompatibles Minimal-Insert)
insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
values
  (
    '00000000-0000-0000-0000-000000000000',
    'a0000000-0000-4000-8000-000000000001',
    'authenticated',
    'authenticated',
    null,
    '',
    now(),
    '{"provider":"anonymous","providers":["anonymous"]}'::jsonb,
    '{"name":"GastA"}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    'a0000000-0000-4000-8000-000000000002',
    'authenticated',
    'authenticated',
    'spieler-b@example.com',
    crypt('test-pass', gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"name":"SpielerB"}'::jsonb,
    now(),
    now()
  );

do $test$
declare
  v_a uuid := 'a0000000-0000-4000-8000-000000000001';
  v_b uuid := 'a0000000-0000-4000-8000-000000000002';
  v_duel_id uuid;
  v_code text;
  v_seed bigint;
  v_rows int;
  v_avg int;
  v_dr int;
  v_neu int;
  v_status text;
begin
  -- --- Nutzer A: Profil + Duell erstellen ---
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';

  perform public.upsert_player('GastA');

  select c.id, c.code, c.seed
  into v_duel_id, v_code, v_seed
  from public.create_duel('signal', 5) as c;

  if v_duel_id is null or v_code is null or length(v_code) <> 4 then
    raise exception 'create_duel: ungültige Rückgabe';
  end if;

  -- --- Nutzer B: offenes Duell nicht lesbar (kein Teilnehmer) ---
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';

  perform public.upsert_player('SpielerB');

  select count(*) into v_rows
  from public.duels d
  where d.id = v_duel_id;

  if v_rows <> 0 then
    raise exception 'RLS: Fremdes offenes Duell darf nicht lesbar sein';
  end if;

  -- --- B tritt per Code bei ---
  perform public.join_by_code(v_code);

  select count(*) into v_rows
  from public.duels d
  where d.id = v_duel_id and d.status = 'active' and d.opponent_id = v_b;

  if v_rows <> 1 then
    raise exception 'join_by_code: Duell nicht aktiv';
  end if;

  -- --- A reicht Ergebnis ein; Gegner-Ergebnis noch nicht sichtbar ---
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_a, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';

  perform public.submit_result(
    v_duel_id,
    array[250, 300, -1, 400, 350]
  );

  select dr.avg_ms into v_avg
  from public.duel_results dr
  where dr.duel_id = v_duel_id and dr.player_id = v_a;

  if v_avg is distinct from 325 then
    raise exception 'avg_ms erwartet 325, bekam %', v_avg;
  end if;

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';

  select count(*) into v_rows
  from public.duel_results dr
  where dr.duel_id = v_duel_id and dr.player_id = v_a;

  if v_rows <> 0 then
    raise exception 'Gegner-Ergebnis vor eigenem Submit nicht sichtbar';
  end if;

  -- --- B reicht ein; beide Ergebnisse sichtbar, Duell done ---
  perform public.submit_result(
    v_duel_id,
    array[200, 210, 220, -1, 230]
  );

  select count(*) into v_rows
  from public.duel_results dr
  where dr.duel_id = v_duel_id;

  if v_rows <> 2 then
    raise exception 'Beide Ergebnisse sollten sichtbar sein';
  end if;

  select d.status into v_status
  from public.duels d
  where d.id = v_duel_id;

  if v_status is distinct from 'done' then
    raise exception 'Duellstatus sollte done sein, ist %', v_status;
  end if;

  -- seen / my_counts
  select dran, neu into v_dr, v_neu from public.my_counts();
  if v_neu < 1 then
    raise exception 'my_counts.neu erwartet >= 1 nach Abschluss';
  end if;

  perform public.mark_seen(v_duel_id);

  select neu into v_neu from public.my_counts();
  if v_neu <> 0 then
    raise exception 'my_counts.neu sollte nach mark_seen 0 sein';
  end if;

  -- Direkte Revanche
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_b, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';

  perform public.challenge_player(v_a, 'signal', 3);

  select count(*) into v_rows from public.last_opponents(10) lo where lo.id = v_a;
  if v_rows <> 1 then
    raise exception 'last_opponents sollte A enthalten';
  end if;

  raise notice 'remote_duel_test: alle Prüfungen bestanden';
end;
$test$;

rollback;