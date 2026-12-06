-- Trades that would put a roster over the limit: each side picks who to drop.
-- The team sending the offer picks its drops when it sends it; the team accepting picks its drops when it accepts.
alter table trades add column if not exists from_drop int[] not null default '{}';
alter table trades add column if not exists to_drop int[] not null default '{}';

drop function if exists propose_trade(int, int, int[], int[]);
create or replace function propose_trade(p_from int, p_to int, p_give int[], p_get int[], p_drop int[] default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_from); O teams; L leagues; give int[] := coalesce(p_give, '{}'); get_ int[] := coalesce(p_get, '{}');
  drp int[] := coalesce(p_drop, '{}'); n int; over int;
begin
  select * into O from teams where id = p_to;
  select * into L from leagues where id = T.league_id;
  if O.league_id is distinct from T.league_id or O.id = T.id then raise exception 'Pick another team in your league.'; end if;
  if O.is_bot then raise exception 'NPC teams don''t trade.'; end if;
  if L.status <> 'season' then raise exception 'Trades open after the draft.'; end if;
  if cardinality(give) + cardinality(get_) = 0 then raise exception 'Add at least one player.'; end if;
  if cardinality(give) > 5 or cardinality(get_) > 5 then raise exception 'Up to 5 players each way.'; end if;
  if exists (select 1 from unnest(give || drp) v(pid) where not exists (select 1 from rosters r where r.team_id = T.id and r.player_id = v.pid))
    or exists (select 1 from unnest(get_) v(pid) where not exists (select 1 from rosters r where r.team_id = O.id and r.player_id = v.pid)) then
    raise exception 'Those players aren''t on those teams anymore.';
  end if;
  if drp && give then raise exception 'You can''t drop a player you''re trading away.'; end if;
  select count(*) into n from rosters where team_id = T.id;
  over := n - cardinality(give) + cardinality(get_) - L.roster_size;
  if over > cardinality(drp) then raise exception 'This trade puts you at % players (limit %). Pick % to drop.', n - cardinality(give) + cardinality(get_), L.roster_size, over; end if;
  if cardinality(drp) > greatest(over, 0) then raise exception 'You only need to drop %.', greatest(over, 0); end if;
  insert into trades (league_id, from_team, to_team, give, get, from_drop) values (L.id, T.id, O.id, give, get_, drp);
end $$;
grant execute on function propose_trade(int, int, int[], int[], int[]) to authenticated;

drop function if exists respond_trade(bigint, text);
create or replace function respond_trade(p_trade bigint, p_action text, p_drop int[] default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare tr trades; L leagues; A teams; B teams; na int; nb int; drp int[] := coalesce(p_drop, '{}'); over int;
begin
  select * into tr from trades where id = p_trade for update;
  if tr.id is null or tr.status <> 'pending' then raise exception 'That trade is no longer open.'; end if;
  select * into A from teams where id = tr.from_team;
  select * into B from teams where id = tr.to_team;
  select * into L from leagues where id = tr.league_id for update;
  if p_action = 'cancel' then
    if A.user_id is distinct from auth.uid() and not is_commish(L.id) then raise exception 'Only the team that sent it can cancel.'; end if;
    update trades set status = 'canceled', decided_at = now() where id = tr.id; return;
  end if;
  if B.user_id is distinct from auth.uid() then raise exception 'Only the team receiving the offer can answer it.'; end if;
  if p_action = 'decline' then update trades set status = 'declined', decided_at = now() where id = tr.id; return; end if;
  if p_action <> 'accept' then raise exception 'Unknown action.'; end if;
  if L.status <> 'season' then raise exception 'Trades are closed.'; end if;
  if exists (select 1 from unnest(tr.give || tr.from_drop) v(pid) where not exists (select 1 from rosters r where r.team_id = A.id and r.player_id = v.pid))
    or exists (select 1 from unnest(tr.get) v(pid) where not exists (select 1 from rosters r where r.team_id = B.id and r.player_id = v.pid)) then
    update trades set status = 'canceled', decided_at = now() where id = tr.id;
    raise exception 'Those players have moved, so the trade was canceled.';
  end if;
  if exists (select 1 from unnest(drp) v(pid) where not exists (select 1 from rosters r where r.team_id = B.id and r.player_id = v.pid)) then
    raise exception 'You can only drop players on your team.';
  end if;
  if drp && tr.get then raise exception 'You can''t drop a player you''re trading away.'; end if;
  select count(*) into na from rosters where team_id = A.id;
  select count(*) into nb from rosters where team_id = B.id;
  over := nb - cardinality(tr.get) + cardinality(tr.give) - L.roster_size;
  if over > cardinality(drp) then raise exception 'This trade puts you at % players (limit %). Pick % to drop.', nb - cardinality(tr.get) + cardinality(tr.give), L.roster_size, over; end if;
  if cardinality(drp) > greatest(over, 0) then raise exception 'You only need to drop %.', greatest(over, 0); end if;
  if na - cardinality(tr.give) + cardinality(tr.get) - cardinality(tr.from_drop) > L.roster_size then
    raise exception '% would go over % players, so this offer can''t go through.', A.name, L.roster_size;
  end if;
  delete from rosters where team_id = A.id and player_id = any(tr.from_drop);
  delete from rosters where team_id = B.id and player_id = any(drp);
  update rosters set team_id = B.id, acquired_at = now() where team_id = A.id and player_id = any(tr.give);
  update rosters set team_id = A.id, acquired_at = now() where team_id = B.id and player_id = any(tr.get);
  -- players who left come out of the lineups; empty spots are filled when the next week starts
  update teams set lineup = (select coalesce(array_agg(v.pid), '{}') from unnest(teams.lineup) v(pid) where not (v.pid = any(tr.give || tr.from_drop))) where id = A.id;
  update teams set lineup = (select coalesce(array_agg(v.pid), '{}') from unnest(teams.lineup) v(pid) where not (v.pid = any(tr.get || drp))) where id = B.id;
  update trades set status = 'accepted', decided_at = now(), to_drop = drp where id = tr.id;
  update trades set status = 'canceled', decided_at = now() where league_id = L.id and status = 'pending' and id <> tr.id
    and (give && (tr.give || tr.get || tr.from_drop || drp) or get && (tr.give || tr.get || tr.from_drop || drp)
      or from_drop && (tr.give || tr.get || tr.from_drop || drp));
  perform log_league(L.id, A.name || ' and ' || B.name || ' made a trade.');
end $$;
grant execute on function respond_trade(bigint, text, int[]) to authenticated;
