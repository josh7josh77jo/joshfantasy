/* Blockey Fantasy League: minigames. Bid Battle lobbies: anyone signed in can host one and run it;
   the database runs the clock and checks who may do what (the host, or a site admin). */
const POSN={W:'Winger',C:'Center',D:'Defender',G:'Goalie'},SLOTS=['W','C','D','G'];
const gname=id=>{const p=pl(id);return p?esc(p.name):'Player'};
/* Who can come up for bids: more than 3 BHL games last season, or one of the NAMHL's top 10 point-getters.
   The database checks this too when a game starts. */
const bidEligible=p=>p&&(p.last_gp>3||p.namhl_rank!=null);
const bidPool=pool=>PL.filter(p=>bidEligible(p)&&(pool=='sk'?!p.goalie:pool=='g'?p.goalie:true));
function bidInfo(p){if(!p)return '';if(p.namhl_rank!=null&&!(p.last_gp>3)){const l=p.namhl_line||{};return `NAMHL #${p.namhl_rank} scorer · ${esc(l.team||'')} · ${l.g||0}G ${l.a||0}A, ${l.p||0} pts in ${l.gp||0} games`}
  return `${p.goalie?'Goalie':'Skater'}${p.team?' · '+esc(p.team):''} · ${p.last_gp} BHL games${p.last_gp?' · '+f1(p.last_pts)+' fantasy pts last season':''}${p.namhl_rank!=null?' · NAMHL #'+p.namhl_rank+' scorer':''}`}
const POOLN={all:'Skaters and goalies',sk:'Skaters only',g:'Goalies only'};

/* ---------- state ---------- */
let BL={games:[],players:[],loaded:false};          // lobby list
let G=null,GP=[],GV=[],GERR=false,GID=null;          // the open game
let GCONF='',GLAST=0,GPM=null,GPHASE='';const GASK=new Set();
let HF={name:'',money:20,rounds:8,secs:15,snipe:20,pool:'all'};   // host form
const ACTIVE=['lobby','bidding','voting'];
const isHost=()=>!!(ME&&G&&(G.host==ME.id||ADM));
async function loadBidList(){if(!sb)return;
  const since=new Date(Date.now()-6*36e5).toISOString();
  const r=await sb.from('bid_games').select('*').in('status',['lobby','bidding','voting','done']).gte('updated_at',since).order('updated_at',{ascending:false}).limit(40);
  if(!noteErr('Bid Battle lobbies',r))return;const ids=(r.data||[]).map(g=>g.id);
  const p=ids.length?await sb.from('bid_players').select('game_id,user_id').in('game_id',ids):{data:[]};
  if(!noteErr('Bid Battle lobbies',p))return;
  const ch=!BL.loaded||JSON.stringify([r.data,p.data])!==JSON.stringify([BL.games,BL.players]);BL={games:r.data||[],players:p.data||[],loaded:true};if(ch)soft()}
async function loadGame(id){if(!sb||!id)return;try{
  const [a,b,c]=await Promise.all([sb.from('bid_games').select('*').eq('id',id).maybeSingle(),sb.from('bid_players').select('*').eq('game_id',id),sb.from('bid_votes').select('*').eq('game_id',id)]);
  if(!noteErr('Bid Battle',a,b,c)){GERR=true;soft();return}GERR=false;if(String(parse().arg)!=String(id))return;
  const ch=GID!=id||JSON.stringify([a.data,b.data,c.data])!==JSON.stringify([G,GP,GV]);G=a.data;GP=b.data||[];GV=c.data||[];GID=id;if(!G)GERR=true;if(ch)soft()}catch(e){}}
