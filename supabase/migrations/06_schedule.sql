-- Multi-league rebuild, part 6: the schedule.
-- Every minute: start drafts whose time has come and move expired draft clocks along.
-- Hourly at :07: the bhl-engine function syncs BHL rosters, schedule and box scores, then runs every league.
-- Hourly at :37: run the leagues again (locks lineups as soon as a week starts, even between syncs).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('draft-clock', '* * * * *', $$select public.draft_tick_all()$$);
select cron.schedule('bhl-engine-hourly', '7 * * * *', $$select net.http_get('https://rtojwnsdodcoyhlnuusy.supabase.co/functions/v1/bhl-engine', timeout_milliseconds => 120000)$$);
select cron.schedule('run-leagues', '37 * * * *', $$select public.run_leagues()$$);
