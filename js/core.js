/* Blockey Fantasy League: core (data, accounts, routing, main menu, league finder, player pool). */
const SUPA_URL='https://rtojwnsdodcoyhlnuusy.supabase.co',SUPA_KEY='sb_publishable_U9VWezsVa5BKvYh_iSl3rg_mLDpqrtO';
const STORE=SUPA_URL+'/storage/v1/object/public/bhl-logos/';
let sb=null;try{sb=supabase.createClient(SUPA_URL,SUPA_KEY)}catch(e){}
const mail=u=>'joshfantasyleague.x7k2q+'+u+'@gmail.com';
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const f1=x=>(+x||0).toFixed(1),f2=x=>String(Math.round((+x||0)*100)/100);
const plural=(n,w)=>n+' '+w+(n==1?'':'s');

/* ---------- state ---------- */
let SES=null,ME=null,ADM=false,PROFILES={},SITE=null,WEEKS=[],PL=[],PLX={},TOT={},BLG={};
let MYL=[],OPENL=[],MSG='',LOADED=false;
/* Load errors are never hidden: each loader records failures here and the page shows them in a banner,
   so an empty list always means "really empty", never "the request failed". */
const ERRS={};
function noteErr(key,...res){const e=res.find(r=>r&&r.error);if(e){ERRS[key]=e.error.message||String(e.error);console.error('Load failed ('+key+'):',e.error)}else delete ERRS[key];return !e}
function errBanner(){const k=Object.keys(ERRS);if(!k.length)return '';
  return `<div class='errbar' role='alert'><b>Something didn't load.</b> Some of this page may be missing or out of date. Reload in a minute; if it keeps happening, tell the site admin.<small>${k.map(x=>esc(x)+': '+esc(ERRS[x])).join(' · ')}</small></div>`}
let OFF=0;const NOW=()=>Date.now()+OFF;
const uname=id=>(PROFILES[id]||{}).username||'someone';
const pl=id=>PLX[id];

/* ---------- formatting ---------- */
function when(ts){if(!ts)return '';const d=new Date(ts);return d.toLocaleString(undefined,{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}
function day(s){if(!s)return '';const d=new Date(s+'T12:00:00');return d.toLocaleDateString(undefined,{month:'short',day:'numeric'})}
function until(ts){let s=Math.max(0,Math.round((Date.parse(ts)-NOW())/1000));const d=Math.floor(s/86400);s%=86400;const h=Math.floor(s/3600);s%=3600;const m=Math.floor(s/60);s%=60;
  return d?d+'d '+h+'h':h?h+'h '+m+'m':m?m+'m '+String(s).padStart(2,'0')+'s':s+'s'}
/* positions: Pro Blockey Focus when it lists the player (C/W = forward, D = defender), otherwise the BHL roster */
const POSL={F:'Forward',D:'Defender',G:'Goalie'};
const bhlLogo=ab=>ab&&BLG[ab]?`<img class='blg' src='${BLG[ab]}' alt='' loading='lazy'>`:'';
/* a team picture wrapped in its owner's shop decoration, if they have one equipped */
function decorate(uid,html){const d=(PROFILES[uid]||{}).decoration;if(!d||!/^[a-z]+$/.test(d))return html;
  /* on a BHL logo preset the decoration becomes a glowing outline around the logo's shape instead of a square frame */
  return `<span class='deco deco-${d}${html.includes('bhlpic')?' onlogo':''}'>${html}</span>`}
/* BHL logo presets (from the bhl-logos store) get an automatic outline around the logo's shape */
const isBhlLogo=u=>/\/bhl-logos\//.test(String(u||''));
function avatar(name,logo,cls){if(logo&&isBhlLogo(logo))return `<span class='lg bhlpic ${cls||''}'><img src='${esc(logo)}' alt='' loading='lazy'></span>`;
  if(logo)return `<img class='lg ${cls||''}' src='${esc(logo)}' alt=''>`;
  const ini=String(name||'?').replace(/[^A-Za-z0-9 ]/g,'').split(' ').filter(Boolean).slice(0,2).map(w=>w[0]).join('').toUpperCase()||'?';
  let h=0;for(const c of String(name))h=(h*31+c.charCodeAt(0))%360;
  return `<span class='lg av ${cls||''}' style='--h:${h}'>${esc(ini)}</span>`}
const seasonPts=id=>(TOT[id]||{}).pts||0,seasonGp=id=>(TOT[id]||{}).gp||0;
const lastPpg=p=>p&&p.last_gp?p.last_pts/p.last_gp:0;
function pchip(p){if(!p)return `<span class='pname'>Unknown player</span>`;
  return `<span class='pos ${p.pos}'>${p.pos}</span><span class='pname'>${esc(p.name)}<small>${bhlLogo(p.team)}${p.team?esc(p.team):'Unsigned'}${p.active?'':' · not on a BHL roster'}</small></span>`}

/* ---------- loading ---------- */
async function syncClock(){if(!sb)return;try{const t0=Date.now(),r=await sb.rpc('server_ms'),t1=Date.now();if(!r.error&&r.data)OFF=(+r.data)-(t0+t1)/2}catch(e){}}
async function loadSession(){if(!sb)return;
  const r=await sb.auth.getSession(),s=r.data&&r.data.session;SES=s?{id:s.user.id}:null;
  const p=await sb.from('profiles').select('id,username,is_admin,kicked,coins,logo_unlocked,decoration');if(noteErr('accounts',p)){PROFILES={};(p.data||[]).forEach(x=>PROFILES[x.id]=x)}
  ME=SES&&PROFILES[SES.id]&&!PROFILES[SES.id].kicked?PROFILES[SES.id]:null;ADM=!!(ME&&ME.is_admin);
  if(SES&&!ME&&PROFILES[SES.id]&&PROFILES[SES.id].kicked){await sb.auth.signOut();SES=null}}
async function loadSite(){if(!sb)return;
  const [s,p,t]=await Promise.all([sb.from('site_state').select('*').eq('id',1).maybeSingle(),
    sb.from('bhl_players').select('id,name,goalie,pos,fpos,team,active,last_gp,last_pts,last_line,pbf_grade,pbf_off,pbf_def,pbf_poss,pbf_pos,pbf_rank,namhl_rank,namhl_line').order('last_pts',{ascending:false}),
    sb.from('player_totals').select('*')]);
  noteErr('season',s,p,t);
  if(!s.error)SITE=s.data;
  if(!p.error){PL=p.data||[];PLX={};PL.forEach(x=>{x.pos=x.fpos||x.pos;x.last_pts=+x.last_pts;x.pbf_grade=x.pbf_grade==null?null:+x.pbf_grade;PLX[x.id]=x})}
  if(!t.error){TOT={};(t.data||[]).forEach(x=>{if(!SITE||x.season_num==SITE.season_num)TOT[x.player_id]={gp:x.gp,pts:+x.pts}})}
  if(SITE){const w=await sb.from('bhl_weeks').select('*').eq('season_num',SITE.season_num).order('week');if(noteErr('schedule',w))WEEKS=w.data||[]}}
async function loadLogos(){try{const d=await fetch(STORE+'list.json?m='+Math.floor(Date.now()/36e5)).then(r=>r.json());BLG={};
  Object.entries(d.current||{}).forEach(([c,f])=>BLG[c]=STORE+f);window.LLIST=d.logos||[]}catch(e){}}
async function loadMine(){if(!sb)return;
  const o=await sb.from('leagues').select('*,teams!teams_league_id_fkey(count)').eq('visibility','open').eq('status','setup').order('created_at',{ascending:false}).limit(50);
  if(noteErr('open leagues',o))OPENL=o.data||[];
  if(!ME){MYL=[];delete ERRS['your leagues'];return}
  const t=await sb.from('teams').select('id,league_id,name,logo').eq('user_id',ME.id);if(!noteErr('your leagues',t))return;
  const ids=(t.data||[]).map(x=>x.league_id);if(!ids.length){MYL=[];return}
  const l=await sb.from('leagues').select('*,teams!teams_league_id_fkey(count)').in('id',ids);
  if(noteErr('your leagues',l))MYL=(l.data||[]).map(x=>({...x,mine:t.data.find(y=>y.league_id==x.id)})).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))}
