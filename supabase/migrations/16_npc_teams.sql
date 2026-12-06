-- NPC (computer) teams. The commissioner can add them before the draft to fill a league and
-- simulate a full draft. NPCs draft by themselves: in a snake draft they take the best player
-- left (keeping room for a goalie); in an auction they nominate and bid up to what they think a
-- player is worth. During the season their lineup is set automatically each week. Nobody can
-- trade with an NPC.

alter table teams alter column user_id drop not null;
alter table teams add column if not exists is_bot boolean not null default false;
alter table teams drop constraint if exists teams_owner_or_bot;
alter table teams add constraint teams_owner_or_bot check (is_bot = (user_id is null));

-- ---------- adding and removing NPCs ----------
create or replace function npc_name(p_league uuid) returns text
language plpgsql stable set search_path = public as $$
declare n text; names text[] := array['Iron Pucks','Blue Line Bots','Robo Rangers','Circuit Snipers','Silicon Sliders',
  'Byte Blasters','Pixel Pirates','Turbo Toasters','Glitch Gang','Data Dekers','Laser Lamplighters','Static Shock',
  'Cyber Checkers','Auto Assists','Mainframe Mammoths','Neon Netminders','Overclocked','Binary Breakaway'];
begin
  select x into n from unnest(names) x
  where not exists (select 1 from teams where league_id = p_league and name = 'NPC ' || x) order by random() limit 1;
  return 'NPC ' || coalesce(n, 'Team ' || (select count(*) + 1 from teams where league_id = p_league));
end $$;

create or replace function add_npc(p_league uuid, p_count int default 1) returns int
language plpgsql security definer set search_path = public as $$
declare L leagues; k int := 0; room int;
begin
  select * into L from leagues where id = p_league for update;
  if L.id is null or not is_commish(p_league) then raise exception 'Only the commissioner can add NPC teams.'; end if;
  if L.status <> 'setup' then raise exception 'NPC teams can only be added before the draft.'; end if;
  room := L.max_teams - (select count(*) from teams where league_id = p_league);
  if room <= 0 then raise exception 'The league is full. Raise the team limit in settings first.'; end if;
  for k in 1 .. least(greatest(coalesce(p_count, 1), 1), room) loop
    insert into teams (league_id, user_id, is_bot, name) values (p_league, null, true, npc_name(p_league));
  end loop;
  perform log_league(p_league, 'The commissioner added ' || least(greatest(coalesce(p_count, 1), 1), room) || ' NPC team(s).');
  return least(greatest(coalesce(p_count, 1), 1), room);
end $$;

-- ---------- how NPCs draft ----------
-- What an NPC team would pay for a player: the league's money shared out by last season's fantasy points
-- over the players good enough to be drafted, nudged up or down a little per team so NPCs don't all agree.
create or replace function npc_value(p_league uuid, p_team int, p_player int) returns int
language plpgsql stable set search_path = public as $$
declare L leagues; nt int; pts numeric; tot numeric; g int; n int; isg boolean; v numeric;
begin
  select * into L from leagues where id = p_league;
  select count(*) into nt from teams where league_id = p_league;
  select p.last_pts, p.goalie into pts, isg from bhl_players p where p.id = p_player;
  select count(*) filter (where p.goalie), count(*) into g, n from rosters r join bhl_players p on p.id = r.player_id where r.team_id = p_team;
  if n >= L.roster_size then return 0; end if;
  if isg and g >= 2 then return 0; end if;                                  -- enough goalies
  if not isg and g = 0 and L.roster_size - n <= 1 then return 0; end if;   -- last spot is for a goalie
  select sum(greatest(x.last_pts, 0)) into tot from (select last_pts from bhl_players where active order by last_pts desc limit nt * L.roster_size) x;
  v := case when coalesce(tot, 0) > 0 then nt * L.budget * greatest(coalesce(pts, 0), 0) / tot else 1 end;
  v := v * (0.85 + 0.3 * ((abs(hashtext(p_team::text || ':' || p_player)) % 1000) / 1000.0));
  if isg and g = 0 and L.roster_size - n <= 2 then v := v * 1.5 + 2; end if; -- needs a goalie soon
  return greatest(1, round(v))::int;
