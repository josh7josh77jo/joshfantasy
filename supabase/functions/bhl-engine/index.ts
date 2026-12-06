// bhl-engine: keeps every fantasy league running by itself.
// Runs hourly (pg_cron). Reads public BHL data from blockey.net and hands it to the database (engine_sync):
//   - the player pool: everyone on a BHL roster for the upcoming season (or last season until rosters are posted)
//   - last season's fantasy totals, for rankings and auto-picks
//   - the season's weeks (BHL regular-season weeks, All-Star break skipped)
//   - every box-score line of the season, scored with the league's scoring rules
//   - Pro Blockey Focus grades and player positions (problockeyfocus.com/rankings), twice a day
//   - the NAMHL's top 10 point-getters (for the Bid Battle minigame), hourly
//   - Pick'em: the season's games once their teams are on the schedule, and their results, hourly
// The database then locks lineups, totals points, finishes weeks, sets playoffs and crowns champions.
const API = "https://blockey.net/api";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
// deno-lint-ignore no-explicit-any
type Any = any;
const n = (v: unknown) => (Number.isFinite(+(v as number)) ? +(v as number) : 0);
const r2 = (x: number) => Math.round(x * 100) / 100;
const isBreak = (label: string) => /all.?star/i.test(label);
const seasonNum = (s: Any) => +((/Season\s*(\d+)/i.exec(String(s.name || "")) || [])[1] || 0);
const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

async function get(path: string) {
  const r = await fetch(API + path, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`${path} returned ${r.status}`);
  return r.json();
}

// ---------- Scoring ----------
// Skaters: 10 per goal, 6 per assist, +4 per goal for on ice, -4 per goal against on ice, 1 per shot on goal, 0.05 per touch.
// Goalies: 4 per save, -8 per goal against. The goalie who played most of the game also gets +8 for a win, -8 for a loss, +10 for a shutout.
const SK = { g: 10, a: 6, gf: 4, ga: -4, sog: 1, tou: 0.05 };
const GO = { sv: 4, ga: -8, win: 8, loss: -8, so: 10 };
function scoreGame(b: Any) {
  const gd = b.gameData, out: Any[] = [];
  if (!gd || !Array.isArray(gd.teams) || gd.teams.length !== 2) return out;
  const T = gd.teams.map((t: Any) => ({
    ab: String(t.abbr || ""),
    gf: (t.periods || []).reduce((x: number, y: unknown) => x + n(y), 0),
    players: t.players || [],
    goalies: t.goalies || (t.goalie ? [t.goalie] : []),
  }));
  T.forEach((t: Any, i: number) => {
    const o = T[1 - i];
    for (const p of t.players) {
      const name = String(p.username || p.name || "").trim();
      if (!name) continue;
      const l = { g: n(p.g), a: n(p.a), sog: n(p.sog), gf: n(p.gf), ga: n(p.ga), tou: n(p.tou), toi: n(p.toi), hit: n(p.hit) };
      out.push({ name, g: false, team: t.ab, opp: o.ab, line: l, pts: r2(SK.g * l.g + SK.a * l.a + SK.gf * l.gf + SK.ga * l.ga + SK.sog * l.sog + SK.tou * l.tou) });
    }
    const main = t.goalies.reduce((m: Any, x: Any) => (n(x.toi) > (m ? n(m.toi) : -1) ? x : m), null);
    for (const g of t.goalies) {
      const name = String(g.username || g.name || "").trim();
      if (!name) continue;
      const isMain = main && (main.username || main.name) === (g.username || g.name);
      const win = t.gf > o.gf, so = isMain && o.gf === 0;
      const l = { sv: n(g.sv), sa: n(g.sa), ga: n(g.ga), toi: n(g.toi), w: isMain && win ? 1 : 0, l: isMain && !win ? 1 : 0, so: so ? 1 : 0 };
      out.push({ name, g: true, team: t.ab, opp: o.ab, line: l, pts: r2((isMain ? (win ? GO.win : GO.loss) + (so ? GO.so : 0) : 0) + GO.sv * l.sv + GO.ga * l.ga) });
    }
  });
  return out;
}

// BHL regular-season week number -> fantasy week (1..N), with each week's first and last game day.
function weeksOf(games: Any[]) {
  const by = new Map<number, { s: string; e: string }>();
  for (const g of games) {
    const label = String(g.week_label || "");
    const m = /Week\s*(\d+)/i.exec(label), d = String(g.game_date || "");
    if (!m || !d || isBreak(label) || g.is_playoff_game) continue;
    const w = +m[1], cur = by.get(w);
    by.set(w, cur ? { s: d < cur.s ? d : cur.s, e: d > cur.e ? d : cur.e } : { s: d, e: d });
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([bw, x], i) => ({ week: i + 1, bhl_week: bw, starts_on: x.s, ends_on: x.e }));
}