async function refreshAll(){await loadSession();await Promise.all([loadSite(),loadMine()]);LOADED=true;soft()}

/* ---------- rendering ---------- */
let ROUTE={};
function parse(){const h=(location.hash||'#/').replace(/^#\/?/,'').split('/').map(decodeURIComponent);
  if(h[0]=='l'&&h[1])return{page:'league',id:h[1],tab:h[2]||'home',arg:h[3]};
  if(h[0]=='games'&&h[1]=='bid')return{page:'bid',arg:h[2]};
  if(h[0]=='games'&&h[1]=='pickem')return{page:'pickem'};
  return{page:h[0]||'home',arg:h[1]}}
const go=h=>{location.hash=h};
function navHtml(){
  const a=(h,l,on)=>`<a href='${h}' ${on?"aria-current='page'":''}>${l}</a>`;
  if(ROUTE.page=='league'){const b='#/l/'+ROUTE.id+'/',t=ROUTE.tab,L=LG&&LG.league;
    const tabs=[['home','Overview'],['matchup','Matchup'],['schedule','Schedule'],['team','My team'],['players','Players'],['draft','Draft'],['trades','Trades'+(LG&&LG.pendingIn?' ('+LG.pendingIn+')':'')],['settings','League']];
    return a('#/','← Menu',false)+tabs.filter(([k])=>!(L&&L.status=='setup'&&(k=='matchup'||k=='trades'))).map(([k,l])=>a(b+k,l,t==k)).join('')}
  const p=ROUTE.page;return [['#/','Home','home'],['#/leagues','Leagues','leagues'],['#/games','Minigames','games'],['#/players','Players','players'],['#/account',ME?'Account':'Log in','account']].map(([h,l,k])=>a(h,l,p==k||(k=='leagues'&&['create','find','join'].includes(p))||(k=='games'&&(p=='bid'||p=='pickem')))).join('')}
function topHtml(){const s=SITE;const lab=!s?'':s.phase=='regular'?`S${s.season_num} · Week ${s.cur_week} of ${s.total_weeks}`:s.phase=='preseason'?`S${s.season_num} · Preseason`:s.phase=='done'?`S${s.season_num} · Season over`:`S${s.season_num} · Offseason`;
  $('#wk').textContent=lab;$('#who').textContent=ME?ME.username:'Not signed in';
  const c=$('#coins');if(c){c.hidden=!ME;if(ME){c.innerHTML=`<svg viewBox='0 0 24 24' aria-hidden='true'><circle cx='12' cy='12' r='9'/><path d='M12 7v10M9.5 9.5c0-1.2 1.1-2 2.5-2s2.5.7 2.5 1.8c0 2.7-5 1.5-5 4.3 0 1.1 1.1 1.9 2.5 1.9s2.5-.8 2.5-2'/></svg>$${ME.coins||0}`;c.setAttribute('aria-label','$'+(ME.coins||0)+' coins. Open the shop');c.classList.toggle('on',ROUTE.page=='shop')}}}
function view(){const r=ROUTE;
  if(r.page=='league')return leaguePage();
  return ({home,shop:shopPage,leagues:leaguesPage,create:createPage,find:findPage,join:joinPage,games:gamesPage,bid:()=>bidPage()+posMenu(),pickem:()=>pickemPage(),players:poolPage,account:accountPage}[r.page]||home)()}
function render(){ROUTE=parse();if(typeof syncMe=='function')syncMe();const a=document.activeElement,id=a&&a.id,ss=a&&a.selectionStart,se=a&&a.selectionEnd;
  $('#nav').innerHTML=navHtml();topHtml();$('#view').innerHTML=errBanner()+view();
  if(id){const n=document.getElementById(id);if(n&&n!==document.body){n.focus();try{if(ss!=null)n.setSelectionRange(ss,se)}catch(e){}}}}
/* re-render unless the person is typing in a field */
function soft(){const el=document.activeElement;if(el&&el.closest&&el.closest('#view')&&/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)&&el.type!='checkbox'&&el.type!='radio')return;render()}
const flash=m=>{MSG=m;render()};
const msgHtml=()=>`<p class='msg' role='status'>${esc(MSG)}</p>`;
async function rpc(fn,args,ok){if(!sb)return null;const r=await sb.rpc(fn,args||{});if(r.error){MSG=r.error.message.replace(/^.*?ERROR:\s*/,'');render();return null}if(ok!=null)MSG=ok;return r.data===undefined?true:r.data===null?true:r.data}
function needLogin(what){return `<div class='empty'>Log in to ${what}. <a href='#/account'>Log in or create an account</a></div>`}

