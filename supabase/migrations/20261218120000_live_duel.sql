-- Live-Duell (Paket D0): zwei Handys gleichzeitig, Signal, 5 feste Runden, Elo-MMR.
-- Idempotent und rueckwaertskompatibel: duels, duel_results und die Remote-Duell-RPCs bleiben unveraendert,
-- players bekommt nur eine zusaetzliche Lese-Policy fuer Live-Gegner.
-- Schreiben nur ueber SECURITY DEFINER RPCs fuer authenticated (auch anonyme Gast-Sessions).
-- Regeln spiegeln src/lib/liveDuellRules.js (Rundenwertung, Elo K = 32, Start 1000, Boden 0).

-- 1) Tabellen ----------------------------------------------------------------
create table if not exists public.live_duels (
  id uuid primary key default gen_random_uuid(),
  code text,
  seed bigint not null,
  game text not null default 'signal',
  stufe text not null default 'mittel',
  rounds int not null default 5,
  creator_id uuid not null references public.players (id) on delete cascade,
  opponent_id uuid references public.players (id) on delete cascade,
  status text not null default 'open',
  winner_id uuid references public.players (id) on delete set null,
  finish_reason text,
  creator_score int not null default 0,
  opponent_score int not null default 0,
  creator_mmr_before int,
  creator_mmr_delta int,
  opponent_mmr_before int,
  opponent_mmr_delta int,
  rematch_duel_id uuid references public.live_duels (id) on delete set null,
  code_expires_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  creator_last_seen_at timestamptz,
  opponent_last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  constraint live_duels_code_check check (code is null or (code ~ '^[A-Z2-9]{4}$' and status = 'open')),
  constraint live_duels_game_check check (game ~ '^[a-z][a-z0-9_]{0,31}$'),
  constraint live_duels_stufe_check check (stufe in ('leicht', 'mittel', 'schwer')),
  constraint live_duels_rounds_check check (rounds between 1 and 15),
  constraint live_duels_status_check
    check (status in ('open', 'invited', 'active', 'finished', 'cancelled', 'expired')),
  constraint live_duels_opponent_check check (
    (opponent_id is null or opponent_id <> creator_id)
    and case status
      when 'open' then opponent_id is null
      when 'cancelled' then true
      when 'expired' then true
      else opponent_id is not null
    end),
  constraint live_duels_finish_reason_check
    check (finish_reason is null or finish_reason in ('completed', 'forfeit', 'disconnect')),
  constraint live_duels_score_check
    check (creator_score >= 0 and opponent_score >= 0 and creator_score + opponent_score <= rounds),
  constraint live_duels_winner_check check (winner_id is null or winner_id in (creator_id, opponent_id)),
  constraint live_duels_finished_check check (
    (status = 'finished') = (finish_reason is not null)
    and (status <> 'finished' or (
      finished_at is not null
      and creator_mmr_before is not null and creator_mmr_delta is not null
      and opponent_mmr_before is not null and opponent_mmr_delta is not null)))
);
create unique index if not exists live_duels_code_key on public.live_duels (code) where code is not null;
create index if not exists live_duels_creator_id_idx on public.live_duels (creator_id);
create index if not exists live_duels_opponent_id_idx on public.live_duels (opponent_id);
create index if not exists live_duels_status_idx on public.live_duels (status);

create table if not exists public.live_duel_rounds (
  duel_id uuid not null references public.live_duels (id) on delete cascade,
  round_no int not null,
  creator_ms int,
  creator_outcome text,
  opponent_ms int,
  opponent_outcome text,
  winner_side text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (duel_id, round_no),
  constraint live_duel_rounds_round_no_check check (round_no between 1 and 15),
  constraint live_duel_rounds_creator_check check (
    (creator_outcome is null or creator_outcome in ('valid', 'false_start', 'timeout'))
    and case when creator_outcome = 'valid' then creator_ms between 100 and 3000 else creator_ms is null end),
  constraint live_duel_rounds_opponent_check check (
    (opponent_outcome is null or opponent_outcome in ('valid', 'false_start', 'timeout'))
    and case when opponent_outcome = 'valid' then opponent_ms between 100 and 3000 else opponent_ms is null end),
  constraint live_duel_rounds_resolved_check check (
    (resolved_at is null and winner_side is null)
    or (resolved_at is not null and winner_side in ('creator', 'opponent', 'none')
      and creator_outcome is not null and opponent_outcome is not null))
);

