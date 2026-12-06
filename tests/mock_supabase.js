// In-memory stand-in for supabase-js, used only for headless UI tests.
(function(){
const ME='u1',now=Date.now(),iso=t=>new Date(t).toISOString(),day=d=>new Date(now+d*864e5).toISOString().slice(0,10);
const P=[];const teams=['MIN','CGY','BOS','SFS','TOR','NYC'];
for(let i=1;i<=36;i++){const g=i%6==0;P.push({id:i,name:(g?'Goalie':'Skater')+i,goalie:g,pos:g?'G':i%3==0?'D':'F',team:teams[i%6],active:i<35,last_gp:16,last_pts:900-i*20,last_line:g?{w:5,sv:200,ga:30,so:1}:{g:10,a:5,sog:60},pbf_grade:g||i>25?null:95-i,pbf_off:90,pbf_def:80,pbf_poss:70,pbf_pos:['C','W','D'][i%3],pbf_rank:Math.ceil(i/3),namhl_rank:i==35?1:null,namhl_line:i==35?{team:'MNT',gp:17,g:32,a:19,p:51}:null})}
const prof=[{id:'u1',username:'cga1',is_admin:false,kicked:false,coins:30,logo_unlocked:false,decoration:'spin'},{id:'u2',username:'glitch',is_admin:false,kicked:false,coins:0,logo_unlocked:false,decoration:'champion'},{id:'u3',username:'pinked',is_admin:false,kicked:false},{id:'u4',username:'xulus',is_admin:false,kicked:false}];
const L=(id,status,extra)=>({id,name:'League '+id,owner:'u1',visibility:id=='C'?'open':'private',invite_code:'ABC12'+id,max_teams:6,roster_size:7,draft_type:'snake',draft_at:iso(now+36e5),pick_seconds:60,budget:200,bid_seconds:15,scoring:'best',season_num:30,status,season_started_at:status=='season'?iso(now-30*864e5):null,start_week:status=='season'?1:null,champion:null,created_at:iso(now),...extra});
const D={
 site_state:[{id:1,pbf_at:iso(now),pbf_season:29,season_num:30,phase:'regular',cur_week:3,total_weeks:6,pool_season_num:29,note:"Season 30 rosters aren't posted yet",synced_at:iso(now),stats_at:iso(now)}],
 bhl_players:P,profiles:prof,
 player_totals:P.slice(0,20).map(p=>({season_num:30,player_id:p.id,gp:4,pts:100-p.id})),
 bhl_weeks:[1,2,3,4,5,6].map(w=>({season_num:30,week:w,bhl_week:w,starts_on:day(-15+(w-1)*7),ends_on:day(-10+(w-1)*7)})),
 leagues:[L('A','season'),L('B','drafting'),L('C','setup'),L('D','drafting',{draft_type:'auction'})],
 teams:[],rosters:[],draft_state:[],draft_picks:[],week_lineups:[],matchups:[],trades:[],league_log:[{league_id:'A',at:iso(now),text:'cga1 created the league.'}],
 bid_games:[{id:2,host:'u2',name:'Open lobby',pool:'sk',status:'lobby',start_money:25,total_rounds:6,round_ms:15000,snipe_ms:20000,ord:[],rnd:0,cur_bid:0,log:[],updated_at:new Date().toISOString()},{id:1,host:'u1',name:'Test game',pool:'all',status:'bidding',updated_at:new Date().toISOString(),ord:[1,2,3,4],rnd:1,cur_bid:3,cur_bidder:'u2',ends_at:now+15000,total_rounds:8,round_ms:15000,log:[{pid:1,w:'u1',price:4}],paused:false,start_money:20,snipe_ms:20000,winner:null,votes_in:0,gap_until:null}],
 shop_items:[['logo','unlock','Custom team logo',30],['teal','decoration','Neon Teal',10],['red','decoration','Neon Red',10],['ice','decoration','Frostbite',20],['gold','decoration','Gilded',25],['flame','decoration','Inferno',30],['electric','decoration','Overcharged',35],['spin','decoration','BFL Spin',40],['champion','decoration','Champion',50],['galaxy','decoration','Galaxy',60]].map(([id,kind,name,price],i)=>({id,kind,name,price,blurb:'A frame.',sort:i})),
 purchases:[{user_id:'u1',item_id:'spin'},{user_id:'u1',item_id:'teal'}],
 coin_log:[{id:1,user_id:'u1',delta:10,reason:'Won Bid Battle',at:iso(now)}],
 pickem_games:[['p1','Week 1',1,-50,'MIN','CGY',3,1,'MIN',true],['p2','Week 1',1,-49,'BOS','NYC',1,2,'NYC',true],['p3','Week 1',1,-48,'PHI','TOR',4,0,'PHI',true],
   ['p4','Week 2',2,20,'MIN','BOS',null,null,null,false],['p5','Week 2',2,21,'CGY','PHI',null,null,null,false],['p6','Week 2',2,-1,'NYC','TOR',null,null,null,false]]
   .map(([game_id,label,sort,h,home,away,home_score,away_score,winner,final])=>({game_id,season_num:30,label,sort,starts_at:iso(now+h*36e5),home,away,home_score,away_score,winner,final})),
 pickem_picks:[{user_id:'u1',game_id:'p1',team:'MIN',correct:true},{user_id:'u1',game_id:'p2',team:'BOS',correct:false},{user_id:'u1',game_id:'p3',team:'PHI',correct:true},{user_id:'u1',game_id:'p4',team:'BOS',correct:null}],
 pickem_board:[{season_num:30,label:'Week 1',sort:1,user_id:'u1',picks:3,correct:2},{season_num:30,label:'Week 1',sort:1,user_id:'u2',picks:3,correct:3}],
 pickem_split:[{game_id:'p1',team:'MIN',n:2},{game_id:'p1',team:'CGY',n:1},{game_id:'p6',team:'TOR',n:1}],
 pickem_awards:[{season_num:30,label:'Week 1',user_id:'u2',kind:'week',coins:10,at:iso(now)},{season_num:30,label:'Week 1',user_id:'u2',kind:'perfect',coins:10,at:iso(now)}],
 bid_players:[{game_id:1,user_id:'u1',money:16,picks:[1],pos:{}},{game_id:1,user_id:'u2',money:20,picks:[],pos:{}}],bid_votes:[]};
let tid=1;
for(const l of D.leagues){const n=l.id=='C'?2:4;for(let k=0;k<n;k++)D.teams.push({id:tid++,league_id:l.id,user_id:prof[k].id,name:prof[k].username+' '+l.id,logo:null,budget:l.id=='D'?150:0,lineup:[],joined_at:iso(now)})}
D.teams.push({id:tid++,league_id:'C',user_id:null,is_bot:true,name:'NPC Iron Pucks',logo:null,budget:0,lineup:[],joined_at:iso(now)});
const tA=D.teams.filter(t=>t.league_id=='A');let pi=1;
tA.forEach(t=>{for(let k=0;k<7;k++){D.rosters.push({league_id:'A',player_id:pi,team_id:t.id});pi++}t.lineup=D.rosters.filter(r=>r.team_id==t.id).slice(0,6).map(r=>r.player_id)});
for(let w=1;w<=3;w++){tA.forEach(t=>D.week_lineups.push({league_id:'A',week:w,team_id:t.id,starters:t.lineup,points:50+w*t.id,final:w<3,detail:t.lineup.map(pid=>({pid,pts:10,games:[{g:'x',pts:10,opp:'BOS',d:day(-10)},{g:'y',pts:4,opp:'TOR',d:day(-9)}]}))}));
  D.matchups.push({league_id:'A',week:w,team_a:tA[0].id,team_b:tA[3].id,kind:'reg',pts_a:50+w,pts_b:40+w,winner:w<3?tA[0].id:null,final:w<3},{league_id:'A',week:w,team_a:tA[1].id,team_b:tA[2].id,kind:'reg',pts_a:30,pts_b:60,winner:w<3?tA[2].id:null,final:w<3})}
D.trades.push({id:1,league_id:'A',from_team:tA[1].id,to_team:tA[0].id,give:[8,9],get:[1],from_drop:[],to_drop:[],status:'pending',created_at:iso(now)},{id:2,league_id:'A',from_team:tA[0].id,to_team:tA[2].id,give:[2],get:[15],from_drop:[],to_drop:[],status:'pending',created_at:iso(now)},{id:3,league_id:'A',from_team:tA[3].id,to_team:tA[0].id,give:[22],get:[3],from_drop:[],to_drop:[],status:'declined',created_at:iso(now-864e5)});
const tB=D.teams.filter(t=>t.league_id=='B');
D.draft_state.push({league_id:'B',status:'live',ord:tB.map(t=>t.id),pick_no:3,deadline:iso(now+40000),phase:'pick',nom_idx:0,player:null,bid:0,bidder:null},
 {league_id:'C',status:'waiting',ord:[],pick_no:0,phase:'pick',nom_idx:0,bid:0},
 {league_id:'A',status:'done',ord:tA.map(t=>t.id),pick_no:28,phase:'pick',nom_idx:0,bid:0});
[0,1,2].forEach(k=>{D.draft_picks.push({league_id:'B',pick_no:k+1,team_id:tB[k].id,player_id:k+1,auto:k==1});D.rosters.push({league_id:'B',player_id:k+1,team_id:tB[k].id})});
const tD=D.teams.filter(t=>t.league_id=='D');
D.draft_state.push({league_id:'D',status:'live',ord:tD.map(t=>t.id),pick_no:2,deadline:iso(now+12000),phase:'bid',nom_idx:1,player:5,bid:12,bidder:tD[1].id});
D.draft_picks.push({league_id:'D',pick_no:1,team_id:tD[0].id,player_id:1,price:40},{league_id:'D',pick_no:2,team_id:tD[2].id,player_id:2,price:10});
D.rosters.push({league_id:'D',player_id:1,team_id:tD[0].id},{league_id:'D',player_id:2,team_id:tD[2].id});
window.__RPC=[];
class Q{constructor(t){this.t=t;this.f=[];this.one=false;this.cnt=false}
 select(s){if(s&&s.includes('(count)'))this.cnt=true;if(s&&/teams\(count\)/.test(s))this.ambig=true;return this}
 eq(k,v){this.f.push(r=>r[k]==v);return this} in(k,v){this.f.push(r=>v.includes(r[k]));return this}
 gte(){return this} order(){return this} limit(){return this} maybeSingle(){this.one=true;return this}
 insert(){return Promise.resolve({data:null,error:null})} upsert(){return this.insert()}
 then(ok,no){if(this.ambig)return Promise.resolve({data:null,error:{message:"Could not embed because more than one relationship was found for 'leagues' and 'teams'"}}).then(ok,no);let rows=(D[this.t]||[]).filter(r=>this.f.every(f=>f(r)));if(this.cnt)rows=rows.map(l=>({...l,teams:[{count:D.teams.filter(t=>t.league_id==l.id).length}]}));
   return Promise.resolve({data:this.one?(rows[0]||null):JSON.parse(JSON.stringify(rows)),error:null}).then(ok,no)}}
window.supabase={createClient:()=>({from:t=>new Q(t),
 rpc:(fn,a)=>{window.__RPC.push([fn,a]);if(fn=='server_ms')return Promise.resolve({data:Date.now(),error:null});
   if(fn=='league_by_code')return Promise.resolve({data:{id:'C',name:'League C',owner:'cga1',teams:2,max_teams:6,status:'setup',draft_type:'snake'},error:null});
   if(fn=='create_league')return Promise.resolve({data:'C',error:null});
   if(fn=='set_lineup')return Promise.resolve({data:{next_week:4},error:null});
   return Promise.resolve({data:null,error:null})},
 auth:{getSession:()=>Promise.resolve({data:{session:{user:{id:ME}}}}),signOut:()=>Promise.resolve({}),signInWithPassword:()=>Promise.resolve({}),signUp:()=>Promise.resolve({})}})};
})();