async function gcall(fn,args,ok){const r=await sb.rpc(fn,{p_game:G.id,...(args||{})});MSG=r.error?r.error.message.replace(/^.*?ERROR:\s*/,''):ok;await loadGame(G.id);render()}
const gcfg=()=>{const v=(id,d)=>{const e=$('#'+id);return e&&e.value!==''?e.value:d};return{p_money:+v('gm',G.start_money),p_rounds:+v('gr',G.total_rounds),p_secs:+v('gs',G.round_ms/1000),p_snipe:+v('gn',G.snipe_ms/1000),p_pool:v('gpool',G.pool)}};
const myActive=()=>ME&&BL.games.find(g=>ACTIVE.includes(g.status)&&BL.players.some(p=>p.game_id==g.id&&p.user_id==ME.id));

/* ---------- Minigames page ---------- */
/* richest players: everyone's coin balance, most first */
function coinBoard(){const L=Object.values(PROFILES).filter(p=>!p.kicked).sort((a,b)=>(b.coins||0)-(a.coins||0)||a.username.localeCompare(b.username));
  const top=L.slice(0,10),me=ME?L.findIndex(p=>p.id==ME.id):-1,row=(p,i)=>`<tr class='${ME&&p.id==ME.id?'me':''}'><td class='rk'>${i+1}</td><td>${esc(p.username)}${ME&&p.id==ME.id?' (you)':''}</td><td class='coin'>$${p.coins||0}</td></tr>`;
  return `<div class='shead'><div><h2>Money leaderboard</h2><p class='note'>Most coins right now, from Bid Battle wins and Pick'em picks.</p></div><a class='btn' href='#/shop'>Shop</a></div>
  <div class='scroll'><table class='coinboard'><thead><tr><th>#</th><th>Player</th><th>Coins</th></tr></thead><tbody>${top.map(row).join('')}${me>=10?`<tr class='gap'><td colspan='3'>…</td></tr>`+row(L[me],me):''}</tbody></table></div>`}
function gamesPage(){if(!BL.loaded)loadBidList();const open=BL.games.filter(g=>g.status=='lobby').length,live=BL.games.filter(g=>g.status=='bidding'||g.status=='voting').length;
  const lab=open||live?[open?open+(open==1?' open lobby':' open lobbies'):'',live?live+' playing':''].filter(Boolean).join(' · '):'No lobbies right now. Host one!';
  return `<h2>Minigames</h2><p class='note'>Quick games for everyone on the site. They don't affect your leagues. Coins you win buy decorations and unlocks in the <a href='#/shop'>shop</a>.</p><div class='tiles'><a class='tile hi' href='#/games/bid'><span class='ti'>${IC.game}</span><b>Bid Battle</b><span>Host your own lobby or join one. BHL players come up one at a time and the top bid wins. Build a Winger, Center, Defender and Goalie, then everyone votes for the best team.</span><span class='pbadge ${open||live?'':'out'}'>${lab}</span></a><a class='tile' href='#/games/pickem'><span class='ti'>${IC.lg}</span><b>Pick'em</b><span>Pick the winner of every BHL game before it starts. Every right pick pays $1 in coins, and a perfect week pays $20.</span><span class='pbadge out'>${typeof PK!='undefined'&&PK.games.length?PK.games.filter(g=>!g.final&&Date.parse(g.starts_at)>NOW()).length+' games open':'Opens with the S'+(SITE?SITE.season_num:30)+' schedule'}</span></a></div>`+coinBoard()}

