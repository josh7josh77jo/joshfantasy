/* Blockey Fantasy League: one league (overview, matchup, schedule, team, free agents, trades, settings). */
let LG=null,LBUSY=false;
/* who you are in this league, worked out from your login every time the page draws */
function syncMe(){if(!LG||!LG.teams)return;LG.my=ME?LG.teams.find(t=>t.user_id==ME.id)||null:null;LG.commish=!!ME&&!!LG.league&&(LG.league.owner==ME.id||ADM);
  LG.pendingIn=LG.my&&LG.trades?LG.trades.filter(x=>x.status=='pending'&&x.to_team==LG.my.id).length:0}
async function loadLeague(id,light){if(!sb||!id||LBUSY||!LOADED)return;LBUSY=true;
  try{
    const q=t=>sb.from(t).select('*').eq('league_id',id);
    const parts=light?[sb.from('leagues').select('*').eq('id',id).maybeSingle(),q('teams'),q('rosters'),q('draft_state').maybeSingle(),q('draft_picks').order('pick_no')]
      :[sb.from('leagues').select('*').eq('id',id).maybeSingle(),q('teams'),q('rosters'),q('draft_state').maybeSingle(),q('draft_picks').order('pick_no'),
        q('week_lineups'),q('matchups'),q('trades').order('created_at',{ascending:false}).limit(60),sb.from('league_log').select('*').eq('league_id',id).order('at',{ascending:false}).limit(25)];
    const R=await Promise.all(parts);
    if(!noteErr('league',...R))return;   /* a failed request is reported, never shown as "league not found" */
    if(!R[0].data){LG={id,missing:true};return}
    const old=LG&&LG.id==id?LG:{};
    const G={...old,id,missing:false,league:R[0].data,teams:(R[1].data||[]).sort((a,b)=>a.id-b.id),rosters:R[2].data||[],draft:R[3].data,picks:R[4].data||[]};
    if(!light){G.wl=R[5].data||[];G.mu=R[6].data||[];G.trades=R[7].data||[];G.log=R[8].data||[]}
    G.T={};G.teams.forEach(t=>G.T[t.id]=t);G.byTeam={};G.owner={};
    G.teams.forEach(t=>G.byTeam[t.id]=[]);G.rosters.forEach(r=>{(G.byTeam[r.team_id]=G.byTeam[r.team_id]||[]).push(r.player_id);G.owner[r.player_id]=r.team_id});
    G.my=ME?G.teams.find(t=>t.user_id==ME.id)||null:null;
    G.commish=!!ME&&(G.league.owner==ME.id||ADM);
    G.pendingIn=G.my&&G.trades?G.trades.filter(x=>x.status=='pending'&&x.to_team==G.my.id).length:0;
    const ch=JSON.stringify([LG&&LG.league,LG&&LG.teams,LG&&LG.rosters,LG&&LG.draft,LG&&LG.picks,LG&&LG.mu,LG&&LG.wl,LG&&LG.trades])!==JSON.stringify([G.league,G.teams,G.rosters,G.draft,G.picks,G.mu,G.wl,G.trades]);
    LG=G;if(ch)soft();
  }catch(e){}finally{LBUSY=false}}
setInterval(()=>{const r=parse();if(r.page!='league')return;const fast=r.tab=='draft'||(LG&&LG.league&&LG.league.status=='drafting');
  if(fast)loadLeague(r.id,true);},1500);
setInterval(()=>{const r=parse();if(r.page=='league')loadLeague(r.id)},8000);

/* ---------- helpers ---------- */
const tname=id=>LG&&LG.T[id]?LG.T[id].name:'Team';
/* who runs a team: a person, or NPC for a computer team */
const owner=t=>t&&t.is_bot?'NPC (computer)':uname(t&&t.user_id);
const tlogo=(id,cls)=>{const t=LG&&LG.T[id];const a=avatar(t?t.name:'?',t&&t.logo,cls);return t?decorate(t.user_id,a):a};
const tlink=id=>`<a class='tl' href='#/l/${LG.id}/team/${id}'>${tlogo(id)}<span>${esc(tname(id))}</span></a>`;
const todayET=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date());
const wk=w=>WEEKS.find(x=>x.week==w);
function weekLabel(w){const x=wk(w),pw=playoffWeeks();const k=pw.length==2?(w==pw[0]?'Semifinals':w==pw[1]?'Final':''):pw.length==1&&w==pw[0]?'Final':'';
  return `Week ${w}${k?' · '+k:''}${x?' · '+day(x.starts_on)+'–'+day(x.ends_on):''}`}
function playoffWeeks(){const tot=WEEKS.length,n=LG?LG.teams.length:0;if(tot<3)return [];return n>=4?[tot-1,tot]:[tot]}
function nextWeek(){const t=todayET();return WEEKS.find(w=>w.starts_on>t)}
function curWeek(){const t=todayET();let c=null;WEEKS.forEach(w=>{if(w.starts_on<=t)c=w});return c}
function standingsData(){const s={};LG.teams.forEach(t=>s[t.id]={id:t.id,w:0,l:0,pf:0,pa:0,res:[]});
  (LG.mu||[]).filter(m=>m.kind=='reg'&&m.final).sort((a,b)=>a.week-b.week).forEach(m=>{const A=s[m.team_a],B=s[m.team_b];if(!A||!B)return;
    A.pf+=+m.pts_a;A.pa+=+m.pts_b;B.pf+=+m.pts_b;B.pa+=+m.pts_a;const aw=m.winner==m.team_a;A[aw?'w':'l']++;B[aw?'l':'w']++;A.res.push(aw);B.res.push(!aw)});
  const L=Object.values(s);L.forEach(x=>{let k=0;for(let i=x.res.length-1;i>=0&&x.res[i]===x.res[x.res.length-1];i--)k++;x.st=x.res.length?(x.res[x.res.length-1]?'W':'L')+k:'–'});
  return L.sort((a,b)=>b.w-a.w||b.pf-a.pf||a.id-b.id)}
