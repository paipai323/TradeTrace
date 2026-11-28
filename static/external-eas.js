/* Explicit EA management commands. Polling never starts/restarts programs. */
(()=>{
 'use strict';const el=name=>document.getElementById('external-eas-'+name),dialog=el('dialog'),cards=new Map();
 const busyPhases=new Set(['queued','preparing','attached','stopping','unverified']);let snapshot=null,busy=false,polling=false,runKey='';
 const node=(tag,value='')=>{const e=document.createElement(tag);e.textContent=value;return e;};
 async function api(action,body={}){if(['start','restart'].includes(action)&&document.getElementById('terminal-pane').classList.contains('is-replay'))throw Error('Switch to Live mode to start an EA.');const response=await fetch('/api/external-eas/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Replay-Token':document.querySelector('meta[name=replay-token]').content},body:JSON.stringify(body)});const value=await response.json();if(!response.ok||value.error)throw Error(value.error||'EA manager request failed');return value;}
 function identity(){return {expected_account:snapshot?.connection?.account,expected_server:snapshot?.connection?.server};}
 async function encode(file){if(!file)throw Error('Choose a file first.');if(file.size>10*1024*1024)throw Error('Maximum EA file size is 10 MB.');const bytes=new Uint8Array(await file.arrayBuffer());let text='';for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(text);}
 async function action(message,work){if(busy)return;busy=true;el('message').textContent=message;try{const value=await work();if(value?.items){render(value);el('message').textContent='Updated. Current file and managed run status is shown below.';}else if(value)el('message').textContent=JSON.stringify(value);}catch(error){el('message').textContent=error.message;}finally{busy=false;updateButtons();}}
 function canStart(){const c=snapshot?.connection;return c?.connected&&c.external_terminal_match&&c.external_version===1&&c.external_enabled&&c.orders_enabled&&(c.demo||c.live_enabled);}
 function button(label,callback){const b=node('button',label);b.type='button';b.onclick=callback;return b;}
 function buildCard(item){
  const box=node('article');box.className='terminal-strategy-run';box.append(node('strong',item.name));const info=node('p');box.append(info);
  const install=button('Copy to MT5',()=>action('Copying files only; no EA execution…',()=>api('install',{id:item.id,...identity()})));box.append(install);
  const preset=node('input');preset.type='file';preset.accept='.tpl';const presetLabel=node('label','Saved MT5 preset (.tpl) ');presetLabel.append(preset);box.append(presetLabel);
  const register=button('Register preset',()=>action('Registering saved EA inputs…',async()=>api('preset',{id:item.id,...identity(),name:preset.files[0]?.name,data:await encode(preset.files[0])})));box.append(register);
  const fields=node('div');fields.className='terminal-strategy-fields';const profile=node('select'),symbol=node('select'),timeframe=node('select'),magic=node('input');magic.type='text';magic.inputMode='numeric';magic.placeholder='Unique nonzero magic from EA inputs';
  for(const name of ['M1','M5','M15','M30','H1','H4','D1'])timeframe.add(new Option(name,name));timeframe.value='M15';
  for(const [label,input] of [['Preset',profile],['Symbol',symbol],['Timeframe',timeframe],['EA magic number',magic]]){const host=node('label',label);host.append(input);fields.append(host);}box.append(fields);
  box.append(node('p','The preset must actually configure this magic number. TradeTrace does not override the EA’s risk, inputs or order logic.'));
  const start=button('Start EA',()=>action('Sending one explicit EA Start; waiting for controller acknowledgement…',()=>api('start',{id:item.id,profile:profile.value,symbol:symbol.value,timeframe:timeframe.value,magic:magic.value,request_id:crypto.randomUUID(),...identity()})));box.append(start);
  const record={box,info,install,register,preset,profile,symbol,timeframe,magic,start,profileKey:'',symbolKey:''};cards.set(item.id,record);el('library').append(box);return record;
 }
 function updateButtons(){el('import').disabled=busy;for(const [id,c] of cards){c.install.disabled=busy||!snapshot?.connection?.mt5_connected;c.register.disabled=busy||!snapshot?.connection?.mt5_connected;c.start.disabled=busy||!canStart()||!c.profile.value||snapshot?.runs.some(run=>run.library_id===id&&busyPhases.has(run.state.phase)&&run.account===snapshot?.connection?.account&&run.server===snapshot?.connection?.server);}}
 function render(value){
  snapshot=value;const c=value.connection||{};el('connection').textContent=c.error||(!c.connected?c.message:c.external_version!==1?'External EA controller update required. Importing files is available; follow the one-time setup above.':!c.external_terminal_match?'Controller belongs to another MT5 data folder. Connect that terminal or move the controller before starting.':`${c.demo?'Demo':'LIVE'} · ${c.account} / ${c.server} · Controller connected · External management ${c.external_enabled?'enabled':'OFF'} · New Start permission ${c.orders_enabled?'enabled':'OFF'}${!c.external_enabled&&c.message?.includes('Account changed')?' · '+c.message:''}`);
  for(const item of value.items){const card=cards.get(item.id)||buildCard(item);card.info.textContent=`${item.kind==='mq5'?'Source — compile with dependencies in MT5':'Compiled program'} · ${Math.round(item.size/1024)} KB · ${item.installed_path||'Not copied to MT5 yet'}`;
   const profiles=item.profiles.filter(p=>p.account===c.account&&p.server===c.server&&p.data_path===c.data_path),key=JSON.stringify(profiles.map(p=>p.id));if(key!==card.profileKey){card.profileKey=key;const old=card.profile.value;card.profile.replaceChildren(...profiles.map(p=>new Option(p.name||('Preset '+p.id),p.id)));if(profiles.some(p=>p.id===old))card.profile.value=old;}
   const source=document.getElementById('terminal-symbol'),symbols=[...source.options].map(o=>o.value),symbolKey=JSON.stringify(symbols);if(card.symbolKey!==symbolKey){card.symbolKey=symbolKey;const old=card.symbol.value;card.symbol.replaceChildren(...symbols.map(s=>new Option(s,s)));card.symbol.value=symbols.includes(old)?old:source.value;}
  }
  if(!value.items.length&&!cards.size)el('library').textContent='No imported EAs yet.';else if(cards.size&&el('library').firstChild?.nodeType===Node.TEXT_NODE)el('library').firstChild.remove();
  const key=JSON.stringify(value.runs);if(key!==runKey){runKey=key;el('runs').replaceChildren();for(const run of [...value.runs].reverse()){
   const box=node('article');box.className='terminal-strategy-run';const item=value.items.find(i=>i.id===run.library_id);box.append(node('strong',`${item?.name||run.library_id} · ${run.symbol} ${run.timeframe} · ${run.state.phase}`),node('p',`${run.account} / ${run.server} · magic ${run.magic} · chart ${run.state.chart_id||'awaiting creation'}`),node('p',run.state.message));
   if(busyPhases.has(run.state.phase)){
    box.append(button('Stop EA',()=>action('Stop requested. Waiting for the dedicated chart to close…',()=>api('stop',{id:run.id}))));
    if(run.state.phase==='attached')box.append(button('Restart EA',()=>action('Restart: stopping first; no new chart until closure is acknowledged…',async()=>{
     await api('stop',{id:run.id});let stopped=false;for(let i=0;i<15;i++){if(!dialog.open)throw Error('Restart cancelled when manager closed. Stop request remains.');await new Promise(r=>setTimeout(r,1000));const status=await api('status');render(status);if(['stopped','failed'].includes(status.runs.find(r=>r.id===run.id)?.state.phase)){stopped=true;break;}}
     if(!stopped)throw Error('Stop not acknowledged. Restart was not sent; check MT5.');return api('start',{id:run.library_id,profile:run.profile,symbol:run.symbol,timeframe:run.timeframe,magic:run.magic,request_id:crypto.randomUUID(),...identity()});
    })));
   }
   const details=node('pre');box.append(button('Check matched exposure',()=>action('Reading matched positions and orders…',async()=>{details.textContent=JSON.stringify(await api('exposure',{id:run.id}),null,2);})),button('Sync closed trades to Journal',()=>action('Syncing supported closed EA trades…',()=>api('sync',{id:run.id}))),details);el('runs').append(box);
  }}updateButtons();
 }
 async function poll(){if(polling)return;polling=true;try{render(await api('status'));}catch(error){el('connection').textContent='Controller status unverified: '+error.message;for(const card of cards.values())card.start.disabled=true;}finally{polling=false;}}
 document.getElementById('terminal-external-open').onclick=()=>{dialog.showModal();poll();};el('close').onclick=()=>dialog.close();
 el('import').onclick=()=>action('Importing file into the local library; nothing will execute…',async()=>{const file=el('file').files[0];const data=await encode(file);return api('import',{name:file.name,data});});
 setInterval(()=>{if(dialog.open&&!document.hidden&&!busy)poll();},2000);
})();