// ---------- Pro Blockey Focus rankings ----------
// The rankings page carries its data in the HTML (Next.js payload). The first "players" list is the full season;
// later lists are shorter game ranges. Grades exist only for qualified skaters (6+ games, 500+ touches).
async function pbfRankings() {
  const r = await fetch("https://problockeyfocus.com/rankings", { headers: { "user-agent": "JoshFantasyLeague/1.0 (fantasy draft rankings; twice a day)" } });
  if (!r.ok) throw new Error("rankings page returned " + r.status);
  const html = await r.text();
  let txt = "";
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) { try { txt += JSON.parse(m[1]); } catch { /* skip */ } }
  const a = txt.indexOf('"players":[');
  if (a < 0) throw new Error("no player list on the rankings page");
  let d = 0, j = a + 10;
  for (; j < txt.length; j++) { if (txt[j] === "[") d++; else if (txt[j] === "]" && --d === 0) break; }
  const list: Any[] = JSON.parse(txt.slice(a + 10, j + 1));
  const graded = list.filter((p) => p && p.username && typeof p.grade === "number" && !p.playoffs);
  const rank: Record<string, number> = {};
  graded.sort((x, y) => y.grade - x.grade);
  const players = graded.map((p) => ({
    name: String(p.username), uuid: p.uuid || null, pos: String(p.position || ""), rank: (rank[p.position] = (rank[p.position] || 0) + 1),
    grade: r2(p.grade), off: r2(n(p.offensiveGrade)), def: r2(n(p.defensiveGrade)), poss: r2(n(p.possessionGrade)),
  }));
  // Positions for everyone on the list (graded or not), so the site can tell forwards from defenders.
  const positions = list.filter((p) => p && p.username && p.position && !p.playoffs)
    .map((p) => ({ name: String(p.username), uuid: p.uuid || null, pos: String(p.position) }));
  const season = +((/Season (\d+)/.exec(txt) || [])[1] || 0) || null;
  return { players, positions, season };
}

// ---------- NAMHL top 10 point-getters (goals + assists, regular season, current NAMHL season) ----------
async function namhlTop() {
  const all: Any[] = ((await get("/seasons")).seasons || []).filter((s: Any) => s.league_id === "NAMHL");
  const cur = all.sort((a, b) => seasonNum(b) - seasonNum(a))[0];
  if (!cur) throw new Error("no NAMHL season");
  const boxes: Any[] = (await get("/box-scores?season_id=" + encodeURIComponent(cur.id))).box_scores || [];
  const t = new Map<string, Any>();
  for (const b of boxes) {
    const label = String(b.week_label || "");
    if (b.is_playoff_game || isBreak(label) || !/Week\s*\d+/i.test(label)) continue;
    for (const tm of (b.gameData && b.gameData.teams) || []) for (const p of tm.players || []) {
      const name = String(p.username || p.name || "").trim();
      if (!name) continue;
      const x = t.get(name.toLowerCase()) || { name, team: String(tm.abbr || ""), gp: 0, g: 0, a: 0 };
      x.gp++; x.g += n(p.g); x.a += n(p.a); x.team = String(tm.abbr || x.team);
      t.set(name.toLowerCase(), x);
    }
  }
  const top = [...t.values()].map((x) => ({ ...x, p: x.g + x.a }))
    .sort((a, b) => b.p - a.p || b.g - a.g || a.name.localeCompare(b.name)).slice(0, 10).map((x, i) => ({ ...x, rank: i + 1 }));
  return { top, season: seasonNum(cur) };
}

// "2026-12-04" + "19:30" (blockey.net times are US Eastern) -> an exact moment
function etMoment(date: string, time: string) {
  const [y, m, d] = date.split("-").map(Number), [hh, mm] = (time || "00:00").split(":").map(Number);
  const tz = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "short" })
    .formatToParts(new Date(Date.UTC(y, m - 1, d, 17))).find((p) => p.type === "timeZoneName")?.value;
  const off = tz === "EDT" ? 4 : 5;
  return new Date(Date.UTC(y, m - 1, d, hh + off, mm || 0)).toISOString();
}
const labelSort = (l: string) => { const w = /Week\s*(\d+)/i.exec(l), r = /Round\s*(\d+)/i.exec(l); return w ? +w[1] : r ? 100 + +r[1] : 50; };

