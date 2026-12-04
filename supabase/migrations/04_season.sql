-- Multi-league rebuild, part 4: running the season by itself.
-- Fantasy weeks follow BHL regular-season weeks (bhl_weeks, filled by the bhl-engine function).
-- When a week starts, each team's lineup is locked in (empty spots auto-filled with its best players).
-- Points come from BHL box scores (bhl_lines). The last 2 weeks are playoffs (top 4), or just a final with 2-3 teams.

create or replace function today_et() returns date
language sql stable as $$ select (now() at time zone 'America/New_York')::date $$;

create or replace function next_lineup_week(p_league uuid) returns int
language sql stable security definer set search_path = public as $$
  select min(w.week) from bhl_weeks w join leagues l on l.season_num = w.season_num
  where l.id = p_league and w.starts_on > today_et()
$$;

-- Lock lineups for every week that has started since the draft.
create or replace function snapshot_weeks(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare L leagues; w record; t record; v int[];
begin
  select * into L from leagues where id = p_league;
  if L.id is null or L.status <> 'season' then return; end if;
  for w in select * from bhl_weeks where season_num = L.season_num and starts_on <= today_et()
      and starts_on > (L.season_started_at at time zone 'America/New_York')::date order by week loop
    continue when exists (select 1 from week_lineups where league_id = L.id and week = w.week);
    for t in select id, lineup from teams where league_id = L.id loop
      v := auto_lineup(t.id, t.lineup);
      update teams set lineup = v where id = t.id;
      insert into week_lineups (league_id, week, team_id, starters) values (L.id, w.week, t.id, v) on conflict do nothing;
    end loop;
    if L.start_week is null then update leagues set start_week = w.week where id = L.id; L.start_week := w.week; end if;
  end loop;
end $$;

-- Round-robin pairs (team positions, 0-based) for round r.
create or replace function rr_pairs(n int, r int) returns table (a int, b int)
language plpgsql immutable as $$
declare t int[]; m int; k int; arr int[]; i int;
begin
  t := array(select generate_series(0, n - 1));
  if n % 2 = 1 then t := t || -1; end if;
  m := array_length(t, 1);
  if m < 2 then return; end if;
  k := r % (m - 1);
  arr := array[t[1]];
  for i in 0..m - 2 loop arr := arr || t[2 + ((i + k) % (m - 1))]; end loop;
  for i in 1..m / 2 loop
    if arr[i] >= 0 and arr[m + 1 - i] >= 0 then a := arr[i]; b := arr[m + 1 - i]; return next; end if;
  end loop;
end $$;

-- Standings from finished regular-season games: wins, then points for, then team id.
create or replace function standings(p_league uuid) returns table (team_id int, w int, l int, pf numeric, pa numeric, rnk int)
language sql stable security definer set search_path = public as $$
  with g as (
    select team_a t, pts_a f, pts_b a, (winner = team_a) won from matchups where league_id = p_league and kind = 'reg' and final
    union all
    select team_b, pts_b, pts_a, (winner = team_b) from matchups where league_id = p_league and kind = 'reg' and final
  ), s as (
    select t.id, count(*) filter (where g.won)::int w, count(*) filter (where not g.won)::int l,
      coalesce(sum(g.f), 0) pf, coalesce(sum(g.a), 0) pa
    from teams t left join g on g.t = t.id where t.league_id = p_league group by t.id
  )
  select id, w, l, pf, pa, (row_number() over (order by w desc, pf desc, id))::int from s order by 6
$$;

create or replace function playoff_weeks(p_league uuid) returns int[]
language sql stable security definer set search_path = public as $$
  with x as (select (select max(week) from bhl_weeks where season_num = l.season_num) tot,
                    (select count(*) from teams where league_id = l.id) n from leagues l where l.id = p_league)
  select case when tot is null or tot < 3 then '{}'::int[] when n >= 4 then array[tot - 1, tot] else array[tot] end from x
$$;

create or replace function make_matchups(p_league uuid, p_week int) returns void
language plpgsql security definer set search_path = public as $$
declare L leagues; T int[]; n int; pw int[]; s int[]; pr record; m record;
begin
  if exists (select 1 from matchups where league_id = p_league and week = p_week) then return; end if;
  select * into L from leagues where id = p_league;
  select array_agg(id order by id) into T from teams where league_id = p_league;
  n := coalesce(array_length(T, 1), 0);
  if n < 2 then return; end if;
  pw := playoff_weeks(p_league);
  if not (p_week = any(pw)) then
    for pr in select * from rr_pairs(n, p_week - coalesce(L.start_week, 1)) loop
      insert into matchups (league_id, week, team_a, team_b, kind) values (p_league, p_week, T[pr.a + 1], T[pr.b + 1], 'reg');
    end loop;
    return;
  end if;
  -- playoffs wait until every earlier week is final
  if exists (select 1 from week_lineups where league_id = p_league and week < p_week and not final) then return; end if;
  if n >= 4 and p_week = pw[1] then
    select array_agg(team_id order by rnk) into s from standings(p_league) where rnk <= 4;
    insert into matchups (league_id, week, team_a, team_b, kind) values (p_league, p_week, s[1], s[4], 'semi'), (p_league, p_week, s[2], s[3], 'semi');
    perform log_league(p_league, 'Playoffs: the semifinals are set.');
  elsif n >= 4 then
    if (select count(*) from matchups where league_id = p_league and kind = 'semi' and final) < 2 then return; end if;
    insert into matchups (league_id, week, team_a, team_b, kind)
      select p_league, p_week, min(winner), max(winner), 'final' from matchups where league_id = p_league and kind = 'semi';
    insert into matchups (league_id, week, team_a, team_b, kind)
      select p_league, p_week, min(case when winner = team_a then team_b else team_a end), max(case when winner = team_a then team_b else team_a end), 'third'
      from matchups where league_id = p_league and kind = 'semi';
    perform log_league(p_league, 'The final is set.');
  else
    select array_agg(team_id order by rnk) into s from standings(p_league) where rnk <= 2;
    insert into matchups (league_id, week, team_a, team_b, kind) values (p_league, p_week, s[1], s[2], 'final');
    perform log_league(p_league, 'The final is set.');
  end if;
end $$;

-- Points for one week: each starter's best game ('best') or all games ('all') that week.
create or replace function score_week(p_league uuid, p_week int) returns void
language plpgsql security definer set search_path = public as $$
declare L leagues; r record; det jsonb; tot numeric;
begin
  select * into L from leagues where id = p_league;
  for r in select * from week_lineups where league_id = p_league and week = p_week and not final loop
    select coalesce(jsonb_agg(jsonb_build_object('pid', s.pid, 'pts', s.pts, 'games', s.games) order by s.ord), '[]'), coalesce(sum(s.pts), 0)
      into det, tot from (
      select u.pid, u.ord,
        coalesce(case when L.scoring = 'all' then sum(b.pts) else max(b.pts) end, 0) pts,
        coalesce(jsonb_agg(jsonb_build_object('g', b.game_id, 'pts', b.pts, 'opp', b.opp, 'd', b.game_date) order by b.game_date) filter (where b.game_id is not null), '[]') games
      from unnest(r.starters) with ordinality u(pid, ord)
      left join bhl_lines b on b.player_id = u.pid and b.season_num = L.season_num and b.week = p_week
      group by u.pid, u.ord) s;
    update week_lineups set points = round(tot, 2), detail = det where league_id = p_league and week = p_week and team_id = r.team_id;
  end loop;
  update matchups m set
    pts_a = coalesce((select points from week_lineups where league_id = p_league and week = p_week and team_id = m.team_a), 0),
    pts_b = coalesce((select points from week_lineups where league_id = p_league and week = p_week and team_id = m.team_b), 0)
  where league_id = p_league and week = p_week and not final;
end $$;

create or replace function finalize_week(p_league uuid, p_week int) returns void
language plpgsql security definer set search_path = public as $$
declare L leagues; pw int[]; f matchups;
begin
  select * into L from leagues where id = p_league;
  update matchups set final = true,
    winner = case when pts_a > pts_b then team_a when pts_b > pts_a then team_b else least(team_a, team_b) end
  where league_id = p_league and week = p_week and not final;
  update week_lineups set final = true where league_id = p_league and week = p_week;
  pw := playoff_weeks(p_league);
  if array_length(pw, 1) > 0 and p_week = pw[array_length(pw, 1)] then
    select * into f from matchups where league_id = p_league and kind = 'final' limit 1;
    update leagues set status = 'done', champion = coalesce(f.winner, (select team_id from standings(p_league) where rnk = 1)) where id = p_league;
    perform log_league(p_league, (select name from teams where id = (select champion from leagues where id = p_league)) || ' won the league!');
  end if;
end $$;

-- The scheduler and the bhl-engine function call this after every stats sync.
create or replace function run_leagues() returns int
language plpgsql security definer set search_path = public as $$
declare L record; w record; s site_state; n int := 0;
begin
  select * into s from site_state where id = 1;
  for L in select * from leagues where status = 'season' loop
    perform snapshot_weeks(L.id);
    for w in select wl.week, bw.ends_on from (select distinct week from week_lineups where league_id = L.id and not final) wl
        join bhl_weeks bw on bw.season_num = L.season_num and bw.week = wl.week order by wl.week loop
      perform make_matchups(L.id, w.week);
      perform score_week(L.id, w.week);
      -- final once the week's last game day is over and stats were synced after it
      if today_et() > w.ends_on and s.stats_at is not null and (s.stats_at at time zone 'America/New_York')::date > w.ends_on
         and exists (select 1 from matchups where league_id = L.id and week = w.week) then
        perform finalize_week(L.id, w.week);
      end if;
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- Internal functions: callable only by the scheduler, the engine, or other functions ----------
revoke execute on function log_league(uuid, text), new_code(), finish_draft(uuid), draft_check_done(uuid), next_nominator(uuid, int),
  draft_record(uuid, int, int, int, boolean), do_start_draft(uuid), snake_pick(uuid, int, boolean), draft_tick_all(),
  snapshot_weeks(uuid), make_matchups(uuid, int), score_week(uuid, int), finalize_week(uuid, int), run_leagues(),
  auto_lineup(int, int[]), best_available(uuid, int)
  from public, anon, authenticated;