/* ---------- main menu ---------- */
function seasonCard(){const s=SITE;if(!s)return '';
  const pool=s.pool_season_num&&s.pool_season_num!=s.season_num?`Player pool: Season ${s.pool_season_num} rosters (${PL.filter(p=>p.active).length} players). It switches to Season ${s.season_num} rosters automatically once they're posted on blockey.net.`:`Player pool: ${PL.filter(p=>p.active).length} players on Season ${s.season_num} rosters.`;
  const ph=s.phase=='regular'?`Week ${s.cur_week} of ${s.total_weeks} is underway. Points update every hour from BHL box scores.`:s.phase=='preseason'?`The schedule is out. Week 1 starts ${day(WEEKS[0]&&WEEKS[0].starts_on)}.`:s.phase=='done'?'The regular season is over.':`It's the BHL offseason, so leagues can sign up and draft now. Each league's season starts with BHL Week 1.`;
  return `<section class='season'><div><span class='eyebrow'>BHL Season ${s.season_num}</span><h1>${s.phase=='regular'?'Season '+s.season_num+' is live':s.phase=='done'?'Season '+s.season_num+' is over':'Get ready for Season '+s.season_num}</h1><p>${ph}</p><p class='note'>${esc(pool)}${s.note&&!/player pool/i.test(s.note)?' '+esc(s.note):''}</p></div>
  <div class='sfacts'><div><b>${MYL.length}</b><span>${MYL.length==1?'league':'leagues'} you're in</span></div><div><b>${OPENL.filter(l=>l.teams[0].count<l.max_teams).length}</b><span>open to join</span></div><div><b>${s.total_weeks||'TBD'}</b><span>fantasy weeks</span></div></div></section>`}
function tile(h,t,d,ic,cls){return `<a class='tile ${cls||''}' href='${h}'><span class='ti'>${ic}</span><b>${t}</b><span>${d}</span></a>`}
const IC={lock:`<svg viewBox='0 0 24 24'><rect x='5' y='11' width='14' height='9' rx='2'/><path d='M8 11V8a4 4 0 0 1 8 0v3'/></svg>`,lg:`<svg viewBox='0 0 24 24'><path d='M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3'/></svg>`,
  plus:`<svg viewBox='0 0 24 24'><path d='M12 5v14M5 12h14'/></svg>`,find:`<svg viewBox='0 0 24 24'><circle cx='11' cy='11' r='6.5'/><path d='M16 16l5 5'/></svg>`,
  game:`<svg viewBox='0 0 24 24'><rect x='3' y='7' width='18' height='11' rx='4'/><path d='M8 11v3M6.5 12.5h3M15 12h.01M17 14h.01'/></svg>`,
  ppl:`<svg viewBox='0 0 24 24'><circle cx='9' cy='8' r='3.2'/><path d='M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5a3 3 0 0 1 0 6M18 14.5c2 .6 3 2.4 3 5.5'/></svg>`,
  acct:`<svg viewBox='0 0 24 24'><circle cx='12' cy='8' r='3.5'/><path d='M5 20c0-3.6 3-6 7-6s7 2.4 7 6'/></svg>`};
function leagueCard(l){const n=l.teams&&l.teams[0]?l.teams[0].count:0,st={setup:l.draft_at?'Draft '+when(l.draft_at):'Signing up · draft time not set',drafting:'Drafting now',season:'Season in progress',done:'Finished'}[l.status];
  return `<a class='lcard st-${l.status}' href='#/l/${l.id}/${l.status=='drafting'?'draft':'home'}'><div class='lch'>${avatar(l.name,null,'b')}<div><b>${esc(l.name)}</b><small>${l.visibility=='open'?'Open':'Private'} · ${l.draft_type=='auction'?'Auction':'Snake'} draft · ${n}/${l.max_teams} teams</small></div></div><div class='lcs'><span class='pbadge ${l.status=='drafting'?'':'out'}'>${esc(st)}</span>${l.mine?`<span class='note'>Your team: ${esc(l.mine.name)}</span>`:''}</div></a>`}
