-- Part 10: Bid Battle player pool = more than 3 BHL games last season, or one of the NAMHL's top 10 point-getters
-- (goals + assists, regular season of the current NAMHL season). bhl-engine keeps the NAMHL top 10 current.
alter table bhl_players add column if not exists namhl_rank int, add column if not exists namhl_line jsonb;
alter table site_state add column if not exists namhl_season int, add column if not exists namhl_at timestamptz;

create or replace function engine_namhl(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x jsonb; n int := 0;
begin
  if jsonb_typeof(p -> 'top') <> 'array' or jsonb_array_length(p -> 'top') = 0 then return 0; end if;
  update bhl_players set namhl_rank = null, namhl_line = null where namhl_rank is not null;
  for x in select value from jsonb_array_elements(p -> 'top') loop
    insert into bhl_players (name, goalie, pos, team, active) values (x ->> 'name', false, 'F', null, false) on conflict (name_key) do nothing;
    update bhl_players set namhl_rank = (x ->> 'rank')::int,
      namhl_line = jsonb_build_object('team', x ->> 'team', 'gp', (x ->> 'gp')::int, 'g', (x ->> 'g')::int, 'a', (x ->> 'a')::int, 'p', (x ->> 'p')::int)
    where name_key = lower(x ->> 'name');
    n := n + 1;
  end loop;
  update site_state set namhl_season = (p ->> 'season')::int, namhl_at = now() where id = 1;
  return n;
end $$;
revoke execute on function engine_namhl(jsonb) from public, anon, authenticated;

create or replace function minigame_eligible(pid int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from bhl_players where id = pid and (last_gp > 3 or namhl_rank is not null))
$$;

-- start_game now refuses anyone who isn't eligible (see minigame_eligible).
create or replace function start_game(p_order jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g game_state%rowtype; nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if not is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  select * into g from game_state where id = 1 for update;
  if g.status <> 'lobby' then raise exception 'Open the lobby first.'; end if;
  if (select count(*) from game_players) < 1 then raise exception 'Nobody has joined yet.'; end if;
  if jsonb_typeof(p_order) <> 'array' or jsonb_array_length(p_order) = 0 then raise exception 'No players to sell.'; end if;
  if exists (select 1 from jsonb_array_elements_text(p_order) e where not minigame_eligible(e::int)) then
    raise exception 'Only players with more than 3 BHL games or a NAMHL top-10 scorer can come up.';
  end if;
  update game_players set pos = '{}'::jsonb where true;
  update game_state set status = 'bidding', ord = p_order,
    total_rounds = least(g.total_rounds, jsonb_array_length(p_order)),
    rnd = 0, cur_bid = 0, cur_bidder = null, gap_until = nowms + 5000, ends_at = nowms + 5000 + g.round_ms,
    log = '[]', paused = false, paused_left = null
  where id = 1;
end $$;
