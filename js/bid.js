/* Blockey Fantasy League: minigames. Bid Battle is one shared game for everyone on the site; a site admin runs it. */
let GS=null,GP=[],GV=[],GERR=false,GINIT=false,GR=8,GSS=20,GM=20,GSN=20,GPOOL='all',GCONF='',GLAST=0,GPM=null,GPHASE='';const GASK=new Set();
const POSN={W:'Winger',C:'Center',D:'Defender',G:'Goalie'},SLOTS=['W','C','D','G'];
const gname=id=>{const p=pl(id);return p?esc(p.name):'Player'};
/* Who can come up for bids: more than 3 BHL games last season, or one of the NAMHL's top 10 point-getters.
   The database checks this too when the game starts. */
const bidEligible=p=>p&&(p.last_gp>3||p.namhl_rank!=null);
const bidPool=()=>PL.filter(p=>bidEligible(p)&&(GPOOL=='sk'?!p.goalie:GPOOL=='g'?p.goalie:true));
function bidInfo(p){if(!p)return '';if(p.namhl_rank!=null&&!(p.last_gp>3)){const l=p.namhl_line||{};return `NAMHL #${p.namhl_rank} scorer · ${esc(l.team||'')} · ${l.g||0}G ${l.a||0}A, ${l.p||0} pts in ${l.gp||0} games`}
  return `${p.goalie?'Goalie':'Skater'}${p.team?' · '+esc(p.team):''} · ${p.last_gp} BHL games${p.last_gp?' · '+f1(p.last_pts)+' fantasy pts last season':''}${p.namhl_rank!=null?' · NAMHL #'+p.namhl_rank+' scorer':''}`}
async function loadGame(){if(!sb)return;try{const [a,b,c]=await Promise.all([sb.from('game_state').select('*').eq('id',1).maybeSingle(),sb.from('game_players').select('*'),sb.from('game_votes').select('*')]);
  if(!noteErr('Bid Battle',a,b,c)){GERR=true;return}GERR=false;const nv=c.error?[]:(c.data||[]);const ch=JSON.stringify([a.data,b.data,nv])!==JSON.stringify([GS,GP,GV]);GS=a.data;GP=b.data||[];GV=nv;
  if(GS&&!GINIT){GINIT=true;GM=GS.start_money;GR=GS.total_rounds||8;GSS=(GS.round_ms||15000)/1000;GSN=(GS.snipe_ms||20000)/1000}
  if(ch&&(parse().page=='bid'||parse().page=='games'))soft()}catch(e){}}
async function gcall(fn,args,ok){const r=await sb.rpc(fn,args);MSG=r.error?r.error.message:ok;await loadGame();render()}
const gcfg=()=>{const v=(id,d)=>{const e=$('#'+id);return e&&e.value!==''?+e.value:d};return{p_money:v('gm',GM),p_rounds:v('gr',GR),p_secs:v('gs',GSS),p_snipe:v('gn',GSN)}};

/* richest players: everyone's coin balance, most first */
function coinBoard(){const L=Object.values(PROFILES).filter(p=>!p.kicked).sort((a,b)=>(b.coins||0)-(a.coins||0)||a.username.localeCompare(b.username));
  const top=L.slice(0,10),me=ME?L.findIndex(p=>p.id==ME.id):-1,row=(p,i)=>`<tr class='${ME&&p.id==ME.id?'me':''}'><td class='rk'>${i+1}</td><td>${esc(p.username)}${ME&&p.id==ME.id?' (you)':''}</td><td class='coin'>$${p.coins||0}</td></tr>`;
  return `<div class='shead'><div><h2>Money leaderboard</h2><p class='note'>Most coins right now, from Bid Battle wins and Pick'em picks.</p></div><a class='btn' href='#/shop'>Shop</a></div>
  <div class='scroll'><table class='coinboard'><thead><tr><th>#</th><th>Player</th><th>Coins</th></tr></thead><tbody>${top.map(row).join('')}${me>=10?`<tr class='gap'><td colspan='3'>…</td></tr>`+row(L[me],me):''}</tbody></table></div>`}