function home(){
  const mine=ME?(ERRS['your leagues']?`<div class='empty'>Your leagues couldn't be loaded right now. Reload the page in a minute.</div>`:MYL.length?`<div class='lgrid2'>${MYL.map(leagueCard).join('')}</div>`:`<div class='empty'>You're not in a league yet. Create one for your friends, or join an open one.</div>`):needLogin('create or join leagues');
  const open=OPENL.filter(l=>l.teams[0].count<l.max_teams&&!MYL.some(m=>m.id==l.id)).slice(0,4);
  return seasonCard()+`<div class='tiles' role='navigation' aria-label='Main menu'>${tile('#/create','Create a league','Private for friends or open to everyone. Snake or auction draft.',IC.plus,'hi')}${tile('#/find','Join a league','Use an invite code or pick an open league.',IC.find)}${tile('#/leagues','My leagues',ME?plural(MYL.length,'league'):'Log in to see your leagues',IC.lg)}${tile('#/games','Minigames','Bid Battle: bid on BHL players and build the best team.',IC.game)}${tile('#/players','Player pool','Every BHL player you can draft, with last season’s stats.',IC.ppl)}${tile('#/account',ME?'Account':'Log in',ME?'Signed in as '+esc(ME.username):'Log in or create an account',IC.acct)}</div>`
  +`<div class='shead'><div><h2>My leagues</h2></div>${ME?`<a class='btn' href='#/create'>New league</a>`:''}</div>${mine}`
  +(open.length?`<div class='shead'><div><h2>Open leagues</h2><p class='note'>Anyone can join these before their draft.</p></div><a class='btn' href='#/find'>See all</a></div><div class='lgrid2'>${open.map(leagueCard).join('')}</div>`:'')}
function leaguesPage(){return `<div class='shead'><div><h2>My leagues</h2><p class='note'>Leagues you created or joined.</p></div><div class='tools'><a class='btn primary' href='#/create'>Create a league</a><a class='btn' href='#/find'>Join a league</a></div></div>`+msgHtml()
  +(ME?(ERRS['your leagues']?`<div class='empty'>Your leagues couldn't be loaded right now. Reload the page in a minute.</div>`:MYL.length?`<div class='lgrid2'>${MYL.map(leagueCard).join('')}</div>`:`<div class='empty'>You're not in a league yet.</div>`):needLogin('see your leagues'))}

