/* Blockey Fantasy League: start-up (loads last, after every other script). */
render();
(async()=>{await Promise.all([refreshAll(),loadLogos(),syncClock()]);const r=parse();if(r.page=='league'){LBUSY=false;await loadLeague(r.id)}render()})();
setInterval(()=>{loadSession().then(()=>Promise.all([loadMine(),loadSite()])).then(soft)},30000);
setInterval(syncClock,60000);