/* lineup: 3 forwards, 1 defender, 1 flex (forward or defender), 1 goalie. Players only start at their own position. */
const SLOTN={F:'Forward',D:'Defender',FLEX:'Flex (forward or defender)',G:'Goalie'};
/* starters -> [slot, player] in screen order */
function slots(ids){const P=ids.map(pl).filter(Boolean).sort((a,b)=>value(b.id)-value(a.id)),F=P.filter(p=>p.pos=='F'),D=P.filter(p=>p.pos=='D'),G=P.filter(p=>p.pos=='G'),pad=(a,n)=>[...a,...Array(Math.max(0,n-a.length)).fill(null)];
  const fx=[...F.slice(3),...D.slice(1)].sort((a,b)=>value(b.id)-value(a.id)).slice(0,1);
  return [...pad(F.slice(0,3),3).map(p=>['F',p]),...pad(D.slice(0,1),1).map(p=>['D',p]),...pad(fx,1).map(p=>['FLEX',p]),...pad(G.slice(0,1),1).map(p=>['G',p])]}
/* would these starters fit the lineup? */
function fits(ids){const P=ids.map(pl).filter(Boolean),c=k=>P.filter(p=>p.pos==k).length;return P.length<=6&&c('G')<=1&&c('F')<=4&&c('D')<=2&&c('F')+c('D')<=5}
/* which open spot a bench player would go into, or null */
function openSlot(lineup,p){if(!fits([...lineup,p.id]))return null;const S=slots([...lineup,p.id]).find(([,x])=>x&&x.id==p.id);return S?S[0]:null}
const value=id=>seasonPts(id)*1000+lastPpg(pl(id));
function bestLineup(ids){const P=ids.map(pl).filter(p=>p&&p.active).sort((a,b)=>value(b.id)-value(a.id)),out=[];
  const add=(k,n)=>P.filter(p=>p.pos==k&&!out.includes(p.id)).slice(0,n).forEach(p=>out.push(p.id));
  add('G',1);add('F',3);add('D',1);const fx=P.find(p=>p.pos!='G'&&!out.includes(p.id));if(fx)out.push(fx.id);return out}

/* ---------- page shell ---------- */
function leaguePage(){
  if(!LG||LG.id!=ROUTE.id)return `<div class='empty'>Loading the league…</div>`;
  if(LG.missing)return `<h2>League not found</h2><div class='empty'>This league doesn't exist, or it's private. If someone invited you, use their invite code on <a href='#/find'>Join a league</a>.</div>`;
  const L=LG.league,n=LG.teams.length,st={setup:'Signing up',drafting:'Drafting',season:'In season',done:'Finished'}[L.status];
  const head=`<div class='lhead'>${avatar(L.name,null,'h')}<div><h2>${esc(L.name)}</h2><div class='chips'><span class='pbadge'>${st}</span><span class='pbadge out'>${L.visibility=='open'?'Open league':'Private league'}</span><span class='pbadge out'>${L.draft_type=='auction'?'Auction':'Snake'} draft</span><span class='pbadge out'>${n}/${L.max_teams} teams</span><span class='pbadge out'>Commissioner: ${esc(uname(L.owner))}</span></div></div></div>`;
  const tabs={home:overview,matchup:matchupTab,schedule:scheduleTab,team:teamTab,players:faTab,draft:draftTab,trades:tradeTab,settings:settingsTab};
  return head+msgHtml()+(tabs[ROUTE.tab]||overview)()+sheet()}

/* ---------- overview ---------- */
function inviteBox(){const L=LG.league,link=location.origin+location.pathname.replace(/[^/]*$/,'')+'join.html?c='+L.invite_code;
  return `<div class='game invite'><div><span class='eyebrow'>Invite code</span><b class='code'>${esc(L.invite_code)}</b></div><div class='tools'><button data-copy='${esc(link)}'>Copy invite link</button><button data-copy='${esc(L.invite_code)}'>Copy code</button></div><p class='note'>${L.visibility=='open'?'This league is open, so anyone can also join it from Join a league.':'Only people with this code or link can join.'} People can join until the draft starts.</p></div>`}
function membersList(){const L=LG.league;return `<div class='members'>${LG.teams.map(t=>`<div class='p'>${tlogo(t.id)}<span class='n'>${esc(t.name)}<small>${esc(owner(t))}${t.user_id==L.owner?' · Commissioner':''}</small></span>${LG.commish&&L.status=='setup'&&t.user_id!=L.owner?`<button class='mini' data-kick='${t.id}'>${CONF=='kick'+t.id?'Confirm':'Remove'}</button>`:''}</div>`).join('')}${Array.from({length:Math.max(0,L.max_teams-LG.teams.length)}).map(()=>`<div class='p open'><span class='lg av' style='--h:0'>+</span><span class='n note'>Open spot</span></div>`).join('')}</div>`+(LG.commish&&L.status=='setup'&&LG.teams.length<L.max_teams?`<div class='tools'><button data-npc='1'>Add an NPC team</button><button data-npc='${L.max_teams-LG.teams.length}'>Fill ${plural(L.max_teams-LG.teams.length,'open spot')} with NPCs</button><span class='note'>NPC teams are run by the computer. They draft by themselves, set their own lineups and don't trade.</span></div>`:'')}
function draftInfo(){const L=LG.league;
  return `<div class='game'><span class='eyebrow'>The draft</span><h3 style='margin:6px 0'>${L.draft_type=='auction'?'Auction draft':'Snake draft'} · ${L.roster_size} players per team</h3>
  <p class='note'>${L.draft_at?`Starts by itself ${when(L.draft_at)} (in ${until(L.draft_at)}).`:'No draft time yet. '+(LG.commish?'Set one in League settings, or start it yourself.':'The commissioner will set one.')} ${L.draft_type=='auction'?`Every team gets $${L.budget}. Teams take turns nominating a player, and every bid resets the clock to ${L.bid_seconds} seconds.`:`${L.pick_seconds} seconds per pick. The order is random and flips every round.`} If the clock runs out, the best player available is picked for you.</p>
  ${LG.commish?`<div class='tools'><button class='primary' data-ldraft ${LG.teams.length<2?'disabled':''}>Start the draft now</button><button data-dsim ${LG.teams.length<2?'disabled':''}>${CONF=='sim'?'Confirm: simulate the whole draft':'Simulate the whole draft'}</button>${LG.teams.length<2?`<span class='note'>You need at least 2 teams.</span>`:''}</div>`:''}</div>`}