/* ---------- create / find / join ---------- */
const opts=(list,cur)=>list.map(([v,l])=>`<option value='${v}' ${String(v)==String(cur)?'selected':''}>${l}</option>`).join('');
function localInput(ts){if(!ts)return '';const d=new Date(ts),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`}
function createPage(){if(!ME)return `<h2>Create a league</h2>`+needLogin('create a league');
  const range=(a,b)=>Array.from({length:b-a+1},(_,i)=>[a+i,a+i]);
  return `<h2>Create a league</h2><p class='note'>Your league runs by itself: when BHL Season ${SITE?SITE.season_num:30} starts, lineups lock each week, points come from BHL box scores every hour, and the last two weeks are playoffs.</p>${msgHtml()}
  <div class='form wide'>
  <label>League name<input id='cl_name' maxlength='40' placeholder='Friday Night Blockey'></label>
  <label>Your team name<input id='cl_team' maxlength='30' placeholder='${esc(ME.username)}’s team'></label>
  <fieldset class='seg2'><legend>Who can join</legend><label class='opt'><input type='radio' name='cl_vis' value='private' checked><span><b>Private</b><small>Only people with your invite code or link</small></span></label><label class='opt'><input type='radio' name='cl_vis' value='open'><span><b>Open</b><small>Listed for anyone to join</small></span></label></fieldset>
  <fieldset class='seg2'><legend>Draft type</legend><label class='opt'><input type='radio' name='cl_dt' value='snake' checked><span><b>Snake</b><small>Take turns picking; the order flips every round</small></span></label><label class='opt'><input type='radio' name='cl_dt' value='auction'><span><b>Auction</b><small>Nominate players and bid with a $200 budget</small></span></label></fieldset>
  <div class='row2'><label>Teams<select id='cl_max'>${opts(range(2,16),10)}</select></label><label>Roster size<select id='cl_ros'>${opts(range(7,16),10)}</select></label></div>
  <label>Draft date and time<input id='cl_at' type='datetime-local'><small class='note'>Optional. The draft starts by itself at this time. You can also start it yourself, or set the time later.</small></label>
  <label>Weekly scoring<select id='cl_sc'>${opts([['best','Each starter’s best game of the week counts'],['all','Every game a starter plays counts']],'best')}</select></label>
  <div class='tools'><button class='primary' data-act='create'>Create league</button><a class='btn' href='#/'>Cancel</a></div></div>`}
async function doCreate(){const v=id=>($('#'+id)||{}).value||'',r=n=>(document.querySelector(`input[name=${n}]:checked`)||{}).value;
  const at=v('cl_at')?new Date(v('cl_at')).toISOString():null;
  const id=await rpc('create_league',{p_name:v('cl_name'),p_visibility:r('cl_vis'),p_max_teams:+v('cl_max'),p_roster:+v('cl_ros'),p_draft_type:r('cl_dt'),p_draft_at:at,p_team_name:v('cl_team'),p_scoring:v('cl_sc')},'League created. Share the invite code below so people can join.');
  if(id&&id!==true){await loadMine();go('#/l/'+id+'/home')}}
let JPREV=null;
function findPage(){const open=OPENL.filter(l=>!MYL.some(m=>m.id==l.id));
  return `<h2>Join a league</h2>${msgHtml()}<div class='game joinbox'><h3 style='margin-top:0'>Have an invite code?</h3><div class='tools'><input id='jcode' maxlength='6' placeholder='ABC123' style='text-transform:uppercase;max-width:160px' aria-label='Invite code'><button class='primary' data-act='lookup'>Find league</button></div>${JPREV?joinCard(JPREV):''}</div>
  <h3>Open leagues</h3>${open.length?`<div class='lgrid2'>${open.map(l=>{const n=l.teams[0].count,full=n>=l.max_teams;return `<div class='lcard'><div class='lch'>${avatar(l.name,null,'b')}<div><b>${esc(l.name)}</b><small>Run by ${esc(uname(l.owner))} · ${l.draft_type=='auction'?'Auction':'Snake'} draft · ${n}/${l.max_teams} teams</small></div></div><div class='lcs'><span class='note'>${l.draft_at?'Draft '+when(l.draft_at):'Draft time not set yet'}</span>${full?`<span class='pbadge out'>Full</span>`:ME?`<button data-join='${l.id}'>Join</button>`:`<a class='btn' href='#/account'>Log in to join</a>`}</div></div>`}).join('')}</div>`:`<div class='empty'>No open leagues are signing up right now. Create one and make it open.</div>`}`}
function joinCard(j){if(j.err)return `<p class='note cold'>${esc(j.err)}</p>`;
  const full=j.teams>=j.max_teams,mine=MYL.some(m=>m.id==j.id);
  return `<div class='lcard' style='margin-top:12px'><div class='lch'>${avatar(j.name,null,'b')}<div><b>${esc(j.name)}</b><small>Run by ${esc(j.owner)} · ${j.draft_type=='auction'?'Auction':'Snake'} draft · ${j.teams}/${j.max_teams} teams</small></div></div>
  ${mine?`<a class='btn' href='#/l/${j.id}/home'>You're in this league. Open it</a>`:j.status!='setup'?`<p class='note'>This league has already drafted, so it can't take new teams.</p>`:full?`<p class='note'>This league is full.</p>`:ME?`<div class='tools'><input id='jteam' maxlength='30' placeholder='Your team name' aria-label='Your team name'><button class='primary' data-joincode='${j.id}'>Join league</button></div>`:needLogin('join')}</div>`}
async function lookup(code){code=String(code||'').trim().toUpperCase();if(!code)return;const r=await sb.rpc('league_by_code',{p_code:code});JPREV=r.data?{...r.data,code}:{err:'No league has that invite code.'};render()}
function joinPage(){if(ROUTE.arg&&(!JPREV||JPREV.code!=ROUTE.arg.toUpperCase())){lookup(ROUTE.arg);return `<h2>Join a league</h2><div class='empty'>Looking up invite ${esc(ROUTE.arg)}…</div>`}return findPage()}
async function doJoin(id,code){const t=($('#jteam')||{}).value||'';const r=await rpc('join_league',{p_league:id,p_code:code||null,p_team_name:t},'You joined the league.');if(r){JPREV=null;await loadMine();go('#/l/'+id+'/home')}}

/* ---------- player pool ---------- */
let PQ='',PF='all',PS='last';
function poolRows(list,act){return list.map(p=>`<tr><td><div class='pc'>${pchip(p)}</div></td><td>${p.last_gp||'–'}</td><td>${p.last_gp?f1(p.last_pts):'–'}</td><td>${p.last_gp?f1(lastPpg(p)):'–'}</td><td>${pbfCell(p)}</td><td>${seasonGp(p.id)?f1(seasonPts(p.id)):'–'}</td><td>${statLine(p)}</td>${act?`<td class='act'>${act(p)}</td>`:''}</tr>`).join('')}
/* Pro Blockey Focus grade (problockeyfocus.com/rankings): overall grade, plus rank at their PBF position */
const PBFPOS={C:'C',W:'W',D:'D'};
function pbfCell(p){if(p.pbf_grade==null)return `<span class='note' title='${p.goalie?'Pro Blockey Focus doesn’t grade goalies':'Not graded: needs 6+ games and 500+ touches'}'>–</span>`;
  return `<span class='pbf' title='Offense ${f1(p.pbf_off)} · Defense ${f1(p.pbf_def)} · Possession ${f1(p.pbf_poss)}'><b>${f1(p.pbf_grade)}</b><small>${esc(PBFPOS[p.pbf_pos]||p.pbf_pos||'')} #${p.pbf_rank}</small></span>`}
const pbfCredit=()=>`<p class='note'>PBF grades are from <a href='https://problockeyfocus.com/rankings' target='_blank' rel='noopener'>Pro Blockey Focus</a>${SITE&&SITE.pbf_season?' (Season '+SITE.pbf_season+')':''}, which grades skaters at center (C), wing (W) and defense (D) after 6 games and 500 touches. Goalies aren’t graded. Updated twice a day${SITE&&SITE.pbf_at?', last '+when(SITE.pbf_at):''}.</p>`;
function statLine(p){const l=p.last_line||{};if(!p.last_gp)return `<span class='note'>No games last season</span>`;
  return p.goalie?`<span class='sl'>${l.w||0}W · ${l.sv||0} SV · ${l.ga||0} GA · ${l.so||0} SO</span>`:`<span class='sl'>${l.g||0}G ${l.a||0}A · ${l.sog||0} SOG</span>`}
function filterPool(list,q,f,s){q=q.toLowerCase();return list.filter(p=>(f=='all'||(f=='sk'?!p.goalie:f=='G'?p.goalie:p.pos==f))&&(!q||p.name.toLowerCase().includes(q)||String(p.team||'').toLowerCase()==q))
  .sort((a,b)=>s=='pbf'?((b.pbf_grade??-1)-(a.pbf_grade??-1))||(b.last_pts-a.last_pts):s=='season'?seasonPts(b.id)-seasonPts(a.id):s=='ppg'?lastPpg(b)-lastPpg(a):s=='name'?a.name.localeCompare(b.name):b.last_pts-a.last_pts)}
function poolControls(pre,q,f,s){return `<div class='tools'><input id='${pre}q' type='search' placeholder='Search players or a team (MIN)' value='${esc(q)}' aria-label='Search players'><select id='${pre}f' aria-label='Position'>${opts([['all','All positions'],['sk','Skaters'],['F','Forwards'],['D','Defense'],['G','Goalies']],f)}</select><select id='${pre}s' aria-label='Sort'>${opts([['last','Last season points'],['ppg','Points per game'],['pbf','PBF grade (Pro Blockey Focus)'],['season','This season points'],['name','Name']],s)}</select></div>`}
const TH=`<th>Player</th><th>GP</th><th>Pts</th><th>Per game</th><th><abbr title='Pro Blockey Focus overall grade and position rank'>PBF</abbr></th><th>S${'{n}'}</th><th>Last season</th>`;
const thead=extra=>`<thead><tr>${TH.replace('{n}',SITE?SITE.season_num:30)}${extra?'<th></th>':''}</tr></thead>`;
function poolPage(){const s=SITE||{};const list=filterPool(PL.filter(p=>p.active),PQ,PF,PS);
  return `<h2>Player pool</h2><p class='note'>${s.pool_season_num&&s.pool_season_num!=s.season_num?`These are Season ${s.pool_season_num} rosters until Season ${s.season_num} rosters are posted on blockey.net; the list updates by itself.`:`Everyone on a Season ${s.season_num} BHL roster.`} Points use league scoring: skaters get 10 per goal, 6 per assist, 1 per shot, +4/−4 for goals for/against on ice and 0.05 per touch. Goalies get 4 per save and −8 per goal against, and the goalie who played most of the game gets +8 for a win, −8 for a loss and +10 for a shutout. Stats from BHL box scores, last synced ${s.synced_at?when(s.synced_at):'never'}.</p>`
  +poolControls('p',PQ,PF,PS)+pbfCredit()+`<p class='note'>${plural(list.length,'player')}</p><div class='scroll'><table class='ptable'>${thead()}<tbody>${poolRows(list.slice(0,300))}</tbody></table></div>`}

/* ---------- shop: coins from Bid Battle wins buy decorations and the custom-logo unlock ---------- */
let SHOP={items:[],owned:new Set(),log:[],loaded:false};
async function loadShop(){if(!sb)return;const [i,p,l]=await Promise.all([sb.from('shop_items').select('*').order('sort'),
    ME?sb.from('purchases').select('item_id').eq('user_id',ME.id):Promise.resolve({data:[]}),
    ME?sb.from('coin_log').select('*').eq('user_id',ME.id).order('at',{ascending:false}).limit(20):Promise.resolve({data:[]})]);
  if(noteErr('shop',i,p,l)){SHOP={items:i.data||[],owned:new Set((p.data||[]).map(x=>x.item_id)),log:l.data||[],loaded:true}}soft()}
function shopPage(){if(!SHOP.loaded){loadShop();return `<h2>Shop</h2><div class='empty'>Loading the shop…</div>`}
  const coins=ME?ME.coins||0:0,mine=MYL[0]&&MYL[0].mine,me=ME&&ME.id;
  const prev=()=>avatar(mine?mine.name:(ME?ME.username:'BFL'),mine&&mine.logo,'b');
  const card=it=>{const own=SHOP.owned.has(it.id),eq=ME&&ME.decoration==it.id,short=it.price-coins,deco=it.kind=='decoration';
    const btn=!ME?`<a class='btn' href='#/account'>Log in to buy</a>`:own?(deco?(eq?`<span class='pbadge'>Equipped</span><button class='mini' data-unequip>Take off</button>`:`<button class='primary' data-equip='${it.id}'>Equip</button>`):`<span class='pbadge'>Unlocked</span>`)
      :`<button class='primary' data-buy='${it.id}' ${short>0?'disabled':''}>Buy for $${it.price}</button>${short>0?`<small class='note'>$${short} more needed</small>`:''}`;
    return `<div class='scard ${eq?'eq':''}'><div class='sprev'>${deco?`<span class='deco deco-${it.id}'>${prev()}</span>`:`<span class='lockico'>${IC.lock}</span>`}</div><div class='sbody'><b>${esc(it.name)}</b><span class='note'>${esc(it.blurb)}</span><span class='sprice'>$${it.price}</span><div class='tools'>${btn}</div></div></div>`};
  const un=SHOP.items.filter(x=>x.kind=='unlock'),de=SHOP.items.filter(x=>x.kind=='decoration');
  return `<div class='shead'><div><h2>Shop</h2><p class='note'>Win a Bid Battle against at least one other player to earn $10. Spend it on decorations for your team pictures and on unlocks. These are virtual coins for fun, not real money.</p></div><div class='wallet'><span>Your coins</span><b>$${coins}</b><a href='#/games/bid'>Play Bid Battle →</a></div></div>`+msgHtml()
   +`<h3>Unlocks</h3><div class='sgrid'>${un.map(card).join('')}</div>`
   +`<h3>Avatar decorations</h3><p class='note'>A frame around your team picture on all your teams, in every league. You can own several and switch any time.</p><div class='sgrid'>${de.map(card).join('')}</div>`
   +(ME&&SHOP.log.length?`<h3>Your coin history</h3><ul class='feed'>${SHOP.log.map(x=>`<li><span>${esc(x.reason)}</span><b class='${x.delta>0?'hot':''}'>${x.delta>0?'+':'−'}$${Math.abs(x.delta)}</b><small>${when(x.at)}</small></li>`).join('')}</ul>`:'')}

/* ---------- team pictures: one logo picker for the league page and the account page ---------- */
let LOGOTEAM=null;   /* team whose logo is being picked from the BHL logos, or null */
function logoSheet(){if(LOGOTEAM==null)return '';const L=(window.LLIST||[]).slice().sort((a,b)=>a.name.localeCompare(b.name));
  return `<div class='ov' data-lclose><div class='sheet wide' role='dialog' aria-modal='true' aria-labelledby='lph'><button class='x' data-lclose aria-label='Close'>✕</button><h2 id='lph' style='margin:0 0 4px'>Choose a BHL logo</h2><p class='note'>Every BHL team’s logo, past and present.</p><div class='lgrid'>${L.map(x=>`<button class='lopt' data-logo='${esc(x.url||STORE+x.file)}'><img src='${esc(x.url||STORE+x.file)}' loading='lazy' alt=''><b>${esc(x.name)}</b></button>`).join('')||`<div class='empty'>Couldn’t load the logos.</div>`}</div></div></div>`}
async function afterLogo(){await loadMine();if(typeof LG!='undefined'&&LG&&LG.id)await loadLeague(LG.id);render()}
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('[data-logo],[data-lclose],[data-lpickt],[data-dellogot]');if(!t||t.disabled)return;const d=t.dataset;
  if('lclose' in d){if(e.target===t||t.tagName=='BUTTON'){LOGOTEAM=null;render()}return}
  if(d.lpickt){LOGOTEAM=+d.lpickt;if(!window.LLIST||!window.LLIST.length)await loadLogos();render();return}
  if(d.logo){const team=LOGOTEAM;LOGOTEAM=null;if(team!=null&&await rpc('set_team_logo',{p_team:team,p_logo:d.logo},'Logo saved.'))await afterLogo();else render();return}
  if(d.dellogot){if(await rpc('set_team_logo',{p_team:+d.dellogot,p_logo:''},'Logo removed.'))await afterLogo();return}});
