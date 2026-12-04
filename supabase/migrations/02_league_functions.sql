-- Multi-league rebuild, part 2: creating, joining and running a league (not the draft or scoring).

create or replace function me() returns profiles
language plpgsql security definer stable set search_path = public as $$
declare p profiles;
begin
  select * into p from profiles where id = auth.uid();
  if p.id is null or p.kicked then raise exception 'Log in first.'; end if;
  return p;
end $$;

create or replace function is_commish(l uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from leagues where id = l and owner = auth.uid()) or is_admin()
$$;

create or replace function log_league(l uuid, t text) returns void
language sql security definer set search_path = public as $$
  insert into league_log (league_id, text) values (l, left(t, 300))
$$;

create or replace function new_code() returns text
language plpgsql volatile set search_path = public as $$
declare c text; a text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  loop
    c := '';
    for i in 1..6 loop c := c || substr(a, 1 + floor(random() * length(a))::int, 1); end loop;
    exit when not exists (select 1 from leagues where invite_code = c);
  end loop;
  return c;
end $$;

create or replace function clean_name(t text, lo int, hi int, what text) returns text
language plpgsql immutable as $$
declare v text := btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g'));
begin
  if char_length(v) < lo or char_length(v) > hi then
    raise exception '% needs % to % characters.', what, lo, hi;
  end if;
  return v;
end $$;

create or replace function create_league(p_name text, p_visibility text, p_max_teams int, p_roster int,
  p_draft_type text, p_draft_at timestamptz, p_team_name text, p_scoring text default 'best') returns uuid