function overview(){const L=LG.league;
  if(L.status=='setup'){
    const join=!LG.my?(ME?(L.visibility=='open'?`<div class='tools'><button class='primary' data-join='${L.id}'>Join this league</button></div>`:`<div class='empty'>This is a private league. Ask the commissioner for the invite code.</div>`):needLogin('join')):'';
    return join+`<div class='two'>${draftInfo()}${LG.my?inviteBox():''}</div><h3>Teams (${LG.teams.length} of ${L.max_teams})</h3>${membersList()}`+activity()}
  if(L.status=='drafting')return `<a class='banner' href='#/l/${L.id}/draft'><b>The draft is live</b><span>Go to the draft room →</span></a>`+activity();
  const champ=L.status=='done'&&L.champion?`<div class='champ'>${tlogo(L.champion,'h')}<div><span class='eyebrow'>League champion</span><b>${esc(tname(L.champion))}</b></div></div>`:'';
  const cw=curWeek(),w=cw?cw.week:0,F=featured(w);
  return champ+(F?heroMU(F):noWeekNote())+standingsTable()+activity()}
function noWeekNote(){const nw=nextWeek();return `<div class='game'><span class='eyebrow'>Up next</span><h3 style='margin:6px 0'>${WEEKS.length?(nw?'Week '+nw.week+' starts '+day(nw.starts_on):'The season is over'):'Waiting for the BHL Season '+(SITE?SITE.season_num:30)+' schedule'}</h3><p class='note'>${WEEKS.length?'Lineups lock when the week starts. Set yours on My team.':'Once BHL posts the schedule on blockey.net, the weeks and matchups show up here by themselves. Until then, set your lineup and make moves on My team and Players.'}</p></div>`}
function featured(w){if(!w)return null;const ms=(LG.mu||[]).filter(m=>m.week==w);if(!ms.length)return null;
  const me=LG.my&&ms.find(m=>m.team_a==LG.my.id||m.team_b==LG.my.id);const m=me||ms.find(x=>x.kind=='final')||ms[0];
  return me&&m.team_b==LG.my.id?{m,a:m.team_b,b:m.team_a}:{m,a:m.team_a,b:m.team_b}}
function heroMU({m,a,b}){const pa=a==m.team_a?+m.pts_a:+m.pts_b,pb=a==m.team_a?+m.pts_b:+m.pts_a,d=Math.abs(pa-pb);
  const lbl=m.kind=='final'?'The final':m.kind=='semi'?'Semifinal':m.kind=='third'?'Third-place game':'Week '+m.week;
  const stt=m.final?'Final':'Live',mid=m.final?(d?'by '+f1(d):'Tie'):(pa||pb)?(d?esc(tname(pa>pb?a:b))+' up '+f1(d):'Level'):'No points yet';
  const side=(i,sc,win,r)=>`<div class='hs${r?' r':''}'><div class='eb'>${r?'':esc(lbl)}</div><a class='hn tl' href='#/l/${LG.id}/team/${i}'>${tlogo(i)}<span>${esc(tname(i))}</span></a><div class='ho'>${esc(owner(LG.T[i]))}</div><div class='hsc ${win?'':'l'}'>${f1(sc)}</div></div>`;
  return `<section class='hero'>${side(a,pa,pa>=pb,0)}<div class='hc'><b>${stt}</b><span>${mid}</span><a class='btn mini' href='#/l/${LG.id}/matchup/${m.week}'>Details</a></div>${side(b,pb,pb>=pa,1)}</section>`}
function standingsTable(){const D=standingsData(),cut=LG.teams.length>=4?4:2;
  return `<div class='shead'><div><h2>Standings</h2><p class='note'>Ranked by wins, then points for. The top ${cut} make the playoffs in the last ${cut==4?'two weeks':'week'}.</p></div></div><div class='scroll'><table><thead><tr><th>#</th><th>Team</th><th>W-L</th><th>PF</th><th>PA</th><th>Streak</th></tr></thead><tbody>${D.map((x,i)=>`<tr class='${LG.my&&x.id==LG.my.id?'me':''} ${i==cut-1?'cut':''}'><td class='rk'>${i+1}</td><td>${tlink(x.id)}<small class='own'> ${esc(owner(LG.T[x.id]))}</small></td><td>${x.w}-${x.l}</td><td>${f1(x.pf)}</td><td class='pa'>${f1(x.pa)}</td><td class='${x.st[0]=='W'?'hot':x.st[0]=='L'?'cold':''}'>${x.st}</td></tr>`).join('')}</tbody></table></div>`}
function activity(){const L=(LG.log||[]).slice(0,10);return L.length?`<h3>Recent activity</h3><ul class='feed'>${L.map(x=>`<li><span>${esc(x.text)}</span><small>${when(x.at)}</small></li>`).join('')}</ul>`:''}