/* ---------- lobby list ---------- */
const optList=(list,cur)=>{if(!list.includes(+cur))list=[...list,+cur].sort((a,b)=>a-b);return list.map(n=>`<option ${n==cur?'selected':''}>${n}</option>`).join('')};
function settingsFields(v,pre){return `<label class='chk'>Starting money $<input id='${pre}m' type='number' min='1' max='1000' value='${v.money}' style='width:80px'></label><label class='chk'>Players to sell <select id='${pre}r'>${optList([4,6,8,10,12,15,20],v.rounds)}</select></label><label class='chk'>Seconds per player <select id='${pre}s'>${optList([10,15,20,30,45,60],v.secs)}</select></label><label class='chk'>Clock after each bid (s) <select id='${pre}n'>${optList([10,15,20,30,45,60],v.snipe)}</select></label><label class='chk'>Players <select id='${pre}pool'>${Object.entries(POOLN).map(([k,l])=>`<option value='${k}' ${k==v.pool?'selected':''}>${l}</option>`).join('')}</select></label>`}
function bidRules(money,snipe){return `<p class='note'>Everyone starts with $${money}. A random BHL player pops up and everyone bids. Every bid resets the clock to ${snipe} seconds, and when it hits 0 the top bid wins. Whoever wins a player picks their position: Winger, Center, Defender or Goalie. When the bidding ends, everyone votes for the best team, and the winner gets $10 coins to spend in the <a href='#/shop'>shop</a> (games with at least 2 players; up to 5 paid wins a day).</p><p class='note'>Who can come up: BHL players with more than 3 games last season, plus the NAMHL’s top 10 point-getters this season${SITE&&SITE.namhl_season?' (NAMHL Season '+SITE.namhl_season+')':''}.</p>`}
function lobbyList(){if(!BL.loaded){loadBidList();return `<div class='empty'>Loading lobbies…</div>`}
  const mine=myActive();const n=id=>BL.players.filter(p=>p.game_id==id).length;
  const stl={lobby:'Lobby open',bidding:'Bidding',voting:'Voting',done:'Finished'};
  const host=!ME?needLogin('host or join a game'):mine?`<a class='banner' href='#/games/bid/${mine.id}'><b>You're in “${esc(mine.name)}”</b><span>Open it →</span></a>`
    :`<div class='game'><h3 style='margin-top:0'>Host a lobby</h3><p class='note'>You run your game: start it, pause, skip a player, end the bidding and close voting.</p><div class='tools'><input id='hname' maxlength='40' placeholder='${esc(ME.username)}’s game' value='${esc(HF.name)}' aria-label='Lobby name'></div><div class='tools'>${settingsFields(HF,'h')}</div><div class='tools'><button class='primary' data-ghost>Host lobby</button></div></div>`;
  const card=g=>{const k=n(g.id),inIt=ME&&BL.players.some(p=>p.game_id==g.id&&p.user_id==ME.id);
    return `<div class='lcard'><div class='lch'><span class='ti'>${IC.game}</span><div><b>${esc(g.name)}</b><small>Hosted by ${esc(uname(g.host))} · ${plural(k,'player')} · $${g.start_money} each · ${g.total_rounds} players to sell · ${esc(POOLN[g.pool]||'')}</small></div></div>
      <div class='lcs'><span class='pbadge ${g.status=='lobby'?'':'out'}'>${stl[g.status]||g.status}</span>${g.status=='lobby'&&ME&&!inIt&&!mine?`<button class='primary' data-gjoin='${g.id}'>Join</button>`:`<a class='btn' href='#/games/bid/${g.id}'>${inIt?'Open':g.status=='lobby'?'View':g.status=='done'?'Results':'Watch'}</a>`}</div></div>`};
  const act=BL.games.filter(g=>ACTIVE.includes(g.status)),done=BL.games.filter(g=>g.status=='done').slice(0,6);
  return host+`<h3>Lobbies</h3>${act.length?`<div class='lgrid2'>${act.map(card).join('')}</div>`:`<div class='empty'>No lobbies right now. Host one and invite people.</div>`}`+(done.length?`<h3>Recently finished</h3><div class='lgrid2'>${done.map(card).join('')}</div>`:'')}

