-- Multi-league rebuild, part 3: snake and auction drafts.
-- The clock is enforced by the database. draft_tick() handles an expired clock (auto-pick, auto-nominate,
-- or selling the player); the site calls it when the clock hits zero and a scheduled job calls it every minute.

create or replace function roster_count(p_team int) returns int
language sql stable set search_path = public as $$ select count(*)::int from rosters where team_id = p_team $$;

create or replace function max_bid(p_team int) returns int
language sql stable set search_path = public as $$
  select t.budget - greatest(l.roster_size - roster_count(t.id) - 1, 0)
  from teams t join leagues l on l.id = t.league_id where t.id = p_team
$$;

-- Best player still available, keeping room for a goalie.
create or replace function best_available(p_league uuid, p_team int) returns int
language plpgsql stable set search_path = public as $$
declare L leagues; g int; n int; pid int;
begin
  select * into L from leagues where id = p_league;
  select count(*) filter (where p.goalie), count(*) into g, n from rosters r join bhl_players p on p.id = r.player_id where r.team_id = p_team;
  select p.id into pid from bhl_players p
  where p.active and not exists (select 1 from rosters r where r.league_id = p_league and r.player_id = p.id)
    and (case when g = 0 and L.roster_size - n <= 2 then p.goalie when g >= 2 then not p.goalie else true end)
  order by p.last_pts desc, p.last_gp desc, p.id limit 1;
  if pid is null then
    select p.id into pid from bhl_players p
    where p.active and not exists (select 1 from rosters r where r.league_id = p_league and r.player_id = p.id)
    order by p.last_pts desc, p.id limit 1;
  end if;
  return pid;
end $$;

create or replace function snake_team(p_league uuid) returns int
language plpgsql stable set search_path = public as $$
declare d draft_state; n int; r int; i int;
begin
  select * into d from draft_state where league_id = p_league;
  n := coalesce(array_length(d.ord, 1), 0);
  if n = 0 then return null; end if;
  r := d.pick_no / n; i := d.pick_no % n;
  return d.ord[(case when r % 2 = 1 then n - 1 - i else i end) + 1];
end $$;