create table if not exists public.live_player_stats (
  player_id uuid primary key references public.players (id) on delete cascade,
  mmr int not null default 1000,
  games_played int not null default 0,
  wins int not null default 0,
  avg_reaction_ms int,
  reaction_samples int not null default 0,
  last_seen_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint live_player_stats_mmr_check check (mmr >= 0),
  constraint live_player_stats_games_check check (games_played >= 0 and wins between 0 and games_played),
  constraint live_player_stats_reaction_check check (
    reaction_samples >= 0
    and (avg_reaction_ms is null or avg_reaction_ms between 100 and 3000)
    and ((reaction_samples = 0) = (avg_reaction_ms is null)))
);

-- 2) Interne Helfer (nicht von Clients aufrufbar) --------------------------
create or replace function public._live_round_winner(
  p_creator_outcome text, p_creator_ms int, p_opponent_outcome text, p_opponent_ms int)
returns text language sql immutable set search_path = public as $$
  select case
    when p_creator_outcome is null or p_opponent_outcome is null then null
    when p_creator_outcome = 'false_start' and p_opponent_outcome = 'false_start' then 'none'
    when p_creator_outcome = 'false_start' then 'opponent'
    when p_opponent_outcome = 'false_start' then 'creator'
    when p_creator_outcome = 'timeout' and p_opponent_outcome = 'timeout' then 'none'
    when p_creator_outcome = 'timeout' then 'opponent'
    when p_opponent_outcome = 'timeout' then 'creator'
    when p_creator_ms = p_opponent_ms then 'none'
    when p_creator_ms < p_opponent_ms then 'creator'
    else 'opponent'
  end;
$$;

-- floor(x + 0.5) entspricht Math.round in JS (auch bei negativen Halbwerten).
create or replace function public._live_elo_delta(p_mmr int, p_opp_mmr int, p_score numeric)
returns int language sql immutable set search_path = public as $$
  select floor(32 * (p_score::float8
    - 1 / (1 + power(10::float8, (p_opp_mmr - p_mmr)::float8 / 400))) + 0.5)::int;
$$;

create or replace function public._live_effective_status(p_status text, p_expires_at timestamptz)
returns text language sql stable set search_path = public as $$
  select case when p_status in ('open', 'invited') and p_expires_at <= now() then 'expired' else p_status end;
$$;

create or replace function public._live_require_player()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if not exists (select 1 from public.players p where p.id = v_uid) then raise exception 'Profil fehlt'; end if;
  return v_uid;
end; $$;