/* ---------- one game ---------- */
function posMenu(){if(GPM==null||!G||parse().page!='bid')return '';const me=ME&&GP.find(x=>x.user_id==ME.id);if(!me||!(me.picks||[]).map(Number).includes(GPM)){GPM=null;return ''}
  const ps=me.pos||{},cur=ps[GPM],occ=k=>{const o=(me.picks||[]).map(Number).find(i=>i!=GPM&&ps[i]==k);return o!=null?gname(o):''};
  return `<div class='ov' data-gpmclose><div class='sheet' role='dialog' aria-modal='true' aria-labelledby='gpmh'><button class='x' data-gpmclose aria-label='Close'>✕</button><p class='note' style='margin:0'>Your team</p><h2 id='gpmh' style='margin:0 0 6px'>${gname(GPM)}</h2><p class='note'>What position does ${gname(GPM)} play for you?</p>
  <div class='gposgrid'>${SLOTS.map(k=>`<button class='gposbig ${cur==k?'on':''}' data-gposb='${GPM}-${k}'><b>${POSN[k]}</b><small>${cur==k?'Current position':occ(k)?'Replaces '+occ(k):'Open'}</small></button>`).join('')}</div></div></div>`}
function bidPage(){const id=ROUTE.arg;
  const back=`<p class='note'><a href='#/games'>← Minigames</a>${id?` · <a href='#/games/bid'>All lobbies</a>`:''}</p>`;
  if(!id)return back+`<h2>Bid Battle</h2>`+msgHtml()+bidRules(20,20)+lobbyList();
  if(String(GID)!=String(id)||!G){if(String(GID)!=String(id)){G=null;GP=[];GV=[];GERR=false;GID=id;loadGame(id)}return back+`<h2>Bid Battle</h2><div class='empty'>${GERR?'That game couldn’t be found. <a href="#/games/bid">See all lobbies</a>':'Loading the game…'}</div>`}
  return back+gameView()}
