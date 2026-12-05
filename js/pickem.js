/* Blockey Fantasy League: Pick'em minigame. Pick the winner of each BHL game before it starts.
   Games come from the blockey.net schedule once it lists both teams; results come from box scores (bhl-engine). */
let PK={loaded:false,games:[],mine:{},board:[],split:{},awards:[],label:null};
async function loadPickem(){if(!sb||!SITE)return;const s=SITE.season_num;
  const [g,m,b,sp,a]=await Promise.all([sb.from('pickem_games').select('*').eq('season_num',s).order('starts_at'),
    ME?sb.from('pickem_picks').select('game_id,team,correct').eq('user_id',ME.id):Promise.resolve({data:[]}),
    sb.from('pickem_board').select('*').eq('season_num',s),sb.from('pickem_split').select('*'),
    sb.from('pickem_awards').select('*').eq('season_num',s).order('at',{ascending:false}).limit(30)]);
  if(!noteErr('Pick’em',g,m,b,sp,a))return;
  const split={};(sp.data||[]).forEach(x=>{(split[x.game_id]=split[x.game_id]||{})[x.team]=x.n});
  const mine={};(m.data||[]).forEach(x=>mine[x.game_id]=x);
  const ch=JSON.stringify([g.data,mine,b.data,split,a.data])!==JSON.stringify([PK.games,PK.mine,PK.board,PK.split,PK.awards]);
  PK={...PK,loaded:true,games:(g.data||[]).sort((x,y)=>Date.parse(x.starts_at)-Date.parse(y.starts_at)),mine,board:b.data||[],split,awards:a.data||[]};if(ch)soft()}
