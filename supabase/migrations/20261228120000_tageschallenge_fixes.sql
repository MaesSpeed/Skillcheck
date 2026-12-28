-- Tageschallenge Fix-Paket: 8-Signal-Regel, Geo-Erwartung nach Stufen, ignored-Feld.

create or replace function public._tc_geo_expected_from_tiers(p_tiers int[])
returns numeric language sql immutable set search_path = public as $$
  select case
    when coalesce(array_length(p_tiers, 1), 0) <> 3 then 0::numeric
    else coalesce((
      select sum(
        case
          when v between 1 and 3 then 500::numeric
          when v between 4 and 6 then 850::numeric
          else 1500::numeric
        end
      )
      from unnest(p_tiers) as t(v)
    ), 0::numeric)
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
  v_hits int := greatest(0, coalesce((p_signal_raw->>'hits')::int, 0));
  v_misses int := greatest(0, coalesce((p_signal_raw->>'misses')::int, 0));
  v_ignored int := greatest(0, coalesce((p_signal_raw->>'ignored')::int, 0));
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
  v_played_signal := (
    case when p_stations_played is null then true
    else coalesce((p_stations_played->>'signal')::boolean, false) end
  ) and (
    v_hits + v_misses + v_ignored >= 8
  ) and not (v_hits = 0 and v_misses = 0 and v_ignored = 0);
  v_played_math := (
    case when p_stations_played is null then true
    else coalesce((p_stations_played->>'math')::boolean, false) end
  ) and v_played_signal;
  v_played_simon := (
    case when p_stations_played is null then true
    else coalesce((p_stations_played->>'simon')::boolean, false) end
  ) and v_played_math;
  v_played_geo := (
    case when p_stations_played is null then true
    else coalesce((p_stations_played->>'geo')::boolean, false) end
  ) and v_played_simon and coalesce(p_geo_km, 0) > 0;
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

do $grants$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_tc_require_player', '_tc_points_from_z', '_tc_signal_avg_ms',
      '_tc_score_signal', '_tc_score_math', '_tc_score_simon', '_tc_score_geo',
      '_tc_math_op_factor', '_tc_math_task_weight', '_tc_expected_math_from_meta',
      '_tc_clamp_math_meta', '_tc_expected_math_for_run',
      '_tc_geo_expected_from_tiers'
    ) loop execute format('revoke all on function %s from public, anon, authenticated', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('submit_tageschallenge_result', 'fetch_tageschallenge_placement') loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end; $grants$;