function gameView(){const me=ME&&GP.find(x=>x.user_id==ME.id),st=G.status,host=isHost(),money=G.start_money;
  const head=`<div class='shead'><div><h2 style='margin:0'>${esc(G.name)}</h2><p class='note'>Hosted by ${esc(uname(G.host))}${G.host==(ME&&ME.id)?' (you)':''} · $${money} each · ${G.total_rounds} players to sell · ${esc(POOLN[G.pool]||'')}</p></div></div>`+msgHtml();
  if(st=='closed')return head+`<div class='empty'>This game is closed. <a href='#/games/bid'>See other lobbies</a></div>`;
  const nm=(pk,x)=>{pk=(pk||[]).map(Number);if(!pk.length)return 'Nobody yet';const mine=ME&&x&&x.user_id==ME.id,ps=(x&&x.pos)||{};
    const btn=id=>mine?` <button class='mini' data-gposopen='${id}'>Change</button>`:'';
    const slot=k=>{const id=pk.find(i=>ps[i]==k);return `<div class='gslot'><span class='gsl'>${POSN[k]}</span>${id!=null?`<b>${gname(id)}</b>${btn(id)}`:`<span class='note'>Empty</span>`}</div>`};
    const un=pk.filter(i=>!ps[i]||!SLOTS.includes(ps[i])||pk.find(j=>ps[j]==ps[i])!==i);
    return `<div class='gslots'>${SLOTS.map(slot).join('')}${un.length?`<div class='gslot un'><span class='gsl'>Unassigned</span><span>${un.map(id=>`<span class='gpk'>${gname(id)}${btn(id)}</span>`).join(' ')}</span></div>`:''}</div>`};
  const table=`<div class='scroll'><table><thead><tr><th>Player</th><th>Money</th><th>Won</th>${host&&st=='lobby'?'<th></th>':''}</tr></thead><tbody>${GP.map(x=>`<tr class='${ME&&x.user_id==ME.id?'me':''}'><td>${esc(uname(x.user_id))}${ME&&x.user_id==ME.id?' (you)':''}${x.user_id==G.host?" <span class='pbadge out'>Host</span>":''}</td><td>$${x.money}</td><td>${nm(x.picks,x)}</td>${host&&st=='lobby'?`<td class='act'>${x.user_id!=G.host?`<button class='mini' data-gkick='${x.user_id}'>Remove</button>`:''}</td>`:''}</tr>`).join('')}</tbody></table></div>`;
  const cfg=`<div class='tools'>${settingsFields({money:G.start_money,rounds:G.total_rounds,secs:G.round_ms/1000,snipe:G.snipe_ms/1000,pool:G.pool},'g')}</div>`;
  const moneyEd=`<details class='wk'><summary>Edit players’ money<span>Host</span></summary><div style='padding:6px 14px 12px'>${GP.map(x=>`<div class='tools'><span style='min-width:130px'>${esc(uname(x.user_id))}</span><input type='number' min='0' data-gmi='${x.user_id}' value='${x.money}' style='width:90px'><button data-gmoney='${x.user_id}'>Set</button></div>`).join('')}</div></details>`;
  const menu=t=>host?`<h3>Host controls${G.host!=(ME&&ME.id)?' (site admin)':''}</h3>${t}`:'';
  const closeB=`<button data-gclosegame>${GCONF=='close'?'Confirm: close game':'Close game'}</button>`;
  if(st=='lobby')return head+bidRules(money,G.snipe_ms/1000)+`<h3>Lobby (${GP.length} joined)</h3>`+table
    +`<div class='tools'>${ME&&!me?`<button class='primary' data-gjoin='${G.id}'>Join the game</button>`:''}${me&&G.host!=ME.id?`<button data-gleave>Leave</button>`:''}${ME?'':`<a class='btn' href='#/account'>Log in to join</a>`}${host?'':`<span class='note'>Waiting for ${esc(uname(G.host))} to start. Share this page’s link to invite people.</span>`}</div>`
    +menu(cfg+`<div class='tools'><button data-gset>Save settings</button><button class='primary' data-gstart>Start the game</button>${closeB}</div><p class='note'>${plural(bidPool(G.pool).length,'player')} can come up with these settings. Share this page’s link to invite people.</p>`);
  if(st=='voting'){const myv=GV.find(v=>ME&&v.voter==ME.id);
    return head+`<div class='clock'><b>Time to vote</b>${G.votes_in||0} of ${GP.length} votes in. Vote for the best team. You can vote for your own team and change your vote until everyone has voted.</div>`+(me?'':`<p class='note'>Only people in the game can vote.</p>`)+`<div class='board'>${GP.map(x=>{const mine=ME&&x.user_id==ME.id,on=myv&&myv.candidate==x.user_id;return `<div class='game'><div class='row'><span>${esc(uname(x.user_id))}${mine?' (you)':''}</span><b>$${x.money}</b></div>${nm(x.picks,x)}${me?`<div class='tools' style='margin-top:10px'><button data-gvote='${x.user_id}' ${on?'disabled':''}>${on?'Your vote':mine?'Vote for my team':'Vote'}</button></div>`:''}</div>`}).join('')}</div>`+menu(`<div class='tools'><button data-gclosevote>Close voting now</button>${closeB}</div>`)}
  if(st=='done'){const tally={};GV.forEach(v=>tally[v.candidate]=(tally[v.candidate]||0)+1);const w=G.winner,n=w?tally[w]||0:0;
    return head+`<div class='clock done'><b>${w?esc(uname(w))+' wins!':'No winner'}</b>${w?(GP.length<2?'The only player in the game, so no coins this time.':plural(n,'vote')+(G.awarded?' · +$10 coins':'')):'Nobody voted.'}</div>`+table+`<div class='tools'><a class='btn primary' href='#/games/bid'>Back to lobbies</a>${host?closeB:''}</div>`}
  const pid=(G.ord||[])[G.rnd],p=pl(pid)||{name:'Player',goalie:false},last=(G.log||[]).slice(-1)[0],paused=!!G.paused,gap=!paused&&G.gap_until&&NOW()<G.gap_until,left=paused?Math.ceil((G.paused_left||0)/1000):Math.max(0,Math.ceil((G.ends_at-NOW())/1000)),closed=paused||gap||left<=0;
  const bb=n=>`<button data-gbid='${n}' ${!closed&&me&&G.cur_bidder!=me.user_id&&G.cur_bid+n<=me.money?'':'disabled'}>+$${n}</button>`;
  const gapBox=gap&&last?`<div class='clock done' role='status'><b>${last.w?'Sold to '+esc(uname(last.w))+' for $'+last.price:'No bids. '+gname(last.pid)+' went unsold'}</b>Next player in <span id='gg'>${Math.ceil((G.gap_until-NOW())/1000)}</span>s${last.w&&me&&last.w==me.user_id?`<div class='tools gposq'><button class='primary' data-gposopen='${last.pid}'>Choose ${gname(last.pid)}’s position</button></div>`:''}</div>`:'';
  return head+(paused?`<div class='clock'><b>Game paused</b>${esc(uname(G.host))} will resume it shortly.</div>`:'')+gapBox+`<div class='game'${gap?" style='opacity:.55'":''}><div class='note'>${gap?'Up next · ':''}${(G.log||[]).filter(x=>x.w).length} of ${G.total_rounds} players sold</div><div class='big'>${esc(p.name)}</div><p class='note'>${bidInfo(p)}</p><div class='topbid'><span>Top bid</span><b>$${G.cur_bid}</b></div><p class='note'>${G.cur_bidder?esc(uname(G.cur_bidder))+' is winning':'No bids yet'} · <b id='gt' class='${left<=5&&!gap?'cold':''}'>${paused?'Paused':gap?'Starting soon':left>0?left+'s':'Time!'}</b></p>`
    +(me?`<div class='tools'>${bb(1)}${bb(2)}${bb(5)}<input id='gamt' type='number' min='1' max='${me.money}' placeholder='Your bid' style='max-width:120px' aria-label='Your bid'><button data-gbidc ${closed?'disabled':''}>Bid</button></div><p class='note'>You have $${me.money}.</p>`:`<p class='note'>${ME?'You are watching. Join a lobby before it starts to play.':'Log in and join a lobby to bid.'}</p>`)+`</div>`
    +`<h3>Teams so far</h3>`+table+menu(`<div class='tools'>${paused?`<button data-gresume>Resume</button>`:`<button data-gpause>Pause</button>`}<button data-gskip>Skip player</button><button data-gend>${GCONF=='end'?'Confirm end':'End bidding'}</button>${closeB}</div>`+cfg+`<div class='tools'><button data-gset>Apply settings</button></div>`+moneyEd)}

