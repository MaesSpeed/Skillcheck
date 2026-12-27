-- Tageschallenge Paket 1: ein Ergebnis pro Spieler und Kalendertag (Europe/Berlin als date).
-- Wertung spiegelt src/lib/tageschallengeScoring.js (Kommentare: Konstanten unten).

-- Konstanten (JS-Spiegel)
-- E_SIGNAL_SIMPLE = 350, E_SIGNAL_MULTI = 450, SIGNAL_AVG_PENALTY_MS = 500, SIGNAL_Z_SIGMA = 0.15
-- E_SIMON = 8, SIMON_Z_PER_STEP = 0.45, MATH_Z_SIGMA = 0.32, GEO_Z_SIGMA = 0.35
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
  for select to authenticated using (player_id = auth.uid());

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

create or replace function public._tc_math_op_factor(p_op text)
returns float8 language sql immutable set search_path = public as $$
  select case coalesce(p_op, '+')
    when '+' then 1.0 when '-' then 1.12 when '×' then 1.42 when '÷' then 1.52 when '%' then 1.72
    else 1.2 end;
$$;

create or replace function public._tc_math_task_weight(p_op text, p_digits int)
returns float8 language sql immutable set search_path = public as $$
  select public._tc_math_op_factor(p_op) * case greatest(1, least(3, coalesce(p_digits, 1)))
    when 1 then 1.0 when 2 then 1.32 when 3 then 1.65 else 1.1 + (greatest(1, p_digits) - 1) * 0.3 end;
$$;

