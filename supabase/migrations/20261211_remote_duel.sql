-- Paket D0: Remote-Duell (Spiel "signal", Quizduell-Prinzip)
-- Schreibzugriff nur über security-definer-RPCs.

-- ---------------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------------

create table if not exists public.players (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  color text null,
  created_at timestamptz not null default now(),
  constraint players_name_len check (
    char_length(btrim(name)) between 1 and 12
    and btrim(name) = name
  )
);

create table if not exists public.duels (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  game text not null default 'signal',
  rounds int not null default 5,
  config jsonb not null default '{}'::jsonb,
  seed bigint not null,
  creator_id uuid not null references public.players (id) on delete cascade,
  opponent_id uuid references public.players (id) on delete set null,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  code_expires_at timestamptz,
  finished_at timestamptz,
  creator_seen boolean not null default true,
  opponent_seen boolean not null default true,
  constraint duels_status_check check (
    status in ('open', 'active', 'done', 'expired')
  ),
  constraint duels_rounds_positive check (rounds > 0)
);

create index if not exists duels_creator_id_idx on public.duels (creator_id);
create index if not exists duels_opponent_id_idx on public.duels (opponent_id);
create index if not exists duels_status_idx on public.duels (status);

create table if not exists public.duel_results (
  duel_id uuid not null references public.duels (id) on delete cascade,
  player_id uuid not null references public.players (id) on delete cascade,
  round_ms int[] not null,
  avg_ms int,
  score jsonb,
  played_at timestamptz not null default now(),
  primary key (duel_id, player_id)
);

create table if not exists public.code_attempts (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  attempted_at timestamptz not null default now(),
  success boolean not null default false
);

create index if not exists code_attempts_player_time_idx
  on public.code_attempts (player_id, attempted_at desc);

-- ---------------------------------------------------------------------------
-- Hilfsfunktionen (nicht als RPC freigegeben)
-- ---------------------------------------------------------------------------

create or replace function public.expire_old_duels()
returns void
language sql
security definer
set search_path = public
as $$
  update public.duels
  set status = 'expired',
      code = null
  where status = 'open'
    and code_expires_at is not null
    and code_expires_at < now();
$$;

create or replace function public._duel_code_alphabet()
returns text
language sql
immutable
as $$
  select 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
$$;

create or replace function public._random_duel_code()
returns text
language sql
volatile
as $$
  select string_agg(
    substr(public._duel_code_alphabet(), 1 + floor(random() * 32)::int, 1),
    ''
  )
  from generate_series(1, 4);
$$;

create or replace function public._assert_player_exists(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.players p where p.id = p_id) then
    raise exception 'Spielerprofil fehlt';
  end if;
end;
$$;

create or replace function public._validate_round_ms(p_round_ms int[], p_rounds int)
returns void
language plpgsql
immutable
as $$
declare
  v_ms int;
begin
  if p_round_ms is null or array_length(p_round_ms, 1) is distinct from p_rounds then
    raise exception 'round_ms muss genau % Werte haben', p_rounds;
  end if;
  foreach v_ms in array p_round_ms loop
    if v_ms = -1 then
      continue;
    end if;
    if v_ms < 100 or v_ms > 5000 then
      raise exception 'Ungültige Rundenzeit';
    end if;
  end loop;
end;
$$;

create or replace function public._avg_ms_from_rounds(p_round_ms int[])
returns int
language sql
immutable
as $$
  select round(avg(v))::int
  from unnest(p_round_ms) as t(v)
  where v <> -1;
$$;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

create or replace function public.upsert_player(name text)
returns public.players
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(name);
  v_row public.players;