language plpgsql security definer set search_path = public as $$
declare u profiles := me(); l uuid; s site_state;
begin
  if (select count(*) from leagues where owner = u.id and status <> 'done') >= 5 then
    raise exception 'You can run up to 5 leagues at a time.';
  end if;
  select * into s from site_state where id = 1;
  insert into leagues (name, owner, visibility, invite_code, max_teams, roster_size, draft_type, draft_at, scoring, season_num)
  values (clean_name(p_name, 3, 40, 'A league name'), u.id,
    case when p_visibility = 'open' then 'open' else 'private' end, new_code(),
    greatest(2, least(coalesce(p_max_teams, 10), 16)), greatest(7, least(coalesce(p_roster, 10), 16)),
    case when p_draft_type = 'auction' then 'auction' else 'snake' end,
    case when p_draft_at > now() then p_draft_at end,
    case when p_scoring = 'all' then 'all' else 'best' end, s.season_num)
  returning id into l;
  insert into draft_state (league_id) values (l);
  insert into teams (league_id, user_id, name) values (l, u.id, clean_name(coalesce(nullif(p_team_name, ''), u.username || '''s team'), 1, 30, 'A team name'));
  perform log_league(l, u.username || ' created the league.');
  return l;
end $$;

create or replace function update_league(p_league uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare L leagues; n int;
begin
  select * into L from leagues where id = p_league for update;
  if L.id is null or not is_commish(p_league) then raise exception 'Only the commissioner can change settings.'; end if;
  select count(*) into n from teams where league_id = p_league;
  if p ? 'name' then update leagues set name = clean_name(p ->> 'name', 3, 40, 'A league name') where id = p_league; end if;
  if p ? 'visibility' then update leagues set visibility = case when p ->> 'visibility' = 'open' then 'open' else 'private' end where id = p_league; end if;
  if p ? 'new_code' then update leagues set invite_code = new_code() where id = p_league; end if;
  if L.status <> 'setup' then
    if p - 'name' - 'visibility' - 'new_code' <> '{}'::jsonb then raise exception 'Draft and roster settings are locked once the draft starts.'; end if;
    return;
  end if;
  update leagues set
    max_teams = case when p ? 'max_teams' then greatest(n, 2, least((p ->> 'max_teams')::int, 16)) else max_teams end,
    roster_size = case when p ? 'roster_size' then greatest(7, least((p ->> 'roster_size')::int, 16)) else roster_size end,
    draft_type = case when p ? 'draft_type' then (case when p ->> 'draft_type' = 'auction' then 'auction' else 'snake' end) else draft_type end,
    draft_at = case when p ? 'draft_at' then (case when nullif(p ->> 'draft_at', '') is null then null else greatest((p ->> 'draft_at')::timestamptz, now()) end) else draft_at end,
    pick_seconds = case when p ? 'pick_seconds' then greatest(15, least((p ->> 'pick_seconds')::int, 600)) else pick_seconds end,
    budget = case when p ? 'budget' then greatest(20, least((p ->> 'budget')::int, 1000)) else budget end,
    bid_seconds = case when p ? 'bid_seconds' then greatest(5, least((p ->> 'bid_seconds')::int, 60)) else bid_seconds end,
    scoring = case when p ? 'scoring' then (case when p ->> 'scoring' = 'all' then 'all' else 'best' end) else scoring end
  where id = p_league;
end $$;

-- Look up a league from an invite code (works for private leagues you are not in yet).
create or replace function league_by_code(p_code text) returns jsonb
language sql security definer stable set search_path = public as $$
  select jsonb_build_object('id', l.id, 'name', l.name, 'owner', p.username, 'teams', (select count(*) from teams where league_id = l.id),
    'max_teams', l.max_teams, 'status', l.status, 'draft_type', l.draft_type, 'draft_at', l.draft_at, 'visibility', l.visibility)
  from leagues l join profiles p on p.id = l.owner where l.invite_code = upper(btrim(p_code))
$$;

create or replace function join_league(p_league uuid, p_code text, p_team_name text) returns int
language plpgsql security definer set search_path = public as $$
declare u profiles := me(); L leagues; t int;
begin
  select * into L from leagues where id = p_league for update;
  if L.id is null then raise exception 'That league doesn''t exist.'; end if;
  if L.visibility = 'private' and upper(btrim(coalesce(p_code, ''))) <> L.invite_code and not is_admin() then
    raise exception 'That invite code is wrong.';
  end if;
  if exists (select 1 from teams where league_id = p_league and user_id = u.id) then raise exception 'You are already in this league.'; end if;
  if L.status <> 'setup' then raise exception 'This league has already drafted.'; end if;
  if (select count(*) from teams where league_id = p_league) >= L.max_teams then raise exception 'This league is full.'; end if;
  insert into teams (league_id, user_id, name)
  values (p_league, u.id, clean_name(coalesce(nullif(p_team_name, ''), u.username || '''s team'), 1, 30, 'A team name'))
  returning id into t;
  perform log_league(p_league, u.username || ' joined.');
  return t;
end $$;

create or replace function leave_league(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u profiles := me(); L leagues;
begin
  select * into L from leagues where id = p_league;
  if L.owner = u.id then raise exception 'The commissioner can''t leave. Delete the league instead.'; end if;
  if L.status <> 'setup' then raise exception 'You can only leave before the draft.'; end if;
  delete from teams where league_id = p_league and user_id = u.id;
  perform log_league(p_league, u.username || ' left.');
end $$;

create or replace function kick_team(p_team int) returns void
language plpgsql security definer set search_path = public as $$
declare T teams; L leagues;
begin
  select * into T from teams where id = p_team;
  select * into L from leagues where id = T.league_id;
  if L.id is null or not is_commish(L.id) then raise exception 'Only the commissioner can remove teams.'; end if;
  if T.user_id = L.owner then raise exception 'You can''t remove your own team.'; end if;
  if L.status <> 'setup' then raise exception 'Teams can only be removed before the draft.'; end if;
  delete from teams where id = p_team;
  perform log_league(L.id, T.name || ' was removed by the commissioner.');
end $$;

create or replace function delete_league(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_commish(p_league) then raise exception 'Only the commissioner can delete the league.'; end if;
  delete from leagues where id = p_league;
end $$;

create or replace function my_team(p_team int) returns teams
language plpgsql security definer stable set search_path = public as $$
declare T teams;
begin
  select * into T from teams where id = p_team;
  if T.id is null or T.user_id is distinct from auth.uid() then raise exception 'That isn''t your team.'; end if;
  return T;
end $$;

create or replace function rename_team(p_team int, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_team);
begin
  update teams set name = clean_name(p_name, 1, 30, 'A team name') where id = T.id;
end $$;

create or replace function set_team_logo(p_team int, p_logo text) returns void
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_team);
begin
  if p_logo is not null and p_logo <> '' and (length(p_logo) >= 200000 or not (p_logo like 'data:image/%' or p_logo like 'https://%')) then
    raise exception 'That image is too large or not an image.';
  end if;
  update teams set logo = nullif(p_logo, '') where id = T.id;
end $$;

-- ---------- Rosters and lineups ----------
-- A lineup is up to 6 starters: 3 skaters, 2 flex (skater or goalie), 1 goalie.
create or replace function lineup_ok(ids int[]) returns boolean
language sql stable set search_path = public as $$
  select count(*) <= 6 and count(*) filter (where goalie) <= 3 and count(*) filter (where not goalie) <= 5
  from bhl_players where id = any(ids)
$$;

-- Fills open lineup spots with the best players on the roster (season points so far, then last season):
-- a goalie first, then up to 3 skaters, then the 2 flex spots.
create or replace function auto_lineup(p_team int, p_keep int[]) returns int[]
language plpgsql stable set search_path = public as $$
declare res int[]; ranked int[]; gl boolean[]; sk int; g int; i int; step int;
begin
  select coalesce(array_agg(x), '{}') into res from (select distinct x from unnest(coalesce(p_keep, '{}')) x
    where exists (select 1 from rosters where team_id = p_team and player_id = x)) q;
  if not lineup_ok(res) then res := '{}'; end if;
  select count(*) filter (where not goalie), count(*) filter (where goalie) into sk, g from bhl_players where id = any(res);
  select coalesce(array_agg(id order by a desc, s desc, l desc, id), '{}'), coalesce(array_agg(goalie order by a desc, s desc, l desc, id), '{}')
    into ranked, gl from (
    select p.id, p.goalie, p.active a,
      (select coalesce(sum(pts), 0) from bhl_lines b join leagues lg on lg.id = ro.league_id where b.player_id = p.id and b.season_num = lg.season_num) s,
      case when p.last_gp > 0 then p.last_pts / p.last_gp else 0 end l
    from rosters ro join bhl_players p on p.id = ro.player_id where ro.team_id = p_team) q;
  for step in 1..3 loop
    for i in 1..coalesce(array_length(ranked, 1), 0) loop
      exit when sk + g >= 6;
      continue when ranked[i] = any(res);
      if step = 1 and gl[i] and g = 0 then res := res || ranked[i]; g := 1;
      elsif step = 2 and not gl[i] and sk < 3 then res := res || ranked[i]; sk := sk + 1;
      elsif step = 3 and ((gl[i] and g < 3) or (not gl[i] and sk < 5)) then
        res := res || ranked[i]; if gl[i] then g := g + 1; else sk := sk + 1; end if;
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
  if not lineup_ok(v) then raise exception 'A lineup has at most 6 starters: up to 5 skaters and up to 3 goalies (3 skaters, 2 flex, 1 goalie).'; end if;
  update teams set lineup = v where id = T.id;
  return jsonb_build_object('next_week', next_lineup_week(T.league_id));
end $$;

-- Free agents: add one, optionally dropping one to make room.
create or replace function add_drop(p_team int, p_add int, p_drop int) returns void
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_team); L leagues; n int; pn text; dn text;
begin
  select * into L from leagues where id = T.league_id for update;
  if L.status not in ('season') then raise exception 'Free agents open after the draft.'; end if;
  if p_drop is not null then
    if not exists (select 1 from rosters where team_id = T.id and player_id = p_drop) then raise exception 'That player isn''t on your team.'; end if;
    delete from rosters where team_id = T.id and player_id = p_drop;
    update teams set lineup = array_remove(lineup, p_drop) where id = T.id;
    update trades set status = 'canceled', decided_at = now() where league_id = L.id and status = 'pending' and (p_drop = any(give) or p_drop = any(get));
    select name into dn from bhl_players where id = p_drop;
  end if;
  if p_add is not null then
    if not exists (select 1 from bhl_players where id = p_add) then raise exception 'Unknown player.'; end if;
    if exists (select 1 from rosters where league_id = L.id and player_id = p_add) then raise exception 'Someone already has that player.'; end if;
    select count(*) into n from rosters where team_id = T.id;
    if n >= L.roster_size then raise exception 'Your roster is full. Drop someone first.'; end if;
    insert into rosters (league_id, player_id, team_id) values (L.id, p_add, T.id);
    select name into pn from bhl_players where id = p_add;
  end if;
  perform log_league(L.id, T.name || case when pn is not null then ' added ' || pn else '' end
    || case when pn is not null and dn is not null then ' and' else '' end || case when dn is not null then ' dropped ' || dn else '' end || '.');
end $$;

-- ---------- Trades ----------
create or replace function propose_trade(p_from int, p_to int, p_give int[], p_get int[]) returns void
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_from); O teams; L leagues;
begin
  select * into O from teams where id = p_to;
  select * into L from leagues where id = T.league_id;
  if O.league_id is distinct from T.league_id or O.id = T.id then raise exception 'Pick another team in your league.'; end if;
  if L.status <> 'season' then raise exception 'Trades open after the draft.'; end if;
  if coalesce(array_length(p_give, 1), 0) + coalesce(array_length(p_get, 1), 0) = 0 then raise exception 'Add at least one player.'; end if;
  if coalesce(array_length(p_give, 1), 0) > 5 or coalesce(array_length(p_get, 1), 0) > 5 then raise exception 'Up to 5 players each way.'; end if;
  if exists (select 1 from unnest(p_give) x where not exists (select 1 from rosters where team_id = T.id and player_id = x))
    or exists (select 1 from unnest(p_get) x where not exists (select 1 from rosters where team_id = O.id and player_id = x)) then
    raise exception 'Those players aren''t on those teams anymore.';
  end if;
  insert into trades (league_id, from_team, to_team, give, get) values (L.id, T.id, O.id, coalesce(p_give, '{}'), coalesce(p_get, '{}'));
end $$;

create or replace function respond_trade(p_trade bigint, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare X trades; L leagues; A teams; B teams; na int; nb int;
begin
  select * into X from trades where id = p_trade for update;
  if X.id is null or X.status <> 'pending' then raise exception 'That trade is no longer open.'; end if;
  select * into A from teams where id = X.from_team;
  select * into B from teams where id = X.to_team;
  select * into L from leagues where id = X.league_id for update;
  if p_action = 'cancel' then
    if A.user_id <> auth.uid() and not is_commish(L.id) then raise exception 'Only the team that sent it can cancel.'; end if;
    update trades set status = 'canceled', decided_at = now() where id = X.id; return;
  end if;
  if B.user_id <> auth.uid() then raise exception 'Only the team receiving the offer can answer it.'; end if;
  if p_action = 'decline' then update trades set status = 'declined', decided_at = now() where id = X.id; return; end if;
  if p_action <> 'accept' then raise exception 'Unknown action.'; end if;
  if exists (select 1 from unnest(X.give) x where not exists (select 1 from rosters where team_id = A.id and player_id = x))
    or exists (select 1 from unnest(X.get) x where not exists (select 1 from rosters where team_id = B.id and player_id = x)) then
    update trades set status = 'canceled', decided_at = now() where id = X.id;
    raise exception 'Those players have moved, so the trade was canceled.';
  end if;
  select count(*) into na from rosters where team_id = A.id;
  select count(*) into nb from rosters where team_id = B.id;
  if na - coalesce(array_length(X.give, 1), 0) + coalesce(array_length(X.get, 1), 0) > L.roster_size
    or nb - coalesce(array_length(X.get, 1), 0) + coalesce(array_length(X.give, 1), 0) > L.roster_size then
    raise exception 'A roster would go over % players. Drop someone first.', L.roster_size;
  end if;
  update rosters set team_id = B.id, acquired_at = now() where team_id = A.id and player_id = any(X.give);
  update rosters set team_id = A.id, acquired_at = now() where team_id = B.id and player_id = any(X.get);
  update teams set lineup = (select coalesce(array_agg(x), '{}') from unnest(lineup) x where not (x = any(X.give))) where id = A.id;
  update teams set lineup = (select coalesce(array_agg(x), '{}') from unnest(lineup) x where not (x = any(X.get))) where id = B.id;
  update trades set status = 'accepted', decided_at = now() where id = X.id;
  update trades set status = 'canceled', decided_at = now() where league_id = L.id and status = 'pending' and id <> X.id
    and (give && (X.give || X.get) or get && (X.give || X.get));
  perform log_league(L.id, A.name || ' and ' || B.name || ' made a trade.');
end $$;
