// Live check: does every database request the site makes actually work against the real database?
// Run: node tests/live-check.mjs   (GitHub Actions runs it on every push and once a day)
// 1. Finds every table read in js/*.js and runs it against the live API (catches bad tables, columns and joins).
// 2. Finds every database function the site calls, with its argument names, and asks the database to confirm them.
// 3. Checks the hourly BHL sync and the scheduled jobs are healthy.
// Exits with an error (so GitHub emails you) if anything is wrong.
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../js/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
const src = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, dir), "utf8")]));
const all = Object.values(src).join("\n");
const URL_ = /SUPA_URL='([^']+)'/.exec(all)[1], KEY = /SUPA_KEY='([^']+)'/.exec(all)[1];
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const problems = [], notes = [];

// ---- 1. table reads: from('t').select('cols') and the league page's q('t') helper (select *)
const reads = new Map();
for (const [f, s] of Object.entries(src)) {
  for (const m of s.matchAll(/from\('(\w+)'\)(?:\.select\('([^']*)'\))?/g)) reads.set(`${m[1]}|${m[2] ?? "*"}`, f);
  if (/const q=t=>sb\.from\(t\)\.select\('\*'\)/.test(s)) for (const m of s.matchAll(/\bq\('(\w+)'\)/g)) reads.set(`${m[1]}|*`, f);
}
for (const [k, f] of reads) {
  const [t, cols] = k.split("|");
  const r = await fetch(`${URL_}/rest/v1/${t}?select=${encodeURIComponent(cols)}&limit=1`, { headers: H });
  if (!r.ok) problems.push(`Reading "${t}" (select ${cols}) in ${f} fails: ${r.status} ${(await r.text()).slice(0, 300)}`);
}
notes.push(`${reads.size} table reads checked`);

// ---- 2. database function calls: rpc('fn',{...}), gcall('fn',{...}) or with a helper like gcfg()
const calls = new Map();
// keys of an object literal like {p_league:LG.id,p} (shorthand too), splitting only on top-level commas
const keysOf = (obj) => {
  const parts = [], body = obj.trim().slice(1, -1); let d = 0, cur = "";
  for (const ch of body) { if ("([{".includes(ch)) d++; if (")]}".includes(ch)) d--; if (ch === "," && d === 0) { parts.push(cur); cur = ""; } else cur += ch; }
  parts.push(cur);
  // a spread of a helper like ...gcfg() brings in that helper's keys
  const spread = parts.flatMap((p) => { const h = /^\s*\.\.\.(\w+)\(\)\s*$/.exec(p); return h ? helperKeys(h[1]) || [] : []; });
  return [...new Set([...spread, ...parts.map((p) => (/^\s*([A-Za-z_$][\w$]*)\s*(:|$)/.exec(p) || [])[1]).filter((k) => k && /^p(_|$)/.test(k))])];
};
const objAt = (s, i) => { let d = 0; for (let j = i; j < s.length; j++) { if (s[j] === "{") d++; else if (s[j] === "}" && --d === 0) return s.slice(i, j + 1); } return "{}"; };
const helperKeys = (name) => { const i = all.indexOf(`${name}=()=>`); if (i < 0) return null; const r = all.indexOf("return{", i); return r < 0 ? null : keysOf(objAt(all, r + 6)); };
for (const m of all.matchAll(/\b(rpc|gcall)\('(\w+)'(\s*,\s*)?/g)) {
  const fn = m[2], at = m.index + m[0].length;
  // Bid Battle's gcall() always adds p_game for the open game
  let args = m[1] === "gcall" ? ["p_game"] : [];
  if (m[3]) {
    if (all[at] === "{") args = [...new Set([...args, ...keysOf(objAt(all, at))])];
    else { const h = /^(\w+)\(\)/.exec(all.slice(at)); if (h) { const k = helperKeys(h[1]); if (k) args = [...new Set([...args, ...k])]; else problems.push(`Can't read the arguments of ${fn}(${h[1]}())`); } }
  }
  calls.set(fn + "|" + args.sort().join(","), { fn, args });
}
const rc = await fetch(`${URL_}/rest/v1/rpc/site_check`, { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ p_calls: [...calls.values()] }) });
if (!rc.ok) { problems.push(`site_check failed: ${rc.status} ${await rc.text()}`); }
else {
  const c = await rc.json();
  for (const b of c.bad_calls) problems.push(`The site calls ${b.fn}(${b.args.join(", ")}) but the database has no function that takes exactly those arguments`);
  notes.push(`${calls.size} function calls checked`);
  // ---- 3. health
  const age = c.synced_at ? (Date.now() - Date.parse(c.synced_at)) / 3600e3 : Infinity;
  if (age > 3) problems.push(`The BHL sync hasn't run for ${age === Infinity ? "ever" : age.toFixed(1) + " hours"} (it should run hourly)`);
  if (c.active_players < 20) problems.push(`Only ${c.active_players} players in the pool`);
  for (const j of c.jobs) {
    if (!j.active) problems.push(`Scheduled job ${j.job} is switched off`);
    if (j.last_status && j.last_status !== "succeeded" && j.last_status !== "running") problems.push(`Scheduled job ${j.job} last ended "${j.last_status}"`);
  }
  const e = c.last_engine_call;
  if (e && e.status_code && e.status_code >= 400) problems.push(`The last BHL sync call returned ${e.status_code}`);
  notes.push(`sync ${age.toFixed(1)}h ago, ${c.active_players} players, phase ${c.phase}, ${c.jobs.length} scheduled jobs`);
}

console.log(notes.join("\n"));
if (problems.length) { console.error("\nPROBLEMS:\n- " + problems.join("\n- ")); process.exit(1); }
console.log("\nAll good.");
