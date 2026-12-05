-- Part 15: Bid Battle lobbies. Anyone signed in can host a lobby and run it (start, pause, skip, end, voting, kicks, money).
-- Replaces the single site-wide game (game_state / game_players / game_votes).
-- A win pays $10 (2+ players), at most 5 paid wins per player per day. Idle lobbies close after 3 hours.

create table if not exists bid_games (
  id bigserial primary key,
  host uuid not null references profiles on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  status text not null default 'lobby' check (status in ('lobby','bidding','voting','done','closed')),
  ord jsonb not null default '[]',
  rnd int not null default 0,
  cur_bid int not null default 0,
  cur_bidder uuid,
  ends_at bigint,
  gap_until bigint,
  paused boolean not null default false,
  paused_left bigint,
  total_rounds int not null default 8,
  round_ms int not null default 15000,
  snipe_ms int not null default 20000,
  start_money int not null default 20,
  pool text not null default 'all' check (pool in ('all','sk','g')),
  log jsonb not null default '[]',
  winner uuid,
  votes_in int not null default 0,
  awarded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bid_games_status on bid_games (status, updated_at desc);
create table if not exists bid_players (
  game_id bigint not null references bid_games on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  money int not null default 20,
  picks jsonb not null default '[]',
  pos jsonb not null default '{}',
  primary key (game_id, user_id)
);
create table if not exists bid_votes (
  game_id bigint not null references bid_games on delete cascade,
  voter uuid not null references profiles on delete cascade,
  candidate uuid not null references profiles on delete cascade,
  primary key (game_id, voter)
);
alter table bid_games enable row level security;
alter table bid_players enable row level security;
alter table bid_votes enable row level security;
drop policy if exists "read" on bid_games; create policy "read" on bid_games for select using (true);
drop policy if exists "read" on bid_players; create policy "read" on bid_players for select using (true);
drop policy if exists "read own or finished" on bid_votes; create policy "read own or finished" on bid_votes for select
  using (voter = auth.uid() or (select status from bid_games g where g.id = bid_votes.game_id) in ('done','closed'));

create or replace function bid_now() returns bigint language sql volatile as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;

-- the game, locked, and a check that the caller runs it (its host, or a site admin)
create or replace function bid_lock(p_game bigint, p_host boolean) returns bid_games
language plpgsql security definer set search_path = public as $$
declare g bid_games;
begin
  select * into g from bid_games where id = p_game for update;
  if g.id is null or g.status = 'closed' then raise exception 'That game is closed.'; end if;
  if p_host and g.host is distinct from auth.uid() and not is_admin() then raise exception 'Only the host can do that.'; end if;
  return g;
end $$;
create or replace function bid_touch(p_game bigint) returns void language sql security definer set search_path = public as $$
  update bid_games set updated_at = now() where id = p_game $$;
create or replace function bid_finish_status(p_game bigint) returns void
language sql security definer set search_path = public as $$
  update bid_games set cur_bid = 0, cur_bidder = null, ends_at = null, gap_until = null, paused = false, paused_left = null, votes_in = 0,
    status = case when (select count(*) from bid_players where game_id = p_game) < 2 then 'done' else 'voting' end,
    winner = case when (select count(*) from bid_players where game_id = p_game) = 1 then (select user_id from bid_players where game_id = p_game limit 1) end,
    updated_at = now()
  where id = p_game
$$;

-- close lobbies nobody has touched for 3 hours
create or replace function bid_cleanup() returns int
language sql security definer set search_path = public as $$
  with c as (update bid_games set status = 'closed', updated_at = now()
    where status in ('lobby','bidding','voting') and updated_at < now() - interval '3 hours' returning 1)
  select count(*)::int from c
$$;

create or replace function host_bid_game(p_name text, p_money int, p_rounds int, p_secs int, p_snipe int, p_pool text) returns bigint
language plpgsql security definer set search_path = public as $$
declare u profiles := me(); gid bigint;
begin
  perform bid_cleanup();
  if exists (select 1 from bid_games where host = u.id and status in ('lobby','bidding','voting')) then
    raise exception 'You''re already hosting a game. Finish or close it first.';
  end if;
  if exists (select 1 from bid_players p join bid_games g on g.id = p.game_id where p.user_id = u.id and g.status in ('lobby','bidding','voting')) then
    raise exception 'You''re in another game. Leave it first.';
  end if;
  insert into bid_games (host, name, start_money, total_rounds, round_ms, snipe_ms, pool)
  values (u.id, clean_name(coalesce(nullif(p_name, ''), u.username || '''s game'), 1, 40, 'A game name'),
    greatest(1, least(coalesce(p_money, 20), 1000)), greatest(1, least(coalesce(p_rounds, 8), 50)),
    greatest(5, least(coalesce(p_secs, 15), 300)) * 1000, greatest(5, least(coalesce(p_snipe, 20), 60)) * 1000,
    case when p_pool in ('sk','g') then p_pool else 'all' end)
  returning id into gid;
  insert into bid_players (game_id, user_id, money) values (gid, u.id, (select start_money from bid_games where id = gid));
  return gid;
end $$;

create or replace function bid_settings(p_game bigint, p_money int, p_rounds int, p_secs int, p_snipe int, p_pool text) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true);
begin
  update bid_games set
    start_money = greatest(1, least(p_money, 1000)),
    round_ms = greatest(5, least(p_secs, 300)) * 1000,
    snipe_ms = greatest(5, least(p_snipe, 60)) * 1000,
    pool = case when g.status = 'lobby' then (case when p_pool in ('sk','g') then p_pool else 'all' end) else pool end,
    total_rounds = case when g.status = 'bidding' then greatest(least(p_rounds, 50), game_sold(g.log) + 1) else greatest(1, least(p_rounds, 50)) end,
    updated_at = now()
  where id = p_game;
  if g.status = 'lobby' then update bid_players set money = greatest(1, least(p_money, 1000)) where game_id = p_game; end if;
end $$;

create or replace function join_bid(p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare u profiles := me(); g bid_games := bid_lock(p_game, false);
begin
  if g.status <> 'lobby' then raise exception 'That game has already started.'; end if;
  if exists (select 1 from bid_players p join bid_games x on x.id = p.game_id
             where p.user_id = u.id and x.id <> p_game and x.status in ('lobby','bidding','voting')) then
    raise exception 'You''re in another game. Leave it first.';
  end if;
  if (select count(*) from bid_players where game_id = p_game) >= 16 then raise exception 'That lobby is full.'; end if;
  insert into bid_players (game_id, user_id, money) values (p_game, u.id, g.start_money) on conflict do nothing;
  perform bid_touch(p_game);
end $$;

create or replace function leave_bid(p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, false);
begin
  if g.status not in ('lobby','done') then raise exception 'You can leave once the game is over.'; end if;
  if g.host = auth.uid() and g.status = 'lobby' then update bid_games set status = 'closed', updated_at = now() where id = p_game; return; end if;
  if g.status = 'lobby' then delete from bid_players where game_id = p_game and user_id = auth.uid(); end if;
  perform bid_touch(p_game);
end $$;

create or replace function kick_bid(p_game bigint, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true);
begin
  if g.status <> 'lobby' then raise exception 'Players can only be removed in the lobby.'; end if;
  if p_user = g.host then raise exception 'You can''t remove yourself. Close the lobby instead.'; end if;
  delete from bid_players where game_id = p_game and user_id = p_user;
  perform bid_touch(p_game);
end $$;

create or replace function close_bid(p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true);
begin
  update bid_games set status = 'closed', updated_at = now() where id = p_game;
end $$;

create or replace function start_bid(p_game bigint, p_order jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true); nowms bigint := bid_now();
begin
  if g.status <> 'lobby' then raise exception 'The game has already started.'; end if;
  if (select count(*) from bid_players where game_id = p_game) < 1 then raise exception 'Nobody has joined yet.'; end if;
  if jsonb_typeof(p_order) <> 'array' or jsonb_array_length(p_order) = 0 then raise exception 'No players to sell.'; end if;
  if exists (select 1 from jsonb_array_elements_text(p_order) e where not minigame_eligible(e::int)) then
    raise exception 'Only players with more than 3 BHL games or a NAMHL top-10 scorer can come up.';
  end if;
  update bid_players set pos = '{}'::jsonb, picks = '[]'::jsonb, money = g.start_money where game_id = p_game;
  update bid_games set status = 'bidding', ord = p_order, total_rounds = least(g.total_rounds, jsonb_array_length(p_order)),
    rnd = 0, cur_bid = 0, cur_bidder = null, gap_until = nowms + 5000, ends_at = nowms + 5000 + g.round_ms,
    log = '[]', paused = false, paused_left = null, updated_at = now()
  where id = p_game;
end $$;

create or replace function bid_place(p_game bigint, p_amt int) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, false); bp bid_players; nowms bigint := bid_now();
begin
  select * into bp from bid_players where game_id = p_game and user_id = auth.uid();
  if bp.user_id is null then raise exception 'Join the game first.'; end if;
  if g.paused then raise exception 'The game is paused.'; end if;
  if g.gap_until is not null and nowms < g.gap_until then raise exception 'The next player is coming up.'; end if;
  if g.status <> 'bidding' or nowms >= g.ends_at then raise exception 'Bidding is closed.'; end if;
  if p_amt <= g.cur_bid then raise exception 'Bid more than $%.', g.cur_bid; end if;
  if p_amt > bp.money then raise exception 'You only have $%.', bp.money; end if;
  if g.cur_bidder = auth.uid() then raise exception 'You already have the top bid.'; end if;
  update bid_games set cur_bid = p_amt, cur_bidder = auth.uid(), ends_at = nowms + greatest(g.snipe_ms, 5000), updated_at = now() where id = p_game;
end $$;

-- sells the player when the clock runs out; safe for anyone to call
create or replace function bid_resolve(p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games; pid int; nowms bigint := bid_now(); newlog jsonb;
begin
  select * into g from bid_games where id = p_game for update;
  if g.id is null or g.status <> 'bidding' or g.paused or nowms < g.ends_at then return; end if;
  pid := (g.ord ->> g.rnd)::int;
  if g.cur_bidder is not null then
    update bid_players set money = money - g.cur_bid, picks = picks || to_jsonb(pid) where game_id = p_game and user_id = g.cur_bidder;
  end if;
  newlog := g.log || jsonb_build_array(jsonb_build_object('pid', pid, 'w', g.cur_bidder, 'price', g.cur_bid));
  if game_sold(newlog) >= g.total_rounds or g.rnd + 1 >= jsonb_array_length(g.ord) then
    update bid_games set log = newlog where id = p_game;
    perform bid_finish_status(p_game);
  else
    update bid_games set rnd = g.rnd + 1, log = newlog, cur_bid = 0, cur_bidder = null,
      gap_until = nowms + 5000, ends_at = nowms + 5000 + g.round_ms, updated_at = now() where id = p_game;
  end if;
end $$;

create or replace function bid_pause(p_game bigint, p_pause boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true); nowms bigint := bid_now();
begin
  if g.status <> 'bidding' then return; end if;
  if p_pause and not g.paused then
    update bid_games set paused = true, paused_left = greatest(g.ends_at - nowms, 0), updated_at = now() where id = p_game;
  elsif not p_pause and g.paused then
    update bid_games set paused = false, gap_until = null, ends_at = nowms + coalesce(g.paused_left, g.round_ms), paused_left = null, updated_at = now() where id = p_game;
  end if;
end $$;

create or replace function bid_skip(p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true); pid int; nowms bigint := bid_now(); newlog jsonb;
begin
  if g.status <> 'bidding' then return; end if;
  pid := (g.ord ->> g.rnd)::int;
  newlog := g.log || jsonb_build_array(jsonb_build_object('pid', pid, 'w', null, 'price', 0, 'skipped', true));
  if g.rnd + 1 >= jsonb_array_length(g.ord) then
    update bid_games set log = newlog where id = p_game;
    perform bid_finish_status(p_game);
  elsif g.paused then
    update bid_games set rnd = g.rnd + 1, log = newlog, cur_bid = 0, cur_bidder = null, gap_until = null, paused_left = g.round_ms, updated_at = now() where id = p_game;
  else
    update bid_games set rnd = g.rnd + 1, log = newlog, cur_bid = 0, cur_bidder = null,
      gap_until = nowms + 5000, ends_at = nowms + 5000 + g.round_ms, updated_at = now() where id = p_game;
  end if;
end $$;

create or replace function bid_end(p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true);
begin
  if g.status <> 'bidding' then return; end if;
  perform bid_finish_status(p_game);
end $$;

create or replace function set_bid_pos(p_game bigint, p_pid int, p_pos text) returns void
language plpgsql security definer set search_path = public as $$
declare bp bid_players; np jsonb := '{}'::jsonb; k text;
begin
  if p_pos not in ('W', 'C', 'D', 'G') then raise exception 'Pick Winger, Center, Defender or Goalie.'; end if;
  select * into bp from bid_players where game_id = p_game and user_id = auth.uid() for update;
  if bp.user_id is null then raise exception 'Join the game first.'; end if;
  if not (bp.picks @> to_jsonb(p_pid)) then raise exception 'That player is not on your team.'; end if;
  for k in select key from jsonb_each_text(bp.pos) where value <> p_pos and key <> p_pid::text loop
    np := np || jsonb_build_object(k, bp.pos ->> k);
  end loop;
  update bid_players set pos = np || jsonb_build_object(p_pid::text, p_pos) where game_id = p_game and user_id = bp.user_id;
end $$;

create or replace function bid_set_money(p_game bigint, p_user uuid, p_money int) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true);
begin
  update bid_players set money = greatest(0, least(p_money, 10000)) where game_id = p_game and user_id = p_user;
end $$;

create or replace function bid_finish_voting(p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare w uuid;
begin
  select t.c into w from (
    select v.candidate as c, count(*) as n, jsonb_array_length(bp.picks) as pk, bp.money as m
    from bid_votes v join bid_players bp on bp.game_id = v.game_id and bp.user_id = v.candidate
    where v.game_id = p_game
    group by v.candidate, bp.picks, bp.money
    order by n desc, pk desc, m desc, random() limit 1) t;
  update bid_games set status = 'done', winner = w, updated_at = now() where id = p_game;
end $$;

create or replace function bid_vote(p_game bigint, p_candidate uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, false);
begin
  if g.status <> 'voting' then raise exception 'Voting is not open.'; end if;
  if not exists (select 1 from bid_players where game_id = p_game and user_id = auth.uid()) then raise exception 'Only players in the game can vote.'; end if;
  if not exists (select 1 from bid_players where game_id = p_game and user_id = p_candidate) then raise exception 'Pick a player in the game.'; end if;
  insert into bid_votes (game_id, voter, candidate) values (p_game, auth.uid(), p_candidate)
  on conflict (game_id, voter) do update set candidate = excluded.candidate;
  update bid_games set votes_in = (select count(*) from bid_votes where game_id = p_game), updated_at = now() where id = p_game;
  if (select count(*) from bid_votes where game_id = p_game) >= (select count(*) from bid_players where game_id = p_game) then
    perform bid_finish_voting(p_game);
  end if;
end $$;

create or replace function bid_close_voting(p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare g bid_games := bid_lock(p_game, true);
begin
  if g.status <> 'voting' then return; end if;
  if not exists (select 1 from bid_votes where game_id = p_game) then
    update bid_games set status = 'done', winner = null, updated_at = now() where id = p_game;
  else
    perform bid_finish_voting(p_game);
  end if;
end $$;

-- $10 to the winner of a game with 2+ players, at most 5 paid wins per player per day
create or replace function award_bid_win() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'done' and old.status <> 'done' and new.winner is not null and not new.awarded
     and (select count(*) from bid_players where game_id = new.id) >= 2 then
    new.awarded := true;
    if (select count(*) from coin_log where user_id = new.winner and reason = 'Won Bid Battle'
        and at >= date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York') < 5 then
      update profiles set coins = coins + 10 where id = new.winner;
      insert into coin_log (user_id, delta, reason) values (new.winner, 10, 'Won Bid Battle');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists award_bid_win on bid_games;
create trigger award_bid_win before update on bid_games for each row execute function award_bid_win();

-- internal helpers aren't callable from the site
revoke execute on function bid_lock(bigint, boolean), bid_touch(bigint), bid_finish_status(bigint), bid_finish_voting(bigint),
  award_bid_win(), bid_cleanup() from public, anon, authenticated;

-- retire the single site-wide game
drop trigger if exists award_game_win on game_state;
drop function if exists award_game_win(), cast_vote(uuid), close_voting(), end_game(), finish_voting(), game_settings(int, int, int, int),
  join_game(), open_lobby(int, int, int, int), pause_game(), place_bid(int), reset_game(), resolve_round(), resume_game(),
  set_game_pos(int, text), set_player_money(uuid, int), skip_round(), start_game(jsonb);
drop table if exists game_votes, game_players, game_state;

select cron.schedule('bid-cleanup', '*/10 * * * *', $$select public.bid_cleanup()$$);