function gamesPage(){const st=GS?GS.status:'idle',lab={idle:'No game running',lobby:'Lobby open · '+GP.length+' joined',bidding:'Game in progress',voting:'Voting',done:'Game over'}[st];
  return `<h2>Minigames</h2><p class='note'>Quick games for everyone on the site. They don't affect your leagues. Coins you win buy decorations and unlocks in the <a href='#/shop'>shop</a>.</p><div class='tiles'><a class='tile hi' href='#/games/bid'><span class='ti'>${IC.game}</span><b>Bid Battle</b><span>Everyone starts with the same money. BHL players come up one at a time and the top bid wins. Build a Winger, Center, Defender and Goalie, then everyone votes for the best team.</span><span class='pbadge ${st=='lobby'||st=='bidding'?'':'out'}'>${lab}</span></a><a class='tile' href='#/games/pickem'><span class='ti'>${IC.lg}</span><b>Pick'em</b><span>Pick the winner of every BHL game before it starts. Every right pick pays $1 in coins, and a perfect week pays $20.</span><span class='pbadge out'>${typeof PK!='undefined'&&PK.games.length?PK.games.filter(g=>!g.final&&Date.parse(g.starts_at)>NOW()).length+' games open':'Opens with the S'+(SITE?SITE.season_num:30)+' schedule'}</span></a></div>`+coinBoard()}

function posMenu(){if(GPM==null||!GS||parse().page!='bid')return '';const me=ME&&GP.find(x=>x.id==ME.id);if(!me||!(me.picks||[]).map(Number).includes(GPM)){GPM=null;return ''}
  const ps=me.pos||{},cur=ps[GPM],occ=k=>{const o=(me.picks||[]).map(Number).find(i=>i!=GPM&&ps[i]==k);return o!=null?gname(o):''};
  return `<div class='ov' data-gpmclose><div class='sheet' role='dialog' aria-modal='true' aria-labelledby='gpmh'><button class='x' data-gpmclose aria-label='Close'>✕</button><p class='note' style='margin:0'>Your team</p><h2 id='gpmh' style='margin:0 0 6px'>${gname(GPM)}</h2><p class='note'>What position does ${gname(GPM)} play for you?</p>
  <div class='gposgrid'>${SLOTS.map(k=>`<button class='gposbig ${cur==k?'on':''}' data-gposb='${GPM}-${k}'><b>${POSN[k]}</b><small>${cur==k?'Current position':occ(k)?'Replaces '+occ(k):'Open'}</small></button>`).join('')}</div></div></div>`}