create or replace function public._live_ensure_stats(p_player_id uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.live_player_stats (player_id) values (p_player_id) on conflict (player_id) do nothing;
$$;

create or replace function public._live_touch(p_player_id uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.live_player_stats (player_id, last_seen_at) values (p_player_id, now())
  on conflict (player_id) do update set last_seen_at = excluded.last_seen_at;
$$;

create or replace function public._live_expire_stale()
returns void language sql security definer set search_path = public as $$
  update public.live_duels set status = 'expired', code = null
  where status in ('open', 'invited') and code_expires_at <= now();
$$;

create or replace function public._live_player_json(p_player_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'color', p.color,
    'mmr', coalesce(s.mmr, 1000),
    'avg_reaction_ms', s.avg_reaction_ms,
    'games_played', coalesce(s.games_played, 0),
    'wins', coalesce(s.wins, 0),
    'is_online', coalesce(s.last_seen_at > now() - interval '45 seconds', false))
  from public.players p
  left join public.live_player_stats s on s.player_id = p.id
  where p.id = p_player_id;
$$;

-- Einzige Stelle, die ein Live-Duell abschliesst und MMR/Stats bucht. Doppelt gegen Mehrfach-Abrechnung
-- abgesichert: Zeilensperre + Statuspruefung und ein UPDATE nur bei status = 'active' und leerem MMR-Feld.
create or replace function public._live_finish(p_duel_id uuid, p_winner_id uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_duel public.live_duels;
  v_c public.live_player_stats;
  v_o public.live_player_stats;
  v_score numeric;
  v_c_after int; v_o_after int;
  v_c_n int; v_c_sum bigint; v_o_n int; v_o_sum bigint;
begin
  select * into v_duel from public.live_duels d where d.id = p_duel_id for update;
  if not found or v_duel.status <> 'active' or v_duel.creator_mmr_before is not null then return false; end if;
  if p_reason not in ('completed', 'forfeit', 'disconnect') then raise exception 'Ungültiger Abschluss'; end if;
  if p_winner_id is not null and p_winner_id not in (v_duel.creator_id, v_duel.opponent_id) then
    raise exception 'Ungültiger Sieger';
  end if;

  perform public._live_ensure_stats(v_duel.creator_id);
  perform public._live_ensure_stats(v_duel.opponent_id);
  perform 1 from public.live_player_stats s
  where s.player_id in (v_duel.creator_id, v_duel.opponent_id) order by s.player_id for update;
  select * into v_c from public.live_player_stats s where s.player_id = v_duel.creator_id;
  select * into v_o from public.live_player_stats s where s.player_id = v_duel.opponent_id;

  v_score := case when p_winner_id = v_duel.creator_id then 1
                  when p_winner_id = v_duel.opponent_id then 0 else 0.5 end;
  v_c_after := greatest(0, v_c.mmr + public._live_elo_delta(v_c.mmr, v_o.mmr, v_score));
  v_o_after := greatest(0, v_o.mmr + public._live_elo_delta(v_o.mmr, v_c.mmr, 1 - v_score));

  update public.live_duels d set
    status = 'finished', winner_id = p_winner_id, finish_reason = p_reason, finished_at = now(),
    code = null, code_expires_at = null,
    creator_mmr_before = v_c.mmr, creator_mmr_delta = v_c_after - v_c.mmr,
    opponent_mmr_before = v_o.mmr, opponent_mmr_delta = v_o_after - v_o.mmr
  where d.id = p_duel_id and d.status = 'active' and d.creator_mmr_before is null;
  if not found then return false; end if;

  select count(*)::int, coalesce(sum(r.creator_ms), 0) into v_c_n, v_c_sum
  from public.live_duel_rounds r where r.duel_id = p_duel_id and r.creator_outcome = 'valid';
  select count(*)::int, coalesce(sum(r.opponent_ms), 0) into v_o_n, v_o_sum
  from public.live_duel_rounds r where r.duel_id = p_duel_id and r.opponent_outcome = 'valid';

  update public.live_player_stats s set
    mmr = v_c_after,
    games_played = s.games_played + 1,
    wins = s.wins + case when p_winner_id = v_duel.creator_id then 1 else 0 end,
    avg_reaction_ms = case when v_c_n = 0 then s.avg_reaction_ms else
      round((coalesce(s.avg_reaction_ms, 0)::numeric * s.reaction_samples + v_c_sum) / (s.reaction_samples + v_c_n))::int end,
    reaction_samples = s.reaction_samples + v_c_n,
    updated_at = now()
  where s.player_id = v_duel.creator_id;

  update public.live_player_stats s set
    mmr = v_o_after,
    games_played = s.games_played + 1,
    wins = s.wins + case when p_winner_id = v_duel.opponent_id then 1 else 0 end,
    avg_reaction_ms = case when v_o_n = 0 then s.avg_reaction_ms else
      round((coalesce(s.avg_reaction_ms, 0)::numeric * s.reaction_samples + v_o_sum) / (s.reaction_samples + v_o_n))::int end,
    reaction_samples = s.reaction_samples + v_o_n,
    updated_at = now()
  where s.player_id = v_duel.opponent_id;

  return true;
end; $$;

-- 3) RPCs (Client-Vertrag) -------------------------------------------------
create or replace function public.get_live_duel_state(p_duel_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_duel public.live_duels; v_side text; v_rounds jsonb;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  select * into v_duel from public.live_duels d
  where d.id = p_duel_id and (d.creator_id = v_uid or d.opponent_id = v_uid);
  if not found then raise exception 'Duell nicht gefunden'; end if;
  v_side := case when v_duel.creator_id = v_uid then 'creator' else 'opponent' end;

  -- Anti-Spoiler: Die Abgabe des Gegners bleibt verborgen, bis die Runde aufgeloest ist.
  select coalesce(jsonb_agg(jsonb_build_object(
      'round_no', r.round_no,
      'creator_outcome', case when r.resolved_at is not null or v_side = 'creator' then r.creator_outcome end,
      'creator_ms', case when r.resolved_at is not null or v_side = 'creator' then r.creator_ms end,
      'opponent_outcome', case when r.resolved_at is not null or v_side = 'opponent' then r.opponent_outcome end,
      'opponent_ms', case when r.resolved_at is not null or v_side = 'opponent' then r.opponent_ms end,
      'winner_side', r.winner_side,
      'resolved_at', r.resolved_at
    ) order by r.round_no), '[]'::jsonb)
  into v_rounds
  from public.live_duel_rounds r
  where r.duel_id = p_duel_id
    and (r.resolved_at is not null
      or (v_side = 'creator' and r.creator_outcome is not null)
      or (v_side = 'opponent' and r.opponent_outcome is not null));

  return jsonb_build_object(
    'server_time', clock_timestamp(),
    'my_side', v_side,
    'duel', to_jsonb(v_duel)
      || jsonb_build_object('status', public._live_effective_status(v_duel.status, v_duel.code_expires_at)),
    'creator', public._live_player_json(v_duel.creator_id),
    'opponent', case when v_duel.opponent_id is not null then public._live_player_json(v_duel.opponent_id) end,
    'rounds', v_rounds);
end; $$;

create or replace function public.create_live_duel(p_game text default 'signal', p_stufe text default 'mittel')
returns public.live_duels language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._live_require_player();
  v_game text := coalesce(p_game, 'signal');
  v_stufe text := coalesce(p_stufe, 'mittel');
  v_code text; v_row public.live_duels; v_try int := 0;
begin
  if v_game !~ '^[a-z][a-z0-9_]{0,31}$' then raise exception 'Ungültiges Spiel'; end if;
  if v_stufe not in ('leicht', 'mittel', 'schwer') then raise exception 'Ungültige Stufe'; end if;
  perform public._live_expire_stale();
  perform public._live_touch(v_uid);
  -- Pro Spieler hoechstens ein offener Live-Code.
  update public.live_duels d set status = 'cancelled', code = null
  where d.creator_id = v_uid and d.status = 'open';
  loop
    v_try := v_try + 1;
    if v_try > 50 then raise exception 'Duell konnte nicht erstellt werden'; end if;
    v_code := public._random_duel_code();
    continue when exists (select 1 from public.duels d where d.code = v_code);
    begin
      insert into public.live_duels (code, seed, game, stufe, creator_id, status, code_expires_at, creator_last_seen_at)
      values (v_code, public._random_seed(), v_game, v_stufe, v_uid, 'open', now() + interval '10 minutes', now())
      returning * into v_row;
      return v_row;
    exception when unique_violation then null;
    end;
  end loop;
end; $$;

-- Erfolg: aktives Duell. Unbekannt, vergeben, abgelaufen oder eigener Code: NULL (wie join_by_code).
create or replace function public.join_live_duel_by_code(p_code text)
returns public.live_duels language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public._live_require_player();
  v_norm text := upper(btrim(coalesce(p_code, '')));
  v_fails int; v_global int; v_row public.live_duels;
begin
  select count(*)::int into v_fails from public.code_attempts
  where player_id = v_uid and attempted_at > now() - interval '1 hour';
  if v_fails >= 10 then raise exception 'Zu viele Fehlversuche, bitte später erneut versuchen'; end if;
  select count(*)::int into v_global from public.code_attempts where attempted_at > now() - interval '1 minute';
  if v_global >= 200 then raise exception 'Zu viele Fehlversuche, bitte später erneut versuchen'; end if;
  delete from public.code_attempts where attempted_at < now() - interval '1 day';
  perform public._live_expire_stale();

  update public.live_duels d set
    opponent_id = v_uid, status = 'active', code = null, code_expires_at = null, started_at = now(),
    creator_last_seen_at = now(), opponent_last_seen_at = now()
  where d.code = v_norm and d.status = 'open' and d.opponent_id is null and d.creator_id <> v_uid
    and d.code_expires_at > now()
  returning * into v_row;
  if found then
    perform public._live_touch(v_uid);
    perform public._live_ensure_stats(v_row.creator_id);
    return v_row;
  end if;
  insert into public.code_attempts (player_id) values (v_uid);
  return null;
end; $$;

create or replace function public.challenge_live_opponent(
  p_opponent_id uuid, p_game text default 'signal', p_stufe text default 'mittel')
returns public.live_duels language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._live_require_player();
  v_game text := coalesce(p_game, 'signal');
  v_stufe text := coalesce(p_stufe, 'mittel');
  v_row public.live_duels;
begin
  if p_opponent_id is null or p_opponent_id = v_uid then raise exception 'Ungültiger Gegner'; end if;
  if v_game !~ '^[a-z][a-z0-9_]{0,31}$' then raise exception 'Ungültiges Spiel'; end if;
  if v_stufe not in ('leicht', 'mittel', 'schwer') then raise exception 'Ungültige Stufe'; end if;
  if not exists (
    select 1 from public.duels d
    where (d.creator_id = v_uid and d.opponent_id = p_opponent_id)
       or (d.creator_id = p_opponent_id and d.opponent_id = v_uid)
  ) and not exists (
    select 1 from public.live_duels l
    where (l.creator_id = v_uid and l.opponent_id = p_opponent_id)
       or (l.creator_id = p_opponent_id and l.opponent_id = v_uid)
  ) then raise exception 'Noch kein gemeinsames Duell'; end if;
  if not exists (
    select 1 from public.live_player_stats s
    where s.player_id = p_opponent_id and s.last_seen_at > now() - interval '45 seconds'
  ) then raise exception 'Gegner ist nicht online'; end if;
  perform public._live_expire_stale();
  perform public._live_touch(v_uid);

  -- Haben sich beide gleichzeitig gefordert, wird die Gegen-Einladung angenommen.
  update public.live_duels d set
    status = 'active', code_expires_at = null, started_at = now(),
    creator_last_seen_at = now(), opponent_last_seen_at = now()
  where d.id = (
    select l.id from public.live_duels l
    where l.creator_id = p_opponent_id and l.opponent_id = v_uid and l.status = 'invited'
      and l.code_expires_at > now()
    order by l.created_at desc limit 1)
  returning * into v_row;
  if found then return v_row; end if;

  update public.live_duels d set status = 'cancelled'
  where d.creator_id = v_uid and d.opponent_id = p_opponent_id and d.status = 'invited';
  insert into public.live_duels (seed, game, stufe, creator_id, opponent_id, status, code_expires_at, creator_last_seen_at)
  values (public._random_seed(), v_game, v_stufe, v_uid, p_opponent_id, 'invited', now() + interval '10 minutes', now())
  returning * into v_row;
  return v_row;
end; $$;

-- Abgelaufene Einladung: kein Fehler, sondern die Zeile mit status = 'expired'.
create or replace function public.respond_live_invite(p_duel_id uuid, p_accept boolean)
returns public.live_duels language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._live_require_player(); v_row public.live_duels;
begin
  select * into v_row from public.live_duels d where d.id = p_duel_id and d.opponent_id = v_uid for update;
  if not found then raise exception 'Duell nicht gefunden'; end if;
  if v_row.status <> 'invited' then raise exception 'Einladung nicht mehr offen'; end if;
  perform public._live_touch(v_uid);
  if v_row.code_expires_at <= now() then
    update public.live_duels d set status = 'expired' where d.id = p_duel_id returning * into v_row;
  elsif coalesce(p_accept, false) then
    update public.live_duels d set
      status = 'active', code_expires_at = null, started_at = now(),
      creator_last_seen_at = now(), opponent_last_seen_at = now()
    where d.id = p_duel_id returning * into v_row;
  else
    update public.live_duels d set status = 'cancelled' where d.id = p_duel_id returning * into v_row;
  end if;
  return v_row;
end; $$;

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
    if p_round_no >= v_duel.rounds then
      perform public._live_finish(p_duel_id,
        case when v_duel.creator_score > v_duel.opponent_score then v_duel.creator_id
             when v_duel.opponent_score > v_duel.creator_score then v_duel.opponent_id end,
        'completed');
    end if;
  end if;

  return public.get_live_duel_state(p_duel_id);
end; $$;

-- Offen/eingeladen: Abbruch ohne Wertung. Aktiv: Gegner gewinnt (forfeit). Bereits beendet: unveraendert.
create or replace function public.forfeit_live_duel(p_duel_id uuid)
returns public.live_duels language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._live_require_player(); v_row public.live_duels;
begin
  select * into v_row from public.live_duels d
  where d.id = p_duel_id and (d.creator_id = v_uid or d.opponent_id = v_uid) for update;
  if not found then raise exception 'Duell nicht gefunden'; end if;
  if v_row.status in ('open', 'invited') then
    update public.live_duels d set status = 'cancelled', code = null
    where d.id = p_duel_id returning * into v_row;
  elsif v_row.status = 'active' then
    perform public._live_finish(p_duel_id,
      case when v_row.creator_id = v_uid then v_row.opponent_id else v_row.creator_id end, 'forfeit');
    select * into v_row from public.live_duels d where d.id = p_duel_id;
  end if;
  return v_row;
end; $$;

-- Sieg fuer den Verbliebenen, wenn der Gegner seit mindestens 15 s kein Lebenszeichen im Duell gesendet hat.
create or replace function public.claim_live_disconnect_win(p_duel_id uuid)
returns public.live_duels language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._live_require_player(); v_row public.live_duels; v_opp_seen timestamptz;
begin
  select * into v_row from public.live_duels d
  where d.id = p_duel_id and (d.creator_id = v_uid or d.opponent_id = v_uid) for update;
  if not found then raise exception 'Duell nicht gefunden'; end if;
  if v_row.status = 'finished' then return v_row; end if;
  if v_row.status <> 'active' then raise exception 'Duell ist nicht aktiv'; end if;
  v_opp_seen := coalesce(
    case when v_row.creator_id = v_uid then v_row.opponent_last_seen_at else v_row.creator_last_seen_at end,
    v_row.started_at, v_row.created_at);
  if v_opp_seen > now() - interval '15 seconds' then raise exception 'Gegner ist noch verbunden'; end if;
  perform public._live_touch(v_uid);
  perform public._live_finish(p_duel_id, v_uid, 'disconnect');
  select * into v_row from public.live_duels d where d.id = p_duel_id;
  return v_row;
end; $$;

-- Erster Tipp legt eine Einladung an, der Tipp des anderen nimmt sie an (1-Tipp-Revanche).
create or replace function public.request_live_rematch(p_duel_id uuid)
returns public.live_duels language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public._live_require_player();
  v_old public.live_duels; v_new public.live_duels; v_other uuid;
begin
  select * into v_old from public.live_duels d
  where d.id = p_duel_id and (d.creator_id = v_uid or d.opponent_id = v_uid) for update;
  if not found then raise exception 'Duell nicht gefunden'; end if;
  if v_old.status <> 'finished' then raise exception 'Duell ist noch nicht beendet'; end if;
  v_other := case when v_old.creator_id = v_uid then v_old.opponent_id else v_old.creator_id end;
  perform public._live_touch(v_uid);

  if v_old.rematch_duel_id is not null then
    select * into v_new from public.live_duels d where d.id = v_old.rematch_duel_id for update;
    if found then
      if v_new.status = 'invited' and v_new.code_expires_at > now() then
        if v_new.opponent_id = v_uid then
          update public.live_duels d set
            status = 'active', code_expires_at = null, started_at = now(),
            creator_last_seen_at = now(), opponent_last_seen_at = now()
          where d.id = v_new.id returning * into v_new;
        end if;
        return v_new;
      elsif v_new.status in ('active', 'finished') then
        return v_new;
      end if;
    end if;
  end if;

  insert into public.live_duels (seed, game, stufe, rounds, creator_id, opponent_id, status, code_expires_at, creator_last_seen_at)
  values (public._random_seed(), v_old.game, v_old.stufe, v_old.rounds, v_uid, v_other, 'invited',
    now() + interval '10 minutes', now())
  returning * into v_new;
  update public.live_duels d set rematch_duel_id = v_new.id where d.id = p_duel_id;
  return v_new;
end; $$;

-- Herzschlag: Online-Punkt (45 s) und, mit p_duel_id, Lebenszeichen im Duell (15-s-Regel). Liefert Serverzeit.
create or replace function public.touch_live_presence(p_duel_id uuid default null)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public._live_require_player();
begin
  perform public._live_touch(v_uid);
  if p_duel_id is not null then
    update public.live_duels d set
      creator_last_seen_at = case when d.creator_id = v_uid then now() else d.creator_last_seen_at end,
      opponent_last_seen_at = case when d.opponent_id = v_uid then now() else d.opponent_last_seen_at end
    where d.id = p_duel_id and d.status in ('open', 'invited', 'active')
      and (d.creator_id = v_uid or d.opponent_id = v_uid);
  end if;
  return clock_timestamp();
end; $$;

create or replace function public.get_live_opponents()
returns table (id uuid, name text, color text, mmr int, avg_reaction_ms int, games_played int, wins int,
  is_online boolean, last_duel_at timestamptz)
language sql stable security definer set search_path = public as $$
  with pairs as (
    select case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end as opp_id, d.created_at
    from public.duels d
    where (d.creator_id = auth.uid() or d.opponent_id = auth.uid()) and d.opponent_id is not null
    union all
    select case when l.creator_id = auth.uid() then l.opponent_id else l.creator_id end, l.created_at
    from public.live_duels l
    where (l.creator_id = auth.uid() or l.opponent_id = auth.uid()) and l.opponent_id is not null
  ), latest as (
    select opp_id, max(created_at) as last_duel_at from pairs
    where opp_id is not null and opp_id <> auth.uid() group by opp_id
  )
  select p.id, p.name, p.color, coalesce(s.mmr, 1000), s.avg_reaction_ms,
    coalesce(s.games_played, 0), coalesce(s.wins, 0),
    coalesce(s.last_seen_at > now() - interval '45 seconds', false), l.last_duel_at
  from latest l
  join public.players p on p.id = l.opp_id
  left join public.live_player_stats s on s.player_id = p.id
  order by 8 desc, l.last_duel_at desc
  limit 20;
$$;

-- 4) RLS ---------------------------------------------------------------------
alter table public.live_duels enable row level security;
alter table public.live_duel_rounds enable row level security;
alter table public.live_player_stats enable row level security;

drop policy if exists live_duels_select_participant on public.live_duels;
create policy live_duels_select_participant on public.live_duels for select to authenticated
  using (creator_id = auth.uid() or opponent_id = auth.uid());

-- Nur aufgeloeste Runden sind lesbar (auch per Realtime), damit die Abgabe des Gegners nichts verraet.
drop policy if exists live_duel_rounds_select_resolved on public.live_duel_rounds;
create policy live_duel_rounds_select_resolved on public.live_duel_rounds for select to authenticated
  using (resolved_at is not null and exists (
    select 1 from public.live_duels d
    where d.id = live_duel_rounds.duel_id and (d.creator_id = auth.uid() or d.opponent_id = auth.uid())));

drop policy if exists live_player_stats_select_shared on public.live_player_stats;
create policy live_player_stats_select_shared on public.live_player_stats for select to authenticated
  using (player_id = auth.uid()
    or exists (select 1 from public.duels d
      where (d.creator_id = auth.uid() and d.opponent_id = live_player_stats.player_id)
         or (d.opponent_id = auth.uid() and d.creator_id = live_player_stats.player_id))
    or exists (select 1 from public.live_duels l
      where (l.creator_id = auth.uid() and l.opponent_id = live_player_stats.player_id)
         or (l.opponent_id = auth.uid() and l.creator_id = live_player_stats.player_id)));

drop policy if exists players_select_live_shared on public.players;
create policy players_select_live_shared on public.players for select to authenticated
  using (exists (select 1 from public.live_duels l
    where (l.creator_id = auth.uid() and l.opponent_id = players.id)
       or (l.opponent_id = auth.uid() and l.creator_id = players.id)));

revoke all on table public.live_duels, public.live_duel_rounds, public.live_player_stats
  from public, anon, authenticated;
grant select on table public.live_duels, public.live_duel_rounds, public.live_player_stats to authenticated;

do $grants$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_live_round_winner', '_live_elo_delta', '_live_effective_status', '_live_require_player',
      '_live_ensure_stats', '_live_touch', '_live_expire_stale', '_live_player_json', '_live_finish'
    ) loop execute format('revoke all on function %s from public, anon, authenticated', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'create_live_duel', 'join_live_duel_by_code', 'challenge_live_opponent', 'respond_live_invite',
      'submit_live_round', 'forfeit_live_duel', 'claim_live_disconnect_win', 'request_live_rematch',
      'touch_live_presence', 'get_live_opponents', 'get_live_duel_state'
    ) loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end; $grants$;

-- 5) Realtime ----------------------------------------------------------------
do $realtime$ declare v_table text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['live_duels', 'live_duel_rounds'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end; $realtime$;