/* ---------- actions ---------- */
async function setGamePos(pid,pos){const r=await sb.rpc('set_bid_pos',{p_game:G.id,p_pid:+pid,p_pos:pos});MSG=r.error?'Could not set the position: '+r.error.message:'Position saved.';await loadGame(G.id);render()}
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('button,[data-gpmclose]');if(!t||t.disabled)return;const d=t.dataset;
  if('ghost' in d){const v=(id,dflt)=>{const x=$('#'+id);return x&&x.value!==''?x.value:dflt};
    HF={name:v('hname',''),money:+v('hm',20),rounds:+v('hr',8),secs:+v('hs',15),snipe:+v('hn',20),pool:v('hpool','all')};
    const id=await rpc('host_bid_game',{p_name:HF.name,p_money:HF.money,p_rounds:HF.rounds,p_secs:HF.secs,p_snipe:HF.snipe,p_pool:HF.pool},'Lobby open. Share this page’s link so people can join.');
    if(id&&id!==true){HF.name='';await loadBidList();go('#/games/bid/'+id)}return}
  if(d.gjoin){const r=await rpc('join_bid',{p_game:+d.gjoin},'You joined the game.');if(r){await loadBidList();if(String(parse().arg)!=d.gjoin)go('#/games/bid/'+d.gjoin);else{await loadGame(+d.gjoin);render()}}return}
  if(!G)return;
  if(d.gposb){const [pid,pos]=d.gposb.split('-');GPM=null;setGamePos(pid,pos);return}
  if(d.gposopen){GPM=+d.gposopen;render();return}
  if('gpmclose' in d&&(e.target===t||t.tagName=='BUTTON')){GPM=null;render();return}
  if('gleave' in d){const r=await rpc('leave_bid',{p_game:G.id},'You left the lobby.');if(r){await loadBidList();go('#/games/bid')}return}
  if(d.gkick)gcall('kick_bid',{p_user:d.gkick},'Player removed.');
  if('gset' in d)gcall('bid_settings',gcfg(),'Settings saved.');
  if('gstart' in d){const c=gcfg();const pool=bidPool(c.p_pool).map(p=>p.id);if(!pool.length){flash('No players match that filter.');return}
    for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}
    const r=await sb.rpc('bid_settings',{p_game:G.id,...gcfg()});if(r.error){flash(r.error.message);return}gcall('start_bid',{p_order:pool},'Game started!')}
  if('gpause' in d)gcall('bid_pause',{p_pause:true},'Game paused.');if('gresume' in d)gcall('bid_pause',{p_pause:false},'Game resumed.');if('gskip' in d)gcall('bid_skip',{},'Player skipped.');
  if('gend' in d){if(GCONF=='end'){GCONF='';gcall('bid_end',{},'Bidding ended. Voting is open.')}else{GCONF='end';flash('Press End bidding again to confirm.')}}
  if('gclosegame' in d){if(GCONF=='close'){GCONF='';await gcall('close_bid',{},'Game closed.');loadBidList();go('#/games/bid')}else{GCONF='close';flash('Press again to close this game for everyone.')}}
  if(d.gmoney){const el=document.querySelector(`[data-gmi="${d.gmoney}"]`);if(el)gcall('bid_set_money',{p_user:d.gmoney,p_money:+el.value||0},'Money updated.')}
  if(d.gvote)gcall('bid_vote',{p_candidate:d.gvote},'Vote cast.');if('gclosevote' in d)gcall('bid_close_voting',{},'Voting closed.');
  if(d.gbid)gcall('bid_place',{p_amt:G.cur_bid+ +d.gbid},'Bid placed.');
  if('gbidc' in d)gcall('bid_place',{p_amt:+(($('#gamt')||{}).value||0)},'Bid placed.')});
