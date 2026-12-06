-- Player positions and the new lineup: 3 forwards, 1 defender, 1 flex (forward or defender), 1 goalie.
-- A player's position comes from Pro Blockey Focus (problockeyfocus.com/rankings) when it lists them
-- (C or W = forward, D = defender), otherwise from the BHL roster on blockey.net. Goalies are goalies.
-- Players can only start in a spot that matches their position.

alter table bhl_players add column if not exists pbf_position text;   -- last position Pro Blockey Focus listed (kept if they drop off)
alter table bhl_players add column if not exists fpos text not null default 'F' check (fpos in ('F','D','G'));

create or replace function set_fpos() returns trigger
language plpgsql set search_path = public as $$
begin
  new.fpos := case
    when new.goalie then 'G'
    when upper(coalesce(new.pbf_position, '')) in ('D', 'LD', 'RD', 'DEF', 'DEFENSE', 'DEFENDER') then 'D'
    when upper(coalesce(new.pbf_position, '')) in ('C', 'W', 'LW', 'RW', 'F', 'FWD', 'FORWARD', 'CENTER', 'WINGER') then 'F'
    when new.pos = 'D' then 'D'
    else 'F' end;
  return new;
end $$;
drop trigger if exists bhl_players_fpos on bhl_players;
create trigger bhl_players_fpos before insert or update on bhl_players for each row execute function set_fpos();
update bhl_players set pbf_position = coalesce(pbf_pos, pbf_position) where true;

