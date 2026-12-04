-- Part 8: self-check used by tests/live-check.mjs (runs on every push and daily in GitHub Actions).
-- Read-only. Given the database functions the site calls (name + argument names), reports any that don't exist
-- or don't take those arguments, plus the health of the hourly BHL sync and the scheduled jobs.
create or replace function site_check(p_calls jsonb) returns jsonb
language plpgsql security definer stable set search_path = public as $$
declare c jsonb; bad jsonb := '[]'; ok boolean; s site_state; jobs jsonb; engine jsonb;
begin
  for c in select value from jsonb_array_elements(coalesce(p_calls, '[]')) loop
    select exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = c ->> 'fn'
        -- every argument the site sends is a parameter of the function
        and not exists (select 1 from jsonb_array_elements_text(coalesce(c -> 'args', '[]')) a
                        where a not in (select unnest(coalesce(p.proargnames, '{}'))))
        -- every parameter without a default is sent by the site
        and not exists (select 1 from unnest(coalesce(p.proargnames, '{}')) with ordinality an(nm, i)
                        where i <= p.pronargs - p.pronargdefaults
                          and an.nm not in (select jsonb_array_elements_text(coalesce(c -> 'args', '[]'))))
    ) into ok;
    if not ok then bad := bad || jsonb_build_array(c); end if;
  end loop;
  select * into s from site_state where id = 1;
  select coalesce(jsonb_agg(jsonb_build_object('job', j.jobname, 'active', j.active,
      'last_status', (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1),
      'last_run', (select d.start_time from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1))), '[]')
    into jobs from cron.job j;
  select to_jsonb(r) into engine from (select status_code, left(coalesce(error_msg, ''), 200) error, created
    from net._http_response order by created desc limit 1) r;
  return jsonb_build_object('bad_calls', bad, 'synced_at', s.synced_at, 'phase', s.phase,
    'active_players', (select count(*) from bhl_players where active), 'jobs', jobs, 'last_engine_call', engine);
end $$;
grant execute on function site_check(jsonb) to anon, authenticated;
