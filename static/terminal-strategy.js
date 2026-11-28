/* Server strategy manager: never starts from polling, reconnects or restored UI. */
(()=>{
 'use strict';
 const el=name=>document.getElementById('terminal-strategy-'+name),dialog=el('dialog');
 let snapshot=null,busy=false,polling=false,lastRender='',lastStartedID='';
 const fields=['signal','direction','entry','action','timeframe','trend_timeframe','risk','rr','sensitivity','buffer','expiry','cooldown','max_trades'];
 const numbers=new Set(['risk','rr','sensitivity','buffer','expiry','cooldown','max_trades']);
 const active=new Set(['running','queued','paused','finishing']);
 const text=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node;};
 async function call(action,body={}){
  if(action==='start'&&document.getElementById('terminal-pane').classList.contains('is-replay'))throw Error('Switch to Live mode to start a strategy.');
  const response=await fetch('/api/terminal/strategy/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Replay-Token':document.querySelector('meta[name=replay-token]').content},body:JSON.stringify(body)});
  const value=await response.json();if(!response.ok||value.error)throw Error(value.error||'Strategy request failed');return value;
 }
 function config(){return Object.fromEntries(fields.map(name=>[name,numbers.has(name)?Number(el(name).value):el(name).value]));}
 function update(){
  const c=config(),connection=snapshot?.connection;
  el('trend_timeframe').disabled=c.direction!=='TREND';el('expiry').disabled=c.entry!=='RETEST';
  el('start').textContent=c.action==='AUTO'?'Start automatic strategy':'Start alert strategy';
  const matching=c.direction==='TREND'?` Only signals matching confirmed ${c.trend_timeframe} structure qualify; unclear structure skips entries.`:'';
  el('story').textContent=`Wait for a new ${c.timeframe} ${c.signal==='BOTH'?'BOS or MS':c.signal} candle close.${matching} ${c.entry==='RETEST'?`Place a limit at the broken level, expiring after ${c.expiry} minutes.`:'Enter at market only while the breakout still holds.'} ${c.action==='ALERT'?'Alert only; no orders will be sent.':`Risk ${c.risk}% per order with a ${c.rr}R target.`} Stop after ${c.max_trades} qualifying signal attempts.`;
  const occupied=snapshot?.items?.some(row=>row.symbol===el('symbol').value&&row.account===connection?.account&&row.server===connection?.server&&(active.has(row.state.phase)||row.state.uncertain));
  el('backtest').disabled=busy||!connection?.connected;
  el('start').disabled=busy||occupied||!connection?.connected||!!snapshot?.error||!!connection?.error||(c.action==='AUTO'&&(!connection.orders_enabled||!connection.demo&&!connection.live_enabled));
 }
 function render(value){
  snapshot=value;const c=value.connection||{};
  const started=value.items.find(row=>row.id===lastStartedID);if(started&&started.state.phase!=='queued')el('message').textContent=started.state.phase==='running'?'Server strategy running. Keep TradeTrace server and MT5 running; the browser may close.':'Last strategy run is '+started.state.phase+'.';
  el('connection').textContent=value.error||c.error||(!c.connected?c.message:`${c.demo?'Demo':'LIVE'} · ${c.account} · ${c.server} · TradeTrace server · Orders ${c.orders_enabled?'enabled':'unavailable'} · No EA required. ${c.orders_enabled?'Keep TradeTrace server and MT5 running.':c.message||''}`);
  const count=value.items.filter(row=>active.has(row.state.phase)).length;document.getElementById('terminal-strategy-open').textContent='Strategies'+(count?' · '+count:'');
  const key=JSON.stringify(value.items);if(key!==lastRender){lastRender=key;el('runs').replaceChildren();
   for(const run of [...value.items].reverse()){
    const box=text('article','');box.className='terminal-strategy-run';box.append(text('strong',`${run.symbol} · ${run.executor==='EA'?'MT5 EA (existing run)':'TradeTrace server'} · ${run.state.phase==='queued'?'Awaiting EA acknowledgement':run.state.phase} · ${run.config.action==='ALERT'?'Alerts':'Automatic'}`));
    box.append(text('p',`${run.account} / ${run.server} · ${run.config.timeframe} ${run.config.signal} · ${run.config.direction==='TREND'?run.config.trend_timeframe+' trend filter':run.config.direction} · ${run.config.entry} · ${run.config.risk}% risk · ${run.config.rr}R · ${run.state.attempts||0}/${run.config.max_trades} attempts`));
    box.append(text('p',run.state.message||'Waiting for native acknowledgement.'));
    if(run.state.last_child){box.append(text('p','Last execution: '+run.state.last_child+' · See Monitoring for its broker outcome.'));}
    if(active.has(run.state.phase)){
     const stop=text('button','Stop strategy');stop.type='button';stop.onclick=async()=>{stop.disabled=true;try{render(await call('stop',{id:run.id}));}catch(error){el('message').textContent='Stop not confirmed: '+error.message;stop.disabled=false;}};box.append(stop);
    }
    const events=run.state.events||[];if(events.length){const details=text('details','');details.append(text('summary','Recent strategy events'));for(const event of events.slice(-10).reverse())details.append(text('p',(event.at?new Date(event.at).toLocaleString()+' · ':'')+event.message));box.append(details);}
    el('runs').append(box);
   }
   if(!value.items.length)el('runs').append(text('p','No strategy runs yet. Starting is always explicit.'));
  }update();
 }
 async function poll(){if(polling)return;polling=true;try{render(await call('status'));}catch(error){el('connection').textContent='Strategy status unavailable. Check TradeTrace server and MT5: '+error.message;snapshot=null;update();}finally{polling=false;}}
 async function open(){
  const source=document.getElementById('terminal-symbol'),selected=el('symbol').value;el('symbol').replaceChildren(...[...source.options].map(option=>new Option(option.text,option.value)));
  el('symbol').value=selected&&[...source.options].some(o=>o.value===selected)?selected:source.value;
  if(!dialog.open)dialog.showModal();update();await poll();
 }
 document.getElementById('terminal-strategy-open').onclick=open;
 document.getElementById('terminal-strategy-from-builder').onclick=()=>{const builder=document.getElementById('terminal-setup-builder');if(builder.open)document.getElementById('terminal-builder-close').click();open();};
 el('close').onclick=()=>dialog.close();
 el('backtest').onclick=()=>{try{if(!snapshot?.connection?.connected)throw Error('Connect MT5 first.');window.openStrategyBacktest({symbol:el('symbol').value,expected_account:snapshot.connection.account,expected_server:snapshot.connection.server,strategy_config:config()});dialog.close();}catch(error){el('message').textContent=error.message;}};
 el('form').addEventListener('input',update);el('form').addEventListener('change',update);
 el('form').onsubmit=async event=>{
  event.preventDefault();if(busy||el('start').disabled)return;busy=true;update();el('message').textContent='Starting server strategy…';
  const before=snapshot?.connection;
  try{const value=await call('start',{request_id:crypto.randomUUID(),symbol:el('symbol').value,expected_account:before.account,expected_server:before.server,config:config()});lastStartedID=value.started_id||value.items.filter(row=>row.executor==='PYTHON').at(-1)?.id||'';render(value);el('message').textContent='Server strategy started. Closing this window does not stop it; keep TradeTrace server and MT5 running.';}
  catch(error){el('message').textContent='Start was not confirmed: '+error.message+' Check strategy runs before trying again.';await poll();}
  finally{busy=false;update();}
 };
 setInterval(()=>{if(!document.hidden&&(dialog.open||!document.getElementById('terminal-pane').hidden))poll();},5000);
 update();
})();