-- Pro Blockey Focus sync: grades for graded players, and positions for everyone it lists.
create or replace function engine_pbf(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x jsonb; n int := 0;
begin
  if jsonb_typeof(p -> 'players') <> 'array' or jsonb_array_length(p -> 'players') < 20 then return 0; end if;
  update bhl_players set pbf_grade = null, pbf_off = null, pbf_def = null, pbf_poss = null, pbf_pos = null, pbf_rank = null where true;
  for x in select value from jsonb_array_elements(coalesce(p -> 'positions', '[]'::jsonb)) loop
    continue when coalesce(x ->> 'pos', '') = '';
    update bhl_players set pbf_position = x ->> 'pos'
    where (name_key = lower(x ->> 'name') or (uuid is not null and replace(uuid, '-', '') = replace(coalesce(x ->> 'uuid', ''), '-', '')))
      and pbf_position is distinct from x ->> 'pos';
  end loop;
  for x in select value from jsonb_array_elements(p -> 'players') loop
    update bhl_players set pbf_grade = (x ->> 'grade')::numeric, pbf_off = (x ->> 'off')::numeric, pbf_def = (x ->> 'def')::numeric,
      pbf_poss = (x ->> 'poss')::numeric, pbf_pos = x ->> 'pos', pbf_rank = (x ->> 'rank')::int,
      pbf_position = coalesce(nullif(x ->> 'pos', ''), pbf_position)
    where name_key = lower(x ->> 'name') or (uuid is not null and replace(uuid, '-', '') = replace(coalesce(x ->> 'uuid', ''), '-', ''));
    if found then n := n + 1; end if;
  end loop;
  update site_state set pbf_at = now(), pbf_season = (p ->> 'season')::int, pbf_count = (select count(*) from bhl_players where pbf_grade is not null) where id = 1;
  return n;
end $$;
revoke execute on function engine_pbf(jsonb) from public, anon, authenticated;

-- ---------- lineups ----------
-- At most 6 starters: 1 goalie, at most 4 forwards and 2 defenders, at most 5 skaters
-- (3 forward spots + 1 defender spot + 1 flex for either).
create or replace function lineup_ok(ids int[]) returns boolean
language sql stable set search_path = public as $$
  select count(*) <= 6 and count(*) filter (where fpos = 'G') <= 1 and count(*) filter (where fpos = 'F') <= 4
     and count(*) filter (where fpos = 'D') <= 2 and count(*) filter (where fpos <> 'G') <= 5
  from bhl_players where id = any(ids)
$$;

-- Fills open lineup spots with the best players on the roster (season points so far, then last season's
-- points per game): the goalie, then 3 forwards, the defender, then the flex.
create or replace function auto_lineup(p_team int, p_keep int[]) returns int[]
language plpgsql stable set search_path = public as $$
declare res int[]; r record; f int; d int; g int; step int;
begin
  select coalesce(array_agg(x), '{}') into res from (select distinct x from unnest(coalesce(p_keep, '{}')) x
    where exists (select 1 from rosters where team_id = p_team and player_id = x)) q;
  if not lineup_ok(res) then res := '{}'; end if;
  for step in 1..4 loop
    for r in select p.id, p.fpos from rosters ro join bhl_players p on p.id = ro.player_id
        join leagues lg on lg.id = ro.league_id where ro.team_id = p_team and not (p.id = any(res))
        order by p.active desc,
          (select coalesce(sum(pts), 0) from bhl_lines b where b.player_id = p.id and b.season_num = lg.season_num) desc,
          case when p.last_gp > 0 then p.last_pts / p.last_gp else 0 end desc, p.id loop
      select count(*) filter (where fpos = 'F'), count(*) filter (where fpos = 'D'), count(*) filter (where fpos = 'G')
        into f, d, g from bhl_players where id = any(res);
      exit when f + d + g >= 6;
      if (step = 1 and r.fpos = 'G' and g = 0)
         or (step = 2 and r.fpos = 'F' and f < 3)
         or (step = 3 and r.fpos = 'D' and d < 1)
         or (step = 4 and r.fpos <> 'G' and lineup_ok(res || r.id)) then
        res := res || r.id;
      end if;
    end loop;
  end loop;
  return res;
end $$;

create or replace function set_lineup(p_team int, p_starters int[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_team); v int[];
begin
  perform snapshot_weeks(T.league_id);   -- a week that has started keeps the lineup it started with
  select coalesce(array_agg(distinct x), '{}') into v from unnest(coalesce(p_starters, '{}')) x
    where exists (select 1 from rosters where team_id = T.id and player_id = x);
  if not lineup_ok(v) then raise exception 'That doesn''t fit the lineup: 3 forwards, 1 defender, 1 flex (forward or defender) and 1 goalie. Players can only start at their own position.'; end if;
  update teams set lineup = v where id = T.id;
  return jsonb_build_object('next_week', next_lineup_week(T.league_id));
end $$;

-- Lineups people already saved under the old rules (2 flex that could be goalies) are fixed up.
update teams set lineup = auto_lineup(id, lineup) where not lineup_ok(lineup);

-- ---------- drafting with positions in mind ----------
-- How many more players a roster needs to fill every starting spot (1 G, 3 F, 1 D, 1 flex skater).
create or replace function spots_needed(f int, d int, g int) returns int
language sql immutable as $$
  select (case when g < 1 then 1 else 0 end) + greatest(greatest(0, 3 - f) + greatest(0, 1 - d), 5 - f - d, 0)
$$;

-- Would this player still let the team fill its lineup with the roster spots left? Also no more than 2 goalies.
create or replace function fits_roster(p_league uuid, p_team int, p_player int) returns boolean
language plpgsql stable set search_path = public as $$
declare L leagues; f int; d int; g int; x text;
begin
  select * into L from leagues where id = p_league;
  select fpos into x from bhl_players where id = p_player;
  select count(*) filter (where p.fpos = 'F'), count(*) filter (where p.fpos = 'D'), count(*) filter (where p.fpos = 'G')
    into f, d, g from rosters r join bhl_players p on p.id = r.player_id where r.team_id = p_team;
  if f + d + g >= L.roster_size then return false; end if;
  if x = 'G' and g >= 2 then return false; end if;
  if x = 'F' then f := f + 1; elsif x = 'D' then d := d + 1; else g := g + 1; end if;
  return spots_needed(f, d, g) <= L.roster_size - (f + d + g)
      or spots_needed(f, d, g) < spots_needed(f - (x = 'F')::int, d - (x = 'D')::int, g - (x = 'G')::int);
end $$;

-- Best player still available who fits the team's open lineup spots.
create or replace function best_available(p_league uuid, p_team int) returns int
language plpgsql stable set search_path = public as $$
declare pid int;
begin
  select p.id into pid from bhl_players p
  where p.active and not exists (select 1 from rosters r where r.league_id = p_league and r.player_id = p.id)
    and fits_roster(p_league, p_team, p.id)
  order by p.last_pts desc, p.last_gp desc, p.id limit 1;
  if pid is null then
    select p.id into pid from bhl_players p
    where p.active and not exists (select 1 from rosters r where r.league_id = p_league and r.player_id = p.id)
    order by p.last_pts desc, p.id limit 1;
  end if;
  return pid;
end $$;

-- NPC price: as before, but nothing for a player who doesn't fit the roster, and more for one it needs.
create or replace function npc_value(p_league uuid, p_team int, p_player int) returns int
language plpgsql stable set search_path = public as $$
declare L leagues; nt int; pts numeric; tot numeric; f int; d int; g int; x text; v numeric; left_ int;
begin
  select * into L from leagues where id = p_league;
  if not fits_roster(p_league, p_team, p_player) then return 0; end if;
  select count(*) into nt from teams where league_id = p_league;
  select p.last_pts, p.fpos into pts, x from bhl_players p where p.id = p_player;
  select count(*) filter (where p.fpos = 'F'), count(*) filter (where p.fpos = 'D'), count(*) filter (where p.fpos = 'G')
    into f, d, g from rosters r join bhl_players p on p.id = r.player_id where r.team_id = p_team;
  left_ := L.roster_size - (f + d + g);
  select sum(greatest(y.last_pts, 0)) into tot from (select last_pts from bhl_players where active order by last_pts desc limit nt * L.roster_size) y;
  v := case when coalesce(tot, 0) > 0 then nt * L.budget * greatest(coalesce(pts, 0), 0) / tot else 1 end;
  v := v * (0.85 + 0.3 * ((abs(hashtext(p_team::text || ':' || p_player)) % 1000) / 1000.0));
  if (x = 'G' and g = 0 or x = 'D' and d = 0) and left_ <= spots_needed(f, d, g) + 1 then v := v * 1.5 + 2; end if;
  return greatest(1, round(v))::int;
end $$;

revoke all on function fits_roster(uuid, int, int), spots_needed(int, int, int) from public, anon, authenticated;