document.addEventListener('change',async e=>{const t=e.target;if(!t.dataset||!t.dataset.logoteam||!t.files||!t.files[0])return;
  try{const u=await shrinkImg(t.files[0]);if(await rpc('set_team_logo',{p_team:+t.dataset.logoteam,p_logo:u},'Logo saved.'))await afterLogo()}catch(x){flash('Couldn’t read that image. Try a PNG or JPG.')}});
document.addEventListener('keydown',e=>{if(e.key=='Escape'&&LOGOTEAM!=null){LOGOTEAM=null;render()}});
/* everything you own from the shop, with equip / take off */
function cosmetics(){if(!SHOP.loaded){loadShop();return `<h3>Your cosmetics</h3><div class='empty'>Loading…</div>`}
  const mine=MYL[0]&&MYL[0].mine,owned=SHOP.items.filter(i=>SHOP.owned.has(i.id)),decos=owned.filter(i=>i.kind=='decoration'),unl=owned.filter(i=>i.kind=='unlock');
  const left=SHOP.items.filter(i=>!SHOP.owned.has(i.id)).length;
  const prev=id=>{const a=avatar(mine?mine.name:ME.username,mine&&mine.logo,'b');return `<span class='deco deco-${id}${a.includes('bhlpic')?' onlogo':''}'>${a}</span>`};
  const card=i=>{const eq=ME.decoration==i.id;return `<div class='scard ${eq?'eq':''}'><div class='sprev'>${prev(i.id)}</div><div class='sbody'><b>${esc(i.name)}</b><span class='note'>${esc(i.blurb)}</span><div class='tools'>${eq?`<span class='pbadge'>Equipped</span><button class='mini' data-unequip>Take off</button>`:`<button class='primary mini' data-equip='${i.id}'>Equip</button>`}</div></div></div>`};
  return `<div class='shead' style='margin-top:28px'><div><h3 style='margin:0'>Your cosmetics</h3><p class='note'>${decos.length?`You own ${plural(decos.length,'decoration')}. The equipped one shows on all your teams.`:'You don’t own any decorations yet.'}</p></div><a class='btn' href='#/shop'>${left?'Shop: '+left+' more to get':'Shop'}</a></div>
  ${decos.length?`<div class='sgrid'>${decos.map(card).join('')}</div>`:`<div class='empty'>Win Bid Battles and Pick'em picks to earn coins, then buy decorations in the <a href='#/shop'>shop</a>.</div>`}
  <p class='note'>Unlocks: ${unl.length?unl.map(i=>`<span class='pbadge'>${esc(i.name)}</span>`).join(' '):'none yet. The Custom team logo unlock ($30) lets you change your team pictures.'}</p>`}
function teamPics(){const can=ME&&(ME.logo_unlocked);
  if(!MYL.length)return `<h3>Your team pictures</h3><div class='empty'>You're not on a team yet. Join or create a league first.</div>`;
  return `<h3>Your team pictures</h3><p class='note'>${can?'Change the picture for each of your teams.':'Changing team pictures is a $30 unlock in the <a href="#/shop">shop</a>. You earn coins from Bid Battle wins and Pick’em.'} Your avatar decoration from the shop shows on all of them.</p>
  <div class='tpics'>${MYL.map(l=>{const t=l.mine;return `<div class='tpic'>${decorate(ME.id,avatar(t.name,t.logo,'h'))}<div class='tpb'><b>${esc(t.name)}</b><a class='note' href='#/l/${l.id}/team/${t.id}'>${esc(l.name)}</a>
    <div class='tools'>${can?`<label class='btn mini upl'>Upload<input type='file' accept='image/*' data-logoteam='${t.id}' hidden></label><button class='mini' data-lpickt='${t.id}'>BHL logo</button>`:''}${t.logo?`<button class='mini' data-dellogot='${t.id}'>Remove</button>`:''}</div></div></div>`}).join('')}</div>
  ${can?'':`<div class='tools'><a class='btn primary' href='#/shop'>Unlock team pictures ($30)</a></div>`}`}