function bidPage(){const head=`<p class='note'><a href='#/games'>← Minigames</a></p><h2>Bid Battle</h2>`+msgHtml();
  if(GERR||!GS)return head+`<div class='empty'>${GERR?'The game couldn’t be loaded.':'Loading…'}</div>`;
  const me=ME&&GP.find(x=>x.id==ME.id),st=GS.status,money=GS.start_money||20;
  const nm=(pk,x)=>{pk=(pk||[]).map(Number);if(!pk.length)return 'Nobody yet';const mine=ME&&x&&x.id==ME.id,ps=(x&&x.pos)||{};
    const btn=id=>mine?` <button class='mini' data-gposopen='${id}'>Change</button>`:'';
    const slot=k=>{const id=pk.find(i=>ps[i]==k);return `<div class='gslot'><span class='gsl'>${POSN[k]}</span>${id!=null?`<b>${gname(id)}</b>${btn(id)}`:`<span class='note'>Empty</span>`}</div>`};
    const un=pk.filter(i=>!ps[i]||!SLOTS.includes(ps[i])||pk.find(j=>ps[j]==ps[i])!==i);
    return `<div class='gslots'>${SLOTS.map(slot).join('')}${un.length?`<div class='gslot un'><span class='gsl'>Unassigned</span><span>${un.map(id=>`<span class='gpk'>${gname(id)}${btn(id)}</span>`).join(' ')}</span></div>`:''}</div>`};
  const rules=`<p class='note'>Everyone starts with $${money}. A random BHL player pops up and everyone bids. Every bid resets the clock to ${(GS.snipe_ms||20000)/1000} seconds, and when it hits 0 the top bid wins. Whoever wins a player picks their position: Winger, Center, Defender or Goalie. When the bidding ends, everyone votes for the best team, and the winner gets $10 coins to spend in the <a href='#/shop'>shop</a> (games with at least 2 players).</p><p class='note'>Who can come up: BHL players with more than 3 games last season, plus the NAMHL’s top 10 point-getters this season${SITE&&SITE.namhl_season?' (NAMHL Season '+SITE.namhl_season+')':''}. That’s ${bidPool().length} players with the current filter.</p>`;
  const table=`<div class='scroll'><table><thead><tr><th>Player</th><th>Money</th><th>Won</th></tr></thead><tbody>${GP.map(x=>`<tr class='${ME&&x.id==ME.id?'me':''}'><td>${esc(uname(x.id))}${ME&&x.id==ME.id?' (you)':''}</td><td>$${x.money}</td><td>${nm(x.picks,x)}</td></tr>`).join('')}</tbody></table></div>`;
  const o=(list,cur)=>list.map(n=>`<option ${n==cur?'selected':''}>${n}</option>`).join('');
  const cfg=`<div class='tools'><label class='chk'>Starting money $<input id='gm' type='number' min='1' max='1000' value='${GM}' style='width:80px'></label><label class='chk'>Players to sell <select id='gr'>${o([4,6,8,10,12,15,20],GR)}</select></label><label class='chk'>Seconds per player <select id='gs'>${o([10,15,20,30,45,60],GSS)}</select></label><label class='chk'>Clock after each bid (s) <select id='gn'>${o([10,15,20,30,45,60],GSN)}</select></label><label class='chk'>Players <select id='gpool'>${[['all','Skaters and goalies'],['sk','Skaters only'],['g','Goalies only']].map(([v,l])=>`<option value='${v}' ${v==GPOOL?'selected':''}>${l}</option>`).join('')}</select></label></div>`;
  const moneyEd=`<details class='wk'><summary>Edit players’ money<span>Admin</span></summary><div style='padding:6px 14px 12px'>${GP.length?GP.map(x=>`<div class='tools'><span style='min-width:130px'>${esc(uname(x.id))}</span><input type='number' min='0' data-gmi='${x.id}' value='${x.money}' style='width:90px'><button data-gmoney='${x.id}'>Set</button></div>`).join(''):`<p class='note'>No players yet.</p>`}</div></details>`;
  const menu=t=>ADM?`<h3>Game menu (site admin)</h3>${t}`:'';
  const rst=`<button data-greset>${GCONF=='reset'?'Confirm reset':'Reset game'}</button>`;
  if(st=='idle')return head+rules+(ADM?menu(cfg+`<div class='tools'><button class='primary' data-gopen>Open the lobby</button></div>`):`<div class='empty'>No game is running right now. A site admin opens the lobby.</div>`);
  if(st=='lobby')return head+rules+`<h3>Lobby (${GP.length} joined)</h3>`+(GP.length?table:`<div class='empty'>Nobody has joined yet.</div>`)+`<div class='tools'>${ME&&!me?`<button class='primary' data-gjoin>Join the game</button>`:''}${ME?'':`<a class='btn' href='#/account'>Log in to join</a>`}</div>`+menu(cfg+`<div class='tools'><button data-gset>Save settings</button><button class='primary' data-gstart ${GP.length?'':'disabled'}>Start the game</button><button data-greset>${GCONF=='reset'?'Confirm reset':'Cancel lobby'}</button></div>`+moneyEd);
  if(st=='voting'){const myv=GV.find(v=>ME&&v.voter==ME.id);
    return head+`<div class='clock'><b>Time to vote</b>${GS.votes_in||0} of ${GP.length} votes in. Vote for the best team. You can vote for your own team and change your vote until everyone has voted.</div>`+(me?'':`<p class='note'>Only people in the game can vote.</p>`)+`<div class='board'>${GP.map(x=>{const mine=ME&&x.id==ME.id,on=myv&&myv.candidate==x.id;return `<div class='game'><div class='row'><span>${esc(uname(x.id))}${mine?' (you)':''}</span><b>$${x.money}</b></div>${nm(x.picks,x)}${me?`<div class='tools' style='margin-top:10px'><button data-gvote='${x.id}' ${on?'disabled':''}>${on?'Your vote':mine?'Vote for my team':'Vote'}</button></div>`:''}</div>`}).join('')}</div>`+menu(`<div class='tools'><button data-gclose>Close voting now</button>${rst}</div>`)}
  if(st=='done'){const tally={};GV.forEach(v=>tally[v.candidate]=(tally[v.candidate]||0)+1);const w=GS.winner,n=w?tally[w]||0:0;
    return head+`<div class='clock done'><b>${w?esc(uname(w))+' wins!':'No winner'}</b>${w?(GP.length<2?'The only player in the game, so no coins this time.':plural(n,'vote')+' · +$10 coins'):'Nobody voted.'}</div>`+table+menu(cfg+`<div class='tools'><button class='primary' data-gopen>Open a new lobby</button>${rst}</div>`)}
  const pid=(GS.ord||[])[GS.rnd],p=pl(pid)||{name:'Player',goalie:false},last=(GS.log||[]).slice(-1)[0],paused=!!GS.paused,gap=!paused&&GS.gap_until&&NOW()<GS.gap_until,left=paused?Math.ceil((GS.paused_left||0)/1000):Math.max(0,Math.ceil((GS.ends_at-NOW())/1000)),closed=paused||gap||left<=0;
  const bb=n=>`<button data-gbid='${n}' ${!closed&&me&&GS.cur_bidder!=me.id&&GS.cur_bid+n<=me.money?'':'disabled'}>+$${n}</button>`;
  const gapBox=gap&&last?`<div class='clock done' role='status'><b>${last.w?'Sold to '+esc(uname(last.w))+' for $'+last.price:'No bids. '+gname(last.pid)+' went unsold'}</b>Next player in <span id='gg'>${Math.ceil((GS.gap_until-NOW())/1000)}</span>s${last.w&&me&&last.w==me.id?`<div class='tools gposq'><button class='primary' data-gposopen='${last.pid}'>Choose ${gname(last.pid)}’s position</button></div>`:''}</div>`:'';
  return head+(paused?`<div class='clock'><b>Game paused</b>A site admin will resume it shortly.</div>`:'')+gapBox+`<div class='game'${gap?" style='opacity:.55'":''}><div class='note'>${gap?'Up next · ':''}${(GS.log||[]).filter(x=>x.w).length} of ${GS.total_rounds} players sold</div><div class='big'>${esc(p.name)}</div><p class='note'>${bidInfo(p)}</p><div class='topbid'><span>Top bid</span><b>$${GS.cur_bid}</b></div><p class='note'>${GS.cur_bidder?esc(uname(GS.cur_bidder))+' is winning':'No bids yet'} · <b id='gt' class='${left<=5&&!gap?'cold':''}'>${paused?'Paused':gap?'Starting soon':left>0?left+'s':'Time!'}</b></p>`
    +(me?`<div class='tools'>${bb(1)}${bb(2)}${bb(5)}<input id='gamt' type='number' min='1' max='${me.money}' placeholder='Your bid' style='max-width:120px' aria-label='Your bid'><button data-gbidc ${closed?'disabled':''}>Bid</button></div><p class='note'>You have $${me.money}.</p>`:`<p class='note'>${ME?'You are watching. Join the next game to bid.':'Log in and join the lobby to bid.'}</p>`)+`</div>`
    +`<h3>Teams so far</h3>`+table+menu(`<div class='tools'>${paused?`<button data-gresume>Resume</button>`:`<button data-gpause>Pause</button>`}<button data-gskip>Skip player</button><button data-gend>${GCONF=='end'?'Confirm end':'End bidding'}</button>${rst}</div>`+cfg+`<div class='tools'><button data-gset>Apply settings</button></div>`+moneyEd)}