/* ---------- matchup ---------- */
let MUT=null;
function matchupTab(){if(!WEEKS.length)return noWeekNote();
  const cw=curWeek(),w=+(ROUTE.arg||(cw?cw.week:1)),t=MUT!=null&&LG.T[MUT]?MUT:LG.my?LG.my.id:LG.teams[0].id;
  const ms=(LG.mu||[]).filter(m=>m.week==w),m=ms.find(x=>x.team_a==t||x.team_b==t);
  const sel=`<div class='tools'><select id='muw' aria-label='Week'>${WEEKS.map(x=>`<option value='${x.week}' ${x.week==w?'selected':''}>${esc(weekLabel(x.week))}</option>`).join('')}</select><select id='mut' aria-label='Team'>${LG.teams.map(x=>`<option value='${x.id}' ${x.id==t?'selected':''}>${esc(x.name)}${LG.my&&x.id==LG.my.id?' (you)':''}</option>`).join('')}</select></div>`;
  const x=wk(w),started=x&&x.starts_on<=todayET();
  if(!m){return sel+`<div class='empty'>${!started?`Week ${w} starts ${day(x&&x.starts_on)}. Matchups are set when it starts, and lineups lock then.`:playoffWeeks().includes(w)?`${esc(tname(t))} isn't in a playoff game this week, or the bracket is still being set.`:`${esc(tname(t))} has no game in Week ${w}${LG.league.start_week&&w<LG.league.start_week?' (this league started in Week '+LG.league.start_week+')':''}.`}</div>`+(!started?lineupPreview(t):'')}
  const a=m.team_a==t?m.team_a:m.team_b,b=a==m.team_a?m.team_b:m.team_a;
  return sel+heroMU({m,a,b})+`<p class='note'>${LG.league.scoring=='all'?'Every game a starter plays counts.':'Each starter’s best game of the week counts.'} Points update every hour from BHL box scores${SITE&&SITE.stats_at?', last at '+when(SITE.stats_at):''}. ${m.final?'This week is final.':'The week is final the day after its last game.'}</p><div class='mu'>${lineupCol(w,a)}${lineupCol(w,b)}</div>`}
function lineupCol(w,t){const r=(LG.wl||[]).find(x=>x.week==w&&x.team_id==t);if(!r)return `<div class='game'><div class='empty'>No lineup.</div></div>`;
  const det={};(r.detail||[]).forEach(d=>det[d.pid]=d);
  return `<div class='game mcol'><div class='mh'><span>${tlogo(t)}${esc(tname(t))}${r.final?" <span class='pbadge'>Final</span>":''}</span><b>${f1(r.points)}</b></div>${slots(r.starters).map(([lab,p])=>{if(!p)return `<div class='ms open'><span class='slt ${lab}'>${lab}</span><span class='n note'>Empty spot</span></div>`;
    const d=det[p.id]||{pts:0,games:[]},best=Math.max(...(d.games||[]).map(g=>+g.pts),-1e9);
    return `<div class='ms'><span class='slt ${lab}'>${lab}</span><span class='n'>${esc(p.name)}<small>${bhlLogo(p.team)}${esc(p.team||'')}</small></span><div class='gps'>${(d.games||[]).map(g=>`<span class='gp ${LG.league.scoring=='best'&&+g.pts==best?'on':''}' title='${esc(day(g.d))}'><small>vs ${esc(g.opp||'?')}</small><b>${f2(g.pts)}</b></span>`).join('')||`<span class='note'>No games yet</span>`}</div><b class='pts'>${f1(d.pts)}</b></div>`}).join('')}</div>`}
function lineupPreview(t){const T=LG.T[t];if(!T||!T.lineup||!T.lineup.length)return '';return `<h3>${esc(T.name)}’s lineup right now</h3><div class='game mcol'>${slots(T.lineup).map(([lab,p])=>`<div class='ms'><span class='slt ${lab}'>${lab}</span>${p?`<span class='n'>${esc(p.name)}<small>${esc(p.team||'')}</small></span>`:`<span class='n note'>Empty spot</span>`}</div>`).join('')}</div>`}

/* ---------- schedule ---------- */
function scheduleTab(){if(!WEEKS.length)return `<h2>Schedule</h2>`+noWeekNote();
  const cw=curWeek(),t=todayET();
  return `<h2>Schedule</h2><p class='note'>One fantasy week per BHL regular-season week. ${playoffWeeks().length==2?'Weeks '+playoffWeeks().join(' and ')+' are the playoffs: 1st plays 4th and 2nd plays 3rd, then the final.':'The last week is the final between the top 2.'}</p>`
  +WEEKS.map(x=>{const ms=(LG.mu||[]).filter(m=>m.week==x.week),fin=ms.length&&ms.every(m=>m.final),st=fin?'Final':x.starts_on<=t?'In progress':'Upcoming';
    return `<details class='wk' ${cw&&cw.week==x.week?'open':''}><summary>${esc(weekLabel(x.week))}<span>${st}</span></summary><div class='board' style='padding:4px 14px 14px'>${ms.length?ms.map(m=>`<a class='game mlink' href='#/l/${LG.id}/matchup/${m.week}'>${m.kind!='reg'?`<div class='note'>${{semi:'Semifinal',final:'Final',third:'Third place'}[m.kind]}</div>`:''}<div class='row ${+m.pts_a>=+m.pts_b?'lead':''}'><span>${tlogo(m.team_a)}${esc(tname(m.team_a))}</span><b>${f1(m.pts_a)}</b></div><div class='row ${+m.pts_b>+m.pts_a?'lead':''}'><span>${tlogo(m.team_b)}${esc(tname(m.team_b))}</span><b>${f1(m.pts_b)}</b></div></a>`).join(''):`<div class='empty'>Matchups are set when the week starts.</div>`}</div></details>`}).join('')}

/* ---------- my team ---------- */
let CONF='',ADDP=null;
function teamTab(){const L=LG.league;const t=+(ROUTE.arg||(LG.my?LG.my.id:LG.teams[0]&&LG.teams[0].id));const T=LG.T[t];
  if(!T)return `<div class='empty'>Pick a team.</div>`;
  const mine=LG.my&&LG.my.id==t,ids=LG.byTeam[t]||[];
  const sel=`<div class='tools'><select id='tsel' aria-label='Team'>${LG.teams.map(x=>`<option value='${x.id}' ${x.id==t?'selected':''}>${esc(x.name)}${LG.my&&x.id==LG.my.id?' (you)':''}</option>`).join('')}</select></div>`;
  const head=`<div class='thead'>${tlogo(t,'h')}<div><h2 style='margin:0'>${esc(T.name)}</h2><p class='note' style='margin:2px 0 0'>${esc(owner(T))} · ${ids.length}/${L.roster_size} players${L.draft_type=='auction'&&L.status!='setup'?' · $'+T.budget+' left':''}</p></div></div>`;
  const edit=mine?`<details class='wk'><summary>Team name and logo<span>Only you can change these</span></summary><div style='padding:6px 18px 16px'><div class='tools'><input id='tname' maxlength='30' value='${esc(T.name)}' aria-label='Team name'><button data-tname>Save name</button></div><div class='tools'>${ME&&(ME.logo_unlocked)?`<label class='btn upl'>Upload a logo<input id='tlogo' type='file' accept='image/*' hidden></label><button data-lpick>Choose a BHL logo</button>`:`<a class='btn' href='#/shop'>Unlock custom logos in the shop</a>`}${T.logo?`<button data-dellogo>Remove logo</button>`:''}</div>${ME&&!(ME.logo_unlocked)?`<p class='note'>Changing your team logo costs $30 in the shop. You earn $10 for each Bid Battle you win.</p>`:''}<p class='note'>Avatar decorations from the shop show on all your teams.</p></div></details>`:'';
  if(!ids.length)return sel+head+edit+`<div class='empty'>${L.status=='setup'?'Rosters fill up at the draft.':'No players.'}</div>`;
  const nw=nextWeek(),cw=curWeek(),locked=cw&&(LG.wl||[]).some(r=>r.week==cw.week&&r.team_id==t);
  const lineup=(T.lineup||[]).filter(id=>ids.includes(id)),bench=ids.filter(id=>!lineup.includes(id)).map(pl).filter(Boolean).sort((a,b)=>value(b.id)-value(a.id));
  const can=mine&&L.status=='season';
  const elig=lab=>bench.filter(p=>lab=='G'?p.pos=='G':lab=='F'?p.pos=='F':lab=='D'?p.pos=='D':p.pos!='G').filter(p=>openSlot(lineup,p));
  const row=(lab,p,on)=>{if(!p){const E=can?elig(lab):[];return `<div class='ms open'><span class='slt ${lab}' title='${SLOTN[lab]}'>${lab}</span><span class='n note'>Empty ${SLOTN[lab].toLowerCase()} spot</span>${E.length?`<span class='acts'><select data-fill aria-label='Start a player here'><option value=''>Start a ${lab=='FLEX'?'forward or defender':SLOTN[lab].toLowerCase()}…</option>${E.map(x=>`<option value='${x.id}'>${esc(x.name)} (${x.pos})</option>`).join('')}</select></span>`:''}</div>`}
    const os=on?null:openSlot(lineup,p),ok=on||!!os;
    return `<div class='ms'><span class='slt ${lab}'>${lab}</span>${pchip(p)}<span class='pst'><b>${seasonGp(p.id)?f1(seasonPts(p.id)):'–'}</b><small>S${L.season_num} pts</small></span><span class='pst'><b>${p.last_gp?f1(lastPpg(p)):'–'}</b><small>last ppg</small></span>${can?`<span class='acts'>${on?`<button class='mini' data-bench='${p.id}'>Bench</button>`:`<button class='mini' data-start='${p.id}' ${ok?'':`disabled title='No open ${POSL[p.pos].toLowerCase()} spot. Bench someone first.'`}>${os?'Start at '+os:'Start'}</button>`}<button class='mini' data-drop='${p.id}'>${CONF=='drop'+p.id?'Confirm drop':'Drop'}</button></span>`:''}</div>`};
  const note=L.status!='season'?'':mine?`<p class='note'>${nw?`Changes count from <b>Week ${nw.week}</b>, which starts ${day(nw.starts_on)}.`:WEEKS.length?'The season is over.':'Changes count from Week 1.'}${locked?` Your Week ${cw.week} lineup is locked.`:''} Empty spots are filled with your best players when a week starts, so your team never sits.</p>`:'';
  return sel+head+edit+note+(can?`<div class='tools'><button data-best>Set my best lineup</button><a class='btn' href='#/l/${LG.id}/players'>Add free agents</a></div>`:'')
    +`<h3>Starters (${lineup.length} of 6)</h3><p class='note'>3 forwards, 1 defender, 1 flex (a forward or a defender) and 1 goalie. Players can only start at their own position: F forward, D defender, G goalie.</p><div class='game'>${slots(lineup).map(([lab,p])=>row(lab,p,true)).join('')}</div><h3>Bench (${bench.length})</h3><div class='game'>${bench.length?bench.map(p=>row('BN',p,false)).join(''):`<div class='note'>Nobody on the bench.</div>`}</div>`}
async function setLineup(ids){const r=await rpc('set_lineup',{p_team:LG.my.id,p_starters:ids});if(r){const w=r.next_week;MSG='Lineup saved'+(w?' for Week '+w+' on.':'.');await loadLeague(LG.id)}}
function shrinkImg(file){return new Promise((ok,no)=>{const u=URL.createObjectURL(file),im=new Image();im.onload=()=>{const S=160,c=document.createElement('canvas');c.width=c.height=S;const x=c.getContext('2d'),k=Math.min(S/im.width,S/im.height),w=im.width*k,h=im.height*k;x.drawImage(im,(S-w)/2,(S-h)/2,w,h);URL.revokeObjectURL(u);let d=c.toDataURL('image/webp',.85);if(!d.startsWith('data:image/webp'))d=c.toDataURL('image/png');ok(d)};im.onerror=no;im.src=u})}

/* ---------- free agents ---------- */
let FAQ='',FAF='all',FAS='last';
function faTab(){const L=LG.league,free=PL.filter(p=>p.active&&!LG.owner[p.id]);
  const list=filterPool(free,FAQ,FAF,FAS).slice(0,200),mine=LG.my,full=mine&&(LG.byTeam[mine.id]||[]).length>=L.roster_size;
  const note=L.status=='season'?(mine?`Add anyone not on a team in this league. ${full?'Your roster is full, so you’ll pick someone to drop.':''} New players can be started from the next week.`:'Free agents in this league.'):`These players are available. Free agents open after the draft.`;
  return `<h2>Free agents</h2><p class='note'>${note}</p>`+poolControls('f',FAQ,FAF,FAS)+pbfCredit()+`<p class='note'>${plural(free.length,'player')} available</p><div class='scroll'><table class='ptable'>${thead(1)}<tbody>${poolRows(list,p=>L.status=='season'&&mine?`<button class='mini' data-add='${p.id}'>Add</button>`:'')}</tbody></table></div>`}
function sheet(){
  if(ADDP!=null&&LG.my){const p=pl(ADDP),ids=LG.byTeam[LG.my.id]||[];
    return `<div class='ov' data-close><div class='sheet' role='dialog' aria-modal='true' aria-labelledby='shh'><button class='x' data-close aria-label='Close'>✕</button><p class='note' style='margin:0'>Your roster is full</p><h2 id='shh' style='margin:0 0 6px'>Add ${esc(p?p.name:'player')}</h2><p class='note'>Pick someone to drop.</p>${ids.map(pl).filter(Boolean).map(x=>`<button class='swopt' data-adddrop='${x.id}'>${pchip(x)}<span class='note'>Drop</span></button>`).join('')}</div></div>`}
  return logoSheet()}

/* ---------- trades ---------- */
let TR={to:null,give:[],get:[],drop:[]},TACC={};
/* one player in a trade: position, name, team, and how good they are */
function tplayer(p,opt){if(!p)return '';const o=opt||{};
  return `<${o.key?'label':'div'} class='tp ${o.on?'on':''} ${o.drop?'drop':''}'>${o.key?`<input type='checkbox' data-${o.key}='${p.id}' ${o.on?'checked':''}>`:''}<span class='pos ${p.pos}'>${p.pos}</span><span class='tpn'><b>${esc(p.name)}</b><small>${bhlLogo(p.team)}${esc(p.team||'Unsigned')}</small></span><span class='tpv'><b>${seasonGp(p.id)?f1(seasonPts(p.id)):p.last_gp?f1(lastPpg(p)):'–'}</b><small>${seasonGp(p.id)?'S'+LG.league.season_num+' pts':'last ppg'}</small></span></${o.key?'label':'div'}>`}
const tval=ids=>ids.reduce((a,id)=>a+lastPpg(pl(id)),0);
const SWAP=`<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M7 7h13l-4-4M17 17H4l4 4'/></svg>`;
function tradeTab(){const L=LG.league,me=LG.my;if(L.status!='season')return `<h2>Trades</h2><div class='empty'>Trades open after the draft.</div>`;
  const all=LG.trades||[],pend=all.filter(x=>x.status=='pending'),hist=all.filter(x=>x.status!='pending').slice(0,15);
  const list=ids=>(ids||[]).length?ids.map(id=>tplayer(pl(id))).join(''):`<div class='note tnone'>Nothing</div>`;
  const side=(t,ids,verb)=>`<div class='tside'><div class='tteam'>${tlogo(t)}<div><b>${esc(tname(t))}</b><small>${verb}</small></div></div>${list(ids)}</div>`;
  const ST={pending:['Waiting for an answer','wait'],accepted:['Accepted','ok'],declined:['Declined','no'],canceled:['Canceled','no']};
  const card=x=>{const st=ST[x.status]||[x.status,'no'],toMe=me&&x.to_team==me.id,fromMe=me&&x.from_team==me.id;
    const drops=[...(x.from_drop||[]).map(id=>[x.from_team,id]),...(x.to_drop||[]).map(id=>[x.to_team,id])];
    let act='';
    if(x.status=='pending'&&toMe){const n=(LG.byTeam[me.id]||[]).length-(x.get||[]).length+(x.give||[]).length,over=n-L.roster_size,pick=TACC[x.id]||[];
      const dl=over>0?`<div class='tdrop'><p><b>This puts you at ${n} players (limit ${L.roster_size}).</b> Pick ${over} to drop when you accept.</p><div class='tplist'>${(LG.byTeam[me.id]||[]).filter(id=>!(x.get||[]).includes(id)).map(pl).filter(Boolean).map(p=>tplayer(p,{key:'tad',on:pick.includes(p.id),drop:true})).join('').replace(/data-tad='/g,`data-tadt='${x.id}' data-tad='`)}</div></div>`:'';
      act=dl+`<div class='tools'><button class='primary' data-tacc='${x.id}' ${over>0&&pick.length!=over?'disabled':''}>${over>0?`Accept and drop ${over}`:'Accept trade'}</button><button data-tdec='${x.id}'>Decline</button></div>`}
    else if(x.status=='pending'&&(fromMe||LG.commish))act=`<div class='tools'><button data-tcan='${x.id}'>${fromMe?'Cancel offer':'Cancel offer (commissioner)'}</button></div>`;
    return `<div class='tcard ${x.status} ${toMe&&x.status=='pending'?'forme':''}'><div class='thd'><span class='tst ${st[1]}'>${toMe&&x.status=='pending'?'Offer for you':st[0]}</span><small class='note'>${when(x.created_at)}</small></div>
      <div class='tgrid'>${side(x.from_team,x.give,'sends')}<span class='tswap'>${SWAP}</span>${side(x.to_team,x.get,'sends')}</div>
      ${drops.length?`<p class='note tdl'>Dropped to make room: ${drops.map(([t,id])=>`${esc((pl(id)||{}).name||'?')} (${esc(tname(t))})`).join(', ')}</p>`:''}${act}</div>`};
  let compose='';
  if(me){const others=LG.teams.filter(t=>t.id!=me.id&&!t.is_bot);if(TR.to==null||!LG.T[TR.to]||TR.to==me.id||LG.T[TR.to].is_bot)TR.to=others[0]&&others[0].id;
    const mine=LG.byTeam[me.id]||[],theirs=TR.to!=null?LG.byTeam[TR.to]||[]:[];
    TR.give=TR.give.filter(id=>mine.includes(id));TR.get=TR.get.filter(id=>theirs.includes(id));TR.drop=TR.drop.filter(id=>mine.includes(id)&&!TR.give.includes(id));
    const sorted=ids=>ids.map(pl).filter(Boolean).sort((a,b)=>value(b.id)-value(a.id));
    const n=mine.length-TR.give.length+TR.get.length,over=n-L.roster_size;if(over<=0)TR.drop=[];
    const pick=`<div class='tpick'>${others.map(t=>`<button class='tpk ${t.id==TR.to?'on':''}' data-tto='${t.id}'>${tlogo(t.id)}<span><b>${esc(t.name)}</b><small>${esc(owner(t))}</small></span></button>`).join('')}</div>`;
    const panel=(title,ids,key,arr)=>`<div class='tpanel'><div class='tph'><b>${title}</b><small>${arr.length?plural(arr.length,'player')+' picked':'Tap players to add them'}</small></div><div class='tplist'>${sorted(ids).map(p=>tplayer(p,{key,on:arr.includes(p.id)})).join('')||`<div class='note'>No players.</div>`}</div></div>`;
    const any=TR.give.length+TR.get.length,ready=any&&(over<=0||TR.drop.length==over);
    const sum=`<div class='tsum'><div class='tsv'><small>You give</small><b>${TR.give.length}</b><span>${f1(tval(TR.give))} last ppg</span></div><span class='tswap'>${SWAP}</span><div class='tsv'><small>You get</small><b>${TR.get.length}</b><span>${f1(tval(TR.get))} last ppg</span></div></div>`
      +(over>0?`<div class='tdrop'><p><b>You'd have ${n} players (limit ${L.roster_size}).</b> Pick ${over} to drop if the trade goes through.</p><div class='tplist'>${sorted(mine.filter(id=>!TR.give.includes(id))).map(p=>tplayer(p,{key:'tdr',on:TR.drop.includes(p.id),drop:true})).join('')}</div></div>`:'')
      +`<div class='tools'><button class='primary' data-tsend ${ready?'':'disabled'}>Send offer${TR.to!=null?' to '+esc(tname(TR.to)):''}</button>${any?`<button data-tclear>Clear</button>`:''}</div>`;
    compose=!others.length?`<div class='empty'>There's nobody to trade with yet. NPC teams don't trade.</div>`
      :`<div class='tcompose'><h3 style='margin-top:0'>Make an offer</h3><p class='note'>Pick a team, then choose who you give and who you get. Up to 5 players each way.</p>${pick}<div class='trade2'>${panel('You give',mine,'tg',TR.give)}${panel('You get from '+esc(tname(TR.to)),theirs,'tr',TR.get)}</div>${sum}</div>`}
  const forMe=pend.filter(x=>me&&x.to_team==me.id),other=pend.filter(x=>!(me&&x.to_team==me.id));
  return `<div class='shead'><div><h2>Trades</h2><p class='note'>Offers go to the other team to accept or decline. Accepted trades happen right away.</p></div></div>`
    +(forMe.length?`<h3>Offers for you</h3><div class='tcards'>${forMe.map(card).join('')}</div>`:'')
    +compose
    +(other.length?`<h3>Open offers</h3><div class='tcards'>${other.map(card).join('')}</div>`:'')
    +(hist.length?`<h3>History</h3><div class='tcards'>${hist.map(card).join('')}</div>`:'')}

/* ---------- league settings ---------- */
function settingsTab(){const L=LG.league,set=L.status=='setup',c=LG.commish,range=(a,b)=>Array.from({length:b-a+1},(_,i)=>[a+i,a+i]);
  const dis=set&&c?'':'disabled';
  const form=`<div class='form wide'>
  <label>League name<input id='sl_name' maxlength='40' value='${esc(L.name)}' ${c?'':'disabled'}></label>
  <label>Who can join<select id='sl_vis' ${c?'':'disabled'}>${opts([['private','Private: invite code only'],['open','Open: listed for anyone']],L.visibility)}</select></label>
  <div class='row2'><label>Teams<select id='sl_max' ${dis}>${opts(range(Math.max(2,LG.teams.length),16),L.max_teams)}</select></label><label>Roster size<select id='sl_ros' ${dis}>${opts(range(7,16),L.roster_size)}</select></label></div>
  <div class='row2'><label>Draft type<select id='sl_dt' ${dis}>${opts([['snake','Snake'],['auction','Auction']],L.draft_type)}</select></label><label>Draft time<input id='sl_at' type='datetime-local' value='${localInput(L.draft_at)}' ${dis}></label></div>
  <div class='row2'><label>Seconds per pick (snake)<select id='sl_ps' ${dis}>${opts([[30,30],[45,45],[60,60],[90,90],[120,120],[180,180],[300,300]],L.pick_seconds)}</select></label><label>Weekly scoring<select id='sl_sc' ${dis}>${opts([['best','Best game counts'],['all','Every game counts']],L.scoring)}</select></label></div>
  <div class='row2'><label>Auction budget<select id='sl_bu' ${dis}>${opts([[100,'$100'],[200,'$200'],[300,'$300'],[500,'$500']],L.budget)}</select></label><label>Seconds after each bid<select id='sl_bs' ${dis}>${opts([[10,10],[15,15],[20,20],[30,30]],L.bid_seconds)}</select></label></div>
  ${c?`<div class='tools'><button class='primary' data-lsave>Save settings</button></div>`:''}</div>`;
  return `<h2>League settings</h2><p class='note'>${c?(set?'You can change anything until the draft starts.':'The draft has started, so only the name and who can join can change.'):'Only the commissioner can change these.'}</p>`+form
    +(LG.my&&set?inviteBox():'')
    +(LG.my&&c?`<div class='tools'><button data-newcode>New invite code</button></div>`:'')
    +`<h3>Teams</h3>`+membersList()
    +`<h3>Leave or delete</h3><div class='tools'>${LG.my&&!c&&set?`<button data-leave>${CONF=='leave'?'Confirm: leave league':'Leave league'}</button>`:''}${c?`<button class='danger' data-ldel>${CONF=='del'?'Confirm: delete forever':'Delete league'}</button>`:''}${!LG.my||(!c&&!set)?`<span class='note'>${LG.my?'You can’t leave after the draft.':'You’re not in this league.'}</span>`:''}</div>`}
async function saveSettings(){const v=id=>($('#'+id)||{}).value,L=LG.league,set=L.status=='setup';
  const p={name:v('sl_name'),visibility:v('sl_vis')};
  if(set)Object.assign(p,{max_teams:+v('sl_max'),roster_size:+v('sl_ros'),draft_type:v('sl_dt'),draft_at:v('sl_at')?new Date(v('sl_at')).toISOString():'',pick_seconds:+v('sl_ps'),scoring:v('sl_sc'),budget:+v('sl_bu'),bid_seconds:+v('sl_bs')});
  if(await rpc('update_league',{p_league:LG.id,p},'Settings saved.')){await loadLeague(LG.id);render()}}

/* ---------- events ---------- */
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('button,[data-close]');if(!t||t.disabled||!LG)return;const d=t.dataset;
  if('close' in d&&(e.target===t||t.tagName=='BUTTON')){ADDP=null;LOGOTEAM=null;render();return}
  if(d.copy){try{await navigator.clipboard.writeText(d.copy);flash('Copied.')}catch(x){flash('Copy this: '+d.copy)}return}
  if('ldraft' in d){if(await rpc('start_draft',{p_league:LG.id},'The draft started!')){await loadLeague(LG.id,true);go('#/l/'+LG.id+'/draft')}return}
  if(d.npc){if(await rpc('add_npc',{p_league:LG.id,p_count:+d.npc},+d.npc==1?'NPC team added.':'Open spots filled with NPC teams.'))loadLeague(LG.id,true);return}
  if('dsim' in d){if(CONF!='sim'){CONF='sim';return flash('This drafts for every team, people included, using the best players left. Press Confirm to go ahead.')}CONF='';if(await rpc('sim_draft',{p_league:LG.id},'The draft was simulated. Check out the teams!')){await loadLeague(LG.id,true);go('#/l/'+LG.id+'/draft')}return}
  if(d.kick){if(CONF!='kick'+d.kick){CONF='kick'+d.kick;return flash('Press Confirm to remove that team.')}CONF='';if(await rpc('kick_team',{p_team:+d.kick},'Team removed.'))loadLeague(LG.id);return}
  if(d.start){const T=LG.my;setLineup([...(T.lineup||[]),+d.start]);return}
  if(d.bench){setLineup((LG.my.lineup||[]).filter(x=>x!=+d.bench));return}
  if('best' in d){setLineup(bestLineup(LG.byTeam[LG.my.id]||[]));return}
  if(d.drop){if(CONF!='drop'+d.drop){CONF='drop'+d.drop;return flash('Press Confirm drop to release '+(pl(+d.drop)||{}).name+'.')}CONF='';if(await rpc('add_drop',{p_team:LG.my.id,p_add:null,p_drop:+d.drop},'Player dropped.'))loadLeague(LG.id);return}
  if(d.add){const full=(LG.byTeam[LG.my.id]||[]).length>=LG.league.roster_size;if(full){ADDP=+d.add;return render()}
    if(await rpc('add_drop',{p_team:LG.my.id,p_add:+d.add,p_drop:null},(pl(+d.add)||{}).name+' added to your bench.'))loadLeague(LG.id);return}
  if(d.adddrop){const a=ADDP;ADDP=null;if(await rpc('add_drop',{p_team:LG.my.id,p_add:a,p_drop:+d.adddrop},(pl(a)||{}).name+' added, '+(pl(+d.adddrop)||{}).name+' dropped.'))loadLeague(LG.id);else render();return}
  if('tname' in d){if(await rpc('rename_team',{p_team:LG.my.id,p_name:$('#tname').value},'Team name saved.'))loadLeague(LG.id);return}
  if('lpick' in d){LOGOTEAM=LG.my.id;if(!window.LLIST||!window.LLIST.length)await loadLogos();return render()}
  if('dellogo' in d){if(await rpc('set_team_logo',{p_team:LG.my.id,p_logo:''},'Logo removed.'))loadLeague(LG.id);return}
  if('tsend' in d){if(await rpc('propose_trade',{p_from:LG.my.id,p_to:TR.to,p_give:TR.give,p_get:TR.get,p_drop:TR.drop},'Offer sent to '+tname(TR.to)+'.')){TR.give=[];TR.get=[];TR.drop=[];loadLeague(LG.id)}return}
  if(d.tto){TR={to:+d.tto,give:TR.give,get:[],drop:TR.drop};render();return}
  if('tclear' in d){TR={to:TR.to,give:[],get:[],drop:[]};render();return}
  if(d.tacc){if(await rpc('respond_trade',{p_trade:+d.tacc,p_action:'accept',p_drop:TACC[d.tacc]||[]},'Trade accepted. The players are on their new teams.')){delete TACC[d.tacc];loadLeague(LG.id)}return}
  if(d.tdec){if(await rpc('respond_trade',{p_trade:+d.tdec,p_action:'decline',p_drop:[]},'Trade declined.'))loadLeague(LG.id);return}
  if(d.tcan){if(await rpc('respond_trade',{p_trade:+d.tcan,p_action:'cancel',p_drop:[]},'Offer canceled.'))loadLeague(LG.id);return}
  if('lsave' in d){saveSettings();return}
  if('newcode' in d){if(await rpc('update_league',{p_league:LG.id,p:{new_code:true}},'New invite code made. The old one no longer works.'))loadLeague(LG.id);return}
  if('leave' in d){if(CONF!='leave'){CONF='leave';return flash('Press again to leave.')}CONF='';if(await rpc('leave_league',{p_league:LG.id},'You left the league.')){await loadMine();go('#/leagues')}return}
  if('ldel' in d){if(CONF!='del'){CONF='del';return flash('This deletes the league for everyone. Press again to confirm.')}CONF='';if(await rpc('delete_league',{p_league:LG.id},'League deleted.')){LG=null;await loadMine();go('#/leagues')}return}
});
document.addEventListener('change',async e=>{const id=e.target.id,d=e.target.dataset;if(!LG)return;
  if('fill' in d&&e.target.value&&LG.my){setLineup([...(LG.my.lineup||[]),+e.target.value]);return}
  if(id=='muw')go('#/l/'+LG.id+'/matchup/'+e.target.value);if(id=='mut'){MUT=+e.target.value;render()}
  if(id=='tsel')go('#/l/'+LG.id+'/team/'+e.target.value);
  if(d.tg){const v=+d.tg;TR.give=e.target.checked?[...TR.give,v]:TR.give.filter(x=>x!=v);render()}
  if(d.tr){const v=+d.tr;TR.get=e.target.checked?[...TR.get,v]:TR.get.filter(x=>x!=v);render()}
  if(d.tdr){const v=+d.tdr;TR.drop=e.target.checked?[...TR.drop,v]:TR.drop.filter(x=>x!=v);render()}
  if(d.tad){const k=d.tadt,v=+d.tad,a=TACC[k]||[];TACC[k]=e.target.checked?[...a,v]:a.filter(x=>x!=v);render()}
  if(id=='tlogo'&&e.target.files[0]){try{const u=await shrinkImg(e.target.files[0]);if(await rpc('set_team_logo',{p_team:LG.my.id,p_logo:u},'Logo saved.'))loadLeague(LG.id)}catch(x){flash('Couldn’t read that image. Try a PNG or JPG.')}}});
document.addEventListener('keydown',e=>{if(e.key=='Escape'&&ADDP!=null){ADDP=null;render()}});
