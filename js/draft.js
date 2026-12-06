/* Blockey Fantasy League: draft room (snake and auction). The database runs the clock; this page shows it. */
let DQ='',DF='all',DS='last',DTICK=0,NOMBID=1;
const dLeft=()=>{const d=LG&&LG.draft;if(!d)return 0;if(d.status=='paused')return Math.ceil((d.paused_left_ms||0)/1000);return d.deadline?Math.max(0,Math.ceil((Date.parse(d.deadline)-NOW())/1000)):0};
function snakeOnClock(){const d=LG.draft,n=d.ord.length;if(!n)return null;const r=Math.floor(d.pick_no/n),i=d.pick_no%n;return d.ord[r%2?n-1-i:i]}
function maxBid(t){const T=LG.T[t];if(!T)return 0;return T.budget-Math.max(LG.league.roster_size-(LG.byTeam[t]||[]).length-1,0)}
function draftTab(){const L=LG.league,d=LG.draft||{};
  if(L.status=='setup')return `<h2>Draft room</h2>`+draftInfo()+`<h3>Teams</h3>`+membersList()+`<p class='note'>The draft order is random and is set when the draft starts.</p>`;
  const live=d.status=='live'||d.status=='paused',done=d.status=='done';
  const ctl=LG.commish&&live?`<div class='tools'>${d.status=='paused'?`<button data-dres>Resume draft</button>`:`<button data-dpause>Pause draft</button>`}<button data-dsim>${CONF=='sim'?'Confirm: simulate the rest':'Simulate the rest of the draft'}</button></div>`:'';
  return ctl+(L.draft_type=='auction'?auctionRoom(live,done):snakeRoom(live,done))}
function availList(act){const taken=LG.owner,up=LG.draft&&LG.draft.phase=='bid'?LG.draft.player:null;const list=filterPool(PL.filter(p=>p.active&&!taken[p.id]&&p.id!=up),DQ,DF,DS).slice(0,120);
  return poolControls('d',DQ,DF,DS)+pbfCredit()+`<div class='scroll dlist'><table class='ptable'>${thead(1)}<tbody>${poolRows(list,act)}</tbody></table></div>`}
function needs(t){const ids=LG.byTeam[t]||[],P=ids.map(pl).filter(Boolean),g=P.filter(p=>p.goalie).length;return `${P.length}/${LG.league.roster_size} · ${P.length-g} skaters · ${g} goalie${g==1?'':'s'}`}

/* ---------- snake ---------- */
function snakeRoom(live,done){const L=LG.league,d=LG.draft,n=d.ord.length,total=n*L.roster_size,me=LG.my;
  const ot=live?snakeOnClock():null,myTurn=live&&me&&ot==me.id&&d.status=='live',rnd=Math.floor(d.pick_no/n)+1;
  const top=done?`<div class='clock done'><b>The draft is done</b>Free agents and trades are open. Your lineup was set to your best players. <a href='#/l/${LG.id}/team'>See my team</a></div>`
    :`<div class='clock ${myTurn?'me':''}'><span class='eyebrow'>Round ${rnd} of ${L.roster_size} · pick ${d.pick_no+1} of ${total}</span><b>${myTurn?'You’re on the clock!':esc(tname(ot))+' is on the clock'}</b><span class='big' id='dclock'>${d.status=='paused'?'Paused':dLeft()+'s'}</span><small class='note'>If time runs out, the best player available is picked automatically.</small></div>`;
  const nextUp=live?`<p class='note'>Up next: ${[1,2,3].map(k=>{const p=d.pick_no+k;if(p>=total)return '';const r=Math.floor(p/n),i=p%n;return esc(tname(d.ord[r%2?n-1-i:i]))}).filter(Boolean).join(', ')}</p>`:'';
  const mine=me?`<p class='note'>Your team: ${needs(me.id)}</p>`:'';
  const avail=live?`<h3>Available players</h3>`+availList(p=>myTurn?`<button class='mini primary' data-dpick='${p.id}'>Draft</button>`:''):'';
  return `<h2>Snake draft</h2>`+top+nextUp+mine+`<div class='droom'><div>${avail}</div><div><h3>Draft board</h3>${board()}</div></div>`}