async function setGamePos(pid,pos){const r=await sb.rpc('set_game_pos',{p_pid:+pid,p_pos:pos});MSG=r.error?'Could not set the position: '+r.error.message:'Position saved.';await loadGame();render()}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('button,[data-gpmclose]');if(!t||t.disabled)return;const d=t.dataset;
  if(d.gposb){const [pid,pos]=d.gposb.split('-');GPM=null;setGamePos(pid,pos);return}
  if(d.gposopen){GPM=+d.gposopen;render();return}
  if('gpmclose' in d&&(e.target===t||t.tagName=='BUTTON')){GPM=null;render();return}
  if('gopen' in d)gcall('open_lobby',gcfg(),'Lobby opened.');
  if('gset' in d)gcall('game_settings',gcfg(),'Settings saved.');
  if('gjoin' in d)gcall('join_game',{},'You joined the game.');
  if('gstart' in d){const pool=bidPool().map(p=>p.id);if(!pool.length){flash('No players match that filter.');return}for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}
    gcall('game_settings',gcfg(),'').then(()=>gcall('start_game',{p_order:pool},'Game started!'))}
  if('gpause' in d)gcall('pause_game',{},'Game paused.');if('gresume' in d)gcall('resume_game',{},'Game resumed.');if('gskip' in d)gcall('skip_round',{},'Player skipped.');
  if('gend' in d){if(GCONF=='end'){GCONF='';gcall('end_game',{},'Bidding ended. Voting is open.')}else{GCONF='end';flash('Press End bidding again to confirm.')}}
  if('greset' in d){if(GCONF=='reset'){GCONF='';gcall('reset_game',{},'Game reset.')}else{GCONF='reset';flash('Press again to confirm.')}}
  if(d.gmoney){const el=document.querySelector(`[data-gmi="${d.gmoney}"]`);if(el)gcall('set_player_money',{p_id:d.gmoney,p_money:+el.value||0},'Money updated.')}
  if(d.gvote)gcall('cast_vote',{p_candidate:d.gvote},'Vote cast.');if('gclose' in d)gcall('close_voting',{},'Voting closed.');
  if(d.gbid)gcall('place_bid',{p_amt:GS.cur_bid+ +d.gbid},'Bid placed.');
  if('gbidc' in d)gcall('place_bid',{p_amt:+(($('#gamt')||{}).value||0)},'Bid placed.')});
