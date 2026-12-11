-- Ersteller darf Ergebnis einreichen, während das Duell noch offen ist (Code-Phase).

create or replace function public.submit_result(p_duel_id uuid, p_round_ms int[])
returns public.duel_results language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_duel public.duels; v_row public.duel_results; v_ms int; v_both boolean;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  select * into v_duel from public.duels d
  where d.id = p_duel_id
    and (
      (d.status = 'active' and (d.creator_id = v_uid or d.opponent_id = v_uid))
      or (d.status = 'open' and d.creator_id = v_uid)
    )
  for update;
  if not found then raise exception 'Duell nicht gefunden'; end if;
  if exists (select 1 from public.duel_results dr where dr.duel_id = p_duel_id and dr.player_id = v_uid) then
    raise exception 'Ergebnis bereits eingereicht';
  end if;
  if p_round_ms is null or array_length(p_round_ms, 1) is distinct from v_duel.rounds then
    raise exception 'round_ms muss genau % Werte haben', v_duel.rounds;
  end if;
  foreach v_ms in array p_round_ms loop
    if v_ms is null then raise exception 'Ungültige Rundenzeit'; end if;
    if v_ms <> -1 and (v_ms < 100 or v_ms > 5000) then raise exception 'Ungültige Rundenzeit'; end if;
  end loop;
  insert into public.duel_results (duel_id, player_id, round_ms, avg_ms)
  values (p_duel_id, v_uid, p_round_ms,
    (select round(avg(v))::int from unnest(p_round_ms) t(v) where v <> -1))
  returning * into v_row;
  update public.duels d set
    creator_seen = case when v_uid = d.creator_id then d.creator_seen else false end,
    opponent_seen = case when v_uid = d.opponent_id then d.opponent_seen else false end
  where d.id = p_duel_id;
  select count(*) = 2 into v_both from public.duel_results dr where dr.duel_id = p_duel_id;
  if v_both then
    update public.duels d set status = 'done', finished_at = coalesce(d.finished_at, now()),
      creator_seen = (v_uid = d.creator_id), opponent_seen = (v_uid = d.opponent_id)
    where d.id = p_duel_id;
  end if;
  return v_row;
end; $$;