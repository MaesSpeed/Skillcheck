-- Best-of-5 Live-Duell endet bei 3 Punkten (Mehrheit), nicht erst nach 5 Runden.

create or replace function public.submit_live_round(p_duel_id uuid, p_round_no int, p_outcome text, p_ms int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._live_require_player();
  v_duel public.live_duels; v_round public.live_duel_rounds;
  v_side text; v_ms int; v_next int; v_winner text;
begin
  select * into v_duel from public.live_duels d
  where d.id = p_duel_id and (d.creator_id = v_uid or d.opponent_id = v_uid) for update;
  if not found then raise exception 'Duell nicht gefunden'; end if;
  if v_duel.status <> 'active' then raise exception 'Duell ist nicht aktiv'; end if;
  v_side := case when v_duel.creator_id = v_uid then 'creator' else 'opponent' end;

  if p_outcome is null or p_outcome not in ('valid', 'false_start', 'timeout') then
    raise exception 'Ungültiges Ergebnis';
  end if;
  if p_outcome = 'valid' then
    if p_ms is null or p_ms < 100 or p_ms > 3000 then raise exception 'Ungültige Rundenzeit'; end if;
    v_ms := p_ms;
  end if;

  select coalesce(max(r.round_no), 0) + 1 into v_next
  from public.live_duel_rounds r where r.duel_id = p_duel_id and r.resolved_at is not null;
  if p_round_no is distinct from v_next or v_next > v_duel.rounds then raise exception 'Falsche Runde'; end if;

  insert into public.live_duel_rounds (duel_id, round_no) values (p_duel_id, p_round_no)
  on conflict (duel_id, round_no) do nothing;
  select * into v_round from public.live_duel_rounds r
  where r.duel_id = p_duel_id and r.round_no = p_round_no for update;
  if (v_side = 'creator' and v_round.creator_outcome is not null)
     or (v_side = 'opponent' and v_round.opponent_outcome is not null) then
    raise exception 'Runde bereits abgegeben';
  end if;

  update public.live_duel_rounds r set
    creator_outcome = case when v_side = 'creator' then p_outcome else r.creator_outcome end,
    creator_ms = case when v_side = 'creator' then v_ms else r.creator_ms end,
    opponent_outcome = case when v_side = 'opponent' then p_outcome else r.opponent_outcome end,
    opponent_ms = case when v_side = 'opponent' then v_ms else r.opponent_ms end
  where r.duel_id = p_duel_id and r.round_no = p_round_no
  returning * into v_round;

  if v_round.creator_outcome is not null and v_round.opponent_outcome is not null then
    v_winner := public._live_round_winner(
      v_round.creator_outcome, v_round.creator_ms, v_round.opponent_outcome, v_round.opponent_ms);
    update public.live_duel_rounds r set winner_side = v_winner, resolved_at = now()
    where r.duel_id = p_duel_id and r.round_no = p_round_no;
    update public.live_duels d set
      creator_score = d.creator_score + case when v_winner = 'creator' then 1 else 0 end,
      opponent_score = d.opponent_score + case when v_winner = 'opponent' then 1 else 0 end
    where d.id = p_duel_id
    returning * into v_duel;
    if p_round_no >= v_duel.rounds
       or greatest(v_duel.creator_score, v_duel.opponent_score) >= (v_duel.rounds / 2) + 1 then
      perform public._live_finish(p_duel_id,
        case when v_duel.creator_score > v_duel.opponent_score then v_duel.creator_id
             when v_duel.opponent_score > v_duel.creator_score then v_duel.opponent_id end,
        'completed');
    end if;
  end if;

  return public.get_live_duel_state(p_duel_id);
end; $$;