document.addEventListener('keydown',e=>{if(e.key=='Escape'&&GPM!=null){GPM=null;render()}if(e.key=='Enter'&&e.target.id=='gamt'){const b=document.querySelector('[data-gbidc]');if(b&&!b.disabled)b.click()}});
/* polling: the open game quickly, the lobby list slowly */
setInterval(()=>{const r=parse();if(r.page=='bid'&&r.arg)loadGame(r.arg)},800);
setInterval(()=>{const r=parse();if((r.page=='bid'&&!r.arg)||r.page=='games')loadBidList()},4000);
setInterval(()=>{if(parse().page!='bid'||!G||!ME||GPM!=null)return;const last=(G.log||[]).slice(-1)[0],me=GP.find(x=>x.user_id==ME.id);
  if(last&&last.w==ME.id&&me&&(me.picks||[]).map(Number).includes(+last.pid)&&!(me.pos||{})[last.pid]&&!GASK.has(G.id+':'+G.rnd+':'+last.pid)){GASK.add(G.id+':'+G.rnd+':'+last.pid);GPM=+last.pid;render()}},400);
setInterval(()=>{if(parse().page!='bid'||!G||G.status!='bidding'||G.paused)return;const now=NOW(),gap=G.gap_until&&now<G.gap_until,left=(G.ends_at-now)/1000,ph=gap?'gap':left>0?'open':'closed';
  if(ph!==GPHASE){GPHASE=ph;soft()}const el=$('#gt'),gg=$('#gg');if(gg&&gap)gg.textContent=Math.max(1,Math.ceil((G.gap_until-now)/1000));
  if(el&&!gap){el.textContent=left>0?Math.ceil(left)+'s':'Time!';el.classList.toggle('cold',left<=5)}
  if(left<=0&&Date.now()-GLAST>1000){GLAST=Date.now();sb.rpc('bid_resolve',{p_game:G.id}).then(()=>loadGame(G.id))}},200);