// Pick'em games: every scheduled game with both teams set, with its result from the box scores (matched by game id,
// or by date and the two teams).
function pickemGames(games: Any[], boxes: Any[], team: (id: unknown) => string | null) {
  const byId = new Map<string, Any>(), byKey = new Map<string, Any>();
  for (const b of boxes) {
    const h = team(b.home_team_id || b.homeTeamId), a = team(b.away_team_id || b.awayTeamId);
    const hs = b.home_score ?? b.homeScore ?? b.homeScoreParsed, as = b.away_score ?? b.awayScore ?? b.awayScoreParsed;
    if (!h || !a || hs == null || as == null) continue;
    const r = { h, a, hs: +hs, as: +as };
    if (b.game_id || b.gameId) byId.set(String(b.game_id || b.gameId), r);
    byKey.set(`${b.game_date}|${[h, a].sort().join("|")}`, r);
  }
  const out: Any[] = [];
  for (const g of games) {
    const home = team(g.home_team_id), away = team(g.away_team_id), label = String(g.week_label || "");
    if (!home || !away || home === away || !g.game_date || !g.game_time || isBreak(label)) continue;
    const r = byId.get(String(g.id)) || byKey.get(`${g.game_date}|${[home, away].sort().join("|")}`);
    let hs = null, as = null, winner = null;
    if (r) { hs = r.h === home ? r.hs : r.as; as = r.h === home ? r.as : r.hs; winner = hs > as ? home : as > hs ? away : null; }
    out.push({ id: String(g.id), label, sort: labelSort(label), starts_at: etMoment(g.game_date, g.game_time), home, away, hs, as, winner, final: !!r });
  }
  return out;
}