function board(){const L=LG.league,d=LG.draft,n=d.ord.length;if(!n)return '';const by={};LG.picks.forEach(p=>by[p.pick_no]=p);
  let h=`<div class='scroll'><div class='dboard' style='grid-template-columns:repeat(${n},minmax(120px,1fr))'>${d.ord.map(t=>`<div class='dh ${LG.my&&t==LG.my.id?'me':''}'>${tlogo(t)}${esc(tname(t))}</div>`).join('')}`;
  for(let r=0;r<L.roster_size;r++)for(let c=0;c<n;c++){const i=r%2?n-1-c:c,no=r*n+i+1,pk=by[no],p=pk&&pl(pk.player_id),now=d.status!='done'&&no==d.pick_no+1;
    h+=`<div class='cell ${now?'now':''} ${LG.my&&d.ord[c]==LG.my.id?'mine':''}'><small>${r+1}.${i+1}</small>${p?`<b>${esc(p.name)}</b><span class='pos ${p.pos}'>${p.pos}</span>${pk.auto?`<small class='note'>auto</small>`:''}`:now?`<span class='note'>On the clock</span>`:''}</div>`}
  return h+`</div></div>`}

/* ---------- auction ---------- */
function auctionRoom(live,done){const L=LG.league,d=LG.draft,me=LG.my;
  let block='';
  if(done)block=`<div class='clock done'><b>The auction is done</b>Free agents and trades are open. <a href='#/l/${LG.id}/team'>See my team</a></div>`;
  else if(d.phase=='bid'&&d.player){const p=pl(d.player),mb=me?maxBid(me.id):0,full=me&&(LG.byTeam[me.id]||[]).length>=L.roster_size,top=me&&d.bidder==me.id,closed=d.status!='live'||dLeft()<=0;
    const bb=k=>`<button data-dbid='${d.bid+k}' ${!me||full||top||closed||d.bid+k>mb?'disabled':''}>+$${k}</button>`;
    block=`<div class='auction'><div class='ablock'><span class='eyebrow'>Up for bids · nominated by ${esc(tname(d.ord[d.nom_idx]))}</span><div class='big'>${esc(p?p.name:'Player')}</div><p class='note'>${p?`${POSL[p.pos]} · ${esc(p.team||'')} · ${p.last_gp?f1(p.last_pts)+' pts last season ('+f1(lastPpg(p))+' per game)':'no games last season'}`:''}</p></div>
      <div class='topbid'><span>Top bid</span><b>$${d.bid}</b><small>${esc(tname(d.bidder))}${top?' (you)':''}</small></div><div class='aclock'><span class='big' id='dclock'>${d.status=='paused'?'Paused':dLeft()+'s'}</span><small class='note'>Every bid resets the clock to ${L.bid_seconds}s</small></div></div>
      ${me?`<div class='tools'>${bb(1)}${bb(5)}${bb(10)}<input id='dbamt' type='number' min='${d.bid+1}' max='${mb}' placeholder='$ amount' style='max-width:120px' aria-label='Bid amount'><button class='primary' data-dbidc ${full||top||closed?'disabled':''}>Bid</button><span class='note'>${full?'Your roster is full.':`You can bid up to $${mb}.`}</span></div>`:''}`}
  else{const nt=d.ord[d.nom_idx],mine=me&&nt==me.id&&d.status=='live';
    block=`<div class='clock ${mine?'me':''}'><b>${mine?'Your turn to nominate a player':esc(tname(nt))+' is nominating'}</b><span class='big' id='dclock'>${d.status=='paused'?'Paused':dLeft()+'s'}</span><small class='note'>${mine?'Pick a player below and set your opening bid. ':''}If time runs out, the best player available is nominated for $1.</small></div>${mine?`<div class='tools'><label class='chk'>Opening bid $<input id='nombid' type='number' min='1' max='${maxBid(me.id)}' value='${Math.min(NOMBID,maxBid(me.id))}' style='width:90px'></label></div>`:''}`}
  const nomMine=!done&&d.phase=='nominate'&&me&&d.ord[d.nom_idx]==me.id&&d.status=='live';
  const budgets=`<h3>Budgets</h3><div class='scroll'><table><thead><tr><th>Team</th><th>Left</th><th>Max bid</th><th>Roster</th></tr></thead><tbody>${d.ord.map(t=>`<tr class='${me&&t==me.id?'me':''}'><td>${tlogo(t)}${esc(tname(t))}</td><td>$${(LG.T[t]||{}).budget}</td><td>$${Math.max(0,maxBid(t))}</td><td>${needs(t)}</td></tr>`).join('')}</tbody></table></div>`;
  const sold=LG.picks.length?`<h3>Sold (${LG.picks.length})</h3><ul class='feed'>${LG.picks.slice().reverse().map(k=>`<li><span>${esc((pl(k.player_id)||{}).name||'?')} to ${esc(tname(k.team_id))}</span><b>$${k.price}</b></li>`).join('')}</ul>`:'';
  const avail=!done?`<h3>Available players</h3>`+availList(p=>nomMine?`<button class='mini primary' data-dnom='${p.id}'>Nominate</button>`:''):'';
  return `<h2>Auction draft</h2>`+block+`<div class='droom'><div>${avail}</div><div>${budgets}${sold}</div></div>`}