document.addEventListener('change',e=>{const id=e.target.id,v=e.target.value;if(id=='gr')GR=+v;if(id=='gs')GSS=+v;if(id=='gn')GSN=+v;if(id=='gm')GM=+v||GM;if(id=='gpool')GPOOL=v});
document.addEventListener('keydown',e=>{if(e.key=='Escape'&&GPM!=null){GPM=null;render()}if(e.key=='Enter'&&e.target.id=='gamt'){const b=document.querySelector('[data-gbidc]');if(b&&!b.disabled)b.click()}});
loadGame();setInterval(()=>{const p=parse().page;if(p=='bid')loadGame();else if(p=='games'&&Date.now()%5000<900)loadGame()},800);
setInterval(()=>{if(parse().page!='bid'||!GS||!ME||GPM!=null)return;const last=(GS.log||[]).slice(-1)[0],me=GP.find(x=>x.id==ME.id);
  if(last&&last.w==ME.id&&me&&(me.picks||[]).map(Number).includes(+last.pid)&&!(me.pos||{})[last.pid]&&!GASK.has(GS.rnd+':'+last.pid)){GASK.add(GS.rnd+':'+last.pid);GPM=+last.pid;render()}},400);
setInterval(()=>{if(parse().page!='bid'||!GS||GS.status!='bidding'||GS.paused)return;const now=NOW(),gap=GS.gap_until&&now<GS.gap_until,left=(GS.ends_at-now)/1000,ph=gap?'gap':left>0?'open':'closed';
  if(ph!==GPHASE){GPHASE=ph;soft()}const el=$('#gt'),gg=$('#gg');if(gg&&gap)gg.textContent=Math.max(1,Math.ceil((GS.gap_until-now)/1000));
  if(el&&!gap){el.textContent=left>0?Math.ceil(left)+'s':'Time!';el.classList.toggle('cold',left<=5)}
  if(left<=0&&Date.now()-GLAST>1000){GLAST=Date.now();sb.rpc('resolve_round').then(loadGame)}},200);