begin
  if v_uid is null then
    raise exception 'Nicht angemeldet';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 12 then
    raise exception 'Name muss 1–12 Zeichen haben';
  end if;

  insert into public.players (id, name)
  values (v_uid, v_name)
  on conflict (id) do update
  set name = excluded.name
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.create_duel(
  game text default 'signal',
  rounds int default 5
)
returns table (id uuid, code text, seed bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_seed bigint;
  v_id uuid;
  v_try int := 0;
begin
  if v_uid is null then
    raise exception 'Nicht angemeldet';
  end if;
  perform public._assert_player_exists(v_uid);
  perform public.expire_old_duels();

  if rounds < 1 then
    raise exception 'Ungültige Rundenanzahl';
  end if;

  v_seed := (random() * 9223372036854775807)::bigint;

  loop
    v_try := v_try + 1;
    if v_try > 50 then
      exit;
    end if;
    v_code := public._random_duel_code();
    begin
      insert into public.duels (
        code,
        game,
        rounds,
        seed,
        creator_id,
        status,
        code_expires_at,
        creator_seen,
        opponent_seen
      )
      values (
        v_code,
        coalesce(nullif(trim(game), ''), 'signal'),
        rounds,
        v_seed,
        v_uid,
        'open',
        now() + interval '48 hours',
        true,
        true
      )
      returning duels.id into v_id;
      exit;
    exception
      when unique_violation then
        null;
    end;
  end loop;

  if v_id is null then
    raise exception 'Duell konnte nicht erstellt werden';
  end if;

  return query
  select v_id, v_code, v_seed;
end;
$$;

create or replace function public.join_by_code(p_code text)
returns public.duels
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_norm text := upper(btrim(p_code));
  v_fails int;
  v_duel public.duels;
begin
  if v_uid is null then
    raise exception 'Nicht angemeldet';
  end if;
  perform public._assert_player_exists(v_uid);
  perform public.expire_old_duels();

  select count(*)::int into v_fails
  from public.code_attempts ca
  where ca.player_id = v_uid
    and ca.success = false
    and ca.attempted_at > now() - interval '1 hour';

  if v_fails >= 10 then
    raise exception 'Zu viele Fehlversuche, bitte später erneut versuchen';
  end if;

  update public.duels d
  set opponent_id = v_uid,
      status = 'active',
      code = null,
      code_expires_at = null,
      creator_seen = false,
      opponent_seen = true
  where d.code = v_norm
    and d.status = 'open'
    and d.opponent_id is null
    and d.creator_id <> v_uid
    and d.code_expires_at > now()
  returning * into v_duel;

  if not found then
    insert into public.code_attempts (player_id, success)
    values (v_uid, false);
    raise exception 'Code unbekannt oder vergeben';
  end if;

  insert into public.code_attempts (player_id, success)
  values (v_uid, true);

  return v_duel;
end;
$$;

create or replace function public.challenge_player(
  opponent_id uuid,
  game text default 'signal',
  rounds int default 5
)
returns public.duels
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_duel public.duels;
begin
  if v_uid is null then
    raise exception 'Nicht angemeldet';
  end if;
  if opponent_id = v_uid then
    raise exception 'Ungültiger Gegner';
  end if;
  perform public._assert_player_exists(v_uid);
  perform public._assert_player_exists(opponent_id);

  if not exists (
    select 1
    from public.duels d
    where (d.creator_id = v_uid and d.opponent_id = opponent_id)
       or (d.creator_id = opponent_id and d.opponent_id = v_uid)
  ) then
    raise exception 'Noch kein gemeinsames Duell';
  end if;

  if rounds < 1 then
    raise exception 'Ungültige Rundenanzahl';
  end if;

  insert into public.duels (
    game,
    rounds,
    seed,
    creator_id,
    opponent_id,
    status,
    creator_seen,
    opponent_seen
  )
  values (
    coalesce(nullif(trim(game), ''), 'signal'),
    rounds,
    (random() * 9223372036854775807)::bigint,
    v_uid,
    opponent_id,
    'active',
    true,
    true
  )
  returning * into v_duel;

  return v_duel;
end;
$$;

create or replace function public.submit_result(
  p_duel_id uuid,
  round_ms int[]
)
returns public.duel_results
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_duel public.duels;
  v_row public.duel_results;
  v_both boolean;
begin
  if v_uid is null then
    raise exception 'Nicht angemeldet';
  end if;

  select * into v_duel
  from public.duels d
  where d.id = p_duel_id
    and d.status in ('active', 'done')
    and (d.creator_id = v_uid or d.opponent_id = v_uid)
  for update;

  if v_duel.id is null then
    raise exception 'Duell nicht gefunden';
  end if;

  if exists (
    select 1 from public.duel_results dr
    where dr.duel_id = p_duel_id and dr.player_id = v_uid
  ) then
    raise exception 'Ergebnis bereits eingereicht';
  end if;

  perform public._validate_round_ms(round_ms, v_duel.rounds);

  insert into public.duel_results (duel_id, player_id, round_ms, avg_ms)
  values (
    p_duel_id,
    v_uid,
    round_ms,
    public._avg_ms_from_rounds(round_ms)
  )
  returning * into v_row;

  update public.duels d
  set creator_seen = case
        when v_uid = d.creator_id then d.creator_seen
        else false
      end,
      opponent_seen = case
        when v_uid = d.opponent_id then d.opponent_seen
        else false
      end
  where d.id = p_duel_id;

  select count(*) = 2 into v_both
  from public.duel_results dr
  where dr.duel_id = p_duel_id;

  if v_both then
    update public.duels d
    set status = 'done',
        finished_at = coalesce(d.finished_at, now()),
        creator_seen = false,
        opponent_seen = false
    where d.id = p_duel_id;
  end if;

  return v_row;
end;
$$;

create or replace function public.mark_seen(p_duel_id uuid)
returns public.duels
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_duel public.duels;
begin
  if v_uid is null then
    raise exception 'Nicht angemeldet';
  end if;

  update public.duels d
  set creator_seen = case when d.creator_id = v_uid then true else d.creator_seen end,
      opponent_seen = case when d.opponent_id = v_uid then true else d.opponent_seen end
  where d.id = p_duel_id
    and (d.creator_id = v_uid or d.opponent_id = v_uid)
  returning * into v_duel;

  if v_duel.id is null then
    raise exception 'Duell nicht gefunden';
  end if;

  return v_duel;
end;
$$;

create or replace function public.last_opponents(p_limit int default 10)
returns table (
  id uuid,
  name text,
  color text,
  last_duel_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
  with mine as (
    select
      d.id,
      d.created_at,
      case
        when d.creator_id = auth.uid() then d.opponent_id
        else d.creator_id
      end as opp_id
    from public.duels d
    where (d.creator_id = auth.uid() or d.opponent_id = auth.uid())
      and d.opponent_id is not null
  ),
  ranked as (
    select distinct on (m.opp_id)
      m.opp_id,
      m.created_at as last_duel_at
    from mine m
    where m.opp_id is not null
    order by m.opp_id, m.created_at desc
  )
  select p.id, p.name, p.color, r.last_duel_at
  from ranked r
  join public.players p on p.id = r.opp_id
  order by r.last_duel_at desc
  limit greatest(coalesce(p_limit, 10), 1);
$$;

create or replace function public.my_duels()
returns table (
  duel_id uuid,
  game text,
  status text,
  opponent_id uuid,
  opponent_name text,
  opponent_color text,
  i_played boolean,
  seen boolean,
  created_at timestamptz,
  finished_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
  select
    d.id,
    d.game,
    d.status,
    case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end,
    opp.name,
    opp.color,
    exists (
      select 1 from public.duel_results dr
      where dr.duel_id = d.id and dr.player_id = auth.uid()
    ),
    case
      when d.creator_id = auth.uid() then d.creator_seen
      else d.opponent_seen
    end,
    d.created_at,
    d.finished_at
  from public.duels d
  left join public.players opp on opp.id = case
    when d.creator_id = auth.uid() then d.opponent_id
    else d.creator_id
  end
  where d.creator_id = auth.uid() or d.opponent_id = auth.uid()
  order by d.created_at desc;
$$;

create or replace function public.my_counts()
returns table (dran int, neu int)
language sql
security definer
set search_path = public
stable
as $$
  select
    (
      select count(*)::int
      from public.duels d
      where d.status = 'active'
        and (d.creator_id = auth.uid() or d.opponent_id = auth.uid())
        and not exists (
          select 1 from public.duel_results dr
          where dr.duel_id = d.id and dr.player_id = auth.uid()
        )
    ),
    (
      select count(*)::int
      from public.duels d
      where d.status = 'done'
        and (
          (d.creator_id = auth.uid() and d.creator_seen = false)
          or (d.opponent_id = auth.uid() and d.opponent_seen = false)
        )
    );
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.players enable row level security;
alter table public.duels enable row level security;
alter table public.duel_results enable row level security;
alter table public.code_attempts enable row level security;

drop policy if exists players_select_shared on public.players;
create policy players_select_shared on public.players
  for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1 from public.duels d
      where (d.creator_id = auth.uid() and d.opponent_id = players.id)
         or (d.opponent_id = auth.uid() and d.creator_id = players.id)
    )
  );

drop policy if exists duels_select_participant on public.duels;
create policy duels_select_participant on public.duels
  for select to authenticated
  using (creator_id = auth.uid() or opponent_id = auth.uid());

drop policy if exists duel_results_select on public.duel_results;
create policy duel_results_select on public.duel_results
  for select to authenticated
  using (
    player_id = auth.uid()
    or (
      exists (
        select 1 from public.duel_results dr_me
        where dr_me.duel_id = duel_results.duel_id
          and dr_me.player_id = auth.uid()
      )
      and exists (
        select 1 from public.duels d
        where d.id = duel_results.duel_id
          and (d.creator_id = auth.uid() or d.opponent_id = auth.uid())
      )
    )
  );

drop policy if exists code_attempts_deny_all on public.code_attempts;
create policy code_attempts_deny_all on public.code_attempts
  for select to authenticated
  using (false);

-- ---------------------------------------------------------------------------
-- Grants: nur Lesen + RPC
-- ---------------------------------------------------------------------------

revoke all on table public.players from public, anon, authenticated;
revoke all on table public.duels from public, anon, authenticated;
revoke all on table public.duel_results from public, anon, authenticated;
revoke all on table public.code_attempts from public, anon, authenticated;

grant select on table public.players to authenticated;
grant select on table public.duels to authenticated;
grant select on table public.duel_results to authenticated;

revoke all on function public.upsert_player(text) from public;
revoke all on function public.create_duel(text, int) from public;
revoke all on function public.join_by_code(text) from public;
revoke all on function public.challenge_player(uuid, text, int) from public;
revoke all on function public.submit_result(uuid, int[]) from public;
revoke all on function public.mark_seen(uuid) from public;
revoke all on function public.last_opponents(int) from public;
revoke all on function public.my_duels() from public;
revoke all on function public.my_counts() from public;

grant execute on function public.upsert_player(text) to authenticated;
grant execute on function public.create_duel(text, int) to authenticated;
grant execute on function public.join_by_code(text) to authenticated;
grant execute on function public.challenge_player(uuid, text, int) to authenticated;
grant execute on function public.submit_result(uuid, int[]) to authenticated;
grant execute on function public.mark_seen(uuid) to authenticated;
grant execute on function public.last_opponents(int) to authenticated;
grant execute on function public.my_duels() to authenticated;
grant execute on function public.my_counts() to authenticated;