/* ---------- clock and actions ---------- */
setInterval(()=>{if(!LG||!LG.draft||parse().page!='league')return;const d=LG.draft;if(d.status!='live')return;
  const el=$('#dclock'),s=dLeft();if(el){el.textContent=s+'s';el.classList.toggle('cold',s<=5)}
  if(s<=0&&Date.now()-DTICK>1500){DTICK=Date.now();sb.rpc('draft_tick',{p_league:LG.id}).then(()=>loadLeague(LG.id,true))}},250);
setInterval(()=>{if(!LG||!LG.league||LG.league.status!='setup'||!LG.league.draft_at)return;
  if(Date.parse(LG.league.draft_at)<=NOW()&&Date.now()-DTICK>5000&&LG.teams.length>=2){DTICK=Date.now();loadLeague(LG.id,true)}},1000);
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('button');if(!t||t.disabled||!LG)return;const d=t.dataset;
  if(d.dpick){if(await rpc('draft_pick',{p_league:LG.id,p_player:+d.dpick},'You drafted '+(pl(+d.dpick)||{}).name+'.'))loadLeague(LG.id,true);return}
  if(d.dnom){const b=+(($('#nombid')||{}).value||1);NOMBID=b;if(await rpc('draft_nominate',{p_league:LG.id,p_player:+d.dnom,p_bid:b},'You nominated '+(pl(+d.dnom)||{}).name+'.'))loadLeague(LG.id,true);return}
  if(d.dbid){if(await rpc('draft_bid',{p_league:LG.id,p_amount:+d.dbid},'Bid placed: $'+d.dbid+'.'))loadLeague(LG.id,true);return}
  if('dbidc' in d){const v=+(($('#dbamt')||{}).value||0);if(await rpc('draft_bid',{p_league:LG.id,p_amount:v},'Bid placed: $'+v+'.'))loadLeague(LG.id,true);return}
  if('dpause' in d){if(await rpc('pause_draft',{p_league:LG.id,p_pause:true},'Draft paused.'))loadLeague(LG.id,true);return}
  if('dres' in d){if(await rpc('pause_draft',{p_league:LG.id,p_pause:false},'Draft resumed.'))loadLeague(LG.id,true);return}});
document.addEventListener('keydown',e=>{if(e.key=='Enter'&&e.target.id=='dbamt'){const b=document.querySelector('[data-dbidc]');if(b&&!b.disabled)b.click()}});
