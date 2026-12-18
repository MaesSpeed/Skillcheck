-- 001_spielwahl.sql  ·  Skillcheck Online-Duell: Spiel- und Stufenwahl (Paket S0)
-- Projekt zozaawdrywyyntybrcng · Migration-Name: spielwahl_game_stufe
-- Rueckwaertskompatibel: die aktuelle Live-App ruft create_duel() / challenge_player(uuid)
-- ohne die neuen Parameter auf und funktioniert unveraendert (Defaults 'signal' / 'mittel').
-- Keine Daten werden geloescht, RLS und Policies bleiben unangetastet.
-- Hinweis: submit_result bleibt bewusst unveraendert (nur Signal-Wertebereich 100-5000 ms,
-- rounds Werte). Rechenspiele brauchen spaeter eine eigene Migration (Paket S2).

-- 1) Checks lockern ---------------------------------------------------------
alter table public.duels drop constraint if exists duels_game_check;
alter table public.duels add constraint duels_game_check
  check (game in ('signal','signalwahl','grundrechnen','rechenketten','trinkgeld','simon'));

alter table public.duels drop constraint if exists duels_rounds_check;
alter table public.duels add constraint duels_rounds_check
  check (rounds between 1 and 30);

-- 2) Neue Spalte stufe (bestehende Duelle bekommen 'mittel') -----------------
alter table public.duels add column if not exists stufe text not null default 'mittel';
alter table public.duels drop constraint if exists duels_stufe_check;
alter table public.duels add constraint duels_stufe_check
  check (stufe in ('leicht','mittel','schwer'));

-- 3) create_duel(p_game, p_stufe): alte Signatur ersetzen (kein Overload) ----
drop function if exists public.create_duel();

create function public.create_duel(p_game text default 'signal', p_stufe text default 'mittel')
returns table(id uuid, code text, seed bigint)
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_uid uuid := auth.uid();
  v_game text := coalesce(p_game, 'signal');
  v_stufe text := coalesce(p_stufe, 'mittel');
  v_code text; v_seed bigint; v_id uuid; v_try int := 0;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if v_game not in ('signal','signalwahl','grundrechnen','rechenketten','trinkgeld','simon') then
    raise exception 'Ungültiges Spiel';
  end if;
  if v_stufe not in ('leicht','mittel','schwer') then raise exception 'Ungültige Stufe'; end if;
  v_seed := public._random_seed();
  loop
    v_try := v_try + 1;
    if v_try > 50 then exit; end if;
    v_code := public._random_duel_code();
    begin
      insert into public.duels (code, seed, creator_id, status, code_expires_at, game, stufe)
      values (v_code, v_seed, v_uid, 'open', now() + interval '48 hours', v_game, v_stufe)
      returning duels.id into v_id;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  if v_id is null then raise exception 'Duell konnte nicht erstellt werden'; end if;
  return query select v_id, v_code, v_seed;
end; $function$;

revoke all on function public.create_duel(text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_duel(text, text) to authenticated;

-- 4) challenge_player(p_opponent_id, p_game, p_stufe) -----------------------
drop function if exists public.challenge_player(uuid);

create function public.challenge_player(p_opponent_id uuid, p_game text default 'signal', p_stufe text default 'mittel')
returns duels
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_uid uuid := auth.uid();
  v_game text := coalesce(p_game, 'signal');
  v_stufe text := coalesce(p_stufe, 'mittel');
  v_duel public.duels;
begin
  if v_uid is null then raise exception 'Nicht angemeldet'; end if;
  if p_opponent_id = v_uid then raise exception 'Ungültiger Gegner'; end if;
  if v_game not in ('signal','signalwahl','grundrechnen','rechenketten','trinkgeld','simon') then
    raise exception 'Ungültiges Spiel';
  end if;
  if v_stufe not in ('leicht','mittel','schwer') then raise exception 'Ungültige Stufe'; end if;
  if not exists (
    select 1 from public.duels d
    where (d.creator_id = v_uid and d.opponent_id = p_opponent_id)
       or (d.creator_id = p_opponent_id and d.opponent_id = v_uid)
  ) then raise exception 'Noch kein gemeinsames Duell'; end if;
  insert into public.duels (seed, creator_id, opponent_id, status, game, stufe)
  values (public._random_seed(), v_uid, p_opponent_id, 'active', v_game, v_stufe) returning * into v_duel;
  return v_duel;
end; $function$;

revoke all on function public.challenge_player(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.challenge_player(uuid, text, text) to authenticated;

-- 5) my_duels() liefert zusaetzlich stufe (neue Spalte am Ende) --------------
drop function if exists public.my_duels();

create function public.my_duels()
returns table(duel_id uuid, game text, status text, opponent_id uuid, opponent_name text, opponent_color text,
              i_played boolean, seen boolean, created_at timestamptz, finished_at timestamptz, stufe text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select d.id, d.game,
    case when d.status = 'open' and d.code_expires_at < now() then 'expired' else d.status end,
    case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end,
    opp.name, opp.color,
    exists (select 1 from public.duel_results dr where dr.duel_id = d.id and dr.player_id = auth.uid()),
    case when d.creator_id = auth.uid() then d.creator_seen else d.opponent_seen end,
    d.created_at, d.finished_at, d.stufe
  from public.duels d
  left join public.players opp on opp.id = case when d.creator_id = auth.uid() then d.opponent_id else d.creator_id end
  where d.creator_id = auth.uid() or d.opponent_id = auth.uid()
  order by d.created_at desc;
$function$;

revoke all on function public.my_duels() from public, anon, authenticated, service_role;
grant execute on function public.my_duels() to authenticated;
