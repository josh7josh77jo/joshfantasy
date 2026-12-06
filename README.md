# Blockey Fantasy League

Fantasy hockey for the BHL (blockey.net). Anyone can create a private or open league, draft (snake or auction), and the season runs by itself from BHL box scores.

## What's on the site

- **Main menu** (`#/`): season status, create a league, join a league, my leagues, minigames, player pool, account.
- **Leagues**: private (invite code or link) or open (listed for anyone). The commissioner sets teams (2 to 16), roster size, draft type and time, and scoring.
- **Draft**: snake (timed picks, the order flips each round) or auction (nominate and bid with a budget). The database runs the clock; if time runs out the best player available is picked or nominated.
- **Season**: one fantasy week per BHL regular-season week. Lineups lock when a week starts (empty spots are filled with the team's best players). The last two weeks are playoffs (1v4, 2v3, then the final). Free agents and trades are open all season.
- **Pick'em** (`#/games/pickem`): pick the winner of each BHL game before it starts. Games appear once the blockey.net schedule lists both teams (bhl-engine, hourly); results come from box scores. Every correct pick pays $1 (once, when the game is graded) and a perfect week (every game that week right, 3+ games) pays $20 (`engine_pickem`). Late picks are refused. The Minigames page has a money leaderboard.
- **Coins and shop** (`#/shop`, the coin button in the top right): winning a Bid Battle against at least one other player pays $10 virtual coins (paid by a database trigger, once per game, up to 5 paid wins a day). Coins buy animated avatar decorations (Neon Teal, Neon Red, Frostbite, Gilded, Inferno, Overcharged, BFL Spin, Champion, Galaxy: a frame on your team pictures in every league) and the $30 unlock that lets you change your team pictures (needed by everyone, admins included). Items and prices are in the `shop_items` table.
- **Lineups and positions**: 6 starters: 3 forwards, 1 defender, 1 flex (forward or defender), 1 goalie. Players only start at their own position (`bhl_players.fpos`, set by a trigger): Pro Blockey Focus's position when it lists the player (C/W = forward, D = defender; refreshed twice a day for everyone on its rankings page, kept in `pbf_position`), otherwise the BHL roster position. Auto-picks and NPCs draft so every team can fill those spots.
- **NPC teams**: before the draft the commissioner can add computer teams (League home → Add an NPC team / Fill open spots). NPCs draft by themselves (snake: best player left, keeping room for a goalie; auction: they nominate and bid up to `npc_value()`), get a 2-second clock on their turns, set lineups automatically each week and can't be traded with. `sim_draft()` lets the commissioner finish the whole draft instantly (every team drafts like an NPC). Teams have `is_bot` and a null `user_id`.
- **Minigames**: Bid Battle lobbies (`#/games/bid`, one game at `#/games/bid/<id>`). Anyone signed in can host one lobby at a time and runs it: settings, start, pause, skip, end bidding, close voting, remove players, close the game (site admins can do this in any lobby). Tables `bid_games`, `bid_players`, `bid_votes`; lobbies idle for 3 hours are closed by the `bid-cleanup` job. Winning pays $10 with at least 2 players, up to 5 paid wins a day per person. Players who can come up: BHL players with more than 3 games last season, plus the NAMHL's top 10 point-getters this season (goals + assists, regular season; kept current by bhl-engine). The database refuses to start a game with anyone else.

## Scoring

- Skaters: 10 per goal, 6 per assist, 1 per shot on goal, +4 per goal for on ice, -4 per goal against on ice, 0.05 per touch.
- Goalies: 4 per save, -8 per goal against; the goalie who played most of the game also gets +8 for a win, -8 for a loss and +10 for a shutout.
- The numbers live at the top of `supabase/functions/bhl-engine/index.ts` (SK and GO).

## Draft rankings

Player tables (player pool, free agents, draft room) show a **PBF** column: the overall grade and position rank from [Pro Blockey Focus](https://problockeyfocus.com/rankings), and can be sorted by it. bhl-engine reads that page twice a day (`engine_pbf`). Pro Blockey Focus grades skaters at C, W and D after 6 games and 500 touches; goalies aren't graded.
- Each starter's best game of the week counts, or every game if the league picks that.

## How it runs by itself

- `supabase/functions/bhl-engine`: runs hourly. Reads blockey.net and loads the player pool (the newest season's rosters, or last season's until they're posted), last season's totals, the season's weeks and every box-score line, then calls `engine_sync()` in the database.
- Scheduled jobs (pg_cron): `draft-clock` every minute (starts drafts at their set time, handles expired clocks), `bhl-engine-hourly`, and `run-leagues` hourly (locks lineups, scores weeks, finishes weeks, sets playoffs, crowns champions).
- When the season is over and every league is finished, the site moves on to the next season number by itself.
- `supabase/functions/bhl-stats`: the older relay, still used to publish BHL team logos to storage.

## Files

- `index.html`, `css/`, `js/`: the site (no build step). `js/core.js` (data, accounts, main menu), `js/league.js` (league pages), `js/draft.js` (draft rooms), `js/bid.js` (minigames), `js/main.js` (start-up).
- `supabase/migrations/`: the database, in order.

## Hosting

GitHub Pages from `main`, folder `/`. The Supabase project URL and publishable key are in `js/core.js`; row-level security decides who can read what, and every change goes through database functions.

Make someone a site admin (can run any Bid Battle lobby and manage any league):

    update profiles set is_admin = true where username = 'their-username';

## Checks (so a broken page never reaches anyone silently)

- `tests/live-check.mjs` reads the site's code, finds every database read and function call, and runs them against the real database (the database function `site_check` confirms each function and its arguments). It also fails if the hourly BHL sync stops or a scheduled job fails.
- `tests/ui_test.py` opens every page against a stand-in database and fails on any script error.
- `.github/workflows/site-check.yml` runs both on every push to `main`, every day, and on demand. A failed run emails the repo owner.
- On the site itself, a failed load shows a red "Something didn't load" banner; an empty list never stands in for an error.