end $$;

-- Is it an NPC's turn to act (pick or nominate)?
create or replace function npc_turn(p_league uuid) returns boolean
language plpgsql stable set search_path = public as $$
declare d draft_state; L leagues; t int;
begin
  select * into L from leagues where id = p_league;
  select * into d from draft_state where league_id = p_league;
  if d.status is distinct from 'live' then return false; end if;
  if L.draft_type = 'snake' then t := snake_team(p_league);
  elsif d.phase = 'nominate' then t := d.ord[d.nom_idx + 1];
  else return false; end if;
  return exists (select 1 from teams where id = t and is_bot);
end $$;

-- Give NPCs a short clock (2 seconds) on their turn so people can watch the picks go by.
create or replace function npc_pace(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if npc_turn(p_league) then
    update draft_state set deadline = least(deadline, now() + interval '2 seconds') where league_id = p_league;
  end if;
end $$;

-- Does this team draft by itself? NPCs always; every team while the commissioner simulates the draft.
create or replace function npc_drafts(p_team int) returns boolean
language sql stable set search_path = public as $$
  select coalesce((select is_bot from teams where id = p_team), false) or coalesce(current_setting('bfl.sim', true), '') = '1'
$$;

-- After a nomination or a bid, NPCs that value the player more than the top bid raise it, one dollar
-- at a time, until no NPC wants to go higher. The clock gets the usual bid time after each raise.
create or replace function npc_bids(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d draft_state; L leagues; t int; k int := 0;
begin
  select * into L from leagues where id = p_league;
  loop
    select * into d from draft_state where league_id = p_league;
    exit when d.status <> 'live' or d.phase <> 'bid' or d.player is null or k > 1000;
    select x.id into t from (
      select tm.id, least(npc_value(p_league, tm.id, d.player), max_bid(tm.id)) lim
      from teams tm where tm.league_id = p_league and npc_drafts(tm.id) and tm.id is distinct from d.bidder
        and roster_count(tm.id) < L.roster_size) x
    where x.lim > d.bid order by x.lim desc, random() limit 1;
    exit when t is null;
    update draft_state set bid = d.bid + 1, bidder = t,
      deadline = greatest(deadline, now() + make_interval(secs => L.bid_seconds)) where league_id = p_league;
    k := k + 1;
  end loop;
end $$;

-- ---------- the draft functions, now NPC-aware ----------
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
  -- an NPC going first starts after a 5 second countdown
  if npc_turn(p_league) then update draft_state set deadline = now() + interval '5 seconds' where league_id = p_league; end if;
end $$;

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
  perform draft_record(p_league, t, p_player, null, p_auto and not exists (select 1 from teams where id = t and is_bot));
  if not draft_check_done(p_league) then
    update draft_state set deadline = now() + make_interval(secs => L.pick_seconds) where league_id = p_league;
    perform npc_pace(p_league);
  end if;
end $$;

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
  perform npc_bids(p_league);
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
  perform npc_bids(p_league);
end $$;

-- One step of the draft. p_force runs it even if the clock hasn't run out (used for NPC turns and "sim the rest").
create or replace function draft_step(p_league uuid, p_force boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d draft_state; L leagues; t int; p int; nxt int; lim int;
begin
  select * into L from leagues where id = p_league;
  select * into d from draft_state where league_id = p_league for update;
  if d.status <> 'live' or d.deadline is null or (d.deadline > now() and not p_force) then return; end if;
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
    -- an NPC opens at a fair-ish price; a team that ran out of time opens at $1
    lim := case when npc_drafts(t)
                then greatest(1, least(npc_value(p_league, t, p) / 2, max_bid(t))) else 1 end;
    update draft_state set phase = 'bid', player = p, bid = lim, bidder = t,
      deadline = now() + make_interval(secs => L.bid_seconds) where league_id = p_league;
    perform npc_bids(p_league);
    return;
  end if;
  -- phase bid: sold
  perform draft_record(p_league, d.bidder, d.player, d.bid, false);
  perform log_league(p_league, (select name from teams where id = d.bidder) || ' bought ' || (select name from bhl_players where id = d.player) || ' for $' || d.bid || '.');
  if draft_check_done(p_league) then return; end if;
  nxt := next_nominator(p_league, d.nom_idx + 1);
  update draft_state set phase = 'nominate', player = null, bid = 0, bidder = null, nom_idx = nxt,
    deadline = now() + make_interval(secs => least(L.pick_seconds, 45)) where league_id = p_league;
  perform npc_pace(p_league);
end $$;

-- Handles an expired clock. Safe for anyone to call; does nothing if the clock hasn't run out.
create or replace function draft_tick(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
begin perform draft_step(p_league, false); end $$;

-- Commissioner: finish the whole draft right now. Every team still to pick gets the best player left
-- (auction: every team nominates and bids the way NPCs do).
create or replace function sim_draft(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare k int := 0;
begin
  if not is_commish(p_league) then raise exception 'Only the commissioner can simulate the draft.'; end if;
  perform set_config('bfl.sim', '1', true);
  if (select status from leagues where id = p_league) = 'setup' then perform do_start_draft(p_league); end if;
  if (select status from draft_state where league_id = p_league) = 'paused' then
    update draft_state set status = 'live', paused_left_ms = null where league_id = p_league;
  end if;
  while (select status from draft_state where league_id = p_league) = 'live' and k < 5000 loop
    perform draft_step(p_league, true);
    k := k + 1;
  end loop;
  perform set_config('bfl.sim', '', true);
  perform log_league(p_league, 'The commissioner simulated the rest of the draft.');
end $$;

-- Run by the scheduler every minute: start drafts whose time has come, move stalled clocks along,
-- and play out NPC turns even when nobody has the draft open.
create or replace function draft_tick_all() returns void
language plpgsql security definer set search_path = public as $$
declare r record; k int;
begin
  for r in select id from leagues where status = 'setup' and draft_at is not null and draft_at <= now()
    and (select count(*) from teams where league_id = leagues.id) >= 2 loop
    begin perform do_start_draft(r.id); exception when others then null; end;
  end loop;
  for r in select d.league_id from draft_state d where d.status = 'live' and d.deadline <= now() loop
    begin
      perform draft_step(r.league_id, false);
      k := 0;
      while npc_turn(r.league_id) and k < 2000 loop perform draft_step(r.league_id, true); k := k + 1; end loop;
    exception when others then null; end;
  end loop;
end $$;

-- ---------- no trades with NPCs ----------
create or replace function propose_trade(p_from int, p_to int, p_give int[], p_get int[]) returns void
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_from); O teams; L leagues;
begin
  select * into O from teams where id = p_to;
  select * into L from leagues where id = T.league_id;
  if O.league_id is distinct from T.league_id or O.id = T.id then raise exception 'Pick another team in your league.'; end if;
  if O.is_bot then raise exception 'NPC teams don''t trade.'; end if;
  if L.status <> 'season' then raise exception 'Trades open after the draft.'; end if;
  if coalesce(array_length(p_give, 1), 0) + coalesce(array_length(p_get, 1), 0) = 0 then raise exception 'Add at least one player.'; end if;
  if coalesce(array_length(p_give, 1), 0) > 5 or coalesce(array_length(p_get, 1), 0) > 5 then raise exception 'Up to 5 players each way.'; end if;
  if exists (select 1 from unnest(p_give) x where not exists (select 1 from rosters where team_id = T.id and player_id = x))
    or exists (select 1 from unnest(p_get) x where not exists (select 1 from rosters where team_id = O.id and player_id = x)) then
    raise exception 'Those players aren''t on those teams anymore.';
  end if;
  insert into trades (league_id, from_team, to_team, give, get) values (L.id, T.id, O.id, coalesce(p_give, '{}'), coalesce(p_get, '{}'));
end $$;

revoke all on function npc_name(uuid), npc_drafts(int), npc_value(uuid, int, int), npc_turn(uuid), npc_pace(uuid), npc_bids(uuid),
  draft_step(uuid, boolean), do_start_draft(uuid), snake_pick(uuid, int, boolean), draft_tick_all() from public, anon, authenticated;
grant execute on function add_npc(uuid, int), sim_draft(uuid) to authenticated;