const pkLabels=()=>{const by=new Map();PK.games.forEach(g=>{if(!by.has(g.label))by.set(g.label,g.sort)});return [...by.entries()].sort((a,b)=>a[1]-b[1]).map(x=>x[0])};
function pkDefaultLabel(){const L=pkLabels();return L.find(l=>PK.games.some(g=>g.label==l&&!g.final))||L[L.length-1]}
const pkTeam=ab=>`<span class='pkt'>${BLG[ab]?`<img src='${BLG[ab]}' alt=''>`:`<span class='lg av' style='--h:${[...ab].reduce((h,c)=>h*31+c.charCodeAt(0),0)%360}'>${esc(ab)}</span>`}<b>${esc(ab)}</b></span>`;
function pickemPage(){const head=`<p class='note'><a href='#/games'>← Minigames</a></p><h2>Pick'em</h2><p class='note'>Pick the winner of every BHL game before it starts. Picks lock when the game starts, and late picks aren't allowed. Every pick you get right pays <b>$1</b> in coins as soon as the game is final, and a perfect week (every game that week picked right, at least 3 games) pays <b>$20</b> more.</p>`+msgHtml();
  if(!PK.loaded){loadPickem();return head+`<div class='empty'>Loading Pick'em…</div>`}
  if(!PK.games.length)return head+`<div class='empty'>Pick'em opens once the Season ${SITE?SITE.season_num:30} schedule with matchups is posted on blockey.net. The games show up here by themselves, usually within the hour.</div>`;
  const L=pkLabels();if(!PK.label||!L.includes(PK.label))PK.label=pkDefaultLabel();
  const now=NOW(),games=PK.games.filter(g=>g.label==PK.label);
  const tabs=`<div class='seg pktabs' role='tablist'>${L.map(l=>`<button role='tab' aria-selected='${l==PK.label}' class='${l==PK.label?'on':''}' data-pkl='${esc(l)}'>${esc(l)}</button>`).join('')}</div>`;
  let lastDay='';const cards=games.map(g=>{const t=new Date(g.starts_at),locked=g.final||Date.parse(g.starts_at)<=now,my=PK.mine[g.game_id],dname=t.toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'});
    const sp=PK.split[g.game_id]||{},tot=(sp[g.home]||0)+(sp[g.away]||0);
    const side=ab=>{const on=my&&my.team==ab,won=g.final&&g.winner==ab,pct=locked&&tot?Math.round(100*(sp[ab]||0)/tot)+'% picked':'';
      return `<button class='pks ${on?'on':''} ${won?'won':''}' data-pk='${esc(g.game_id)}' data-team='${esc(ab)}' ${locked||!ME?'disabled':''} aria-pressed='${on}'>${pkTeam(ab)}${g.final?`<span class='pksc'>${ab==g.home?g.home_score:g.away_score}</span>`:''}${pct?`<small>${pct}</small>`:''}</button>`};
    const res=g.final?(my?(my.correct?`<span class='pbadge'>✓ You got it · +$1</span>`:my.correct===false?`<span class='pbadge out cold'>✗ Missed</span>`:`<span class='pbadge out'>No winner</span>`):`<span class='note'>No pick</span>`)
      :locked?(my?`<span class='pbadge out'>Locked: ${esc(my.team)}</span>`:`<span class='note'>Locked, no pick</span>`):(my?`<span class='note'>You picked ${esc(my.team)} · change any time before it starts</span>`:`<span class='note'>${ME?'Pick a team':'Log in to pick'}</span>`);
    const day=dname!=lastDay?`<h3 class='pkday'>${esc(dname)}</h3>`:'';lastDay=dname;
    return day+`<div class='pkg ${locked?'locked':''}'><div class='pkh'><span>${t.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}${g.final?' · Final':locked?' · Underway':''}</span>${res}</div><div class='pkm'>${side(g.away)}<span class='at'>@</span>${side(g.home)}</div></div>`}).join('');
  const sum=(rows)=>{const by={};rows.forEach(r=>{const x=by[r.user_id]=by[r.user_id]||{u:r.user_id,c:0,p:0};x.c+=r.correct;x.p+=r.picks});return Object.values(by).sort((a,b)=>b.c-a.c||a.p-b.p)};
  const board=(rows,title)=>{const B=sum(rows);return `<div class='game'><h3 style='margin-top:0'>${title}</h3>${B.length?`<div class='scroll'><table><thead><tr><th>#</th><th>Player</th><th>Right</th><th>Picks</th><th>%</th></tr></thead><tbody>${B.map((x,i)=>`<tr class='${ME&&x.u==ME.id?'me':''}'><td class='rk'>${i+1}</td><td>${esc(uname(x.u))}</td><td>${x.c}</td><td>${x.p}</td><td>${x.p?Math.round(100*x.c/x.p):0}%</td></tr>`).join('')}</tbody></table></div>`:`<p class='note'>No finished games yet.</p>`}</div>`};
  const mineN=games.filter(g=>PK.mine[g.game_id]).length,open=games.filter(g=>!g.final&&Date.parse(g.starts_at)>now).length;
  const aw=PK.awards.filter(a=>a.coins>0&&a.kind=='perfect').slice(0,8);
  return head+tabs+`<p class='note'>${esc(PK.label)}: ${plural(games.length,'game')} · you've picked ${mineN} · ${open} still open</p><div class='pkwrap'><div class='pklist'>${cards}</div><div class='pkside'>${board(PK.board.filter(r=>r.label==PK.label),esc(PK.label)+' standings')}${board(PK.board,'Season standings')}${aw.length?`<div class='game'><h3 style='margin-top:0'>Perfect weeks</h3><ul class='feed'>${aw.map(a=>`<li><span>${esc(uname(a.user_id))} · perfect ${esc(a.label)}</span><b class='hot'>+$${a.coins}</b></li>`).join('')}</ul></div>`:''}</div></div>`}
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('[data-pk],[data-pkl]');if(!t||t.disabled)return;
  if(t.dataset.pkl!==undefined){PK.label=t.dataset.pkl;render();return}
  const g=t.dataset.pk,team=t.dataset.team,cur=PK.mine[g];
  const r=await rpc('make_pickem',{p_game:g,p_team:cur&&cur.team==team?null:team},cur&&cur.team==team?'Pick cleared.':'Picked '+team+'.');
  if(r)await loadPickem();render()});
setInterval(()=>{if(parse().page=='pickem')loadPickem()},30000);