async function sync(force: boolean) {
  const base = Deno.env.get("SUPABASE_URL")!, key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const auth = { Authorization: `Bearer ${key}`, apikey: key, "Content-Type": "application/json" };
  const st = ((await (await fetch(`${base}/rest/v1/site_state?id=eq.1&select=*`, { headers: auth })).json()) || [])[0] || {};
  if (!force && st.synced_at && Date.now() - Date.parse(st.synced_at) < 10 * 60_000) return { skipped: true, state: st };

  const target = +st.season_num || 30;
  const seasons: Any[] = ((await get("/seasons")).seasons || []).filter((s: Any) => s.league_id === "BHL");
  const tgt = seasons.find((s) => seasonNum(s) === target);
  const prev = seasons.find((s) => seasonNum(s) === target - 1);
  const teams: Any[] = (await get("/teams?league_id=BHL")).teams || [];
  const abbr = new Map(teams.map((t) => [String(t.id), String(t.abbreviation || t.abbr || "").toUpperCase()]));
  const bhlTeam = (id: unknown) => (id && abbr.has(String(id)) ? abbr.get(String(id))! : null);

  // ---- player pool
  const rostered = async (s: Any) => {
    const ps: Any[] = (await get("/players?season_id=" + encodeURIComponent(s.id))).players || [];
    const seen = new Map<string, Any>();
    for (const p of ps) {
      if (String(p.season_id || p.seasonId) !== String(s.id)) continue;
      const name = String(p.username || "").trim(), team = bhlTeam(p.team_id || p.teamId);
      const status = String(p.contract_status || p.contractStatus || "").toUpperCase();
      if (!name || !team || (status && status !== "ACTIVE")) continue;
      const pos = String(p.position || p.positions || "").toUpperCase();
      const g = pos.startsWith("G");
      seen.set(name.toLowerCase(), { name, uuid: p.player_uuid || p.uuid || null, g, pos: g ? "G" : pos.startsWith("D") ? "D" : "F", team });
    }
    return [...seen.values()];
  };
  let pool: Any[] = [], poolNum = 0;
  if (tgt) { pool = await rostered(tgt); poolNum = target; }
  if (pool.length < 40 && prev) { pool = await rostered(prev); poolNum = target - 1; }

  // ---- last season totals (refreshed twice a day)
  let last: Any[] | undefined;
  const needLast = force || !st.last_stats_at || Date.now() - Date.parse(st.last_stats_at) > 12 * 3600_000 || st.pool_season_num !== poolNum;
  if (prev && needLast) {
    const boxes: Any[] = (await get("/box-scores?season_id=" + encodeURIComponent(prev.id))).box_scores || [];
    const tot = new Map<string, Any>();
    for (const b of boxes) {
      const label = String(b.week_label || "");
      if (b.is_playoff_game || isBreak(label) || !/Week\s*\d+/i.test(label)) continue;
      for (const x of scoreGame(b)) {
        const k = x.name.toLowerCase(), t = tot.get(k) || { name: x.name, g: x.g, gp: 0, pts: 0, line: {} as Record<string, number> };
        t.gp++; t.pts = r2(t.pts + x.pts);
        for (const [f, v] of Object.entries(x.line)) if (f !== "toi") t.line[f] = r2((t.line[f] || 0) + (v as number));
        tot.set(k, t);
      }
    }
    last = [...tot.values()];
  }

  // ---- the fantasy season: weeks and box scores
  let weeks: Any[] = [], lines: Any[] = [], phase = "offseason", curWeek = 0, stats = false, tgtGames: Any[] = [], tgtBoxes: Any[] | null = null;
  let note = tgt ? "" : `Season ${target} isn't on blockey.net yet. The player pool uses Season ${target - 1} rosters until it is.`;
  if (tgt) {
    const games: Any[] = (await get("/games?season_id=" + encodeURIComponent(tgt.id))).games || [];
    tgtGames = games;
    weeks = weeksOf(games);
    if (!weeks.length) note = `Season ${target} is on blockey.net, but its schedule isn't posted yet.`;
    else {
      const today = todayET();
      phase = today < weeks[0].starts_on ? "preseason" : today > weeks[weeks.length - 1].ends_on ? "done" : "regular";
      curWeek = weeks.filter((w) => w.starts_on <= today).length;
      const wk = new Map(weeks.map((w) => [w.bhl_week, w.week]));
      const boxes: Any[] = (await get("/box-scores?season_id=" + encodeURIComponent(tgt.id))).box_scores || [];
      tgtBoxes = boxes;
      for (const b of boxes) {
        const label = String(b.week_label || ""), m = /Week\s*(\d+)/i.exec(label);
        if (!m || isBreak(label) || b.is_playoff_game || !wk.has(+m[1])) continue;
        for (const x of scoreGame(b)) lines.push({ ...x, game: String(b.id), week: wk.get(+m[1]), date: b.game_date || null });
      }
      stats = true;
      if (pool.length < 40) note = `Season ${target} rosters aren't posted yet, so the player pool still uses Season ${target - 1}.`;
    }
  }

  const body = {
    players: pool, last, weeks, lines,
    state: { season_id: tgt ? String(tgt.id) : null, pool_season_num: poolNum, phase, cur_week: curWeek, total_weeks: weeks.length,
      stats, note, season_finished: !!(tgt && tgt.is_finished) },
  };
  // ---- Pro Blockey Focus grades (twice a day; never stops the rest of the sync)
  let pbf: Any = "kept";
  if (force || !st.pbf_at || Date.now() - Date.parse(st.pbf_at) > 12 * 3600_000) {
    try {
      const pr = await pbfRankings();
      const rp = await fetch(`${base}/rest/v1/rpc/engine_pbf`, { method: "POST", headers: auth, body: JSON.stringify({ p: pr }) });
      pbf = rp.ok ? { graded: pr.players.length, positions: pr.positions.length, matched: await rp.json(), season: pr.season } : "save failed: " + rp.status + " " + (await rp.text()).slice(0, 200);
    } catch (e) { pbf = "skipped: " + String(e); }
  }

  // ---- NAMHL top 10 for Bid Battle (never stops the rest of the sync)
  let namhl: Any;
  try {
    const nt = await namhlTop();
    const rn = await fetch(`${base}/rest/v1/rpc/engine_namhl`, { method: "POST", headers: auth, body: JSON.stringify({ p: nt }) });
    namhl = rn.ok ? { season: nt.season, top: nt.top.map((x: Any) => `${x.name} ${x.p}`) } : "save failed: " + rn.status;
  } catch (e) { namhl = "skipped: " + String(e); }

  // ---- Pick'em: games appear once the schedule lists their teams (never stops the rest of the sync)
  let pickem: Any = "no Season " + target + " schedule yet";
  if (tgt) {
    try {
      if (tgtGames.some((g) => bhlTeam(g.home_team_id) && bhlTeam(g.away_team_id))) {
        const boxes = tgtBoxes ?? ((await get("/box-scores?season_id=" + encodeURIComponent(tgt.id))).box_scores || []);
        const pg = pickemGames(tgtGames, boxes, bhlTeam);
        const rp = await fetch(`${base}/rest/v1/rpc/engine_pickem`, { method: "POST", headers: auth, body: JSON.stringify({ p: { season: target, games: pg, complete: true } }) });
        pickem = rp.ok ? await rp.json() : "save failed: " + rp.status;
      }
    } catch (e) { pickem = "skipped: " + String(e); }
  }

  const r = await fetch(`${base}/rest/v1/rpc/engine_sync`, { method: "POST", headers: auth, body: JSON.stringify({ p: body }) });
  const out = await r.text();
  if (!r.ok) throw new Error("engine_sync: " + r.status + " " + out);
  return { synced: JSON.parse(out), pool: pool.length, poolSeason: poolNum, last: last ? last.length : "kept", weeks: weeks.length, lines: lines.length, phase, note, pbf, namhl, pickem };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const force = new URL(req.url).searchParams.get("force") === "1" &&
      (req.headers.get("authorization") || "") === `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`;
    const res = await sync(force);
    return new Response(JSON.stringify(res), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 502, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
