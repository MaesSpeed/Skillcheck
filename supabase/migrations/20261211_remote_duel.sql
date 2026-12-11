-- Paket D0: Remote-Duell (signal). Schreiben nur über RPCs.

create table if not exists public.players (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  color text null,
  created_at timestamptz not null default now(),
  constraint players_name_len check (char_length(name) between 1 and 12 and btrim(name) = name)
);

create table if not exists public.duels (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  game text not null default 'signal' check (game = 'signal'),
  rounds int not null default 5 check (rounds = 5),
  seed bigint not null,
  creator_id uuid not null references public.players (id) on delete cascade,
  opponent_id uuid references public.players (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'active', 'done', 'expired')),
  created_at timestamptz not null default now(),
  code_expires_at timestamptz,
  finished_at timestamptz,
  creator_seen boolean not null default true,
  opponent_seen boolean not null default true
);
create index if not exists duels_creator_id_idx on public.duels (creator_id);
create index if not exists duels_opponent_id_idx on public.duels (opponent_id);
create index if not exists duels_status_idx on public.duels (status);

alter table public.duels drop column if exists config;

create table if not exists public.duel_results (
  duel_id uuid not null references public.duels (id) on delete cascade,
  player_id uuid not null references public.players (id) on delete cascade,
  round_ms int[] not null,
  avg_ms int,
  played_at timestamptz not null default now(),
  primary key (duel_id, player_id)
);
alter table public.duel_results drop column if exists score;

create table if not exists public.code_attempts (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players (id) on delete cascade,
  attempted_at timestamptz not null default now()
);
create index if not exists code_attempts_player_time_idx on public.code_attempts (player_id, attempted_at desc);
alter table public.code_attempts drop column if exists success;

create or replace function public._sync_expired_duels()
returns void language sql security definer set search_path = public as $$
  update public.duels set status = 'expired', code = null
  where status = 'open' and code_expires_at is not null and code_expires_at < now();
$$;

create or replace function public._i_submitted(p_duel_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.duel_results dr
    where dr.duel_id = p_duel_id and dr.player_id = auth.uid()
  );
$$;

create or replace function public._random_seed()
returns bigint language sql volatile set search_path = public, extensions as $$
  select (
    ((get_byte(b, 0)::bigint << 56) | (get_byte(b, 1)::bigint << 48) | (get_byte(b, 2)::bigint << 40)
    | (get_byte(b, 3)::bigint << 32) | (get_byte(b, 4)::bigint << 24) | (get_byte(b, 5)::bigint << 16)
    | (get_byte(b, 6)::bigint << 8) | get_byte(b, 7)::bigint) & 9223372036854775807::bigint
  ) from (select extensions.gen_random_bytes(8) as b) s;
$$;

create or replace function public._random_duel_code()
returns text language sql volatile set search_path = public, extensions as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + (get_byte(extensions.gen_random_bytes(1), 0) & 31), 1), '')
  from generate_series(1, 4);
$$;

create or replace function public.upsert_player(p_name text, p_color text default null)
returns public.players language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_name text := btrim(p_name); v_row public.players;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 12 then raise exception 'Name muss 1–12 Zeichen haben'; end if;
  insert into public.players (id, name, color) values (v_uid, v_name, p_color)
  on conflict (id) do update set name = excluded.name, color = coalesce(excluded.color, public.players.color)
  returning * into v_row;
  return v_row;
end; $$;

create or replace function public.create_duel()
returns table (id uuid, code text, seed bigint)
language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := auth.uid(); v_code text; v_seed bigint; v_id uuid; v_try int := 0;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  v_seed := public._random_seed();
  loop
    v_try := v_try + 1;
    if v_try > 50 then exit; end if;
    v_code := public._random_duel_code();
    begin
      insert into public.duels (code, seed, creator_id, status, code_expires_at)
      values (v_code, v_seed, v_uid, 'open', now() + interval '48 hours') returning duels.id into v_id;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  if v_id is null then raise exception 'Duell konnte nicht erstellt werden'; end if;
  return query select v_id, v_code, v_seed;
end; $$;

create or replace function public.join_by_code(p_code text)
returns public.duels language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_norm text := upper(btrim(p_code)); v_fails int; v_global int; v_duel public.duels;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  select count(*)::int into v_fails from public.code_attempts
  where player_id = v_uid and attempted_at > now() - interval '1 hour';
  if v_fails >= 10 then raise exception 'Zu viele Fehlversuche, bitte später erneut versuchen'; end if;
  select count(*)::int into v_global from public.code_attempts where attempted_at > now() - interval '1 minute';
  if v_global >= 200 then raise exception 'Zu viele Fehlversuche, bitte später erneut versuchen'; end if;
  delete from public.code_attempts where attempted_at < now() - interval '1 day';
  update public.duels d set opponent_id = v_uid, status = 'active', code = null, code_expires_at = null,
    creator_seen = false, opponent_seen = true
  where d.code = v_norm and d.status = 'open' and d.opponent_id is null and d.creator_id <> v_uid
    and d.code_expires_at > now()
  returning * into v_duel;
  if found then return v_duel; end if;
  update public.duels set status = 'expired', code = null
  where code = v_norm and status = 'open' and code_expires_at <= now();
  insert into public.code_attempts (player_id) values (v_uid);
  return null;
end; $$;