/* ---------- account ---------- */
let AMSG='';
function accountPage(){
  if(ME)return `<h2>Your account</h2><p class='msg' role='status'>${esc(AMSG)}</p><div class='game'><div class='row'><span>Signed in as <b>${esc(ME.username)}</b>${ADM?" <span class='pbadge'>Site admin</span>":''}</span></div><p class='note'>You're in ${plural(MYL.length,'league')} · $${ME.coins||0} coins · <a href='#/shop'>Shop</a></p><div class='tools'><button data-act='logout'>Log out</button></div></div>`+(MSG?msgHtml():'')+cosmetics()+teamPics()+logoSheet();
  return `<h2>Log in</h2><p class='msg' role='status'>${esc(AMSG)}</p><div class='form'><label>Username<input id='lu' autocomplete='username' maxlength='20'></label><label>Password<input id='lp' type='password' autocomplete='current-password'></label><div class='tools'><button class='primary' data-act='login'>Log in</button><button data-act='register'>Create account</button></div></div><p class='note'>Usernames are 3 to 20 letters, numbers or underscores. Accounts from the old league still work.</p>`}
async function doLogin(){const u=$('#lu').value.trim().toLowerCase(),p=$('#lp').value;
  const r=await sb.auth.signInWithPassword({email:mail(u),password:p});if(r.error){AMSG='Username or password is wrong.';return render()}
  await refreshAll();AMSG=ME?'Welcome back, '+ME.username+'.':'No profile found for this account.';go('#/')}
