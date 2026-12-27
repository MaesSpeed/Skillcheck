-- Tageschallenge Paket 1: ein Ergebnis pro Spieler und Kalendertag (Europe/Berlin als date).
-- Wertung spiegelt src/lib/tageschallengeScoring.js (Kommentare: Konstanten unten).

-- Konstanten (JS-Spiegel)
-- E_SIGNAL_SIMPLE = 350, E_SIGNAL_MULTI = 450, SIGNAL_AVG_PENALTY_MS = 500, SIGNAL_Z_SIGMA = 0.15
-- E_SIMON = 8, SIMON_Z_PER_STEP = 0.4, MATH_Z_SIGMA = 0.28, GEO_Z_SIGMA = 0.35
-- pointsFromZ(z) = 250 / (1 + exp(-1.2 * z))

create table if not exists public.tageschallenge_results (
  player_id uuid not null references public.players (id) on delete cascade,
  challenge_date date not null,
  signal_raw jsonb not null,
  math_correct int not null,
  simon_best int not null,
  geo_km numeric not null,
  points_signal int not null,
  points_math int not null,
  points_simon int not null,
  points_geo int not null,
  total int not null,
  created_at timestamptz not null default now(),
  primary key (player_id, challenge_date),
  constraint tc_math_correct_check check (math_correct between 0 and 200),
  constraint tc_simon_best_check check (simon_best between 0 and 64),
  constraint tc_geo_km_check check (geo_km >= 0 and geo_km <= 500000),
  constraint tc_points_check check (
    points_signal between 0 and 250 and points_math between 0 and 250
    and points_simon between 0 and 250 and points_geo between 0 and 250
    and total = points_signal + points_math + points_simon + points_geo
    and total between 0 and 1000)
);

create index if not exists tageschallenge_results_date_total_idx
  on public.tageschallenge_results (challenge_date, total desc);

alter table public.tageschallenge_results enable row level security;

drop policy if exists tageschallenge_results_select on public.tageschallenge_results;
create policy tageschallenge_results_select on public.tageschallenge_results
  for select to authenticated using (true);

drop policy if exists tageschallenge_results_deny_write on public.tageschallenge_results;
create policy tageschallenge_results_deny_write on public.tageschallenge_results
  for all to authenticated using (false) with check (false);

create or replace function public._tc_require_player()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if not exists (select 1 from public.players p where p.id = v_uid) then raise exception 'Profil fehlt'; end if;
  return v_uid;
end; $$;

create or replace function public._tc_points_from_z(p_z float8)
returns float8 language sql immutable set search_path = public as $$
  select 250::float8 / (1 + exp(-1.2 * p_z));
$$;

create or replace function public._tc_signal_avg_ms(p_raw jsonb)
returns float8 language sql immutable set search_path = public as $$
  select case
    when coalesce((p_raw->>'hits')::int, 0) <= 0 then null
    else (
      coalesce((p_raw->>'sumMs')::float8, 0)
      + coalesce((p_raw->>'misses')::int, 0) * 500::float8
    ) / greatest(1, (p_raw->>'hits')::int)
  end;
$$;

create or replace function public._tc_score_signal(p_raw jsonb)
returns int language sql immutable set search_path = public as $$
  with avg as (select public._tc_signal_avg_ms(p_raw) as ms),
  parms as (
    select ms,
      case when coalesce(p_raw->>'variant', 'signal') = 'signalwahl' then 450::float8 else 350::float8 end as e,
      0.15::float8 as sigma
    from avg
  )
  select case
    when ms is null or ms <= 0 then 0
    else floor(public._tc_points_from_z(ln(e / ms) / sigma) + 0.5)::int
  end from parms;
$$;

create or replace function public._tc_score_math(p_correct int, p_tasks int default 40)
returns int language sql immutable set search_path = public as $$
  select case
    when p_tasks <= 0 then 0
    else floor(
      public._tc_points_from_z(
        ln((greatest(0, p_correct) + 0.5) / (p_tasks * 0.85 + 0.5)) / 0.28
      ) + 0.5
    )::int
  end;
$$;

create or replace function public._tc_score_simon(p_best int)
returns int language sql immutable set search_path = public as $$
  select floor(public._tc_points_from_z((greatest(0, p_best) - 8) * 0.4) + 0.5)::int;
$$;

create or replace function public._tc_score_geo(p_km numeric, p_expected numeric)
returns int language sql immutable set search_path = public as $$
  select case
    when p_km is null or p_expected is null or p_expected < 1 then 0
    else floor(
      public._tc_points_from_z(ln(greatest(1, p_expected) / greatest(0.1, p_km::float8)) / 0.35)
      + 0.5
    )::int
  end;
$$;

create or replace function public.submit_tageschallenge_result(
  p_challenge_date date,
  p_signal_raw jsonb,
  p_math_correct int,
  p_simon_best int,
  p_geo_km numeric,
  p_expected_geo_km numeric default null
)
returns public.tageschallenge_results
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._tc_require_player();
  v_row public.tageschallenge_results;
  v_ps int; v_pm int; v_pz int; v_pg int; v_total int;
  v_geo_e numeric := coalesce(nullif(p_expected_geo_km, 0), 1200);
begin
  if p_challenge_date is null then raise exception 'Datum fehlt'; end if;
  if p_challenge_date <> ((timezone('Europe/Berlin', now()))::date) then
    raise exception 'Nur das heutige Datum erlaubt';
  end if;
  if exists (
    select 1 from public.tageschallenge_results t
    where t.player_id = v_uid and t.challenge_date = p_challenge_date
  ) then
    raise exception 'Ergebnis bereits eingereicht';
  end if;
  v_ps := public._tc_score_signal(p_signal_raw);
  v_pm := public._tc_score_math(p_math_correct, 40);
  v_pz := public._tc_score_simon(p_simon_best);
  v_pg := public._tc_score_geo(p_geo_km, v_geo_e);
  v_total := v_ps + v_pm + v_pz + v_pg;
  insert into public.tageschallenge_results (
    player_id, challenge_date, signal_raw, math_correct, simon_best, geo_km,
    points_signal, points_math, points_simon, points_geo, total
  ) values (
    v_uid, p_challenge_date, p_signal_raw, p_math_correct, p_simon_best, p_geo_km,
    v_ps, v_pm, v_pz, v_pg, v_total
  ) returning * into v_row;
  return v_row;
end; $$;

create or replace function public.fetch_tageschallenge_placement(p_date_key date)
returns table (rank int, player_count int, percentile numeric)
language sql stable security definer set search_path = public as $$
  with ranked as (
    select
      player_id,
      total,
      dense_rank() over (order by total desc) as rk,
      count(*) over () as cnt
    from public.tageschallenge_results
    where challenge_date = p_date_key
  )
  select
    rk::int as rank,
    cnt::int as player_count,
    case when cnt > 1 then round((1 - (rk - 1)::numeric / cnt) * 100, 1) else 100::numeric end as percentile
  from ranked
  where player_id = auth.uid();
$$;

revoke all on table public.tageschallenge_results from public, anon, authenticated;
grant select on table public.tageschallenge_results to authenticated;

do $grants$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_tc_require_player', '_tc_points_from_z', '_tc_signal_avg_ms',
      '_tc_score_signal', '_tc_score_math', '_tc_score_simon', '_tc_score_geo'
    ) loop execute format('revoke all on function %s from public, anon, authenticated', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('submit_tageschallenge_result', 'fetch_tageschallenge_placement') loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end; $grants$;