create or replace function finish_draft(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t record;
begin
  update draft_state set status = 'done', deadline = null, player = null, bid = 0, bidder = null where league_id = p_league;
  update leagues set status = 'season', season_started_at = now() where id = p_league;
  for t in select id from teams where league_id = p_league loop
    update teams set lineup = auto_lineup(t.id, '{}') where id = t.id;
  end loop;
  perform log_league(p_league, 'The draft is over. Free agents and trades are open.');
end $$;

-- Is the draft over? Snake: every team has a full roster. Auction: no team has an open spot.
create or replace function draft_check_done(p_league uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare L leagues;
begin
  select * into L from leagues where id = p_league;
  if not exists (select 1 from teams t where t.league_id = p_league and roster_count(t.id) < L.roster_size)
     or not exists (select 1 from bhl_players p where p.active and not exists (select 1 from rosters r where r.league_id = p_league and r.player_id = p.id)) then
    perform finish_draft(p_league);
    return true;
  end if;
  return false;
end $$;

-- Next team (from position k in the order) that still has an open roster spot.
create or replace function next_nominator(p_league uuid, k int) returns int
language plpgsql stable set search_path = public as $$
declare d draft_state; L leagues; n int; j int;
begin
  select * into d from draft_state where league_id = p_league;
  select * into L from leagues where id = p_league;
  n := array_length(d.ord, 1);
  for j in 0..n - 1 loop
    if roster_count(d.ord[((k + j) % n) + 1]) < L.roster_size then return (k + j) % n; end if;
  end loop;
  return k % n;
end $$;

create or replace function draft_record(p_league uuid, p_team int, p_player int, p_price int, p_auto boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d draft_state;
begin
  select * into d from draft_state where league_id = p_league;
  insert into rosters (league_id, player_id, team_id, price) values (p_league, p_player, p_team, p_price);
  insert into draft_picks (league_id, pick_no, team_id, player_id, price, auto) values (p_league, d.pick_no + 1, p_team, p_player, p_price, p_auto);
  if p_price is not null then update teams set budget = budget - p_price where id = p_team; end if;
  update draft_state set pick_no = pick_no + 1 where league_id = p_league;
end $$;

create or replace function do_start_draft(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare L leagues; o int[];
begin
  select * into L from leagues where id = p_league for update;
  if L.status <> 'setup' then return; end if;
  if (select count(*) from teams where league_id = p_league) < 2 then raise exception 'A league needs at least 2 teams to draft.'; end if;
  if (select count(*) from bhl_players where active) < 20 then raise exception 'The BHL player pool hasn''t loaded yet. Try again in a few minutes.'; end if;
  select array_agg(id order by random()) into o from teams where league_id = p_league;
  update teams set budget = L.budget, lineup = '{}' where league_id = p_league;
  delete from rosters where league_id = p_league;
  delete from draft_picks where league_id = p_league;
  update leagues set status = 'drafting', draft_at = coalesce(least(draft_at, now()), now()) where id = p_league;
  update draft_state set status = 'live', ord = o, pick_no = 0, nom_idx = 0, player = null, bid = 0, bidder = null, paused_left_ms = null,
    phase = case when L.draft_type = 'auction' then 'nominate' else 'pick' end,
    deadline = now() + make_interval(secs => case when L.draft_type = 'auction' then least(L.pick_seconds, 45) else L.pick_seconds end + 10)
  where league_id = p_league;
  perform log_league(p_league, 'The ' || L.draft_type || ' draft started.');
end $$;

create or replace function start_draft(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_commish(p_league) then raise exception 'Only the commissioner can start the draft.'; end if;
  perform do_start_draft(p_league);
end $$;

create or replace function pause_draft(p_league uuid, p_pause boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d draft_state;
begin
  if not is_commish(p_league) then raise exception 'Only the commissioner can pause the draft.'; end if;
  select * into d from draft_state where league_id = p_league for update;
  if p_pause and d.status = 'live' then
    update draft_state set status = 'paused', paused_left_ms = greatest(0, (extract(epoch from d.deadline - now()) * 1000)::int) where league_id = p_league;
  elsif not p_pause and d.status = 'paused' then
    update draft_state set status = 'live', deadline = now() + make_interval(secs => greatest(coalesce(d.paused_left_ms, 0), 10000) / 1000.0), paused_left_ms = null where league_id = p_league;
  end if;
end $$;

-- Snake pick (or auto-pick when p_auto).
create or replace function snake_pick(p_league uuid, p_player int, p_auto boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d draft_state; L leagues; t int;
begin
  select * into L from leagues where id = p_league;
  select * into d from draft_state where league_id = p_league for update;
  if d.status <> 'live' or L.draft_type <> 'snake' then raise exception 'The draft isn''t running.'; end if;
  t := snake_team(p_league);
  if not p_auto and not exists (select 1 from teams where id = t and user_id = auth.uid()) then raise exception 'You''re not on the clock.'; end if;
  if p_player is null or not exists (select 1 from bhl_players where id = p_player and active) then raise exception 'Pick a player in the pool.'; end if;
  if exists (select 1 from rosters where league_id = p_league and player_id = p_player) then raise exception 'That player is already taken.'; end if;
  perform draft_record(p_league, t, p_player, null, p_auto);
  if not draft_check_done(p_league) then
    update draft_state set deadline = now() + make_interval(secs => L.pick_seconds) where league_id = p_league;
  end if;
end $$;

create or replace function draft_pick(p_league uuid, p_player int) returns void
language plpgsql security definer set search_path = public as $$
begin perform snake_pick(p_league, p_player, false); end $$;

create or replace function draft_nominate(p_league uuid, p_player int, p_bid int) returns void
language plpgsql security definer set search_path = public as $$
declare d draft_state; L leagues; t int;
begin
  select * into L from leagues where id = p_league;
  select * into d from draft_state where league_id = p_league for update;
  if d.status <> 'live' or L.draft_type <> 'auction' or d.phase <> 'nominate' then raise exception 'It isn''t time to nominate.'; end if;
  t := d.ord[d.nom_idx + 1];
  if not exists (select 1 from teams where id = t and user_id = auth.uid()) then raise exception 'It''s another team''s turn to nominate.'; end if;
  if p_player is null or not exists (select 1 from bhl_players where id = p_player and active) then raise exception 'Pick a player in the pool.'; end if;
  if exists (select 1 from rosters where league_id = p_league and player_id = p_player) then raise exception 'That player is already taken.'; end if;
  if coalesce(p_bid, 0) < 1 or p_bid > max_bid(t) then raise exception 'Your opening bid must be $1 to $%.', max_bid(t); end if;
  update draft_state set phase = 'bid', player = p_player, bid = p_bid, bidder = t,
    deadline = now() + make_interval(secs => L.bid_seconds) where league_id = p_league;
end $$;

create or replace function draft_bid(p_league uuid, p_amount int) returns void
language plpgsql security definer set search_path = public as $$
declare d draft_state; L leagues; t int;
begin
  select * into L from leagues where id = p_league;
  select * into d from draft_state where league_id = p_league for update;
  if d.status <> 'live' or d.phase <> 'bid' or d.deadline <= now() then raise exception 'Bidding is closed.'; end if;
  select id into t from teams where league_id = p_league and user_id = auth.uid();
  if t is null then raise exception 'You don''t have a team in this league.'; end if;
  if roster_count(t) >= L.roster_size then raise exception 'Your roster is full.'; end if;
  if d.bidder = t then raise exception 'You already have the top bid.'; end if;
  if p_amount <= d.bid then raise exception 'Bid more than $%.', d.bid; end if;
  if p_amount > max_bid(t) then raise exception 'You can bid up to $% (you need $1 for each open spot).', max_bid(t); end if;
  update draft_state set bid = p_amount, bidder = t,
    deadline = greatest(deadline, now() + make_interval(secs => L.bid_seconds)) where league_id = p_league;
end $$;

-- Handles an expired clock. Safe for anyone to call; does nothing if the clock hasn't run out.
create or replace function draft_tick(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d draft_state; L leagues; t int; p int; nxt int;
begin
  select * into L from leagues where id = p_league;
  select * into d from draft_state where league_id = p_league for update;
  if d.status <> 'live' or d.deadline is null or d.deadline > now() then return; end if;
  if L.draft_type = 'snake' then
    t := snake_team(p_league);
    p := best_available(p_league, t);
    if p is null then perform finish_draft(p_league); return; end if;
    perform snake_pick(p_league, p, true);
    return;
  end if;
  if d.phase = 'nominate' then
    t := d.ord[d.nom_idx + 1];
    p := best_available(p_league, t);
    if p is null then perform finish_draft(p_league); return; end if;
    update draft_state set phase = 'bid', player = p, bid = 1, bidder = t,
      deadline = now() + make_interval(secs => L.bid_seconds) where league_id = p_league;
    return;
  end if;
  -- phase bid: sold
  perform draft_record(p_league, d.bidder, d.player, d.bid, false);
  perform log_league(p_league, (select name from teams where id = d.bidder) || ' bought ' || (select name from bhl_players where id = d.player) || ' for $' || d.bid || '.');
  if draft_check_done(p_league) then return; end if;
  nxt := next_nominator(p_league, d.nom_idx + 1);
  update draft_state set phase = 'nominate', player = null, bid = 0, bidder = null, nom_idx = nxt,
    deadline = now() + make_interval(secs => least(L.pick_seconds, 45)) where league_id = p_league;
end $$;

-- Run by the scheduler every minute: start drafts whose time has come, and move stalled clocks along.
create or replace function draft_tick_all() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from leagues where status = 'setup' and draft_at is not null and draft_at <= now()
    and (select count(*) from teams where league_id = leagues.id) >= 2 loop
    begin perform do_start_draft(r.id); exception when others then null; end;
  end loop;
  for r in select d.league_id from draft_state d where d.status = 'live' and d.deadline <= now() loop
    begin perform draft_tick(r.league_id); exception when others then null; end;
  end loop;
end $$;

create or replace function server_ms() returns bigint
language sql stable as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;
