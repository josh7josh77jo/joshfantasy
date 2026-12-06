-- Fix accepting trades: the trade variable was named X, which clashed with the "x" column alias
-- (Postgres names are case-insensitive), so every accept failed with 'column reference "x" is ambiguous'.
create or replace function respond_trade(p_trade bigint, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare tr trades; L leagues; A teams; B teams; na int; nb int;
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
  if exists (select 1 from unnest(tr.give) v(pid) where not exists (select 1 from rosters r where r.team_id = A.id and r.player_id = v.pid))
    or exists (select 1 from unnest(tr.get) v(pid) where not exists (select 1 from rosters r where r.team_id = B.id and r.player_id = v.pid)) then
    update trades set status = 'canceled', decided_at = now() where id = tr.id;
    raise exception 'Those players have moved, so the trade was canceled.';
  end if;
  select count(*) into na from rosters where team_id = A.id;
  select count(*) into nb from rosters where team_id = B.id;
  if na - coalesce(array_length(tr.give, 1), 0) + coalesce(array_length(tr.get, 1), 0) > L.roster_size
    or nb - coalesce(array_length(tr.get, 1), 0) + coalesce(array_length(tr.give, 1), 0) > L.roster_size then
    raise exception 'A roster would go over % players. Drop someone first.', L.roster_size;
  end if;
  update rosters set team_id = B.id, acquired_at = now() where team_id = A.id and player_id = any(tr.give);
  update rosters set team_id = A.id, acquired_at = now() where team_id = B.id and player_id = any(tr.get);
  -- players who left come out of the lineups; empty spots are filled when the next week starts
  update teams set lineup = (select coalesce(array_agg(v.pid), '{}') from unnest(teams.lineup) v(pid) where not (v.pid = any(tr.give))) where id = A.id;
  update teams set lineup = (select coalesce(array_agg(v.pid), '{}') from unnest(teams.lineup) v(pid) where not (v.pid = any(tr.get))) where id = B.id;
  update trades set status = 'accepted', decided_at = now() where id = tr.id;
  update trades set status = 'canceled', decided_at = now() where league_id = L.id and status = 'pending' and id <> tr.id
    and (give && (tr.give || tr.get) or get && (tr.give || tr.get));
  perform log_league(L.id, A.name || ' and ' || B.name || ' made a trade.');
end $$;