create or replace function public.challenge_player(p_opponent_id uuid)
returns public.duels language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := auth.uid(); v_duel public.duels;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if p_opponent_id = v_uid then raise exception 'Ungültiger Gegner'; end if;
  if not exists (
    select 1 from public.duels d
    where (d.creator_id = v_uid and d.opponent_id = p_opponent_id)
       or (d.creator_id = p_opponent_id and d.opponent_id = v_uid)
  ) then raise exception 'Noch kein gemeinsames Duell'; end if;
  insert into public.duels (seed, creator_id, opponent_id, status)
  values (public._random_seed(), v_uid, p_opponent_id, 'active') returning * into v_duel;
  return v_duel;
end; $$;

create or replace function public.submit_result(p_duel_id uuid, p_round_ms int[])
returns public.duel_results language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_duel public.duels; v_row public.duel_results; v_ms int; v_both boolean;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  select * into v_duel from public.duels d
  where d.id = p_duel_id and d.status = 'active' and (d.creator_id = v_uid or d.opponent_id = v_uid) for update;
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

create or replace function public.mark_seen(p_duel_id uuid)
returns public.duels language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_duel public.duels;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  update public.duels d set
    creator_seen = case when d.creator_id = v_uid then true else d.creator_seen end,
    opponent_seen = case when d.opponent_id = v_uid then true else d.opponent_seen end
  where d.id = p_duel_id and (d.creator_id = v_uid or d.opponent_id = v_uid) returning * into v_duel;
  if not found then raise exception 'Duell nicht gefunden'; end if;
  return v_duel;
end; $$;

create or replace function public.last_opponents(p_limit int default 10)
returns table (id uuid, name text, color text, last_duel_at timestamptz)
language sql stable security definer set search_path = public as $$
  with ranked as (
    select distinct on (case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end) 
      case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end as opp_id,
      d.created_at as last_duel_at
    from public.duels d
    where (d.creator_id = auth.uid() or d.opponent_id = auth.uid()) and d.opponent_id is not null
    order by case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end, d.created_at desc
  )
  select p.id, p.name, p.color, r.last_duel_at from ranked r
  join public.players p on p.id = r.opp_id order by r.last_duel_at desc limit greatest(coalesce(p_limit, 10), 1);
$$;

create or replace function public.my_duels()
returns table (duel_id uuid, game text, status text, opponent_id uuid, opponent_name text, opponent_color text,
  i_played boolean, seen boolean, created_at timestamptz, finished_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin perform public._sync_expired_duels();
  return query
  select d.id, d.game, d.status,
    case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end,
    opp.name, opp.color,
    exists (select 1 from public.duel_results dr where dr.duel_id = d.id and dr.player_id = auth.uid()),
    case when d.creator_id = auth.uid() then d.creator_seen else d.opponent_seen end,
    d.created_at, d.finished_at
  from public.duels d
  left join public.players opp on opp.id = case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end
  where d.creator_id = auth.uid() or d.opponent_id = auth.uid()
  order by d.created_at desc;
end; $$;

create or replace function public.my_counts()
returns table (dran int, neu int) language plpgsql stable security definer set search_path = public as $$
begin perform public._sync_expired_duels();
  return query select
    (select count(*)::int from public.duels d where d.status = 'active'
      and (d.creator_id = auth.uid() or d.opponent_id = auth.uid())
      and not exists (select 1 from public.duel_results dr where dr.duel_id = d.id and dr.player_id = auth.uid())),
    (select count(*)::int from public.duels d where d.status = 'done'
      and ((d.creator_id = auth.uid() and not d.creator_seen) or (d.opponent_id = auth.uid() and not d.opponent_seen)));
end; $$;

alter table public.players enable row level security;
alter table public.duels enable row level security;
alter table public.duel_results enable row level security;
alter table public.code_attempts enable row level security;

drop policy if exists players_select_shared on public.players;
create policy players_select_shared on public.players for select to authenticated
  using (id = auth.uid() or exists (
    select 1 from public.duels d where (d.creator_id = auth.uid() and d.opponent_id = players.id)
      or (d.opponent_id = auth.uid() and d.creator_id = players.id)));

drop policy if exists duels_select_participant on public.duels;
create policy duels_select_participant on public.duels for select to authenticated
  using (creator_id = auth.uid() or opponent_id = auth.uid());

drop policy if exists duel_results_select on public.duel_results;
create policy duel_results_select on public.duel_results for select to authenticated
  using (player_id = auth.uid() or public._i_submitted(duel_id));

drop policy if exists code_attempts_deny_all on public.code_attempts;
create policy code_attempts_deny_all on public.code_attempts for select to authenticated using (false);

revoke all on table public.players, public.duels, public.duel_results, public.code_attempts from public, anon, authenticated;
grant select on table public.players, public.duels, public.duel_results to authenticated;

do $grants$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_sync_expired_duels','_random_seed','_random_duel_code','expire_old_duels',
      '_duel_code_alphabet','_assert_player_exists','_validate_round_ms','_avg_ms_from_rounds'
    ) loop execute format('revoke all on function %s from public, anon, authenticated', r.sig); end loop;
  revoke all on function public._i_submitted(uuid) from public, anon;
  grant execute on function public._i_submitted(uuid) to authenticated;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'upsert_player','create_duel','join_by_code','challenge_player','submit_result',
      'mark_seen','last_opponents','my_duels','my_counts'
    ) loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end; $grants$;

-- Alte Signaturen entfernen (Idempotenz bei erneutem Einspielen)
drop function if exists public.create_duel(text, int);
drop function if exists public.challenge_player(uuid, text, int);
drop function if exists public.upsert_player(text);
drop function if exists public.expire_old_duels();
drop function if exists public._assert_player_exists(uuid);
drop function if exists public._duel_code_alphabet();
drop function if exists public._validate_round_ms(int[], int);
drop function if exists public._avg_ms_from_rounds(int[]);