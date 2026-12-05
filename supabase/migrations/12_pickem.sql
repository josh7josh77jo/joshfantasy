-- Part 12: Pick'em minigame. Pick the winner of each BHL game before it starts.
-- bhl-engine fills pickem_games from the blockey.net schedule (games with both teams set) and box scores,
-- then engine_pickem() marks picks right or wrong and pays the big wins:
--   $10 to the best picker(s) of each week once all its games are final (at least 3 picks that week),
--   $10 more for a perfect week (every game of the week picked correctly, at least 3 games).

create table if not exists pickem_games (
  game_id text primary key,
  season_num int not null,
  label text not null,              -- "Week 3", "Round 1" ...
  sort int not null default 0,      -- order of the weeks
  starts_at timestamptz not null,
  home text not null,
  away text not null,
  home_score int,
  away_score int,
  winner text,
  final boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists pickem_games_season on pickem_games (season_num, sort, starts_at);

create table if not exists pickem_picks (
  user_id uuid not null references profiles on delete cascade,
  game_id text not null references pickem_games on delete cascade,
  team text not null,
  correct boolean,
  at timestamptz not null default now(),
  primary key (user_id, game_id)
);

create table if not exists pickem_awards (
  season_num int not null,
  label text not null,
  user_id uuid not null references profiles on delete cascade,
  kind text not null check (kind in ('week', 'perfect')),
  coins int not null,
  at timestamptz not null default now(),
  primary key (season_num, label, user_id, kind)
);

create table if not exists pickem_paid (
  season_num int not null,
  label text not null,
  at timestamptz not null default now(),
  primary key (season_num, label)
);

alter table pickem_paid enable row level security;
alter table pickem_games enable row level security;
alter table pickem_picks enable row level security;
alter table pickem_awards enable row level security;
drop policy if exists "read" on pickem_games; create policy "read" on pickem_games for select using (true);
drop policy if exists "read" on pickem_awards; create policy "read" on pickem_awards for select using (true);
-- your own picks always; everyone else's only once that game has started (so nobody can copy)
drop policy if exists "read" on pickem_picks; create policy "read" on pickem_picks for select using (
  user_id = auth.uid() or exists (select 1 from pickem_games g where g.game_id = pickem_picks.game_id and g.starts_at <= now()));

create or replace function make_pickem(p_game text, p_team text) returns void
language plpgsql security definer set search_path = public as $$
declare u profiles := me(); g pickem_games;
begin
  select * into g from pickem_games where game_id = p_game;
  if g.game_id is null then raise exception 'That game isn''t on the schedule.'; end if;
  if g.final or g.starts_at <= now() then raise exception 'That game has started, so picks are locked.'; end if;
  if p_team is null then delete from pickem_picks where user_id = u.id and game_id = g.game_id; return; end if;
  if p_team not in (g.home, g.away) then raise exception 'Pick one of the two teams.'; end if;
  insert into pickem_picks (user_id, game_id, team) values (u.id, g.game_id, p_team)
  on conflict (user_id, game_id) do update set team = excluded.team, at = now();
end $$;

create or replace function engine_pickem(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; s int := (p ->> 'season')::int; wk record; best int; paid int := 0; n int := 0;
begin
  if s is null or jsonb_typeof(p -> 'games') <> 'array' then return '{}'; end if;
  for x in select value from jsonb_array_elements(p -> 'games') loop
    insert into pickem_games (game_id, season_num, label, sort, starts_at, home, away, home_score, away_score, winner, final, updated_at)
    values (x ->> 'id', s, x ->> 'label', coalesce((x ->> 'sort')::int, 0), (x ->> 'starts_at')::timestamptz, x ->> 'home', x ->> 'away',
      (x ->> 'hs')::int, (x ->> 'as')::int, x ->> 'winner', coalesce((x ->> 'final')::boolean, false), now())
    on conflict (game_id) do update set label = excluded.label, sort = excluded.sort,
      -- once a game has started its teams and time can't change underneath people's picks
      starts_at = case when pickem_games.starts_at <= now() then pickem_games.starts_at else excluded.starts_at end,
      home = case when pickem_games.starts_at <= now() then pickem_games.home else excluded.home end,
      away = case when pickem_games.starts_at <= now() then pickem_games.away else excluded.away end,
      home_score = excluded.home_score, away_score = excluded.away_score, winner = excluded.winner,
      final = excluded.final, updated_at = now();
    n := n + 1;
  end loop;
  -- picks on games whose teams changed before they started no longer fit: drop them
  delete from pickem_picks pp using pickem_games g where g.game_id = pp.game_id and g.starts_at > now() and pp.team not in (g.home, g.away);
  -- games dropped from the schedule before they started (no longer listed) disappear with their picks
  if coalesce((p ->> 'complete')::boolean, false) then
    delete from pickem_games g where g.season_num = s and g.starts_at > now()
      and g.game_id not in (select e ->> 'id' from jsonb_array_elements(p -> 'games') e);
  end if;
  -- grade picks
  update pickem_picks pp set correct = (pp.team = g.winner) from pickem_games g
  where g.game_id = pp.game_id and g.final and g.winner is not null and pp.correct is distinct from (pp.team = g.winner);
  -- pay each finished week once
  for wk in select label from pickem_games where season_num = s group by label
      having bool_and(final) and count(*) > 0
         and not exists (select 1 from pickem_paid d where d.season_num = s and d.label = pickem_games.label) loop
    select max(c) into best from (
      select count(*) filter (where pp.correct) c from pickem_picks pp join pickem_games g on g.game_id = pp.game_id
      where g.season_num = s and g.label = wk.label group by pp.user_id having count(*) >= 3) q;
    if best is not null and best > 0 then
      insert into pickem_awards (season_num, label, user_id, kind, coins)
      select s, wk.label, pp.user_id, 'week', 10 from pickem_picks pp join pickem_games g on g.game_id = pp.game_id
      where g.season_num = s and g.label = wk.label group by pp.user_id having count(*) >= 3 and count(*) filter (where pp.correct) = best;
    end if;
    insert into pickem_awards (season_num, label, user_id, kind, coins)
    select s, wk.label, pp.user_id, 'perfect', 10 from pickem_picks pp join pickem_games g on g.game_id = pp.game_id
    where g.season_num = s and g.label = wk.label group by pp.user_id
    having count(*) >= 3 and count(*) = (select count(*) from pickem_games where season_num = s and label = wk.label and winner is not null)
       and bool_and(coalesce(pp.correct, false));
    insert into pickem_paid (season_num, label) values (s, wk.label);
    update profiles pr set coins = pr.coins + a.total from (
      select user_id, sum(coins) total from pickem_awards where season_num = s and label = wk.label group by user_id having sum(coins) > 0) a
    where pr.id = a.user_id;
    insert into coin_log (user_id, delta, reason)
    select user_id, coins, case kind when 'week' then 'Pick''em: best picks in ' else 'Pick''em: perfect ' end || wk.label
    from pickem_awards where season_num = s and label = wk.label and coins > 0;
    paid := paid + 1;
  end loop;
  return jsonb_build_object('games', n, 'weeks_paid', paid);
end $$;
revoke execute on function engine_pickem(jsonb) from public, anon, authenticated;

-- Leaderboard: graded picks only (games that are over), per week.
create or replace view pickem_board as
  select g.season_num, g.label, g.sort, p.user_id, count(*)::int as picks, count(*) filter (where p.correct)::int as correct
  from pickem_picks p join pickem_games g on g.game_id = p.game_id
  where g.final and p.correct is not null
  group by g.season_num, g.label, g.sort, p.user_id;
-- How everyone picked, shown only once a game has started.
create or replace view pickem_split as
  select p.game_id, p.team, count(*)::int as n
  from pickem_picks p join pickem_games g on g.game_id = p.game_id
  where g.starts_at <= now()
  group by p.game_id, p.team;
grant select on pickem_board, pickem_split to anon, authenticated;

-- Payouts changed (12c): $1 for every correct pick (paid once, when the game is graded, tracked in pickem_picks.paid)
-- and $20 for a perfect week. The weekly best-picker prize was dropped. See the live engine_pickem in the database.
alter table pickem_picks add column if not exists paid boolean not null default false;