async function doRegister(){const u=$('#lu').value.trim().toLowerCase(),p=$('#lp').value;
  if(!/^[a-z0-9_]{3,20}$/.test(u)){AMSG='Username must be 3 to 20 letters, numbers or underscores.';return render()}
  if(p.length<6){AMSG='Password needs at least 6 characters.';return render()}
  if(Object.values(PROFILES).some(x=>x.username==u)){AMSG='That username is taken. Try another.';return render()}
  const r=await sb.auth.signUp({email:mail(u),password:p});
  if(r.error||!r.data.user){AMSG=r.error&&/registered/i.test(r.error.message)?'That username is taken. Try another.':'Could not create the account. '+(r.error?r.error.message:'');return render()}
  if(!r.data.session){AMSG='Account created. Log in to continue.';return render()}
  const ins=await sb.from('profiles').insert({id:r.data.user.id,username:u});if(ins.error){AMSG='Could not save your profile: '+ins.error.message;return render()}
  await refreshAll();AMSG='Account created. Welcome, '+u+'!';go('#/')}

/* ---------- events ---------- */
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('[data-act],[data-join],[data-joincode]');if(!t||t.disabled)return;const a=t.dataset.act;
  if(t.dataset.join){const r=await rpc('join_league',{p_league:t.dataset.join,p_code:null,p_team_name:''},'You joined the league.');if(r){await loadMine();go('#/l/'+t.dataset.join+'/home')}return}
  if(t.dataset.joincode){doJoin(t.dataset.joincode,JPREV&&JPREV.code);return}
  if(a=='create')doCreate();if(a=='lookup')lookup(($('#jcode')||{}).value);
  if(a=='login')doLogin();if(a=='register')doRegister();
  if(a=='logout'){await sb.auth.signOut();SES=ME=null;ADM=false;MYL=[];AMSG='Logged out.';render()}});
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('[data-buy],[data-equip],[data-unequip]');if(!t||t.disabled)return;const d=t.dataset;
  const it=id=>(SHOP.items.find(x=>x.id==id)||{}).name||'it';
  let ok=null;
  if(d.buy)ok=await rpc('buy_item',{p_item:d.buy},'You bought '+it(d.buy)+'.'+(d.buy=='logo'?' Change your logo from My team in any of your leagues.':' It’s on your team pictures now.'));
  else if(d.equip)ok=await rpc('equip_decoration',{p_item:d.equip},it(d.equip)+' is on.');
  else ok=await rpc('equip_decoration',{p_item:null},'Decoration taken off.');
  if(ok){await loadSession();await loadShop();render()}});
document.addEventListener('keydown',e=>{if(e.key!='Enter'||!e.target.id)return;const id=e.target.id;
  if(id=='jcode')lookup(e.target.value);if(id=='lp')doLogin()});
document.addEventListener('input',e=>{const id=e.target.id;
  if(id=='pq'){PQ=e.target.value;render()}if(id=='fq'){FAQ=e.target.value;render()}if(id=='dq'){DQ=e.target.value;render()}});
document.addEventListener('change',e=>{const id=e.target.id,v=e.target.value;
  if(id=='pf'){PF=v;render()}if(id=='ps'){PS=v;render()}if(id=='ff'){FAF=v;render()}if(id=='fs'){FAS=v;render()}if(id=='df'){DF=v;render()}if(id=='ds'){DS=v;render()}});
addEventListener('hashchange',()=>{MSG='';AMSG='';const r=parse();if(r.page!='join')JPREV=null;if(r.page=='league'&&(!LG||LG.id!=r.id)){LG=null;loadLeague(r.id)}render();scrollTo(0,0)});

/* If the site was updated while this page was open, reload it so it never calls database functions that changed. */
(()=>{const mine=(/core\.js\?v=(\d+)/.exec([...document.scripts].map(s=>s.src).join(' '))||[])[1];if(!mine||location.protocol=='file:')return;
  const check=async()=>{try{const t=await (await fetch('index.html?t='+Date.now(),{cache:'no-store'})).text(),v=(/core\.js\?v=(\d+)/.exec(t)||[])[1];
    if(v&&v!=mine){const el=document.activeElement;if(el&&/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))return;location.reload()}}catch(e){}};
  setInterval(check,3*60*1000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()})})();
