-- Multi-league rebuild, part 5: the bhl-engine function writes BHL data through engine_sync(),
-- then the season runs (lineups lock, points, standings, playoffs). Only the service role can call it.

alter table site_state add column if not exists last_pool_at timestamptz;
alter table site_state add column if not exists last_stats_at timestamptz;

create or replace function engine_sync(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s site_state; x jsonb; n_pl int := 0; n_ln int := 0; n_wk int := 0; leagues_run int;
begin
  select * into s from site_state where id = 1 for update;

  -- player pool: every rostered player in the pool season
  if jsonb_typeof(p -> 'players') = 'array' and jsonb_array_length(p -> 'players') >= 20 then
    update bhl_players set active = false where active and lower(name) not in (select lower(e ->> 'name') from jsonb_array_elements(p -> 'players') e);
    for x in select value from jsonb_array_elements(p -> 'players') loop
      insert into bhl_players (name, uuid, goalie, pos, team, active, updated_at)
      values (x ->> 'name', x ->> 'uuid', coalesce((x ->> 'g')::boolean, false), coalesce(x ->> 'pos', 'F'), x ->> 'team', true, now())
      on conflict (name_key) do update set name = excluded.name, uuid = coalesce(excluded.uuid, bhl_players.uuid), goalie = excluded.goalie,
        pos = excluded.pos, team = excluded.team, active = true, updated_at = now();
      n_pl := n_pl + 1;
    end loop;
    update site_state set last_pool_at = now() where id = 1;
  end if;

  -- last season's totals (used for rankings and auto-picks)
  if jsonb_typeof(p -> 'last') = 'array' then
    update bhl_players set last_gp = 0, last_pts = 0, last_line = '{}' where true;
    for x in select value from jsonb_array_elements(p -> 'last') loop
      insert into bhl_players (name, goalie, pos, active) values (x ->> 'name', coalesce((x ->> 'g')::boolean, false),
        case when (x ->> 'g')::boolean then 'G' else 'F' end, false) on conflict (name_key) do nothing;
      update bhl_players set last_gp = coalesce((x ->> 'gp')::int, 0), last_pts = coalesce((x ->> 'pts')::numeric, 0),
        last_line = coalesce(x -> 'line', '{}') where name_key = lower(x ->> 'name');
    end loop;
    update site_state set last_stats_at = now() where id = 1;
  end if;

  -- the fantasy season's weeks
  if jsonb_typeof(p -> 'weeks') = 'array' and jsonb_array_length(p -> 'weeks') > 0 then
    delete from bhl_weeks where season_num = s.season_num and week not in (select (e ->> 'week')::int from jsonb_array_elements(p -> 'weeks') e);
    for x in select value from jsonb_array_elements(p -> 'weeks') loop
      insert into bhl_weeks (season_num, week, bhl_week, starts_on, ends_on)
      values (s.season_num, (x ->> 'week')::int, (x ->> 'bhl_week')::int, (x ->> 'starts_on')::date, (x ->> 'ends_on')::date)
      on conflict (season_num, week) do update set bhl_week = excluded.bhl_week, starts_on = excluded.starts_on, ends_on = excluded.ends_on;
      n_wk := n_wk + 1;
    end loop;
  end if;

  -- box-score lines for the fantasy season
  if jsonb_typeof(p -> 'lines') = 'array' then
    for x in select value from jsonb_array_elements(p -> 'lines') loop
      insert into bhl_players (name, goalie, pos, team, active) values (x ->> 'name', coalesce((x ->> 'g')::boolean, false),
        case when (x ->> 'g')::boolean then 'G' else 'F' end, x ->> 'team', false) on conflict (name_key) do nothing;
      insert into bhl_lines (season_num, game_id, week, player_id, team, opp, game_date, pts, line)
      select s.season_num, x ->> 'game', (x ->> 'week')::int, id, x ->> 'team', x ->> 'opp', (x ->> 'date')::date,
        coalesce((x ->> 'pts')::numeric, 0), coalesce(x -> 'line', '{}')
      from bhl_players where name_key = lower(x ->> 'name')
      on conflict (game_id, player_id) do update set week = excluded.week, team = excluded.team, opp = excluded.opp,
        game_date = excluded.game_date, pts = excluded.pts, line = excluded.line;
      n_ln := n_ln + 1;
    end loop;
  end if;

  if p ? 'state' then
    update site_state set
      season_id = coalesce(p -> 'state' ->> 'season_id', season_id),
      pool_season_num = coalesce((p -> 'state' ->> 'pool_season_num')::int, pool_season_num),
      phase = coalesce(p -> 'state' ->> 'phase', phase),
      cur_week = coalesce((p -> 'state' ->> 'cur_week')::int, cur_week),
      total_weeks = coalesce((p -> 'state' ->> 'total_weeks')::int, total_weeks),
      stats_at = case when (p -> 'state' ->> 'stats')::boolean then now() else stats_at end,
      note = p -> 'state' ->> 'note',
      synced_at = now()
    where id = 1;
  end if;

  leagues_run := run_leagues();
  perform draft_tick_all();

  -- once the season is over and every league has finished, start preparing the next one
  select * into s from site_state where id = 1;
  if s.phase = 'done' and (p -> 'state' ->> 'season_finished')::boolean
     and not exists (select 1 from leagues where season_num = s.season_num and status <> 'done') then
    update site_state set season_num = season_num + 1, season_id = null, phase = 'offseason', cur_week = 0, total_weeks = 0 where id = 1;
  end if;

  return jsonb_build_object('players', n_pl, 'weeks', n_wk, 'lines', n_ln, 'leagues', leagues_run);
end $$;

revoke execute on function engine_sync(jsonb) from public, anon, authenticated;