create or replace function public._tc_clamp_math_meta(p_meta jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  elem jsonb;
  out jsonb := '[]'::jsonb;
  v_op text;
  v_digits int;
begin
  if p_meta is null or jsonb_typeof(p_meta) <> 'array' then
    return '[]'::jsonb;
  end if;
  for elem in select value from jsonb_array_elements(p_meta) as t(value) loop
    v_op := elem->>'op';
    if v_op is null or v_op not in ('+', '-', '×', '÷', '%') then
      v_op := '+';
    end if;
    v_digits := greatest(1, least(3, coalesce((elem->>'digits')::int, 1)));
    out := out || jsonb_build_array(jsonb_build_object('op', v_op, 'digits', v_digits));
  end loop;
  return out;
end; $$;

create or replace function public._tc_expected_math_from_meta(p_meta jsonb)
returns float8 language plpgsql immutable set search_path = public as $$
declare
  elem jsonb;
  n int := 0;
  log_sum float8 := 0;
  w float8;
  log_mean float8;
  expected float8 := 0;
begin
  if p_meta is null or jsonb_typeof(p_meta) <> 'array' or jsonb_array_length(p_meta) < 1 then
    return 0;
  end if;
  for elem in select value from jsonb_array_elements(p_meta) as t(value) loop
    w := greatest(0.05::float8, public._tc_math_task_weight(elem->>'op', (elem->>'digits')::int));
    n := n + 1;
    log_sum := log_sum + ln(w);
  end loop;
  if n = 0 then return 0; end if;
  log_mean := log_sum / n;
  for elem in select value from jsonb_array_elements(p_meta) as t(value) loop
    w := greatest(0.05::float8, public._tc_math_task_weight(elem->>'op', (elem->>'digits')::int));
    expected := expected + least(1.0::float8, 2.0 / (1 + exp(ln(w) - log_mean)));
  end loop;
  return expected;
end; $$;

create or replace function public._tc_expected_math_for_run(p_meta jsonb, p_time_sec int default 45)
returns float8 language sql immutable set search_path = public as $$
  with elems as (
    select value
    from jsonb_array_elements(coalesce(p_meta, '[]'::jsonb)) with ordinality as t(value, ord)
    where ord <= 12
  ),
  slice as (select coalesce(jsonb_agg(value), '[]'::jsonb) as m from elems),
  n as (select greatest(jsonb_array_length((select m from slice)), 0) as c),
  sum_e as (select public._tc_expected_math_from_meta((select m from slice)) as s)
  select case
    when (select c from n) < 1 then 0::float8
    else greatest(
      0.5::float8,
      (select s from sum_e) / (select c from n)::float8
        * (greatest(1, coalesce(p_time_sec, 45))::float8 / (45.0 / 11.5))
    )
  end;
$$;

create or replace function public._tc_score_math(p_correct int, p_expected float8)
returns int language sql immutable set search_path = public as $$
  select case
    when coalesce(p_expected, 0) <= 0 then 0
    else floor(
      public._tc_points_from_z(
        ln((greatest(0, p_correct) + 0.5) / (p_expected + 0.5)) / 0.32
      ) + 0.5
    )::int
  end;
$$;

create or replace function public._tc_geo_limit_km_for_tier(p_tier int)
returns numeric language sql immutable set search_path = public as $$
  select (case greatest(1, least(9, coalesce(p_tier, 1)))
    when 1 then 3500 when 2 then 3000 when 3 then 2500 when 4 then 2000 when 5 then 1600
    when 6 then 1300 when 7 then 1000 when 8 then 750 else 500 end)::numeric / 5;
$$;

create or replace function public._tc_geo_expected_from_tiers(p_tiers int[])
returns numeric language sql immutable set search_path = public as $$
  select coalesce(sum(public._tc_geo_limit_km_for_tier(t)), 0)
  from unnest(coalesce(p_tiers, array[]::int[])) as t;
$$;

create or replace function public._tc_score_simon(p_best int)
returns int language sql immutable set search_path = public as $$
  select floor(public._tc_points_from_z((greatest(0, p_best) - 8) * 0.45) + 0.5)::int;
$$;

create or replace function public._tc_score_geo(p_km numeric, p_expected numeric)
returns int language sql immutable set search_path = public as $$
  select case
    when p_expected is null or p_expected < 1 then 0
    when p_km is null or p_km::float8 <= 0 then 0
    else floor(
      public._tc_points_from_z(ln(greatest(1, p_expected) / p_km::float8) / 0.35)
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
  p_math_task_meta jsonb default null,
  p_geo_tiers int[] default null,
  p_stations_played jsonb default null
)
returns public.tageschallenge_results
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._tc_require_player();
  v_row public.tageschallenge_results;
  v_ps int; v_pm int; v_pz int; v_pg int; v_total int;
  v_math_e float8;
  v_geo_e numeric;
  v_tier int;
  v_meta jsonb;
  v_tiers int[] := array[]::int[];
  v_played_signal boolean;
  v_played_math boolean;
  v_played_simon boolean;
  v_played_geo boolean;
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
  v_meta := public._tc_clamp_math_meta(p_math_task_meta);
  v_math_e := public._tc_expected_math_for_run(v_meta, 45);
  if v_math_e <= 0 then raise exception 'Ungültige Aufgaben-Metadaten'; end if;
  if p_geo_tiers is null or array_length(p_geo_tiers, 1) <> 3 then
    raise exception 'Ungültige Geo-Stufen';
  end if;
  foreach v_tier in array p_geo_tiers loop
    v_tiers := array_append(v_tiers, greatest(1, least(9, v_tier)));
  end loop;
  v_geo_e := public._tc_geo_expected_from_tiers(v_tiers);
  v_played_signal := case
    when p_stations_played is null then true
    else coalesce((p_stations_played->>'signal')::boolean, false)
  end;
  v_played_math := case
    when p_stations_played is null then true
    else coalesce((p_stations_played->>'math')::boolean, false)
  end;
  v_played_simon := case
    when p_stations_played is null then true
    else coalesce((p_stations_played->>'simon')::boolean, false)
  end;
  v_played_geo := case
    when p_stations_played is null then true
    else coalesce((p_stations_played->>'geo')::boolean, false)
  end;
  v_ps := case when v_played_signal then public._tc_score_signal(p_signal_raw) else 0 end;
  v_pm := case when v_played_math then public._tc_score_math(p_math_correct, v_math_e) else 0 end;
  v_pz := case when v_played_simon then public._tc_score_simon(p_simon_best) else 0 end;
  v_pg := case when v_played_geo then public._tc_score_geo(p_geo_km, v_geo_e) else 0 end;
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
returns table (rank int, player_count int, top_percent int)
language sql stable security definer set search_path = public as $$
  with ranked as (
    select
      player_id,
      total,
      dense_rank() over (order by total desc) as rk,
      count(*) over ()::int as cnt
    from public.tageschallenge_results
    where challenge_date = p_date_key
  )
  select
    rk::int as rank,
    cnt::int as player_count,
    case
      when cnt <= 1 then null::int
      else greatest(1, least(99, round(100.0 * rk / cnt)::int))
    end as top_percent
  from ranked
  where player_id = auth.uid();
$$;

revoke all on table public.tageschallenge_results from public, anon, authenticated;
grant select on table public.tageschallenge_results to authenticated;

do $grants$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_tc_require_player', '_tc_points_from_z', '_tc_signal_avg_ms',
      '_tc_score_signal', '_tc_score_math', '_tc_score_simon', '_tc_score_geo',
      '_tc_math_op_factor', '_tc_math_task_weight', '_tc_expected_math_from_meta',
      '_tc_geo_limit_km_for_tier', '_tc_geo_expected_from_tiers'
    ) loop execute format('revoke all on function %s from public, anon, authenticated', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('submit_tageschallenge_result', 'fetch_tageschallenge_placement') loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end; $grants$;