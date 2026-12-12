/* Browser audio uses normal media output, independently of Windows notification sounds. */
(function(root){
 'use strict';
 function noWickSpeechText(events){
  const groups=new Map();
  for(const event of events){const key=JSON.stringify([event.symbol||'',event.direction]);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(event);}
  return [...groups.values()].map(group=>{
   const frames=[...new Set(group.map(event=>event.timeframe))].map(frame=>{const match=/^(MN|M|H|D|W|S)([1-9][0-9]*)$/.exec(frame||'');return match?`${Number(match[2])} ${{MN:'month',M:'minute',H:'hour',D:'day',W:'week',S:'second'}[match[1]]} timeframe`:String(frame||'unknown timeframe');});
   const event=group[0],direction=event.direction==='BULL'?'Bullish ':event.direction==='BEAR'?'Bearish ':'';
   return (group.some(event=>event.test)?'Test. ':'')+(event.symbol?event.symbol+'. ':'')+direction+'No Wick. '+frames.join(', ')+' triggered.';
  }).join(' ');
 }
 class NoWickBrowserSound{
  constructor({createContext,now=()=>Date.now(),onStatus=()=>{},enabled=false,volume=.8,announce=false,speech=root.speechSynthesis,createUtterance=text=>new root.SpeechSynthesisUtterance(text)}={}){this.createContext=createContext||(()=>{const Audio=root.AudioContext||root.webkitAudioContext;if(!Audio)throw Error('Browser audio is unavailable.');return new Audio();});this.now=now;this.onStatus=onStatus;this.enabled=enabled;this.setVolume(volume);this.enabledSince=this.now();this.context=null;this.scope=null;this.seen=new Set();this.announce=announce;this.speech=speech;this.createUtterance=createUtterance;this.speechCurrent=null;this.pendingSpeech=[];}
  setVolume(value){this.volume=Number.isFinite(value)?Math.max(0,Math.min(1,value)):.8;if(this.volume===0&&this.speechCurrent)this.cancelSpeech();return this.volume;}
  async enable(){
   this.enabled=true;this.enabledSince=this.now();
   try{if(!this.context||this.context.state==='closed')this.context=this.createContext();if(this.context.state!=='running')await this.context.resume();if(this.context.state!=='running'){this.onStatus('Click Test sound to enable browser audio.');return false;}this.onStatus('Browser sound ready. Keep this tab open and unmuted.');return true;}
   catch(error){this.onStatus('Browser sound unavailable: '+error.message);return false;}
  }
  disable(){this.enabled=false;this.cancelSpeech();this.onStatus('Browser sound off. Desktop notifications are unchanged.');}
  play(){
   if(!this.enabled)return false;
   if(this.volume===0){this.onStatus('Browser volume is 0%. Raise Volume to hear the chime.');return false;}
   if(!this.context||this.context.state!=='running'){this.onStatus('Click Test sound to enable browser audio after opening or refreshing this tab.');return false;}
   try{const start=this.context.currentTime+.01;for(const [offset,frequency] of [[0,880],[.2,1175]]){const oscillator=this.context.createOscillator(),gain=this.context.createGain(),at=start+offset;oscillator.type='sine';oscillator.frequency.setValueAtTime(frequency,at);gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(this.volume,at+.015);gain.gain.linearRampToValueAtTime(0,at+.15);oscillator.connect(gain);gain.connect(this.context.destination);oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};oscillator.start(at);oscillator.stop(at+.16);}this.onStatus('Browser sound played at '+Math.round(this.volume*100)+'%. Keep this tab open and unmuted.');return true;}
   catch(error){this.onStatus('Browser sound failed: '+error.message);return false;}
  }
  async test(symbol='EURUSD'){if(!await this.enable())return false;const played=this.play();if(played)this.announceEvents([{symbol,timeframe:'M15',direction:'BULL',test:true,at:this.now()}]);return played;}
  setSpeechEnabled(value){this.announce=!!value;if(!this.announce)this.cancelSpeech();}
  cancelSpeech(){const owned=this.speechCurrent;this.speechCurrent=null;this.pendingSpeech=[];if(owned&&this.speech?.cancel){try{this.speech.cancel();}catch(_){}}}
  announceEvents(events){
   if(!this.announce||!this.enabled||this.volume===0)return;
   if(!this.speech?.speak){this.onStatus('Voice is unavailable in this browser; the alert chime still works.');return;}
   const pending=new Map(this.pendingSpeech.map(event=>[JSON.stringify([event.symbol||'',event.timeframe,event.direction,!!event.test]),event]));for(const event of events)pending.set(JSON.stringify([event.symbol||'',event.timeframe,event.direction,!!event.test]),event);this.pendingSpeech=[...pending.values()].slice(-24);this.speakNext();
  }
  speakNext(){
   if(this.speechCurrent||!this.enabled||!this.announce||this.volume===0)return;
   this.pendingSpeech=this.pendingSpeech.filter(event=>this.now()-(event.at??this.now())<=120000);if(!this.pendingSpeech.length)return;
   try{const events=this.pendingSpeech.splice(0,8),utterance=this.createUtterance(noWickSpeechText(events));utterance.volume=this.volume;utterance.rate=1;utterance.lang='en-US';const voices=this.speech.getVoices?.()||[],voice=voices.find(voice=>voice.localService&&/^en/i.test(voice.lang))||voices.find(voice=>/^en/i.test(voice.lang));if(voice)utterance.voice=voice;this.speechCurrent=utterance;utterance.onend=()=>{if(this.speechCurrent!==utterance)return;this.speechCurrent=null;this.speakNext();};utterance.onerror=event=>{if(this.speechCurrent!==utterance)return;this.speechCurrent=null;this.pendingSpeech=[];this.onStatus('Voice announcement unavailable: '+(event.error||'speech engine error')+'. The alert chime still works.');};this.speech.speak(utterance);}
   catch(error){this.speechCurrent=null;this.pendingSpeech=[];this.onStatus('Voice announcement failed: '+error.message+'. The alert chime still works.');}
  }
  consume(scope,events){
   if(!scope)return false;
   const initial=this.scope!==scope;if(initial){if(this.scope!==null)this.cancelSpeech();this.scope=scope;this.seen.clear();}
   const fresh=[];const now=this.now();
   for(const event of events||[]){if(event.type!=='detected')continue;const key=JSON.stringify([event.symbol,event.timeframe,event.direction,event.candle??event.at]);if(this.seen.has(key))continue;this.seen.add(key);if(this.seen.size>512)this.seen.delete(this.seen.values().next().value);if(!initial&&Number.isFinite(event.at)&&event.at>=this.enabledSince&&now-event.at>=-5000&&now-event.at<=120000)fresh.push(event);}
   if(!fresh.length)return false;const played=this.play();if(played)this.announceEvents(fresh);return played;
  }
 }
 if(typeof module!=='undefined'&&module.exports)module.exports={NoWickBrowserSound,noWickSpeechText};else root.NoWickBrowserSound=NoWickBrowserSound;
})(typeof globalThis!=='undefined'?globalThis:this);
/* Server desktop alerts. Opening/polling never arms monitoring. */
(()=>{
 'use strict';
 if(typeof document==='undefined')return;
 const el=name=>document.getElementById('no-wick-alerts-'+name),dialog=el('dialog');
 let snapshot=null,draft=null,accountKey='',dirty=false,busy=false,polling=false,eventsKey='';
 let browserSoundEnabled=false,browserVolume=.8,browserSpeech=true;try{browserSpeech=localStorage.getItem('tradetrace.noWickBrowserSpeech')!=='false';browserSoundEnabled=localStorage.getItem('tradetrace.noWickBrowserSound')==='true';const savedVolume=localStorage.getItem('tradetrace.noWickBrowserVolume');if(savedVolume!==null&&savedVolume.trim()!==''&&Number.isFinite(Number(savedVolume)))browserVolume=Math.max(0,Math.min(100,Number(savedVolume)))/100;}catch(_){}
 const browserSound=new globalThis.NoWickBrowserSound({enabled:browserSoundEnabled,volume:browserVolume,announce:browserSpeech,onStatus:message=>{el('browser-sound-status').textContent=message;}});
 el('browser-sound').checked=browserSoundEnabled;
 el('browser-speech').checked=browserSpeech;el('browser-speech').onchange=()=>{browserSound.setSpeechEnabled(el('browser-speech').checked);try{localStorage.setItem('tradetrace.noWickBrowserSpeech',String(browserSound.announce));}catch(_){}};
 el('browser-volume').value=String(Math.round(browserSound.volume*100));el('browser-volume-value').textContent=el('browser-volume').value+'%';
 el('browser-volume').oninput=()=>{const value=Number(el('browser-volume').value);browserSound.setVolume(value/100);el('browser-volume-value').textContent=value+'%';el('browser-volume').setAttribute('aria-valuetext',value+'%');try{localStorage.setItem('tradetrace.noWickBrowserVolume',String(value));}catch(_){}};
 const rememberBrowserSound=()=>{try{localStorage.setItem('tradetrace.noWickBrowserSound',String(browserSound.enabled));}catch(_){}};
 el('browser-sound').onchange=async()=>{if(el('browser-sound').checked)await browserSound.enable();else browserSound.disable();rememberBrowserSound();load();};
 el('browser-sound-test').onclick=async()=>{const playing=browserSound.test(document.getElementById('terminal-symbol').value||'EURUSD');el('browser-sound').checked=true;rememberBrowserSound();await playing;load();};
 let unlockingAudio=false;
 async function restoreBrowserAudio(event){
  if(!event.isTrusted||!browserSound.enabled||browserSound.context?.state==='running'||unlockingAudio)return;
  if(event.target.closest?.('#no-wick-alerts-browser-sound-test, #no-wick-alerts-browser-sound'))return;
  unlockingAudio=true;
  try{await browserSound.enable();}
  finally{unlockingAudio=false;}
 }
 document.addEventListener('click',restoreBrowserAudio);
 document.addEventListener('keydown',restoreBrowserAudio);
 const labels={BOTH:'Both directions',BULL:'Bullish only',BEAR:'Bearish only'};
 const node=(tag,value='',className='')=>{const e=document.createElement(tag);e.textContent=value;if(className)e.className=className;return e;};
 async function api(action,body={}){if(action==='start'&&document.getElementById('terminal-pane').classList.contains('is-replay'))throw Error('Switch to Live mode to start live candle alerts.');const response=await fetch('/api/no-wick-alerts/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Replay-Token':document.querySelector('meta[name=replay-token]').content},body:JSON.stringify(body)});const value=await response.json();if(!response.ok||value.error)throw Error(value.error||'No Wick request failed.');return value;}
 function identity(){return {expected_account:snapshot?.connection?.account,expected_server:snapshot?.connection?.server,expected_terminal_data_path:snapshot?.connection?.terminal_data_path};}
 function config(){const value=structuredClone(draft);value.channels=Object.fromEntries(['desktop','sound','telegram'].map(name=>[name,el(name).checked]));value.telegram_orders={enabled:el('telegram-orders').checked,buffer_pips:el('telegram-buffer').valueAsNumber};return value;}
 function errors(){if(!draft)return ['Connect MT5 to load settings.'];const value=config(),issues=[];if(!value.shared.timeframes.length||value.symbols.some(row=>row.mode==='custom'&&!row.settings.timeframes.length))issues.push('Choose at least one timeframe in each settings group.');if(!Number.isFinite(value.telegram_orders.buffer_pips)||value.telegram_orders.buffer_pips<0||value.telegram_orders.buffer_pips>10000)issues.push('Choose a Telegram stop buffer from 0 to 10,000 pips.');const count=value.symbols.reduce((n,row)=>n+(row.mode==='shared'?value.shared:row.settings).timeframes.length,0);if(count>100)issues.push('Maximum 100 symbol/timeframe pairs.');if(!Object.values(value.channels).some(Boolean))issues.push('Enable desktop notifications, sound or Telegram.');return issues;}
 function controls(){const issues=errors(),c=snapshot?.connection;el('fields').disabled=busy;el('account-register').disabled=busy||!c?.connected;el('save').disabled=busy||!c?.account||issues.length>0;el('start').disabled=busy||!c?.connected||c?.broker_connected===false||issues.length>0||!draft?.symbols.length;el('stop').disabled=busy||!c?.account;el('test').disabled=busy||!c?.connected||issues.length>0;el('validation').textContent=issues.join(' ');for(const name of ['find','save','test','demo-test','forget'])el('telegram-'+name).disabled=busy||!c?.account||(name==='test'||name==='demo-test'||name==='forget')&&!snapshot?.telegram?.configured;}
 function settingsUI(settings,onchange){
  const box=node('div'),direction=document.createElement('select');direction.setAttribute('aria-label','Candle direction');direction.dataset.nwDirection='';for(const [key,title] of Object.entries(labels))direction.append(new Option(title,key));direction.value=settings.direction;direction.onchange=()=>{settings.direction=direction.value;onchange();};
  const frames=node('div','','nw-timeframes');for(const frame of snapshot.frames){const label=node('label'),check=document.createElement('input');check.type='checkbox';check.value=frame;check.dataset.nwFrame=frame;check.checked=settings.timeframes.includes(frame);check.onchange=()=>{settings.timeframes=snapshot.frames.filter(name=>name===frame?check.checked:settings.timeframes.includes(name));if(settings.timeframes.length>8){check.checked=false;settings.timeframes=settings.timeframes.filter(name=>name!==frame);el('message').textContent='Choose up to 8 timeframes per settings group.';}onchange();};label.append(check,document.createTextNode(frame));frames.append(label);}box.append(direction,frames);return box;
 }
 function changed(){const value=config();draft.channels=value.channels;draft.telegram_orders=value.telegram_orders;dirty=true;updateEffective();controls();}
 function updateEffective(){for(const row of draft.symbols){const box=[...el('symbols').children].find(box=>box.dataset.nwSymbol===row.symbol);if(!box)continue;const settings=row.mode==='shared'?draft.shared:row.settings,actual=snapshot?.symbol_mapping&&Object.hasOwn(snapshot.symbol_mapping,row.symbol)?snapshot.symbol_mapping[row.symbol]:(snapshot?.symbols?.includes(row.symbol)?row.symbol:null);box.querySelector('[data-nw-effective]').textContent=(row.mode==='shared'?'Shared: ':'Custom: ')+(settings.timeframes.join(', ')||'Choose timeframes')+' · '+labels[settings.direction]+(!actual?' · Unavailable on this account; kept in your shared list.':actual!==row.symbol?' · Uses '+actual+' on this account.':'');}}
 function renderRows(){
  el('symbols').replaceChildren();if(!draft.symbols.length)el('symbols').append(node('p','Add one or more broker symbols. Each new row uses shared settings.'));
  for(const row of draft.symbols){const box=node('article','','nw-symbol');box.dataset.nwSymbol=row.symbol;const head=node('div','','nw-symbol-head'),mode=document.createElement('select');mode.dataset.nwMode='';mode.setAttribute('aria-label',row.symbol+' settings mode');mode.append(new Option('Use shared settings','shared'),new Option('Custom settings','custom'));mode.value=row.mode;mode.onchange=()=>{row.mode=mode.value;if(row.mode==='custom'&&!row.settings)row.settings=structuredClone(draft.shared);dirty=true;renderRows();controls();};const remove=node('button','Remove');remove.type='button';remove.setAttribute('aria-label','Remove '+row.symbol);remove.onclick=()=>{draft.symbols=draft.symbols.filter(item=>item!==row);dirty=true;renderRows();controls();};head.append(node('strong',row.symbol),mode,remove);const effective=node('p');effective.dataset.nwEffective='';box.append(head,effective);if(row.mode==='custom'){const custom=settingsUI(row.settings,changed);custom.className='nw-custom';box.append(custom);}el('symbols').append(box);}updateEffective();
 }
 function renderDraft(){el('shared').replaceChildren(settingsUI(draft.shared,changed));for(const name of ['desktop','sound','telegram'])el(name).checked=draft.channels[name];el('telegram-orders').checked=draft.telegram_orders?.enabled===true;el('telegram-buffer').value=String(draft.telegram_orders?.buffer_pips??2);renderRows();controls();}
 function renderStatus(value,unavailable=false){
  const panel=el('status'),state=value?.state,pairs=state?.pairs||[],connected=value?.connection?.connected&&value?.connection?.broker_connected!==false;
  const ready=pairs.filter(pair=>pair.state==='Monitoring new closed candles').length,active=state?.phase==='running'||state?.phase==='paused';
  let kind='checking',title='Checking status…',summary='Getting the current monitoring state from TradeTrace.';
  if(unavailable){kind='unknown';title='Status unavailable';summary='Cannot confirm monitoring right now. The server may still be running.';}
  else if(state&&!active){kind='stopped';title='Stopped';summary='No alerts are being monitored. Click Apply & start monitoring to begin.';}
  else if(active){
   const symbols=new Set(pairs.map(pair=>pair.symbol)),frames=[...new Set(pairs.map(pair=>pair.timeframe))];
   kind=state.phase==='running'&&connected&&ready>0?'monitoring':'waiting';title=kind==='monitoring'?(ready===pairs.length?'Monitoring':'Monitoring · some checks waiting'):'Waiting for data';
   summary=`${symbols.size} ${symbols.size===1?'symbol':'symbols'} · ${pairs.length} timeframe checks${frames.length?' · '+frames.join(', '):''}`;
   if(kind==='waiting')summary+=' · Armed, waiting for fresh broker data.';else if(ready<pairs.length)summary+=` · ${ready} of ${pairs.length} checks ready.`;
  }
  panel.dataset.state=kind;
  for(const [name,text] of [['status-title',title],['status-summary',summary]])if(el(name).textContent!==text)el(name).textContent=text;
  if(unavailable)el('active').textContent='Reconnect to confirm the latest state; this display does not stop server monitoring.';
 }
 function render(value){
  const key=JSON.stringify([value.connection?.account,value.connection?.server,value.connection?.terminal_data_path]);const identityKnown=!!value.connection?.account,accountChanged=identityKnown&&accountKey&&key!==accountKey;snapshot=value;
  if(!draft||identityKnown&&key!==accountKey){if(!draft||!dirty){draft=structuredClone(value.config);dirty=false;}if(identityKnown)accountKey=key;renderDraft();if(accountChanged)el('message').textContent='Account or terminal changed. Kept your shared monitoring list.'+(dirty?' Unsaved edits are kept; Apply & start to use them.':'');}
  browserSound.consume(identityKnown?key:null,value.state.events);
  document.dispatchEvent(new CustomEvent('tradetrace:no-wick-status',{detail:{connection:value.connection,events:value.state.events||[],available:true}}));
  renderTelegramAccounts(value.telegram_accounts||[]);
  const phone=value.telegram;el('telegram-status').textContent=phone?.message||'Not connected';if(document.activeElement!==el('telegram-chat')&&!el('telegram-chat').value)el('telegram-chat').value=phone?.chat_id||'';const c=value.connection,state=value.state;el('connection').textContent=(c.account?`${c.account} · ${c.server} · `:'')+c.message+(value.warning?' '+value.warning:'');
  let message=`Server state: ${state.phase}. ${state.message||''}`;

  const detail=message+(dirty?' Draft edits have not been applied.':'')+(state.queued?` ${state.queued} notification(s) queued.`:'');if(el('active').textContent!==detail)el('active').textContent=detail;renderStatus(value);
  const native=el('native');native.replaceChildren(...(state.pairs||[]).map(pair=>node('p',`${pair.symbol} · ${pair.timeframe} · ${labels[pair.direction]||pair.direction} · ${pair.state}`)));if(!state.pairs?.length)native.append(node('p','No active alert settings in this server session.'));
  const events=JSON.stringify(state.events||[]);if(events!==eventsKey){eventsKey=events;el('events').replaceChildren(...[...(state.events||[])].reverse().map(event=>{const row=node('article');row.append(node('strong',new Date(event.at).toLocaleString()+' · '+event.type),node('p',event.message));return row;}));if(!state.events?.length)el('events').append(node('p','No recent desktop alerts.'));}controls();
 }
 async function load(){if(polling||busy)return;polling=true;try{render(await api('status'));}catch(error){document.dispatchEvent(new CustomEvent('tradetrace:no-wick-status',{detail:{available:false}}));renderStatus(snapshot,true);el('connection').textContent='Status unavailable: '+error.message+'. The server may still be monitoring; check the connection.';if(snapshot)snapshot.connection.connected=false;controls();}finally{polling=false;}}
 async function action(name){if(busy||!snapshot)return;busy=true;controls();el('message').textContent=name==='save'?'Saving draft…':'Applying '+name+'…';try{const result=await api(name,{...identity(),config:config()});if(name==='save'||name==='start')dirty=false;render(result);el('message').textContent=name==='save'?'Draft saved. Active MT5 settings were not changed.':name==='test'?'Notification test queued. Check your selected channels and recent results.':'Server settings applied.';}catch(error){el('message').textContent=error.message;}finally{busy=false;controls();}}
 function addSymbols(names){const known=snapshot?.symbols||[],watch=globalThis.TerminalWatchlist,key=name=>watch?watch.symbolKey(name):name,seen=new Set(draft.symbols.map(row=>key(row.symbol))),add=[];for(const name of names){const actual=watch?watch.resolveSymbol(name,known,snapshot?.connection?.tradable_symbols||known):known.includes(name)?name:null;if(actual&&!seen.has(key(actual))){seen.add(key(actual));add.push(actual);}}if(draft.symbols.length+add.length>30){el('message').textContent='Maximum 30 symbols. Remove a row before adding more.';return;}for(const symbol of add)draft.symbols.push({symbol,mode:'shared'});if(!add.length)el('message').textContent='No additional valid broker symbols to add.';dirty=true;renderRows();controls();}
 el('search').oninput=()=>{const search=el('search').value.trim().toLowerCase();el('search-results').replaceChildren();if(!search||!draft)return;for(const symbol of snapshot.symbols.filter(symbol=>symbol.toLowerCase().includes(search)&&!draft.symbols.some(row=>row.symbol===symbol)).slice(0,25)){const button=node('button',symbol);button.type='button';button.onclick=()=>{addSymbols([symbol]);el('search').value='';el('search-results').replaceChildren();};el('search-results').append(button);}};
 el('add-current').onclick=()=>addSymbols([document.getElementById('terminal-symbol').value]);
 el('add-watchlist').onclick=()=>{try{const storage=JSON.parse(localStorage.getItem('tradetrace.terminal.v2')||'{}'),scope=JSON.stringify([snapshot.connection.server,snapshot.connection.account]);addSymbols(storage.sharedWatchlist?.watch||storage.workspaces?.[scope]?.watch||[]);}catch(error){el('message').textContent='Cannot read the browser watchlist: '+error.message;}};
 for(const name of ['desktop','sound','telegram','telegram-orders'])el(name).onchange=changed;
 el('telegram-buffer').oninput=changed;
 for(const name of ['save','start','stop','test'])el(name).onclick=()=>action(name);
 for(const button of document.querySelectorAll('[data-no-wick-alerts-open]'))button.onclick=()=>{renderStatus(null);dialog.showModal();button.closest('details')?.removeAttribute('open');load();};
 let renderedTelegramAccounts='';
 function renderTelegramAccounts(accounts){
  const key=JSON.stringify(accounts);if(key===renderedTelegramAccounts)return;
  renderedTelegramAccounts=key;
  el('account-list').replaceChildren(...accounts.map(account=>{
   const row=node('p',({0:'DEMO',1:'CONTEST',2:'LIVE'}[account.mode]||'MT5')+' · '+account.account+' · '+account.server+' ');
   const remove=node('button','Remove');remove.type='button';remove.onclick=()=>accountAction('remove',account.id);
   row.append(remove);return row;
  }));
 }
 async function accountAction(action,account_id){
  if(busy||!snapshot)return;busy=true;controls();
  try{
   render(await api('telegram-account-'+action,{...identity(),account_id}));
   el('telegram-result').textContent=action==='save'?'MT5 account registered. Use /accounts in Telegram.':'MT5 account removed from Telegram.';
  }catch(error){el('telegram-result').textContent=error.message;}
  finally{busy=false;controls();}
 }
 el('account-register').onclick=()=>accountAction('save');
 async function phoneAction(name){
  if(busy||!snapshot)return;busy=true;controls();el('telegram-result').textContent='Working…';
  try{const result=await api('telegram-'+name,{...identity(),token:el('telegram-token').value,chat_id:el('telegram-chat').value});render(result);
   if(name==='find'){el('telegram-chats').replaceChildren(...(result.chats||[]).map(chat=>{const button=node('button',chat.name+' · '+chat.id);button.type='button';button.onclick=()=>{el('telegram-chat').value=chat.id;el('telegram-chats').replaceChildren();};return button;}));el('telegram-result').textContent=result.chats?.length?'Choose your private chat above.':'No private chat found. Open your bot on your phone, press Start, then try again. Use a dedicated bot without a webhook.';}
   else{el('telegram-token').value='';el('telegram-chats').replaceChildren();el('telegram-result').textContent=name==='demo-test'?'Demo approval card queued. Review it in Telegram.':name==='test'?'Test queued. Check your phone and recent alert results.':name==='save'?'Connection saved. Send a test, then enable Telegram above and Apply & start.':'Connection forgotten. Future Telegram delivery is disabled until you reconnect.';if(name==='forget')el('telegram-chat').value='';}
  }catch(error){el('telegram-result').textContent=error.message;}finally{busy=false;controls();}
 }
 for(const name of ['find','save','test','demo-test','forget'])el('telegram-'+name).onclick=()=>phoneAction(name);
 dialog.addEventListener('close',()=>{el('telegram-token').value='';el('telegram-chats').replaceChildren();});
 el('close').onclick=()=>dialog.close();dialog.addEventListener('cancel',()=>{});
 setInterval(()=>{if(dialog.open||browserSound.enabled||(!document.hidden&&!document.getElementById('terminal-pane').hidden))load();},3000);
 if(browserSound.enabled)load();
})();
