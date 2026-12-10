/* Trading workspace. All charts, drawings, settings and quotes stay local. */
(() => {
  'use strict';
  const el=name=>document.getElementById('terminal-'+name), A=window.TerminalAnalysis, L=window.LightweightCharts;
  if(!L||!A){el('status').textContent='Chart library did not load. Restart the app and refresh.';return;}
  const W=window.TerminalWatchlist;
  if(!W){el('status').textContent='Watchlist did not load. Restart the app and refresh.';return;}
  let replayMode=false,replaySession=null,replayBusy=false,replayRequest=0,replayTimer=null,replayEpoch=0;
  let replaySelection=null,replayLiveSelection=null,replayClock=null,replayStartClock=null,replayNavigation=0;
  let replayPicking=false,replayPickerPointer=null,replayPickerNotice='';
  let replayBrowseBars=[],replayBrowseKey='',replayPickerView=null;
  let replayEarlierBusy=false,replayEarlierRequest=0,replayEarlierTimer,replayEarlierEnd='',replayEarlierRetryAt=0;
  const liveHistoryCache=new Map();
  let liveEarlierBusy=false,liveEarlierRequest=0,liveEarlierTimer;
  el('practice').onclick=()=>replayMode?leaveReplay():enterReplay();
  const storageKey='tradetrace.terminal.v2';
  let saved={};try{saved=JSON.parse(localStorage.getItem(storageKey)||'{}');if(!saved||typeof saved!=='object'||Array.isArray(saved))saved={};}catch(_){saved={};}
  const sharedDrawings=A.shareDrawingSymbols(A.shareDrawingAccounts(saved.workspaces,saved.sharedDrawings),W.symbolKey);
  const sharedWatchlist=W.shareAccounts(saved.workspaces,saved.sharedWatchlist);
  let sharedWatchlistInitialized=!!saved.sharedWatchlist||Object.values(saved.workspaces||{}).some(workspace=>Array.isArray(workspace?.watch));
  const sessionChoices=[['sydney','Sydney'],['tokyo','Tokyo'],['london','London'],['new-york','New York']];
  const sessionControls=['sessions',...sessionChoices.map(([id])=>'session-'+id)];
  const indicators=['sma','ema','bb','rsi','macd','volume-indicator','no-wick',...sessionControls];
  let noWickMarkers=null,noWickKey='';
  let chart, main, overlays={}, primitive, priceLines=[], market=null, bars=[], symbols=[],tradableSymbols=[], quotes={}, scope='offline';
  let nextAutoConnect=0,autoReconnectBlocked=false;
  let loading=false, connecting=false, running=false, revision=0, ticketRevision=0, preview=null, submitting=false, reviewing=false, tool='cursor', pending=null, lastChartKey='', expiryTimer;
  let state={...sharedWatchlist,drawings:sharedDrawings,alerts:[],views:{}};
  let notificationDrawingTimer,notificationDrawingSync='',notificationDrawingBusy=false;
  function queueNotificationDrawings(delay=400){clearTimeout(notificationDrawingTimer);notificationDrawingTimer=setTimeout(syncNotificationDrawings,delay);}
  async function syncNotificationDrawings(){
    if(notificationDrawingBusy){queueNotificationDrawings();return;}
    const drawings={};
    for(const [key,items] of Object.entries(state.drawings)){
      let parts;try{parts=JSON.parse(key);}catch(_){continue;}
      if(!Array.isArray(parts)||parts[0]!=='shared'||parts.length!==2||typeof parts[1]!=='string'||!Array.isArray(items))continue;
      drawings[W.symbolKey(parts[1])]=items.filter(item=>['level','trend','rectangle','fib','long-position','short-position'].includes(item?.type));
    }
    const payload=JSON.stringify(drawings);if(payload===notificationDrawingSync)return;
    notificationDrawingBusy=true;
    try{await call('no-wick-alerts/drawings',{drawings});notificationDrawingSync=payload;el('save-state').textContent='Saved locally · notification drawings synced';}
    catch(_){el('save-state').textContent='Saved locally · notification drawings waiting to sync';queueNotificationDrawings(10000);}
    finally{notificationDrawingBusy=false;}
  }
  let chartReviewId='',chartReviewLines=[],chartReviewLineKey='',chartReviewFit=false,chartReviewOpening=false;
  let eaState=null;
  let draftTemplateSource=null;
  let conditionDrag=null;
  let orderDrag=null,editingPosition=null,editingOrder=null,draftPriceLines=[],draftSymbol='';
  const ticketHandleNodes=new Map(),brokerHandleNodes=new Map();
  let ticketDraftHidden=saved.ticketDraftHidden===true;
  let closeToken=null,closePosition=null,cancelOrder=null,closeOperation='close',closeRevision=0,closeLoading=false,closing=false,closeExpiryTimer;
  let bulkCloseToken=null,bulkCloseRevision=0,bulkCloseTimer,bulkCloseReviewing=false;const bulkCloseCells=new Map();
  let hoveredDrawingHandle=-1;
  let selectedDrawing=-1,selectedDrawingAnchor=null,drawingDrag=null,zoneDrag=null,selectedPriceLines=[];
  let priceAlertDrag=null,priceAlertContext=null;
  const priceAlertHits=new Map();
  let ticketEstimate=null,ticketEstimateKey='',ticketEstimateContext='',ticketEstimateVersion=0,ticketEstimateTimer,ticketEstimateAt=0,ticketEstimatePending=false,ticketEstimateError='';
  let tradeTab='open',closedLoading=false,closedAt=0,closedScope='';
  let liveEquity=null;
  let sidebarTab='order',normalOrderSizing=null;
  const normalOrderMode=()=>sidebarTab==='order'&&!el('setup-builder').open;
  function renderEquity(data=null){
    const summary=el('open-pnl');
    if(!data||!Array.isArray(data.positions))summary.textContent='Open P/L —';
    else{
      const values=data.positions.map(position=>Number(position.profit));
      if(values.some(value=>!Number.isFinite(value)))summary.textContent='Open P/L unavailable';
      else{
        const profit=values.filter(value=>value>0).reduce((sum,value)=>sum+value,0),loss=values.filter(value=>value<0).reduce((sum,value)=>sum+value,0),net=profit+loss;
        const amount=value=>(value<0?'−':'+')+Math.abs(value).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
        summary.replaceChildren(text('span','Profit '+amount(profit),'gain'),text('span',' · '),text('span','Loss '+amount(loss),'loss'),text('strong',' · Net '+amount(net)+' '+(data.currency||''),net<0?'loss':'gain'));
      }
    }
    if(data&&Number.isFinite(data.equity))liveEquity={scope,value:data.equity,currency:data.currency||'',checked:Date.now()};
    const value=liveEquity?.scope===scope?liveEquity:null,node=el('equity');
    if(!value){node.textContent='Equity —';node.title='Connect MT5 to see account equity.';return;}
    const label=replayMode?'Last live equity':!market||!running?'Last equity':'Equity';
    node.textContent=label+' '+value.value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+value.currency;
    node.title='MT5 account equity · updated '+new Date(value.checked).toLocaleTimeString()+(replayMode?' · Live account polling is paused during replay.':'');
  }
  let planEstimate=null,planEstimateKey='',planEstimateContext='',planEstimateRevision=0,planEstimateTimer,planEstimatePending=false,planEstimateAt=0;
  const workspaceKey=()=>JSON.stringify([scope,el('symbol').value,el('timeframe').value,...(replayMode?['replay',replayEpoch]:[])]);
  const drawingKey=()=>JSON.stringify([replayMode?scope:'shared',replayMode?el('symbol').value:W.symbolKey(el('symbol').value),...(replayMode?['replay',replayEpoch]:[])]);
  const status=message=>{el('status').textContent=message;};
  const text=(tag,value,className)=>{const node=document.createElement(tag);node.textContent=value;if(className)node.className=className;return node;};
  const safeList=value=>Array.isArray(value)?value:[];
  function persist(){
    const durable={...state,drawings:Object.fromEntries(Object.entries(state.drawings).filter(([key])=>!key.includes('"replay"'))),views:Object.fromEntries(Object.entries(state.views).filter(([key])=>!key.includes('"replay"')))};
    saved.settings=layout();saved.workspaces={...(saved.workspaces||{}),[scope]:durable};
    saved.sharedDrawings=durable.drawings;
    Object.assign(sharedWatchlist,W.snapshot(state));saved.sharedWatchlist=W.snapshot(state);
    try{localStorage.setItem(storageKey,JSON.stringify(saved));el('save-state').textContent='Saved locally';}
    catch(_){el('save-state').textContent='Storage full or unavailable — changes are temporary';}
    queueNotificationDrawings();
  }
  const panelDefaults={watch:190,ticket:260,activity:170};
  let panelSizes={...panelDefaults},panelDrag=null;
  for(const name of Object.keys(panelDefaults))if(Number.isFinite(saved.panelSizes?.[name]))panelSizes[name]=saved.panelSizes[name];
  const smallPanels=()=>matchMedia('(max-width:800px)').matches;
  function panelLimits(name){
    if(name==='activity')return [95,Math.max(95,Math.min(420,(el('pane').clientHeight||innerHeight-100)*.45))];
    return name==='watch'?[130,Math.max(130,Math.min(400,innerWidth*.28))]:[210,Math.max(210,Math.min(460,innerWidth*.35))];
  }
  function sizePanels(){
    for(const name of Object.keys(panelDefaults)){
      const [min,max]=panelLimits(name),size=Math.round(Math.max(min,Math.min(max,panelSizes[name])));
      el('pane').style.setProperty(name==='activity'?'--activity-height':`--${name}-width`,size+'px');
      const handle=el('resize-'+name);handle.setAttribute('aria-valuemin',Math.round(min));handle.setAttribute('aria-valuemax',Math.round(max));handle.setAttribute('aria-valuenow',size);
    }
    for(const [name,css] of [['watch','watch'],['ticket','ticket']])el('toggle-'+name).setAttribute('aria-expanded',String(smallPanels()?el('pane').classList.contains('mobile-'+css+'-open'):!el('pane').classList.contains(css+'-collapsed')));
  }
  function savePanels(){saved.panelSizes={...panelSizes};saved.panelCollapsed={watch:el('pane').classList.contains('watch-collapsed'),ticket:el('pane').classList.contains('ticket-collapsed')};persist();}
  for(const name of ['watch','ticket']){
    el('pane').classList.toggle(name+'-collapsed',saved.panelCollapsed?.[name]===true);
    el('toggle-'+name).onclick=()=>{const cls=smallPanels()?'mobile-'+name+'-open':name+'-collapsed';el('pane').classList.toggle(cls);if(smallPanels())el('pane').classList.remove('mobile-'+(name==='watch'?'ticket':'watch')+'-open');sizePanels();savePanels();};
  }
  for(const name of Object.keys(panelDefaults)){
    const handle=el('resize-'+name);
    handle.onpointerdown=event=>{if(event.button!==0)return;panelDrag={name,start:name==='activity'?event.clientY:event.clientX,value:Number(handle.getAttribute('aria-valuenow')),pointerId:event.pointerId};handle.setPointerCapture(event.pointerId);handle.classList.add('is-resizing');document.body.classList.add('terminal-resizing');document.body.style.cursor=name==='activity'?'row-resize':'col-resize';event.preventDefault();};
    handle.onpointermove=event=>{if(panelDrag?.name!==name)return;const delta=(name==='activity'?event.clientY:event.clientX)-panelDrag.start;const [min,max]=panelLimits(name);panelSizes[name]=Math.max(min,Math.min(max,panelDrag.value+(name==='watch'?delta:-delta)));sizePanels();};
    const finish=event=>{if(panelDrag?.name!==name)return;if(event.type==='pointercancel')panelSizes[name]=panelDrag.value;panelDrag=null;handle.classList.remove('is-resizing');document.body.classList.remove('terminal-resizing');document.body.style.cursor='';if(handle.hasPointerCapture(event.pointerId))handle.releasePointerCapture(event.pointerId);sizePanels();savePanels();};
    handle.onpointerup=finish;handle.onpointercancel=finish;
    handle.ondblclick=()=>{panelSizes[name]=panelDefaults[name];sizePanels();savePanels();};
    handle.onkeydown=event=>{const vertical=name!=='activity';if(!(vertical?['ArrowLeft','ArrowRight','Home','End']:['ArrowUp','ArrowDown','Home','End']).includes(event.key))return;event.preventDefault();const [min,max]=panelLimits(name);panelSizes[name]=event.key==='Home'?min:event.key==='End'?max:Number(handle.getAttribute('aria-valuenow'))+((event.key==='ArrowRight'&&name==='watch')||((event.key==='ArrowLeft'||event.key==='ArrowUp')&&name!=='watch')?10:-10);sizePanels();savePanels();};
  }
  new ResizeObserver(()=>{if(!el('pane').hidden)sizePanels();}).observe(el('pane'));
  window.addEventListener('resize',sizePanels);sizePanels();
  function layout(){return {symbol:el('symbol').value,timeframe:el('timeframe').value,style:el('style').value,indicators:Object.fromEntries(indicators.map(name=>[name,el(name).checked]))};}
  function applyLayout(value){
    if(!value||typeof value!=='object')return;
    const resolved=resolveBrokerSymbol(value.symbol);if(resolved)el('symbol').value=resolved;
    if(validInterval(value.timeframe)){if(![...el('timeframe').options].some(o=>o.value===value.timeframe))el('timeframe').append(new Option(intervalName(value.timeframe),value.timeframe));el('timeframe').value=value.timeframe;}
    renderIntervals();
    if(['candles','line'].includes(value.style))el('style').value=value.style;
    for(const name of indicators)if(typeof value.indicators?.[name]==='boolean')el(name).checked=value.indicators[name];
  }
  const intervalLimits={S:60,M:1440,H:168,D:365,W:52,MN:12};
  const intervalUnits={S:['Seconds','second','s',1],M:['Minutes','minute','m',60],H:['Hours','hour','h',3600],D:['Days','day','D',86400],W:['Weeks','week','W',604800],MN:['Months','month','M',2629800]};
  const validInterval=code=>{const match=/^(MN|S|M|H|D|W)([1-9][0-9]{0,3})$/.exec(code||'');return match&&Number(match[2])<=intervalLimits[match[1]];};
  const intervalParts=code=>/^(MN|S|M|H|D|W)([1-9][0-9]*)$/.exec(code);
  const intervalLabel=code=>{const [,unit,n]=intervalParts(code);return n==='1'&&['D','W','MN'].includes(unit)?intervalUnits[unit][2]:n+intervalUnits[unit][2];};
  const intervalName=code=>{const [,unit,n]=intervalParts(code);return `${n} ${intervalUnits[unit][1]}${n==='1'?'':'s'}`;};
  const intervalDefaults={S:[1,5,10,15,30,45],M:[1,2,3,4,5,6,10,12,15,20,30,45],H:[1,2,3,4,6,8,12],D:[1],W:[1],MN:[1,3,6,12]};
  let customIntervals=safeList(saved.customIntervals).filter(validInterval),favoriteIntervals=safeList(saved.favoriteIntervals||['M1','M5','M15','M30','H1','H4','D1','W1']).filter(validInterval);
  function renderIntervals(){
    const current=el('timeframe').value||'M5';
    const codes=[...new Set([...Object.entries(intervalDefaults).flatMap(([unit,counts])=>counts.map(n=>unit+n)),...customIntervals,...(validInterval(current)?[current]:[])])];
    el('timeframe').replaceChildren(...codes.map(code=>new Option(intervalName(code),code)));el('timeframe').value=current;
    const buttonFor=code=>{const button=text('button',intervalLabel(code));button.type='button';button.dataset.interval=code;button.title=intervalName(code);button.classList.toggle('selected',current===code);button.setAttribute('aria-pressed',String(current===code));button.onclick=()=>chooseInterval(code);return button;};
    el('interval-favorites').replaceChildren(...[...new Set([...favoriteIntervals,...(!favoriteIntervals.includes(current)?[current]:[])])].map(buttonFor));
    el('interval-groups').replaceChildren(...Object.entries(intervalUnits).map(([unit,info])=>{
      const group=document.createElement('details');group.open=true;const title=text('summary',info[0].toUpperCase());group.append(title);
      const selectedCodes=codes.filter(code=>intervalParts(code)[1]===unit).sort((a,b)=>Number(intervalParts(a)[2])-Number(intervalParts(b)[2]));
      for(const code of selectedCodes){const row=text('div','','terminal-interval-row'),button=buttonFor(code);button.textContent=intervalName(code);const star=text('button',favoriteIntervals.includes(code)?'★':'☆','terminal-interval-star');star.type='button';star.title=(favoriteIntervals.includes(code)?'Unpin ':'Pin ')+intervalName(code);star.setAttribute('aria-label',star.title);star.setAttribute('aria-pressed',String(favoriteIntervals.includes(code)));star.onclick=()=>{if(favoriteIntervals.includes(code))favoriteIntervals=favoriteIntervals.filter(v=>v!==code);else if(favoriteIntervals.length<16)favoriteIntervals.push(code);else{el('custom-error').textContent='You can pin up to 16 favorite intervals.';return;}saved.favoriteIntervals=favoriteIntervals;persist();renderIntervals();};row.append(button,star);group.append(row);}return group;
    }));
  }
  function chooseInterval(code){
    if(!validInterval(code))return;if(![...el('timeframe').options].some(o=>o.value===code))el('timeframe').append(new Option(intervalName(code),code));
    el('timeframe').value=code;el('interval-menu').open=false;renderIntervals();selectionChanged();chart?.applyOptions({timeScale:{secondsVisible:code.startsWith('S'),timeVisible:!code.startsWith('MN')&&!code.startsWith('W')&&!code.startsWith('D')}});
  }
  el('custom-toggle').onclick=()=>{el('custom-interval').hidden=!el('custom-interval').hidden;};
  el('custom-unit').onchange=()=>{el('custom-count').max=intervalLimits[el('custom-unit').value];};
  el('custom-interval').onsubmit=event=>{event.preventDefault();const code=el('custom-unit').value+el('custom-count').value;if(!validInterval(code)){el('custom-error').textContent='Enter a whole interval within the selected unit’s limit.';return;}if(customIntervals.length>=30&&!customIntervals.includes(code)){el('custom-error').textContent='Maximum 30 custom intervals.';return;}if(!customIntervals.includes(code))customIntervals.push(code);saved.customIntervals=customIntervals;el('custom-error').textContent='';chooseInterval(code);};
  document.addEventListener('pointerdown',event=>{if(!event.target.closest('.terminal-interval-picker'))el('interval-menu').open=false;});
  el('interval-menu').addEventListener('keydown',event=>{if(event.key==='Escape'){el('interval-menu').open=false;event.stopPropagation();}});
  renderIntervals();
  applyLayout(saved.settings);
  function invalidate(clear=true){ticketRevision++;preview=null;clearTimeout(expiryTimer);el('submit').hidden=true;if(clear)el('order-summary').replaceChildren();updateTicket();}
  function quoteTimestamp(data){return data?.quote_time_utc??data?.quote_time;}
  let noWickChecklistScope='';
  function clearNoWickChecklist(){
    for(const input of el('no-wick-checklist').querySelectorAll('input'))input.checked=false;
  }
  function noWickM5Readout(fresh){
    const candle=fresh&&Number.isFinite(market?.closed_m5?.closed_at)?market.closed_m5:null;
    const direction=A.noWickDirection(candle);
    const opposing=direction===(el('side').value==='BUY'?'BEAR':'BULL');
    let message='Last closed M5: unavailable';
    if(candle){
      const closed=new Date(candle.closed_at*1000).toISOString().slice(11,16)+' UTC';
      const label=opposing?'Opposing '+(direction==='BEAR'?'bearish':'bullish')+' No Wick':'No opposing No Wick';
      message='Last closed M5 ('+closed+'): '+label;
    }
    return {message,opposing};
  }
  function liveQuoteFresh(){
    const age=Date.now()/1000-quoteTimestamp(market);
    return age>=-5&&age<=30;
  }
  function renderNoWickM5(fresh){
    const readout=el('no-wick-m5-status'), {message,opposing}=noWickM5Readout(fresh);
    if(readout.textContent!==message)readout.textContent=message;
    readout.classList.toggle('loss',opposing);
  }
  el('no-wick-checklist').ontoggle=()=>{if(el('no-wick-checklist').open)renderNoWickM5(liveQuoteFresh());};
  function updateTicket(){
    const checklistScope=JSON.stringify([scope,el('symbol').value,el('side').value]);
    if(checklistScope!==noWickChecklistScope){
      noWickChecklistScope=checklistScope;
      clearNoWickChecklist();
    }
    el('no-wick-checklist').hidden=!!(replayMode||editingOrder||editingPosition);
    renderMonitorList();
    el('setup-new').disabled=conditionBusy||submitting||reviewing||closing;
    el('condition-start').disabled=replayMode||!conditionDraftValid||conditionBusy||submitting||reviewing||closing;
    renderConditionComparison();
    el('condition-stop').disabled=!serverMonitorActive()&&!conditionBusy;
    const fresh=liveQuoteFresh();
    if(el('no-wick-checklist').open)renderNoWickM5(fresh);
    let blocker=replayMode?'Exit Replay to review a broker order.':!market?'Connect MT5 and wait for chart prices.':!fresh?(quoteTimestamp(market)>Date.now()/1000+5?'Confirming the broker clock from fresh ticks. Keep MT5 connected.':'Waiting for a fresh broker quote. Check MT5 connection and whether the market is open.'):manualExpiryError()|| (invalidCustomSizing()?'Enter an equity risk percentage from 0.01 to 100.':submitting?'The current order is being submitted. Check its result before placing another.':reviewing?'Reviewing this order…':closing?'Finish the current position close or cancellation first.':'');
    if(!blocker&&autoDraftSizing()&&(!ticketEstimate?.auto_volume||ticketEstimate.key!==ticketEstimateKey||!!ticketEstimateError)){
      blocker=!(Number(entryReference())>0)?'Enter a pending entry price to calculate lots.':!(Number(el('sl').value)>0)?'Add a stop loss to calculate '+equitySizingLabel()+' sizing.':ticketEstimateError||'Calculating '+equitySizingLabel()+' lots from your entry and stop loss…';
    }
    el('preview').disabled=!!blocker;el('preview').title=blocker||'Review the order before confirming it.';
    const explanation=el('review-blocker');explanation.hidden=!blocker;if(explanation.textContent!==blocker)explanation.textContent=blocker;
    el('alert-add').disabled=replayMode||!market;updateCloseButtons();
  }
  function cancelClose(hide=true){
    closeRevision++;clearTimeout(closeExpiryTimer);closeToken=null;closePosition=null;cancelOrder=null;closeLoading=false;el('close-confirm').hidden=true;
    if(hide)el('close-review').hidden=true;
  }
  function updateCloseButtons(){document.querySelectorAll('.terminal-close-action,.terminal-cancel-action,.terminal-symbol-close-action').forEach(button=>button.disabled=!market||closing||closeLoading||submitting);el('close-all').disabled=!market?.positions?.length||closing||closeLoading||submitting;}
  function dismissBulkClose(){
    if(closing)return;bulkCloseRevision++;bulkCloseToken=null;clearTimeout(bulkCloseTimer);if(bulkCloseReviewing){bulkCloseReviewing=false;closeLoading=false;}el('bulk-close-dialog').close();updateCloseButtons();
  }
  for(const name of ['dismiss','cancel'])el('bulk-close-'+name).onclick=dismissBulkClose;
  el('bulk-close-dialog').addEventListener('cancel',event=>{event.preventDefault();dismissBulkClose();});
  async function reviewBulkClose(symbol=null){
    if(!market||closing||closeLoading||submitting)return;cancelClose();bulkCloseRevision++;const version=bulkCloseRevision,reviewScope=scope;bulkCloseToken=null;clearTimeout(bulkCloseTimer);bulkCloseReviewing=true;closeLoading=true;bulkCloseCells.clear();
    el('bulk-close-heading').textContent=symbol?'Close positions · '+symbol:'Close all positions';el('bulk-close-summary').textContent='Checking the current account and exact position tickets…';el('bulk-close-rows').replaceChildren();el('bulk-close-status').textContent='No close requests have been sent.';el('bulk-close-confirm').hidden=true;el('bulk-close-cancel').textContent='Cancel';if(!el('bulk-close-dialog').open)el('bulk-close-dialog').showModal();updateCloseButtons();
    try{
      const result=await call('terminal/bulk-close-preview',{scope:symbol?'SYMBOL':'ALL',...(symbol?{symbol}:{}),expected_account:market.account,expected_server:market.server});
      if(version!==bulkCloseRevision)return;if(scope!==reviewScope)throw Error('Account changed. Close this review and review again.');bulkCloseToken=result.preview;
      el('bulk-close-summary').textContent=`${result.demo?'DEMO':'LIVE'} ${result.account} / ${result.server} · ${result.positions.length} ${result.positions.length===1?'position':'positions'} · ${displayLots(result.lots)} lots across symbols · Current combined profit ${Number(result.profit).toFixed(2)} ${result.currency}`;
      for(const position of result.positions){const row=document.createElement('tr');for(const value of [position.ticket,position.symbol,position.side,displayLots(position.volume),Number(position.profit).toFixed(2)+' '+result.currency])row.append(text('td',value));const cell=text('td','Ready for review');bulkCloseCells.set(String(position.ticket),cell);row.append(cell);el('bulk-close-rows').append(row);}
      el('bulk-close-status').textContent='Review the account and tickets, then confirm. This review expires in 60 seconds. Each position is sent at most once; no automatic retries.';el('bulk-close-confirm').textContent=`Confirm close ${result.positions.length} reviewed ${result.positions.length===1?'position':'positions'}`;el('bulk-close-confirm').hidden=false;
      bulkCloseTimer=setTimeout(()=>{if(bulkCloseToken===result.preview){bulkCloseToken=null;el('bulk-close-confirm').hidden=true;el('bulk-close-status').textContent='Review expired. Close this screen and review again.';}},result.expires_in*1000);
    }catch(error){if(version===bulkCloseRevision)el('bulk-close-status').textContent=error.message;}
    finally{if(version===bulkCloseRevision){bulkCloseReviewing=false;closeLoading=false;updateCloseButtons();}}
  }
  el('close-all').onclick=()=>reviewBulkClose();
  el('bulk-close-confirm').onclick=async()=>{
    if(!bulkCloseToken||closing||submitting||closeLoading)return;const token=bulkCloseToken;bulkCloseToken=null;clearTimeout(bulkCloseTimer);closing=true;el('bulk-close-confirm').hidden=true;el('bulk-close-cancel').disabled=true;el('bulk-close-dismiss').disabled=true;for(const cell of bulkCloseCells.values())cell.textContent='Waiting for broker result…';el('bulk-close-status').textContent='Closing reviewed positions once. Wait for the broker results; do not submit another close.';updateCloseButtons();updateTicket();
    try{
      const result=await call('terminal/bulk-close-submit',{preview:token}),names={closed:'Closed',already_closed:'Already closed',partial:'Partially closed',submitted:'Submitted · verify in MT5',rejected:'Broker rejected',unknown:'Unknown · check MT5',not_sent:'Not sent'};
      for(const item of result.results){const cell=bulkCloseCells.get(String(item.ticket));if(cell){cell.textContent=(names[item.status]||item.status)+(item.remaining_volume>0?' · '+displayLots(item.remaining_volume)+' lots remaining':'')+(item.message?' · '+item.message:'');cell.dataset.result=item.status;}}
      el('bulk-close-status').textContent=`Finished · ${result.results.filter(item=>item.status==='closed'||item.status==='already_closed').length} of ${result.results.length} positions confirmed closed. ${result.message}`;
    }catch(error){for(const cell of bulkCloseCells.values())cell.textContent='Outcome not verified · check MT5';el('bulk-close-status').textContent=error.message+' Check MT5 for the result of each reviewed position. Do not automatically retry.';}
    finally{closing=false;el('bulk-close-cancel').disabled=false;el('bulk-close-cancel').textContent='Done';el('bulk-close-dismiss').disabled=false;updateCloseButtons();updateTicket();refresh();}
  };
  async function reviewClose(position){
    if(closing||closeLoading||submitting)return;cancelClose();closeOperation='close';el('close-heading').textContent=`Close position · ${market?.demo?'DEMO':'LIVE'}`;el('close-confirm').textContent='Confirm close entire position';closeLoading=true;closePosition={...position};const version=closeRevision;
    el('close-review').hidden=false;el('close-summary').textContent=`Review closing #${position.ticket} · ${position.symbol} · ${position.type===0?'BUY':'SELL'} · entire ${position.volume} lots.`;
    el('close-status').textContent='Checking the position and current broker quote…';el('close-cancel').disabled=false;el('close-cancel').textContent='Cancel';updateCloseButtons();
    try{
      const result=await call('terminal/close-preview',{position:position.ticket});if(version!==closeRevision)return;
      closeToken=result.preview;const r=result.request;
      el('close-summary').textContent=`${result.demo===false?'LIVE':result.demo===true?'DEMO':market?.demo?'DEMO':'LIVE'} ${result.account} / ${result.server} · Close #${r.position} · ${r.symbol} · entire ${r.volume} lots at market (current closing quote ${r.price}).`;
      el('close-status').textContent='Execution price can change. This review expires in 60 seconds.';el('close-confirm').hidden=false;
      closeExpiryTimer=setTimeout(()=>{if(closeToken===result.preview){cancelClose(false);el('close-status').textContent='Review expired. Select Close on the position again.';}},result.expires_in*1000);
    }catch(error){if(version===closeRevision)el('close-status').textContent=error.message;}
    finally{if(version===closeRevision){closeLoading=false;updateCloseButtons();}}
  }
  async function reviewCancel(order){
    if(closing||closeLoading||submitting)return;cancelClose();closeOperation='cancel';cancelOrder={...order};closeLoading=true;const version=closeRevision;
    el('close-review').hidden=false;el('close-review').scrollIntoView({block:'nearest'});el('close-heading').textContent=`Cancel pending order · ${market?.demo?'DEMO':'LIVE'}`;el('close-confirm').textContent='Confirm cancel pending order';el('close-cancel').textContent='Go back';el('close-cancel').disabled=false;
    el('close-summary').textContent=`Cancel pending #${order.ticket} · ${order.symbol} · ${order.volume} lots at ${order.price}.`;
    el('close-status').textContent='Checking the order is still pending…';updateCloseButtons();
    try{const result=await call('terminal/cancel-preview',{order:order.ticket});if(version!==closeRevision)return;closeToken=result.preview;
      el('close-summary').textContent=`${result.demo===false?'LIVE':result.demo===true?'DEMO':market?.demo?'DEMO':'LIVE'} ${result.account} / ${result.server} · Cancel pending #${result.request.order} · ${result.request.symbol}.`;
      el('close-status').textContent='The order may fill before cancellation reaches the broker. Review expires in 60 seconds.';el('close-confirm').hidden=false;
      closeExpiryTimer=setTimeout(()=>{if(closeToken===result.preview){cancelClose(false);el('close-status').textContent='Cancellation review expired. Review the pending order again.';}},result.expires_in*1000);
    }catch(error){if(version===closeRevision)el('close-status').textContent=error.message;}finally{if(version===closeRevision){closeLoading=false;updateCloseButtons();}}
  }
  el('close-cancel').onclick=()=>{if(!closing){cancelClose();updateCloseButtons();}};
  el('close-confirm').onclick=async()=>{
    if(!closeToken||closing||submitting)return;const token=closeToken,operation=closeOperation;closeToken=null;clearTimeout(closeExpiryTimer);closing=true;el('close-confirm').hidden=true;el('close-cancel').disabled=true;updateCloseButtons();updateTicket();
    el('close-status').textContent=operation==='cancel'?'Submitting cancellation once. Wait for the broker result.':'Submitting closure once. Wait for the broker result; do not retry automatically.';
    try{
      const result=await call('terminal/submit',{preview:token});
      const remaining=Number.isFinite(result.remaining_volume)?` Remaining open volume: ${result.remaining_volume} lots.`:' Remaining volume not yet verified.';
      el('close-status').textContent=operation==='cancel'?`Broker result ${result.retcode}: ${result.comment}. Check pending orders and open positions for final cancellation status. ${result.message}`:`Broker result ${result.retcode}: ${result.comment}. Executed ${result.volume} lots at ${result.price}. Order ${result.order}, deal ${result.deal}.${remaining} ${result.message}`;
    }catch(error){el('close-status').textContent=error.message+' Check MT5 positions and history before trying another close.';}
    finally{closing=false;closePosition=null;cancelOrder=null;el('close-cancel').disabled=false;el('close-cancel').textContent='Dismiss';updateCloseButtons();updateTicket();refresh();}
  };
  async function call(route,body={}){
    if(replayMode&&(/^terminal\/(?:.*preview|.*submit)$/.test(route)||route==='terminal/conditions/start'))
      throw Error('Switch to Live mode to use broker orders or start automation.');
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),route.startsWith('terminal/bulk-close')?120000:20000);
    try{const response=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Replay-Token':document.querySelector('meta[name="replay-token"]').content},body:JSON.stringify(body),signal:controller.signal});
      const value=await response.json();if(!response.ok)throw Error(value.error||'Request failed');return value;
    }catch(error){if(error.name==='AbortError')throw Error('Request timed out. For order submission, check MT5 positions/history before retrying.');throw error;}finally{clearTimeout(timeout);}
  }
  function inferredKind(){
    if(el('order-kind').value==='MARKET')return 'MARKET';
    const price=Number(el('order-price').value),side=el('side').value,quote=side==='BUY'?market?.ask:market?.bid;
    if(!Number.isFinite(price)||price<=0||!Number.isFinite(quote)||price===quote)return null;
    return side==='BUY'?(price<quote?'LIMIT':'STOP'):(price>quote?'LIMIT':'STOP');
  }
  const entryReference=()=>editingPosition?editingPosition.price_open:el('order-kind').value==='MARKET'?(el('side').value==='BUY'?market?.ask:market?.bid):Number(el('order-price').value);
  function seedPendingEntry(){
    if(!market||el('order-kind').value==='MARKET'||Number(el('order-price').value)>0)return;
    const side=el('side').value,quote=side==='BUY'?market.ask:market.bid,gap=Math.max(market.stops_distance||0,(market.tick_size||10**-market.digits)*2);
    el('order-price').value=planPrice(quote+(side==='BUY'?1:-1)*gap).toFixed(market.digits);
  }
  function draftLevels(){
    if(replayMode||ticketDraftHidden||!market||!main||!el('show-ticket').checked)return [];
    return [{field:'order-price',title:el('order-kind').value==='MARKET'?'Market entry':'Draft entry',color:'#e4bd70'}, {field:'sl',title:'Stop loss',color:'#ef7385'},{field:'tp',title:'Take profit',color:'#43c9a0'}].flatMap(level=>{
      const price=level.field==='order-price'?entryReference():Number(el(level.field).value);
      return Number.isFinite(price)&&price>0?[{...level,price,y:main.priceToCoordinate(price)}]:[];
    });
  }
  function dragProtectionPrice(field,price){
    if(field==='order-price')return planPrice(price);
    const reference=el('order-kind').value==='MARKET'?(el('side').value==='BUY'?market.bid:market.ask):entryReference();
    const tick=market.tick_size||10**-market.digits,gap=Math.max(market.stops_distance||0,tick)+tick;
    const below=el('side').value==='BUY'?field==='sl':field==='tp';
    return planPrice(Math.max(tick,below?Math.min(price,reference-gap):Math.max(price,reference+gap)));
  }
  function startTicketDrag(event,field,addY=null){
    if(!market||submitting||closing||event.button!==0||(editingPosition&&field==='order-price'))return;
    // Ticket handles must remain draggable even when a drawing tool is active.
    if(tool!=='cursor')setTool('cursor');
    const original=el(field).value,originalMode=el('order-kind').value;
    if(field==='order-price'&&originalMode==='MARKET'){const price=entryReference();el('order-kind').value='PENDING';el('order-price').value=price.toFixed(market.digits);}
    if(addY!==null){const price=main.coordinateToPrice(addY);if(price>0)el(field).value=dragProtectionPrice(field,price).toFixed(market.digits);}
    const pointerPrice=main.coordinateToPrice(pointerPoint(event).y),levelPrice=Number(el(field).value);
    if(!Number.isFinite(pointerPrice)||!Number.isFinite(levelPrice)||levelPrice<=0)return;
    // Labels can be moved to avoid overlaps or pinned at an off-screen level.
    // Preserve that offset instead of snapping the level to the label's price.
    selectDrawing(-1);invalidate();orderDrag={field,original,originalMode,pointerId:event.pointerId,pointerPrice,levelPrice};ticketDraftHidden=false;saved.ticketDraftHidden=false;(ticketHandleNodes.get(field)?.firstChild||el('chart')).focus({preventScroll:true});el('chart').setPointerCapture(event.pointerId);event.preventDefault();event.stopImmediatePropagation();updateOrderHint();syncDraftLines();
  }
  function dismissTicketDraft(){
    finishOrderDrag(true);const wasEditing=!!(editingOrder||editingPosition);if(wasEditing)endOrderEdit();
    for(const field of ['order-price','sl','tp'])el(field).value='';
    ticketDraftHidden=true;saved.ticketDraftHidden=true;invalidate();updateOrderHint();syncDraftLines();persist();
    if(wasEditing)el('order-summary').textContent='Amendment discarded. The broker order was not changed.';
  }
  el('ticket-handles').addEventListener('keydown',event=>{
    const grip=event.target.closest('[data-ticket-grip]');
    if(!grip||!['ArrowUp','ArrowDown'].includes(event.key)||event.ctrlKey||event.metaKey||event.altKey)return;
    event.preventDefault();event.stopPropagation();
    const field=grip.dataset.ticketGrip;
    if(!market||replayMode||submitting||reviewing||closing||orderDrag||grip.disabled||grip.dataset.ticketAdd)return;
    const original=field==='order-price'?entryReference():Number(el(field).value);
    const price=planPrice(original+(event.key==='ArrowUp'?1:-1)*A.pipSize(market.digits));
    if(!Number.isFinite(price)||price<=0)return;
    // Block an invalid step instead of jumping to the broker's nearest allowed level.
    if(field!=='order-price'&&Math.abs(dragProtectionPrice(field,price)-price)>(market.tick_size||10**-market.digits)/2)return;
    if(field==='order-price'&&el('order-kind').value==='MARKET')el('order-kind').value='PENDING';
    el(field).value=price.toFixed(market.digits);updateOrderKind();
  });
  function renderBrokerHandles(size){
    const items=[];
    if(market&&bars.length){
      for(const position of market.positions||[])if(position.symbol===el('symbol').value&&brokerLevelVisible('position',position))items.push({key:'position:'+position.ticket,kind:'position',item:position,price:position.price_open,color:'#78a7ff'});
      for(const order of market.orders||[])if(order.symbol===el('symbol').value&&brokerLevelVisible('order',order))items.push({key:'order:'+order.ticket,kind:'order',item:order,price:order.price,color:'#e4bd70'});
    }
    const keep=new Set(items.map(item=>item.key));for(const [key,node] of brokerHandleNodes)if(!keep.has(key)){node.remove();brokerHandleNodes.delete(key);}
    const placed=[];
    for(const entry of items){
      const y=main.priceToCoordinate(entry.price);if(!Number.isFinite(y))continue;
      let top=Math.max(0,Math.min(size.height-25,y-12));while(placed.some(p=>Math.abs(p-top)<27)&&top+27<size.height-25)top+=27;placed.push(top);
      let node=brokerHandleNodes.get(entry.key);
      if(!node){node=document.createElement('div');node.className='terminal-broker-label';const label=text('span',''),button=text('button','×');button.type='button';button.onclick=()=>node._kind==='position'?reviewClose(node._item):reviewCancel(node._item);node.append(label,button);el('ticket-handles').append(node);brokerHandleNodes.set(entry.key,node);}
      node._kind=entry.kind;node._item=entry.item;node.style.setProperty('--level-color',entry.color);node.style.top=top+'px';node.style.left='10px';
      const outside=y<0?'↑ ':y>size.height?'↓ ':'';
      node.firstChild.textContent=entry.kind==='position'?`${outside}#${entry.item.ticket} · ${entry.item.volume} · ${entry.item.profit>=0?'+':''}${Number(entry.item.profit).toFixed(2)} ${market.currency}`:`${outside}Pending #${entry.item.ticket} · ${entry.item.volume}`;
      node.firstChild.onclick=()=>entry.kind==='position'?beginPositionEdit(node._item):beginOrderEdit(node._item);node.firstChild.style.cursor='pointer';node.firstChild.tabIndex=0;node.firstChild.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();node.firstChild.click();}};node.firstChild.setAttribute('role','button');
      node.firstChild.title=`Click to edit · ${entry.kind==='position'?'Open position':'Broker pending order'} · entry ${entry.price}`;
      const button=node.lastChild;button.disabled=!market||closing||closeLoading||submitting;
      if(entry.kind==='position'){button.dataset.chartClose=entry.item.ticket;delete button.dataset.chartCancel;button.title='Close position';button.setAttribute('aria-label','Close position '+entry.item.ticket);}else{button.dataset.chartCancel=entry.item.ticket;delete button.dataset.chartClose;button.title='Cancel pending order';button.setAttribute('aria-label','Cancel pending order '+entry.item.ticket);}
    }
  }
  function renderTicketHandles(size){
    if(replayMode){for(const node of ticketHandleNodes.values())node.remove();ticketHandleNodes.clear();return;}
    const levels=draftLevels(),entry=levels.find(level=>level.field==='order-price'),items=[];
    if(entry&&Number.isFinite(entry.y)){
      const left=Math.max(44,Math.min(size.width-174,size.width*.65)),clampY=y=>Math.max(0,Math.min(size.height-26,y-12));
      for(const level of levels)if(Number.isFinite(level.y)&&(editingPosition||(level.y>=0&&level.y<=size.height)))items.push({...level,left,top:clampY(level.y),add:false});
      if(editingPosition||(entry.y>=0&&entry.y<=size.height))for(const [field,label,color] of [['sl','SL','#ef7385'],['tp','TP','#43c9a0']])if(!Number(el(field).value)){
        const below=el('side').value==='BUY'?field==='sl':field==='tp',y=Math.max(15,Math.min(size.height-15,Math.max(45,Math.min(size.height-45,entry.y))+(below?34:-34)));
        items.push({field,title:label,color,left:left-38,top:clampY(y),add:true,addY:y});
      }
    }
    const labels=items.filter(item=>!item.add).sort((a,b)=>a.top-b.top);for(let i=1;i<labels.length;i++)labels[i].top=Math.max(labels[i].top,labels[i-1].top+28);for(let i=labels.length-1;i>=0;i--)labels[i].top=Math.min(labels[i].top,size.height-26-(labels.length-1-i)*28);
    const keys=new Set(items.map(item=>item.field));for(const [key,node] of ticketHandleNodes)if(!keys.has(key)){node.remove();ticketHandleNodes.delete(key);}
    for(const item of items){
      let node=ticketHandleNodes.get(item.field);
      if(!node){node=document.createElement('div');const grip=text('button','');grip.type='button';grip.dataset.ticketGrip=item.field;grip.onpointerdown=event=>startTicketDrag(event,item.field,node._addY);node.append(grip);const remove=text('button','×');remove.type='button';remove.dataset.ticketRemove=item.field;remove.onclick=()=>{if(item.field==='order-price'){dismissTicketDraft();return;}el(item.field).value='';updateOrderKind();};node.append(remove);el('ticket-handles').append(node);ticketHandleNodes.set(item.field,node);}
      node._addY=item.add?item.addY:null;node.className='terminal-ticket-handle'+(item.add?' is-adder':'');node.style.setProperty('--level-color',item.color);node.style.top=item.top+'px';
      const grip=node.firstChild,price=Number.isFinite(item.price)?item.price.toFixed(market.digits):'';
      const sizing=autoDraftSizing()?(ticketEstimateError?equitySizingLabel()+' · '+ticketEstimateError:!Number(el('sl').value)?equitySizingLabel()+' · add SL':ticketEstimate?.auto_volume?`${ticketEstimate.auto_volume} lots · ${equitySizingLabel()}`:equitySizingLabel()+' · sizing…'):`${el('volume').value||'0'} lots`;
      grip.disabled=!!editingPosition&&item.field==='order-price';
      let label=item.add?item.title:item.field==='order-price'?`${el('side').value} ${el('order-kind').value==='MARKET'?'Market':inferredKind()||'Pending'} @ ${price} · ${sizing}`:`${item.title} @ ${price}`;
      if(!item.add&&item.field!=='order-price'&&Number.isFinite(ticketEstimate?.[item.field])&&!(autoDraftSizing()&&ticketEstimateError))label=`${item.field.toUpperCase()} @ ${price} · ${estimateMoney(ticketEstimate[item.field],ticketEstimate.currency)}`;
      if(!item.add&&item.field!=='order-price'&&Number.isFinite(entry?.price))label+=` · ${(Math.abs(item.price-entry.price)/A.pipSize(market.digits)).toFixed(1)} pips`;
      const rr=draftRiskReward();if(!item.add&&item.field==='order-price'&&rr!==null)label+=` · RR 1:${rr.toFixed(2)}`;
      if(grip.textContent!==label)grip.textContent=label;
      grip.title=item.add?'Drag to add '+(item.field==='sl'?'stop loss':'take profit'):'Drag to change '+item.title.toLowerCase();grip.dataset.ticketAdd=item.add?item.field:'';if(!item.add&&item.field!=='order-price')grip.title+=` · Price ${item.price.toFixed(market.digits)} · Estimated gross P/L; excludes fees${ticketEstimate?.key!==ticketEstimateKey?' · Updating estimate':''}`;
      if(!item.add&&item.field==='order-price'&&rr!==null)grip.title+=' · Risk/reward by entry-to-SL/TP price distances; excludes fees and slippage';
      if(!item.add&&!grip.disabled)grip.title+=' · Click to select; ↑ / ↓ move 1 pip';
      if(!item.add&&item.field==='order-price'&&autoDraftSizing()&&ticketEstimateError)grip.title+=' · '+ticketEstimateError;
      node.lastChild.hidden=item.add;node.lastChild.title=item.field==='order-price'?'Dismiss draft (no broker order changed)':'Remove '+(item.field==='sl'?'stop loss':'take profit');node.lastChild.setAttribute('aria-label',item.field==='order-price'?'Dismiss order draft':'Remove '+(item.field==='sl'?'stop loss':'take profit'));
      node.style.left=Math.max(0,Math.min(item.left,size.width-node.offsetWidth-4))+'px';
    }
  }
  function equitySizingPercent(value=el('condition-sizing')?.value){if(typeof value==='string'&&value.startsWith('PERCENT:')){const percent=Number(value.slice(8));return Number.isFinite(percent)&&percent>=.01&&percent<=100?percent:0;}return {AUTO_25:2.5,AUTO:2,AUTO_1:1,AUTO_05:.5}[value]||0;}
  function customSizing(){return el('condition-sizing').value.startsWith('PERCENT:');}
  function invalidCustomSizing(){return customSizing()&&!equitySizingPercent();}
  function equitySizingLabel(value=el('condition-sizing')?.value){return equitySizingPercent(value)+'% equity';}
  function restoreSizing(value){if(typeof value==='string'&&value.startsWith('PERCENT:')&&equitySizingPercent(value)){el('sizing-custom-option').value=value;el('custom-risk-percent').value=equitySizingPercent(value);return value;}return ['AUTO_25','AUTO','AUTO_1','AUTO_05'].includes(value)?value:'MANUAL';}
  function autoDraftSizing(){return (!el('auto-plan-enabled')?.checked||normalOrderMode())&&(equitySizingPercent()>0||customSizing())&&!editingPosition&&!editingOrder;}
  function draftEstimateBody(){
    if(!market||ticketDraftHidden||!el('show-ticket').checked)return null;
    const body={symbol:el('symbol').value,side:el('side').value,entry:entryReference(),volume:Number(el('volume').value),sl:Number(el('sl').value),tp:Number(el('tp').value)};
    if(autoDraftSizing()){body.risk_auto=true;body.risk_percent=equitySizingPercent();body.volume=market.volume_min;body.equity=market.equity;if(!body.sl)return null;}
    return Object.values(body).filter(v=>typeof v==='number').every(Number.isFinite)&&body.entry>0&&body.volume>0&&body.sl>=0&&body.tp>=0&&(body.sl||body.tp)?body:null;
  }
  function draftRiskReward(){
    const entry=entryReference(),sl=Number(el('sl').value),tp=Number(el('tp').value),direction=el('side').value==='BUY'?1:-1;
    if(![entry,sl,tp].every(value=>Number.isFinite(value)&&value>0))return null;
    const risk=direction*(entry-sl),reward=direction*(tp-entry);return risk>0&&reward>0?reward/risk:null;
  }
  function estimateMoney(value,currency){return `${value>=0?'+':'−'}${Math.abs(value).toFixed(2)} ${currency}`;}
  function renderTicketEstimate(){
    const body=draftEstimateBody(),node=el('ticket-estimate');node.hidden=!body&&!autoDraftSizing();
    const show=message=>{if(node.textContent!==message)node.textContent=message;};
    if(!body){node.hidden=false;show(!market?'Connect MT5 to calculate risk.':readAutoPlan().enabled&&!normalOrderMode()?'Automatic condition plan: SL, TP and lots are calculated when conditions pass.':ticketDraftHidden&&(Number(el('sl').value)>0||Number(el('tp').value)>0)?'Order levels are hidden. Edit the Order ticket to preview its risk.':autoDraftSizing()?equitySizingLabel()+' sizing: add a valid stop loss to calculate lots.':'Add SL / TP to calculate risk and reward.');return;}
    if(body.risk_auto&&ticketEstimateError){show(`${equitySizingLabel()}: ${ticketEstimateError} No valid automatic lot size for this draft.`);return;}
    const stale=ticketEstimate&&ticketEstimate.key!==ticketEstimateKey;
    const parts=['tp','sl'].filter(field=>body[field]>0).map(field=>{
      const value=ticketEstimate?.[field];return `${field.toUpperCase()}: ${Number.isFinite(value)?estimateMoney(value,ticketEstimate.currency):'unavailable'}`;
    });
    const sizing=body.risk_auto&&ticketEstimate?.auto_volume?`${equitySizingLabel()} · ${ticketEstimate.auto_volume} lots · Budget ${ticketEstimate.risk_budget.toFixed(2)} ${ticketEstimate.currency} · Modeled risk ${ticketEstimate.modeled_risk.toFixed(2)} ${ticketEstimate.currency}. `:'';
    node.title=stale?'Updating · showing the last completed estimate':'';
    show(ticketEstimate?`${sizing}Est. ${parts.join(' · ')}${draftRiskReward()!==null?' · RR 1:'+draftRiskReward().toFixed(2):''}${ticketEstimateError?' · '+ticketEstimateError+' (previous estimate)':''}. Excludes commission, swap and slippage.`:ticketEstimateError||'Estimating SL / TP amounts…');
  }
  function queueTicketEstimate(){
    if(replayMode)return;
    const automatic=autoDraftSizing();el('volume').disabled=automatic||!!editingPosition||!!editingOrder;
    for(const name of ['volume-down','volume-up'])el(name).disabled=automatic||!!editingPosition||!!editingOrder;
    const body=draftEstimateBody(),context=JSON.stringify([scope,body?.symbol,body?.side,editingPosition?.ticket||editingOrder?.ticket||'draft']);
    if(context!==ticketEstimateContext||!body){clearTimeout(ticketEstimateTimer);ticketEstimateVersion++;ticketEstimate=null;ticketEstimateKey='';ticketEstimateAt=0;ticketEstimatePending=false;ticketEstimateError='';ticketEstimateContext=context;}
    if(!body){renderTicketEstimate();updateTicket();return;}
    const key=JSON.stringify([scope,body]);
    const unchanged=key===ticketEstimateKey;ticketEstimateKey=key;
    if(ticketEstimatePending||(unchanged&&Date.now()-ticketEstimateAt<15000)){renderTicketEstimate();return;}
    ticketEstimatePending=true;const version=ticketEstimateVersion;renderTicketEstimate();
    // Sample the latest pointer position at a bounded rate. New pointer moves
    // never postpone the timer or discard a completed sample during a drag.
    ticketEstimateTimer=setTimeout(async()=>{
      const sample=draftEstimateBody();if(version!==ticketEstimateVersion||!sample)return;
      const sampleKey=JSON.stringify([scope,sample]);
      try{
        let sizing={};
        if(sample.risk_auto){
          const direction=sample.side==='BUY'?1:-1;
          if(direction*(sample.entry-sample.sl)<=0)throw Error('Stop loss must be on the correct side of entry for '+sample.risk_percent+'% sizing.');
          const adverse=sample.entry+direction*20*(market.point||market.tick_size);
          const basis=await call('terminal/estimate',{...sample,entry:adverse,tp:0});
          if(version!==ticketEstimateVersion)return;
          if(JSON.stringify([basis.server,basis.account])!==scope)throw Error('Account changed. Reconnect MT5.');
          const loss=-basis.sl,budget=sample.equity*sample.risk_percent/100;
          if(!Number.isFinite(loss)||loss<=0||!Number.isFinite(budget)||budget<=0)throw Error('Broker risk estimate unavailable.');
          const volume=Number((Math.floor(Math.min(market.volume_max,budget/loss*sample.volume)/market.volume_step)*market.volume_step).toFixed(8));
          if(volume<market.volume_min)throw Error(`Minimum ${market.volume_min} lots risks ${loss.toFixed(2)} ${basis.currency}; ${sample.risk_percent}% budget is ${budget.toFixed(2)} ${basis.currency}.`);
          sizing={auto_volume:volume,risk_budget:budget,modeled_risk:loss*volume/sample.volume};
        }
        const result=await call('terminal/estimate',{...sample,volume:sizing.auto_volume||sample.volume});if(version!==ticketEstimateVersion)return;
        if(JSON.stringify([result.server,result.account])!==scope)throw Error('Account changed. Reconnect MT5.');
        ticketEstimate={...result,...sizing,key:sampleKey};ticketEstimateAt=Date.now();ticketEstimatePending=false;ticketEstimateError='';
        if(sizing.auto_volume&&sampleKey===ticketEstimateKey&&Number(el('volume').value)!==sizing.auto_volume){el('volume').value=sizing.auto_volume;invalidate(false);}
      }catch(error){if(version!==ticketEstimateVersion)return;ticketEstimatePending=false;ticketEstimateAt=Date.now();ticketEstimateError=error.message;}
      renderTicketEstimate();renderTicketHandles(chart.paneSize(0));primitive?.update();updateTicket();
      if(sampleKey!==ticketEstimateKey){ticketEstimateAt=0;queueTicketEstimate();}
    },orderDrag?100:250);
  }
  function syncDraftLines(){
    queueTicketEstimate();if(!main)return;
    const levels=draftLevels();while(draftPriceLines.length>levels.length)main.removePriceLine(draftPriceLines.pop());
    levels.forEach((level,i)=>{const options={price:level.price,color:level.color,title:level.title,axisLabelVisible:true,lineVisible:true,lineWidth:2,lineStyle:L.LineStyle.Dashed};if(draftPriceLines[i])draftPriceLines[i].applyOptions(options);else draftPriceLines.push(main.createPriceLine(options));});renderTicketHandles(chart.paneSize(0));primitive?.update();
  }
  function draftLevelHit(p){const levels=draftLevels();return levels.filter(level=>(!editingPosition||level.field!=='order-price')&&Number.isFinite(level.y)&&Math.abs(level.y-p.y)<=7).sort((a,b)=>Math.abs(a.y-p.y)-Math.abs(b.y-p.y))[0]||null;}
  function pendingLevelHit(p){
    if(!market)return null;
    for(const order of [...(market.orders||[])].reverse()){
      if(order.symbol!==el('symbol').value||!brokerLevelVisible('order',order)||![2,3,4,5].includes(order.type))continue;
      for(const [key,field] of [['price','order-price'],['sl','sl'],['tp','tp']])if(order[key]>0&&Math.abs(main.priceToCoordinate(order[key])-p.y)<=6)return {order,field};
    }return null;
  }
  function endOrderEdit(){
    editingOrder=null;editingPosition=null;el('order-price').disabled=false;el('ticket-editing').hidden=true;el('ticket-edit-cancel').hidden=true;el('side').disabled=false;el('volume').disabled=false;
    document.querySelectorAll('[data-ticket-mode]').forEach(button=>button.disabled=false);el('preview').textContent='Review order';invalidate();
  }
  function beginOrderEdit(order){
    if(!el('setup-builder').open)selectSidebarTab('order');
    selectSetupTab('order');
    if(!el('setup-builder').open)el('quick-editor').open=true;
    if(!market||submitting||closing||order.symbol!==el('symbol').value)return false;
    editingPosition=null;el('order-price').disabled=false;editingOrder={...order};if(smallPanels())el('pane').classList.add('mobile-ticket-open');else el('pane').classList.remove('ticket-collapsed');sizePanels();selectDrawing(-1);el('order-kind').value='PENDING';el('side').value=[2,4].includes(order.type)?'BUY':'SELL';
    el('order-price').value=order.price;el('sl').value=order.sl||'';el('tp').value=order.tp||'';el('volume').value=order.volume;
    el('side').disabled=true;el('volume').disabled=true;document.querySelectorAll('[data-ticket-mode]').forEach(button=>button.disabled=true);
    el('ticket-editing').hidden=false;el('ticket-editing').textContent=`Amending pending #${order.ticket} · changes are not sent until confirmed.`;el('ticket-edit-cancel').hidden=false;el('preview').textContent='Review pending amendment';el('show-ticket').checked=true;updateOrderKind();return true;
  }
  function beginPositionEdit(position){
    if(!el('setup-builder').open)selectSidebarTab('order');
    selectSetupTab('order');
    if(!el('setup-builder').open)el('quick-editor').open=true;
    if(!market||submitting||closing||position.symbol!==el('symbol').value)return false;
    editingOrder=null;editingPosition={...position};if(smallPanels())el('pane').classList.add('mobile-ticket-open');else el('pane').classList.remove('ticket-collapsed');sizePanels();selectDrawing(-1);el('order-kind').value='MARKET';el('side').value=position.type===0?'BUY':'SELL';
    el('order-price').value=position.price_open;el('order-price').disabled=true;el('volume').value=position.volume;el('sl').value=position.sl||'';el('tp').value=position.tp||'';
    el('side').disabled=true;el('volume').disabled=true;document.querySelectorAll('[data-ticket-mode]').forEach(button=>button.disabled=true);
    el('ticket-editing').hidden=false;el('ticket-editing').textContent=`Editing position #${position.ticket} · only SL / TP will change after confirmation.`;el('ticket-edit-cancel').hidden=false;el('preview').textContent='Review position SL / TP';el('show-ticket').checked=true;updateOrderKind();return true;
  }
  el('ticket-edit-cancel').onclick=()=>{endOrderEdit();el('order-price').value='';el('sl').value='';el('tp').value='';updateOrderKind();};
  function finishOrderDrag(cancel=false){
    if(!orderDrag)return;const drag=orderDrag;orderDrag=null;if(cancel){el(drag.field).value=drag.original;el('order-kind').value=drag.originalMode||el('order-kind').value;}
    if(el('chart').hasPointerCapture(drag.pointerId))el('chart').releasePointerCapture(drag.pointerId);updateOrderKind();
  }
  const drawingHistory=new Map();
  function drawingEdits(){const key=drawingKey();if(!drawingHistory.has(key))drawingHistory.set(key,{undo:[],redo:[]});return drawingHistory.get(key);}
  function updateDrawingActions(){
    const edits=drawingEdits(),item=currentDrawings()[selectedDrawing];
    el('drawing-color').disabled=!!item&&(!!item.locked||!['level','horizontal','trend','rectangle'].includes(item.type));el('drawing-color').value=item?(/^#[0-9a-f]{6}$/i.test(item.color)?item.color:'#e4bd70'):(/^#[0-9a-f]{6}$/i.test(saved.drawingColor)?saved.drawingColor:'#e4bd70');
    el('drawing-color').title=item?'Color of the selected '+(item.type==='rectangle'?'zone':'drawing'):'Color for new lines and zones; select an existing drawing to recolor it.';
    for(const button of el('drawing-color-presets').querySelectorAll('button')){button.disabled=el('drawing-color').disabled;button.setAttribute('aria-pressed',String(button.dataset.drawingColor===el('drawing-color').value));}
    el('line-text').disabled=!item||!!item.locked||!['level','trend','rectangle'].includes(item.type);
    el('drawing-style').disabled=!!item&&(!!item.locked||!['level','trend'].includes(item.type));el('drawing-style').value=item?(item.style||'DEFAULT'):(saved.drawingStyle||'DEFAULT');el('undo').disabled=!edits.undo.length;el('redo').disabled=!edits.redo.length;
    el('lock-drawing').disabled=!item;el('lock-drawing').title=item?.locked?'Unlock selected drawing':'Lock selected drawing';el('lock-drawing').setAttribute('aria-pressed',String(!!item?.locked));el('lock-drawing').querySelector('small').textContent=item?.locked?'Unlock':'Lock';el('delete-drawing').disabled=!item||!!item.locked;
    for(const input of el('plan-form').querySelectorAll('input,button'))input.disabled=!!item?.locked;
  }
  function recordDrawingEdit(before=currentDrawings()){
    const edits=drawingEdits();edits.undo.push(structuredClone(before));if(edits.undo.length>50)edits.undo.shift();edits.redo=[];updateDrawingActions();
  }
  function restoreDrawingEdit(redo=false){
    finishDrawingDrag(true);const edits=drawingEdits(),source=redo?edits.redo:edits.undo,target=redo?edits.undo:edits.redo;if(!source.length)return;
    target.push(structuredClone(currentDrawings()));state.drawings[drawingKey()]=source.pop();pending=null;selectDrawing(-1);persist();primitive?.update();
  }
  function toggleDrawingLock(){const item=currentDrawings()[selectedDrawing];if(!item)return;recordDrawingEdit();item.locked=!item.locked;selectDrawing(selectedDrawing);persist();}
  function duplicateDrawing(){const item=currentDrawings()[selectedDrawing];if(!item)return;recordDrawingEdit();const copy=structuredClone(item);copy.locked=false;for(const key of ['a','b','c'])if(copy[key])copy[key].time+=intervalSeconds()*5;currentDrawings().push(copy);selectDrawing(currentDrawings().length-1);persist();}
  function hideDrawingMenu(){el('drawing-menu').hidden=true;}
  function showDrawingMenu(x,y){
    const item=currentDrawings()[selectedDrawing];if(!item&&!priceAlertContext)return;const menu=el('drawing-menu');menu.hidden=false;
    for(const button of menu.querySelectorAll('[data-drawing-action]'))button.hidden=['alert','cancel-alert'].includes(button.dataset.drawingAction)?replayMode||!priceAlertContext||(button.dataset.drawingAction==='cancel-alert'&&!priceAlertContext.id):!item;
    menu.querySelector('[data-drawing-action=alert]').textContent=priceAlertContext?'Add alert at '+format(priceAlertContext.price):'Add alert';
    menu.querySelector('[data-drawing-action=text]').disabled=!!item?.locked||!['level','trend','rectangle'].includes(item?.type);menu.querySelector('[data-drawing-action=edit]').disabled=!isPosition(item)||!!item?.locked;menu.querySelector('[data-drawing-action=lock]').textContent=item?.locked?'Unlock':'Lock';menu.querySelector('[data-drawing-action=delete]').disabled=!!item?.locked;
    const bounds=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(innerWidth-bounds.width-8,x))+'px';menu.style.top=Math.max(8,Math.min(innerHeight-bounds.height-8,y))+'px';menu.querySelector('button:not(:disabled):not([hidden])').focus();
  }
  el('drawing-menu').onclick=event=>{const action=event.target.closest('[data-drawing-action]')?.dataset.drawingAction;if(!action)return;hideDrawingMenu();if((action==='alert'||action==='cancel-alert')&&!replayMode&&priceAlertContext?.scope===scope&&priceAlertContext.symbol===el('symbol').value){if(action==='alert')addPriceAlert(priceAlertContext.price);else cancelPriceAlert(priceAlertContext.id);return;}if(action==='lock')toggleDrawingLock();if(action==='text')openLineText();if(action==='duplicate')duplicateDrawing();if(action==='delete')removeSelectedDrawing();if(action==='edit'&&isPosition(currentDrawings()[selectedDrawing])){el('plan-details').open=true;el('position-plan').showModal();el('plan-entry').focus({preventScroll:true});}};
  document.addEventListener('pointerdown',event=>{if(!el('drawing-menu').contains(event.target))hideDrawingMenu();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!el('drawing-menu').hidden){hideDrawingMenu();el('chart').focus();event.preventDefault();}if(!el('drawing-menu').hidden&&['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const buttons=[...el('drawing-menu').querySelectorAll('button:not(:disabled):not([hidden])')],index=buttons.indexOf(document.activeElement),next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next].focus();}});
  window.addEventListener('resize',hideDrawingMenu);document.addEventListener('scroll',hideDrawingMenu,true);
  el('chart').addEventListener('contextmenu',event=>{if(!market||tool!=='cursor')return;const p=pointerPoint(event),size=chart.paneSize(0);if(p.x<0||p.y<0||p.x>size.width||p.y>size.height)return;const hit=drawingHit(p),price=main.coordinateToPrice(p.y);if(replayMode&&!hit){hideDrawingMenu();return;}priceAlertContext=!replayMode&&Number.isFinite(price)&&price>0?{scope,symbol:el('symbol').value,price:planPrice(price),id:hitPriceAlert(p)?.alert.id||state.alerts.find(a=>!a.fired&&a.symbol===el('symbol').value&&Math.abs(main.priceToCoordinate(a.price)-p.y)<=6)?.id}:null;event.preventDefault();selectDrawing(hit?.index??-1,hit?.anchor??null);showDrawingMenu(event.clientX,event.clientY);});
  el('chart').addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){if(selectedDrawing<0)return;priceAlertContext=null;event.preventDefault();const box=el('chart').getBoundingClientRect();showDrawingMenu(box.x+20,box.y+20);}});
  let lineTextTarget=null;
  const drawingTextBoxes=[];
  el('chart').addEventListener('dblclick',event=>{
    if(!market||tool!=='cursor'||replayPicking)return;
    const p=pointerPoint(event),box=[...drawingTextBoxes].reverse().find(box=>p.x>=box.x&&p.x<=box.x+box.width&&p.y>=box.y&&p.y<=box.y+box.height),hit=box?{index:box.index}:drawingHit(p),item=hit&&currentDrawings()[hit.index];
    if(!item||item.locked||!['level','trend','rectangle'].includes(item.type))return;
    event.preventDefault();event.stopImmediatePropagation();finishDrawingDrag(true);selectDrawing(hit.index);openLineText();
  },true);
  function openLineText(){
    const item=currentDrawings()[selectedDrawing];if(!item||item.locked||!['level','trend','rectangle'].includes(item.type))return;
    lineTextTarget={key:drawingKey(),index:selectedDrawing};el('line-text-input').value=typeof item.text==='string'?item.text:'';
    el('line-text-dialog').showModal();el('line-text-input').focus();el('line-text-input').select();
  }
  el('line-text').onclick=openLineText;
  el('line-text-cancel').onclick=()=>el('line-text-dialog').close();
  el('line-text-form').onsubmit=event=>{
    event.preventDefault();const target=lineTextTarget,item=target?.key===drawingKey()?currentDrawings()[target.index]:null;
    if(!item||item.locked||!['level','trend','rectangle'].includes(item.type)){el('line-text-dialog').close();return;}
    const value=el('line-text-input').value.trim().slice(0,120);
    if((item.text||'')!==value){recordDrawingEdit();if(value)item.text=value;else delete item.text;persist();primitive?.update();}
    el('line-text-dialog').close();
  };
  el('drawing-style').onchange=()=>{
    const value=el('drawing-style').value,item=currentDrawings()[selectedDrawing];
    if(!['DEFAULT','SOLID','DASHED','DOTTED'].includes(value))return;
    if(item){if(item.locked||!['level','trend'].includes(item.type))return;if((item.style||'DEFAULT')!==value){recordDrawingEdit();if(value==='DEFAULT')delete item.style;else item.style=value;primitive?.update();}}
    saved.drawingStyle=value;
    persist();updateDrawingActions();
  };
  function applyDrawingColor(color){
    const item=currentDrawings()[selectedDrawing];if(!/^#[0-9a-f]{6}$/i.test(color))return;
    if(item){if(item.locked||!['level','horizontal','trend','rectangle'].includes(item.type))return;if(item.color!==color){recordDrawingEdit();item.color=color;}}
    saved.drawingColor=color;updateDrawingActions();persist();primitive?.update();
    status(item?'Selected '+(item.type==='rectangle'?'zone':'line')+' color updated.':'Color saved for new lines and zones. Select a drawing first to change its color.');
  }
  el('drawing-color').onchange=()=>applyDrawingColor(el('drawing-color').value);
  for(const [name,color] of [['Gold','#e4bd70'],['Green','#43c9a0'],['Blue','#78a7ff'],['Red','#ef7385'],['Purple','#b596ed'],['White','#dce8f5']]){
    const button=text('button','');button.type='button';button.dataset.drawingColor=color;button.style.setProperty('--drawing-swatch',color);button.setAttribute('aria-label',name+' drawing color');button.title=name;button.onclick=()=>applyDrawingColor(color);el('drawing-color-presets').append(button);
  }
  el('snap').setAttribute('aria-pressed',String(saved.snapDrawings===true));
  el('snap').onclick=()=>{saved.snapDrawings=!saved.snapDrawings;el('snap').setAttribute('aria-pressed',String(saved.snapDrawings));persist();};
  function snapDrawingPoint(x,y,logical,event){
    if(!saved.snapDrawings||event.altKey)return null;
    return A.snapCandle(bars,logical,x,y,index=>chart.timeScale().logicalToCoordinate(index),price=>main.priceToCoordinate(price));
  }
  function currentDrawings(){return safeList(state.drawings[drawingKey()]);}
  const drawingPoint=p=>({x:A.timeToCoordinate(bars,p.time,intervalSeconds(),index=>chart.timeScale().logicalToCoordinate(index)),y:main.priceToCoordinate(p.price)});
  const isPosition=item=>['long-position','short-position'].includes(item?.type);
  const planPrice=price=>{const tick=market?.tick_size||10**-(market?.digits??5);return Number((Math.round(price/tick)*tick).toFixed(market?.digits??5));};
  function positionHandles(item){const a=drawingPoint(item.a),b=drawingPoint(item.b),c=drawingPoint(item.c);return [{anchor:'a',...a},{anchor:'b',x:a.x,y:b.y},{anchor:'c',x:a.x,y:c.y},{anchor:'width',x:b.x,y:a.y}];}
  function updatePositionPlan(item,force=false){
    const metrics=A.positionMetrics(item);if(!metrics&&el('position-plan').open)el('position-plan').close();
    if(!metrics){clearTimeout(planEstimateTimer);planEstimateRevision++;planEstimateKey='';planEstimateContext='';planEstimatePending=false;planEstimateAt=0;planEstimate=null;return;}
    el('plan-title').textContent=(metrics.side==='BUY'?'Long':'Short')+' position plan';
    if(force||!el('plan-form').contains(document.activeElement)){
      for(const name of ['entry','stop','target'])el('plan-'+name).value=metrics[name].toFixed(market?.digits??5);
      el('plan-volume').value=item.volume||market?.volume_min||.01;
    }
    el('plan-volume').min=market?.volume_min||.01;el('plan-volume').max=market?.volume_max||100;el('plan-volume').step=market?.volume_step||.01;
    el('plan-metrics').textContent=`Risk/Reward 1:${metrics.ratio.toFixed(2)} · Target +${metrics.reward.toFixed(market?.digits??5)} (${metrics.rewardPercent.toFixed(2)}%) · Stop −${metrics.risk.toFixed(market?.digits??5)} (${metrics.riskPercent.toFixed(2)}%)`;
    if(replayMode){
      clearTimeout(planEstimateTimer);planEstimateRevision++;planEstimate=null;planEstimatePending=false;
      el('plan-estimate').textContent='Practice entry fills at the next candle open. Drag the plan handles to adjust SL / TP.';
      el('plan-estimate-state').textContent='';renderReplayControls();return;
    }
    const body={symbol:el('symbol').value,side:metrics.side,entry:metrics.entry,stop:metrics.stop,target:metrics.target,volume:item.volume||market?.volume_min||.01};
    const context=JSON.stringify([scope,body.symbol,body.side,selectedDrawing]);
    if(context!==planEstimateContext){planEstimateContext=context;planEstimate=null;planEstimateAt=0;}
    // A new quote timestamp alone does not change the estimate. Refresh unchanged
    // prices periodically for account-currency conversions, keeping prior values visible.
    const key=JSON.stringify([scope,body,metrics.side==='BUY'?market?.bid:market?.ask]);
    if(key===planEstimateKey&&(planEstimatePending||Date.now()-planEstimateAt<15000))return;
    clearTimeout(planEstimateTimer);planEstimateKey=key;planEstimatePending=true;const version=++planEstimateRevision;
    if(!planEstimate)el('plan-estimate').textContent='Calculating hypothetical account-currency amounts…';
    el('plan-estimate-state').textContent=planEstimate?'Updating · showing last completed estimate':'';
    el('plan-estimate-state').title='';
    planEstimateTimer=setTimeout(async()=>{try{
      const result=await call('terminal/plan',body);if(version!==planEstimateRevision)return;
      if(JSON.stringify([result.server,result.account])!==scope)throw Error('Account changed. Reconnect MT5.');
      planEstimate=result;planEstimateAt=Date.now();planEstimatePending=false;
      const mark=Number.isFinite(result.mark_to_market)?` · Hypothetical P&L ${result.mark_to_market.toFixed(2)} ${result.currency}`:'';
      const stale=Date.now()/1000-result.quote_time>30?' · Last quote is stale':'';
      const message=`Estimated loss at stop ${result.risk.toFixed(2)} ${result.currency} · Profit at target ${result.reward.toFixed(2)} ${result.currency}${mark}${stale}. ${result.note}`;
      if(el('plan-estimate').textContent!==message)el('plan-estimate').textContent=message;
      el('plan-estimate-state').textContent='';primitive?.update();
    }catch(error){if(version===planEstimateRevision){planEstimatePending=false;planEstimateAt=0;if(!planEstimate)el('plan-estimate').textContent=error.message;el('plan-estimate-state').textContent=planEstimate?'Refresh unavailable · showing last completed estimate':'';el('plan-estimate-state').title=error.message;}}},300);
  }
  function updateSelectionPrices(forcePlanFields=false){
    const item=currentDrawings()[selectedDrawing];
    const metrics=A.positionMetrics(item);
    el('drawing-condition').disabled=!item||!['level','rectangle'].includes(item.type);
    const levels=metrics?[{title:'Entry',price:metrics.entry},{title:'Stop loss',price:metrics.stop},{title:'Take profit',price:metrics.target}]:!item?[]:item.type==='fib'?[0,.236,.382,.5,.618,.786,1].map(r=>({title:`Fib ${r}`,price:item.a.price+(item.b.price-item.a.price)*r})):item.type==='level'?[{title:'Level',price:item.a.price}]:[{title:item.type==='rectangle'?'Corner A':'Anchor A',price:item.a.price},{title:item.type==='rectangle'?'Corner B':'Anchor B',price:item.b.price}];
    if(main){while(selectedPriceLines.length>levels.length)main.removePriceLine(selectedPriceLines.pop());levels.forEach((level,i)=>{const options={...level,title:'',color:'#70e4c2',axisLabelColor:'#70e4c2',axisLabelTextColor:'#10241f',axisLabelVisible:true,lineVisible:false,lineWidth:1};if(selectedPriceLines[i])selectedPriceLines[i].applyOptions(options);else selectedPriceLines.push(main.createPriceLine(options));});}
    updatePositionPlan(item,forcePlanFields);
    if(replayMode)renderReplayControls();
    el('selection-values').hidden=true;
    el('selection-values').replaceChildren(...levels.map(level=>{const label=text('span',`${level.title}: ${Number(level.price).toFixed(market?.digits??5)}`);label.dataset.price=level.price;return label;}));
  }
  function selectDrawing(index,anchor=null){hoverDrawingHandle(-1);selectedDrawingAnchor=index>=0?anchor:null;if(index!==selectedDrawing){el('plan-details').open=false;if(el('position-plan').open)el('position-plan').close();}selectedDrawing=index;updateDrawingActions();updateSelectionPrices(true);primitive?.update();el('tool-hint').textContent=index>=0?(currentDrawings()[index]?.locked?'Drawing locked · pan freely · Unlock to edit or delete':'Drawing selected · drag to move · Shift-drag locks an axis · drag handles to resize · Right-click for actions · Escape deselects'):'Click a drawing to select · drag empty space to pan';}
  function removeSelectedDrawing(){if(selectedDrawing<0||currentDrawings()[selectedDrawing]?.locked)return;recordDrawingEdit();state.drawings[drawingKey()]=currentDrawings().filter((_,i)=>i!==selectedDrawing);selectDrawing(-1);persist();}
  function drawingHit(p){
    const list=currentDrawings(),selected=list[selectedDrawing];
    if(isPosition(selected)){for(const handle of positionHandles(selected))if(handle.x!==null&&handle.y!==null&&Math.hypot(p.x-handle.x,p.y-handle.y)<=9)return {index:selectedDrawing,anchor:handle.anchor};}
    if(selected&&!isPosition(selected))for(const anchor of ['a','b']){if(!selected[anchor])continue;const point=drawingPoint(selected[anchor]);if(point.x!==null&&point.y!==null&&Math.hypot(p.x-point.x,p.y-point.y)<=9)return {index:selectedDrawing,anchor};}
    for(let i=list.length-1;i>=0;i--){const item=list[i];if(item?.a&&(isPosition(item)?(()=>{const a=drawingPoint(item.a),b=drawingPoint(item.b),c=drawingPoint(item.c);return a.x!==null&&b.x!==null&&[a.y,b.y,c.y].every(Number.isFinite)&&p.x>=Math.min(a.x,b.x)-7&&p.x<=Math.max(a.x,b.x)+7&&p.y>=Math.min(b.y,c.y)-7&&p.y<=Math.max(b.y,c.y)+7;})():A.hitDrawing(item.type,drawingPoint(item.a),item.b?drawingPoint(item.b):null,p)))return {index:i,anchor:null};}
    return null;
  }
  function pointerPoint(event){const rect=el('chart').getBoundingClientRect();return {x:event.clientX-rect.left,y:event.clientY-rect.top};}
  function hoverDrawingHandle(index){if(index===hoveredDrawingHandle)return;hoveredDrawingHandle=index;primitive?.update();}
  el('chart').addEventListener('pointerleave',()=>hoverDrawingHandle(-1));
  function hitPriceAlert(p){
    if(replayMode||!market)return null;
    for(const [id,box] of [...priceAlertHits].reverse()){
      const alert=state.alerts.find(a=>a.id===id&&!a.fired&&a.symbol===el('symbol').value);if(!alert)continue;
      const label=p.x>=box.x&&p.x<=box.x+box.width&&p.y>=box.y&&p.y<=box.y+box.height;
      if(label||Math.abs(main.priceToCoordinate(alert.price)-p.y)<=5)return {alert,cancel:label&&p.x>=box.cancelX};
    }
    return null;
  }
  function finishPriceAlertDrag(cancel=false){
    if(!priceAlertDrag)return;const drag=priceAlertDrag;priceAlertDrag=null;
    if(el('chart').hasPointerCapture(drag.pointerId))el('chart').releasePointerCapture(drag.pointerId);
    if(drag.scope===scope&&state.alerts.includes(drag.alert)){if(cancel){drag.alert.price=drag.price;drag.alert.direction=drag.direction;}else persist();}
    renderAlerts();
  }
  function renderPriceAlerts(ctx,size){
    priceAlertHits.clear();if(replayMode||!market)return;
    ctx.save();ctx.font='10px Segoe UI';ctx.lineWidth=1;
    for(const alert of state.alerts){
      if(alert.fired||alert.symbol!==el('symbol').value)continue;
      const y=main.priceToCoordinate(alert.price);if(!Number.isFinite(y)||y<0||y>size.height)continue;
      ctx.strokeStyle='#e4bd70';ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(size.width,y);ctx.stroke();ctx.setLineDash([]);
      const label='Alert '+(alert.direction==='above'?'≥ ':'≤ ')+format(alert.price),width=Math.min(size.width-16,ctx.measureText(label).width+38),top=Math.max(2,Math.min(size.height-24,y-24));
      ctx.fillStyle='#302b20';ctx.fillRect(8,top,width,22);ctx.strokeRect(8,top,width,22);ctx.fillStyle='#f2d59c';ctx.fillText(label,14,top+15,width-30);ctx.fillText('×',8+width-15,top+15);
      priceAlertHits.set(alert.id,{x:8,y:top,width,height:22,cancelX:8+width-24});
    }
    ctx.restore();
  }
  function zonePoint(event){
    const p=pointerPoint(event),size=chart.paneSize(0),x=Math.max(0,Math.min(size.width,p.x)),y=Math.max(0,Math.min(size.height,p.y));
    const logical=chart.timeScale().coordinateToLogical(x),price=main.coordinateToPrice(y);if(logical===null||!Number.isFinite(price))return null;
    return snapDrawingPoint(x,y,logical,event)||{time:drawingTime(logical),price};
  }
  function finishZoneDrag(cancel=false){
    if(!zoneDrag)return;const drag=zoneDrag;zoneDrag=null;
    if(el('chart').hasPointerCapture(drag.pointerId))el('chart').releasePointerCapture(drag.pointerId);
    if(!cancel&&drag.moved&&drag.a.time!==drag.b.time&&drag.a.price!==drag.b.price){
      const list=currentDrawings();recordDrawingEdit();list.push({type:'rectangle',a:drag.a,b:drag.b,...(/^#[0-9a-f]{6}$/i.test(saved.drawingColor)?{color:saved.drawingColor}:{})});state.drawings[drawingKey()]=list;persist();setTool('cursor');selectDrawing(list.length-1);
    }
    primitive?.update();
  }
  function finishDrawingDrag(cancel=false){
    if(!drawingDrag)return;const drag=drawingDrag;drawingDrag=null;
    if(cancel)drag.list[drag.index]=drag.original;else {if(JSON.stringify(drag.original)!==JSON.stringify(drag.list[drag.index])){const before=structuredClone(drag.list);before[drag.index]=drag.original;recordDrawingEdit(before);}persist();}
    if(el('chart').hasPointerCapture(drag.pointerId))el('chart').releasePointerCapture(drag.pointerId);
    updateSelectionPrices();primitive?.update();
  }
  const intervalSeconds=()=>{const [,unit,n]=intervalParts(el('timeframe').value);return intervalUnits[unit][3]*Number(n);};
  const drawingTime=logical=>A.logicalToTime(bars,logical,intervalSeconds());
  const drawingLogical=time=>A.timeToLogical(bars,time,intervalSeconds());
  el('chart').addEventListener('keydown',event=>{
    if(event.target!==el('chart')||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)||event.ctrlKey||event.metaKey||event.altKey||!el('drawing-menu').hidden||document.querySelector('dialog[open]'))return;
    const item=currentDrawings()[selectedDrawing];
    if(!item||!market||tool!=='cursor'||replayPicking||drawingDrag||zoneDrag||orderDrag||conditionDrag||priceAlertDrag)return;
    event.preventDefault();event.stopImmediatePropagation();if(item.locked)return;
    const updated=structuredClone(item),vertical=['ArrowUp','ArrowDown'].includes(event.key),direction=['ArrowUp','ArrowRight'].includes(event.key)?1:-1;
    const anchor=selectedDrawingAnchor;
    if(isPosition(updated)&&anchor){
      if((vertical&&anchor==='width')||(!vertical&&['b','c'].includes(anchor)))return;
      if(!vertical&&anchor==='width'){
        updated.b.time=drawingTime(drawingLogical(updated.b.time)+direction);
        if(updated.b.time<=updated.a.time)return;
      }else if(!vertical&&anchor==='a'){
        updated.a.time=drawingTime(drawingLogical(updated.a.time)+direction);
        if(updated.a.time>=updated.b.time)return;
        updated.c.time=updated.a.time;
      }else{
        updated[anchor].price=Number((updated[anchor].price+direction*A.pipSize(market.digits)).toFixed(12));
        const sign=updated.type==='long-position'?1:-1;
        if(updated[anchor].price<=0||(updated.b.price-updated.a.price)*sign<=0||(updated.a.price-updated.c.price)*sign<=0)return;
      }
    }else for(const key of anchor?[anchor]:['a','b','c'])if(updated[key]){
      if(vertical)updated[key].price=Number((updated[key].price+direction*A.pipSize(market.digits)).toFixed(12));
      else updated[key].time=drawingTime(drawingLogical(updated[key].time)+direction);
      if(!Number.isFinite(updated[key].price)||updated[key].price<=0||!Number.isFinite(updated[key].time))return;
    }
    recordDrawingEdit();currentDrawings()[selectedDrawing]=updated;persist();updateSelectionPrices(true);primitive?.update();
  });
  function visibleDrawingRange(){const range=chart?.timeScale().getVisibleLogicalRange();return range&&bars.length?{from:drawingTime(range.from),to:drawingTime(range.to)}:null;}
  function restoreDrawingRange(range){if(range&&Number.isFinite(range.from)&&Number.isFinite(range.to)&&range.from<range.to)chart.timeScale().setVisibleLogicalRange({from:drawingLogical(range.from),to:drawingLogical(range.to)});}
  class DrawingPrimitive {
    attached({requestUpdate}){this.requestUpdate=requestUpdate;}
    detached(){this.requestUpdate=null;}
    updateAllViews(){}
    paneViews(){return [
      {zOrder:()=> 'bottom',renderer:()=>({draw:target=>target.useMediaCoordinateSpace(({context:ctx,mediaSize})=>renderSessions(ctx,mediaSize))})},
      {zOrder:()=> 'top',renderer:()=>({draw:target=>target.useMediaCoordinateSpace(({context:ctx,mediaSize})=>renderDrawings(ctx,mediaSize))})}
    ];}
    update(){this.requestUpdate?.();}
  }
  function renderSessions(ctx,size){
    if(!el('sessions').checked||!chart||!window.TerminalSessions)return;
    const scale=chart.timeScale(),range=scale.getVisibleLogicalRange();if(!range)return;
    const origin=Math.floor(range.from),x=scale.logicalToCoordinate(origin),next=scale.logicalToCoordinate(origin+1);
    if(!Number.isFinite(x)||!Number.isFinite(next))return;
    const selected=sessionChoices.filter(([id])=>el('session-'+id).checked).map(([,name])=>name);
    window.TerminalSessions.draw(ctx,size,{bars,interval:intervalSeconds(),range,selected,coordinate:logical=>x+(logical-origin)*(next-x)});
  }
  function renderDrawings(ctx,size){
    drawingTextBoxes.length=0;
    if(!chart||!main)return;
    updateReplayOrigin();
    renderConditionPreviews(ctx,size);
    const point=drawingPoint;
    ctx.save();ctx.font='11px Segoe UI';ctx.lineWidth=1.3;
    for(const [drawingIndex,item] of currentDrawings().concat(zoneDrag?[{type:'rectangle',a:zoneDrag.a,b:zoneDrag.b}]:[]).entries()){
      if(!item?.a)continue;const a=point(item.a),b=item.b?point(item.b):null;
      const selected=drawingIndex===selectedDrawing;
      if(a.y===null)continue;ctx.lineWidth=selected?2.5:1.3;ctx.strokeStyle=/^#[0-9a-f]{6}$/i.test(item.color)?item.color:selected?'#70e4c2':'#e4bd70';ctx.fillStyle=ctx.strokeStyle;ctx.setLineDash([]);ctx.lineCap='butt';
      const horizontal=(y,label)=>{ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(size.width,y);ctx.stroke();ctx.fillText(label,8,y-5);if(item.type==='level')drawingTextBoxes.push({index:drawingIndex,x:8,y:y-18,width:ctx.measureText(label).width,height:16});};
      if(item.type==='level'){const style=A.drawingLineStyle(item);ctx.setLineDash(style.dash);ctx.lineCap=style.cap;horizontal(a.y,item.a.price.toFixed(market?.digits??5)+(typeof item.text==='string'&&item.text?' · '+item.text:''));}
      else if(isPosition(item)&&b&&a.x!==null&&b.x!==null){
        const metrics=A.positionMetrics(item),c=point(item.c);if(!metrics||![a.y,b.y,c.y].every(Number.isFinite))continue;
        const x=Math.min(a.x,b.x),width=Math.abs(b.x-a.x);
        ctx.fillStyle='rgba(40,184,155,.20)';ctx.fillRect(x,Math.min(a.y,b.y),width,Math.abs(a.y-b.y));
        ctx.fillStyle='rgba(232,79,104,.20)';ctx.fillRect(x,Math.min(a.y,c.y),width,Math.abs(a.y-c.y));
        for(const [y,color] of [[b.y,'#29b99b'],[c.y,'#ef7385'],[a.y,'#a5b4cc']]){ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+width,y);ctx.stroke();}
        ctx.strokeStyle=selected?'#70e4c2':'#4f6978';ctx.strokeRect(x,Math.min(b.y,c.y),width,Math.abs(b.y-c.y));
        if(drawingDrag?.index===drawingIndex||hoveredDrawingHandle===drawingIndex||(selected&&selectedDrawingAnchor)){
          ctx.save();ctx.setLineDash([5,4]);ctx.lineWidth=1;
          for(const [y,color] of [[a.y,'#a5b4cc'],[b.y,'#29b99b'],[c.y,'#ef7385']]){ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(size.width,y);ctx.stroke();}
          ctx.restore();
        }
        const label=(content,y,color)=>{ctx.font='bold 10px Segoe UI';const labelWidth=Math.min(size.width-8,ctx.measureText(content).width+12),labelX=Math.max(4,Math.min(size.width-labelWidth-4,x+4)),labelY=Math.max(4,Math.min(size.height-20,y));ctx.fillStyle=color;ctx.fillRect(labelX,labelY,labelWidth,18);ctx.fillStyle='#ffffff';ctx.fillText(content,labelX+6,labelY+12,labelWidth-12);};
        if(selected){
          const pip=A.pipSize(market?.digits??5);
          label(`Target: ${(metrics.reward/pip).toFixed(1)} pips · ${metrics.reward.toFixed(market?.digits??5)} (${metrics.rewardPercent.toFixed(2)}%)${planEstimate?' · '+planEstimate.reward.toFixed(2)+' '+planEstimate.currency:''}`,b.y<a.y?b.y-22:b.y+4,'#098e79');
          label(`Stop: ${(metrics.risk/pip).toFixed(1)} pips · ${metrics.risk.toFixed(market?.digits??5)} (${metrics.riskPercent.toFixed(2)}%)${planEstimate?' · '+planEstimate.risk.toFixed(2)+' '+planEstimate.currency:''}`,c.y<a.y?c.y-22:c.y+4,'#bd3c54');
          label(`${metrics.side==='BUY'?'Long':'Short'} · R/R ${metrics.ratio.toFixed(2)} · ${item.volume||.01} lots${Number.isFinite(planEstimate?.mark_to_market)?' · Est. P&L '+planEstimate.mark_to_market.toFixed(2)+' '+planEstimate.currency:''}`,a.y-9,'#31465c');
        }
      }
      else if(b&&a.x!==null&&b.x!==null&&b.y!==null){
        if(item.type==='trend'){const style=A.drawingLineStyle(item);ctx.setLineDash(style.dash);ctx.lineCap=style.cap;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();if(typeof item.text==='string'&&item.text){const label=item.text.slice(0,120),width=ctx.measureText(label).width,x=Math.max(5,Math.min(size.width-width-5,(a.x+b.x-width)/2)),y=Math.max(14,Math.min(size.height-5,(a.y+b.y)/2-8));ctx.fillText(label,x,y,Math.max(1,size.width-10));drawingTextBoxes.push({index:drawingIndex,x,y:y-13,width:Math.min(width,size.width-10),height:16});}}
        if(item.type==='rectangle'){const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),w=Math.abs(a.x-b.x),h=Math.abs(a.y-b.y);ctx.fillStyle=(/^#[0-9a-f]{6}$/i.test(item.color)?item.color:'#e4bd70')+'1a';ctx.fillRect(x,y,w,h);ctx.strokeRect(x,y,w,h);
          if(typeof item.text==='string'&&item.text){const label=item.text.slice(0,120),width=Math.min(ctx.measureText(label).width,Math.max(1,size.width-10)),tx=Math.max(5,Math.min(size.width-width-5,x+(w-width)/2)),ty=Math.max(14,Math.min(size.height-5,y+16));ctx.fillStyle=ctx.strokeStyle;ctx.fillText(label,tx,ty,Math.max(1,size.width-10));drawingTextBoxes.push({index:drawingIndex,x:tx,y:ty-13,width,height:16});}
        }
        if(item.type==='fib')for(const ratio of [0,.236,.382,.5,.618,.786,1]){const y=a.y+(b.y-a.y)*ratio;ctx.strokeStyle=ratio===.5||ratio===.618?'#70e4c2':'#8a9cb6';ctx.beginPath();ctx.moveTo(Math.min(a.x,b.x),y);ctx.lineTo(Math.max(a.x,b.x),y);ctx.stroke();ctx.fillStyle=ctx.strokeStyle;ctx.fillText(`${ratio} · ${(item.a.price+(item.b.price-item.a.price)*ratio).toFixed(market?.digits??5)}`,Math.min(a.x,b.x)+5,y-4);}
      }
      if(selected&&!item.locked){ctx.setLineDash([]);for(const p of (isPosition(item)?positionHandles(item):[a&&{...a,anchor:'a'},b&&{...b,anchor:'b'}].filter(Boolean))){if(p.x===null||p.y===null)continue;const focused=p.anchor===selectedDrawingAnchor;ctx.fillStyle=focused?'#70e4c2':'#0d1420';ctx.strokeStyle='#70e4c2';ctx.lineWidth=2;ctx.beginPath();ctx.arc(p.x,p.y,focused?7:5,0,Math.PI*2);ctx.fill();ctx.stroke();}}
    }
    renderTicketHandles(size);renderBrokerHandles(size);
    if(pending){const p=point(pending);if(p.x!==null&&p.y!==null){ctx.fillStyle='#70e4c2';ctx.beginPath();ctx.arc(p.x,p.y,4,0,Math.PI*2);ctx.fill();}}
    ctx.restore();
    renderPriceAlerts(ctx,size);
  }
  function buildChart(){
    finishPriceAlertDrag(true);
    finishZoneDrag(true);
    const range=visibleDrawingRange();chart?.remove();noWickMarkers=null;noWickKey='';analysisMarkers=null;analysisLines=[];analysisRenderKey='';chartReviewLines=[];chartReviewLineKey='';priceLines=[];selectedPriceLines=[];draftPriceLines=[];overlays={};
    chart=L.createChart(el('chart'),{autoSize:true,layout:{background:{type:L.ColorType.Solid,color:'#0d1420'},textColor:'#8e9eb4',fontFamily:'Segoe UI, Arial',fontSize:11,attributionLogo:true,panes:{separatorColor:'#263143',separatorHoverColor:'#415671',enableResize:true}},grid:{vertLines:{color:'#192335'},horzLines:{color:'#192335'}},rightPriceScale:{borderColor:'#29364b',minimumWidth:74},timeScale:{borderColor:'#29364b',timeVisible:true,secondsVisible:el('timeframe').value.startsWith('S'),rightOffset:8,barSpacing:7},crosshair:{mode:L.CrosshairMode.Normal},localization:{locale:'en-US'}});
    const priceFormat={type:'price',precision:market?.digits??5,minMove:market?.tick_size||10**-(market?.digits??5)};
    chart.subscribeClick(event=>{const item=analysisMarkerItems.get(event.hoveredObjectId);if(item&&tool==='cursor'){if(item.historical)jumpAnalysisEvent(item);else inspectAnalysis(item);}});
    main=chart.addSeries(el('style').value==='line'?L.LineSeries:L.CandlestickSeries,el('style').value==='line'?{color:'#78a7ff',lineWidth:2,priceFormat}:{upColor:'#43c9a0',downColor:'#ef7385',wickUpColor:'#43c9a0',wickDownColor:'#ef7385',borderVisible:false,priceFormat});
    const line=(name,color,pane=0,title=name)=>{overlays[name]=chart.addSeries(L.LineSeries,{color,lineWidth:1,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,title,priceFormat:pane===0?priceFormat:{type:'price',precision:name==='rsi'?2:6,minMove:name==='rsi'?.01:.000001}},pane);};
    if(el('sma').checked)line('sma','#e4bd70',0,'SMA 20');if(el('ema').checked)line('ema','#a994ef',0,'EMA 50');
    if(el('bb').checked){line('bbMiddle','#657ba4',0,'BB 20');line('bbUpper','#577da6',0,'BB upper');line('bbLower','#577da6',0,'BB lower');}
    let pane=0;
    if(el('rsi').checked){line('rsi','#ae97f3',++pane,'RSI 14');overlays.rsi.applyOptions({lastValueVisible:true,autoscaleInfoProvider:()=>({priceRange:{minValue:0,maxValue:100}})});for(const value of [30,70])overlays.rsi.createPriceLine({price:value,color:'#59647b',lineWidth:1,lineStyle:L.LineStyle.Dashed,axisLabelVisible:true,title:String(value)});}
    if(el('macd').checked){line('macd','#78a7ff',++pane,'MACD');line('signal','#e4bd70',pane,'Signal');overlays.histogram=chart.addSeries(L.HistogramSeries,{priceLineVisible:false,lastValueVisible:false,title:'MACD histogram'},pane);}
    if(el('volume-indicator').checked)overlays.volume=chart.addSeries(L.HistogramSeries,{priceFormat:{type:'volume'},priceLineVisible:false,lastValueVisible:false,title:'Tick volume'},++pane);
    el('chart').closest('.terminal-chart-area').style.height=(420+pane*120)+'px';
    chart.panes().forEach((p,i)=>p.setStretchFactor(i===0?4:1));
    primitive=new DrawingPrimitive();main.attachPrimitive(primitive);
    // Handle drawing anchors directly; chart click gestures can suppress quick clicks.
    el('chart').onpointerup=event=>{
      if(replayPicking){pickReplayStart(event);return;}
      if(tool==='rectangle')return;
      if(tool==='cursor'||!market||event.button!==0)return;
      const rect=el('chart').getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top,size=chart.paneSize(0);
      if(x<0||y<0||x>size.width||y>size.height)return;
      const logical=chart.timeScale().coordinateToLogical(x),time=logical===null?null:drawingTime(logical);
      const rawPrice=main.coordinateToPrice(y);if(typeof time!=='number'||rawPrice===null)return;
      const snapped=snapDrawingPoint(x,y,logical,event),price=snapped?.price??rawPrice;
      const p={time:snapped?.time??time,price},list=currentDrawings(),before=structuredClone(currentDrawings());
      if(isPosition({type:tool})){
        const direction=tool==='long-position'?1:-1,span=Math.abs(main.coordinateToPrice(0)-main.coordinateToPrice(size.height)),risk=Math.min(p.price*.25,Math.max(span*.1,(market.tick_size||.00001)*10));
        const item={type:tool,a:{time:p.time,price:planPrice(price)},b:{time:drawingTime(logical+25),price:planPrice(price+direction*risk*2)},c:{time,price:planPrice(price-direction*risk)},volume:Number(el('volume').value)||market.volume_min};
        if(!A.positionMetrics(item)){el('tool-hint').textContent='Choose a positive entry price with room for stop and target.';return;}list.push(item);
      }
      else if(tool==='level')list.push({type:tool,a:p});else if(!pending){pending=p;primitive.update();el('tool-hint').textContent='Choose the second anchor · Escape cancels';return;}else{if(tool==='horizontal'&&p.time===pending.time){el('tool-hint').textContent='Choose a different end point to set the segment width.';return;}list.push(tool==='horizontal'?{type:'trend',horizontal:true,a:pending,b:{time:p.time,price:pending.price}}:{type:tool,a:pending,b:p});pending=null;}
      if(['level','trend'].includes(list.at(-1)?.type)&&['SOLID','DASHED','DOTTED'].includes(saved.drawingStyle))list.at(-1).style=saved.drawingStyle;
      if(['level','horizontal','trend','rectangle'].includes(list.at(-1)?.type)&&/^#[0-9a-f]{6}$/i.test(saved.drawingColor))list.at(-1).color=saved.drawingColor;recordDrawingEdit(before);state.drawings[drawingKey()]=list;persist();setTool('cursor');selectDrawing(list.length-1);primitive.update();
    };
    const showIndicatorValues=event=>{
      const values=Object.entries(overlays).flatMap(([name,series])=>{const point=event.seriesData.get(series);if(!Number.isFinite(point?.value))return [];const precision=name==='volume'?0:name==='rsi'?2:['macd','signal','histogram'].includes(name)?6:market?.digits??5;return [`${series.options().title||name}: ${point.value.toFixed(precision)}`];});
      el('indicator-values').textContent=values.join(' · ');
    };
    chart.subscribeClick(showIndicatorValues);
    chart.subscribeCrosshairMove(event=>{
      const point=event.seriesData.get(main);if(point){const value='open'in point?`O ${format(point.open)}  H ${format(point.high)}  L ${format(point.low)}  C ${format(point.close)}`:`Close ${format(point.value)}`;el('ohlc').textContent=value;}
      showIndicatorValues(event);
    });
    let saveTimer;chart.timeScale().subscribeVisibleLogicalRangeChange(()=>{if(replayMode)queueReplayEarlier();else queueLiveEarlier();clearTimeout(saveTimer);saveTimer=setTimeout(()=>{if(market&&lastChartKey===workspaceKey()){const visible=visibleDrawingRange();if(visible){state.views[workspaceKey()]=visible;persist();}}},300);});
    if(bars.length)renderMarket(range);
  }
  let selectedBrokerLevel=null;
  function brokerLevelVisible(kind,item){
    if(el('show-broker-levels').checked)return true;
    if(selectedBrokerLevel?.scope===scope&&selectedBrokerLevel.symbol===item.symbol&&selectedBrokerLevel.kind===kind&&selectedBrokerLevel.ticket===String(item.ticket))return true;
    if(kind==='position'&&String(editingPosition?.ticket)===String(item.ticket)||kind==='order'&&String(editingOrder?.ticket)===String(item.ticket))return true;
    const focus=focusedBrokerTicket();return !!focus&&focus.run.scope===scope&&String(item.ticket)===(kind==='position'?focus.position:focus.order);
  }
  function brokerChartButton(kind,item){
    const chosen=item.symbol===el('symbol').value&&selectedBrokerLevel?.scope===scope&&selectedBrokerLevel.symbol===item.symbol&&selectedBrokerLevel.kind===kind&&selectedBrokerLevel.ticket===String(item.ticket),button=text('button',chosen?'Hide on chart':'Show on chart');
    button.type='button';button.dataset.showBroker=kind+':'+item.ticket;button.setAttribute('aria-pressed',String(chosen));button.disabled=!symbols.includes(item.symbol)||submitting||closing;
    button.onclick=()=>{if(submitting||closing||!symbols.includes(item.symbol))return;selectedBrokerLevel=chosen?null:{scope,symbol:item.symbol,kind,ticket:String(item.ticket)};focusedBrokerSetupId='';el('show-broker-levels').checked=false;saved.showBrokerLevels=false;if(item.symbol!==el('symbol').value){chooseSymbol(item.symbol);return;}if(market)renderMarket();persist();refresh();};return button;
  }
  el('show-broker-levels').checked=saved.showBrokerLevels===true;
  el('show-broker-levels').onchange=()=>{saved.showBrokerLevels=el('show-broker-levels').checked;selectedBrokerLevel=null;focusedBrokerSetupId='';persist();if(market)renderMarket();};
  let focusedBrokerSetupId='';
  function focusedBrokerTicket(){const run=serverMonitors.find(run=>run.id===focusedBrokerSetupId);return run?{run,order:String(run.result?.order||''),position:String(monitorTradeOutcome(run)?.position||run.result?.order||'')}:null;}
  el('broker-focus-clear').onclick=()=>{focusedBrokerSetupId='';selectedBrokerLevel=null;el('show-broker-levels').checked=false;saved.showBrokerLevels=false;if(editingOrder||editingPosition)dismissTicketDraft();persist();if(market)renderMarket();refresh();};
  const format=value=>Number(value).toFixed(market?.digits??5);
  function renderTrendDashboard(readings){
    if(replayMode){el('trend-readings').textContent='Replay · indicators use revealed candles';return;}
    const panel=el('trend-readings');
    if(!readings){panel.textContent='Waiting for broker candles';return;}
    const required=['M5','M30','H1'];
    const direction=readings.M5;
    const aligned=['Bullish','Bearish'].includes(direction)&&required.every(frame=>readings[frame]===direction);
    const status=text('strong',aligned?direction+' alignment':required.some(frame=>readings[frame]==='Unavailable')?'Waiting for signal timeframe data':'No alignment');
    const rows=['M1','M5','M30','H1','H4','D1'].map(frame=>{
      const reading=readings[frame];
      const row=text('span','', 'terminal-trend-row');
      row.append(text('span',frame+(required.includes(frame)?' *':'')),text('strong',reading,'terminal-trend-'+reading.toLowerCase()));
      return row;
    });
    panel.replaceChildren(status,...rows,text('small','* Required for alignment'));
  }
  function renderNoWick(){
    const enabled=el('no-wick').checked,candles=el('style').value==='candles';
    const markers=enabled&&candles?A.noWickMarkers(bars):[],key=JSON.stringify(markers);
    if(main&&key!==noWickKey){
      if(!noWickMarkers&&markers.length&&L.createSeriesMarkers)noWickMarkers=L.createSeriesMarkers(main,[],{autoScale:false});
      noWickMarkers?.setMarkers(markers);noWickKey=key;
    }
    const node=el('no-wick-status');node.hidden=!enabled;
    const label=!candles?'No Wick · switch to Candles':`No Wick · ↑ ${markers.filter(marker=>marker.shape==='arrowUp').length} · ↓ ${markers.filter(marker=>marker.shape==='arrowDown').length} · closed candles`;
    if(node.textContent!==label)node.textContent=label;
    node.title='Green up: bullish open equals low. Red down: bearish open equals high. Exact broker prices; dojis and the forming candle are excluded.';
  }
  function renderMarket(range){
    if(!main)return;
    if(!bars.length){renderNoWick();el('chart-empty').hidden=false;el('chart-empty').replaceChildren(text('span','No candle history available.'),text('small','Try another market or interval in MT5.'));return;}
    const first=lastChartKey!==workspaceKey();const visible=range||(!first?visibleDrawingRange():state.views[workspaceKey()]);
    main.applyOptions({priceFormat:{type:'price',precision:market.digits,minMove:market.tick_size||10**-market.digits}});
    for(const name of ['sma','ema','bbMiddle','bbUpper','bbLower'])overlays[name]?.applyOptions({priceFormat:{type:'price',precision:market.digits,minMove:market.tick_size||10**-market.digits}});
    main.setData(el('style').value==='line'?bars.map(b=>({time:b.time,value:b.close})):bars);renderNoWick();
    const input=A.values(bars),put=(name,series)=>overlays[name]?.setData(A.points(bars,series));
    put('sma',A.sma(input,20));put('ema',A.ema(input,50));
    if(overlays.bbMiddle){const bb=A.bollinger(input);put('bbMiddle',bb.middle);put('bbUpper',bb.upper);put('bbLower',bb.lower);}
    if(overlays.rsi)put('rsi',A.rsi(input));
    if(overlays.macd){const macd=A.macd(input);put('macd',macd.line);put('signal',macd.signal);overlays.histogram.setData(A.points(bars,macd.histogram).map(p=>({...p,color:p.value>=0?'#43c9a080':'#ef738580'})));}
    overlays.volume?.setData(bars.map(b=>({time:b.time,value:b.volume,color:b.close>=b.open?'#43c9a060':'#ef738560'})));
    for(const line of priceLines)main.removePriceLine(line);priceLines=[];
    const focus=focusedBrokerTicket(),matched=focus&&((market.orders||[]).some(o=>o.symbol===el('symbol').value&&o.ticket===focus.order)||(market.positions||[]).some(p=>p.symbol===el('symbol').value&&p.ticket===focus.position));
    el('broker-focus-clear').hidden=!focus&&!selectedBrokerLevel&&!el('show-broker-levels').checked&&!editingOrder&&!editingPosition;el('broker-focus-info').hidden=!focus;if(focus)el('broker-focus-info').textContent=matched?'Highlighted broker order/position for '+monitorDisplayName(focus.run):'No matching live broker item found for this setup. Refresh its trade outcome to confirm linkage.';
    const priceLine=(price,color,title,highlight=false)=>{if(price>0)priceLines.push(main.createPriceLine({price,color:matched&&!highlight?'#526174':color,lineWidth:highlight?3:1,lineStyle:L.LineStyle.Dashed,axisLabelVisible:true,title}));};
    if(!replayMode)priceLine(market.ask,'#ef7385','ASK');
    if(replayMode&&replaySession){
      const exposure=replaySession.position||replaySession.pending;
      if(exposure){priceLine(replaySession.position?.entry,'#e4bd70','Practice entry');priceLine(exposure.stop,'#ef7385','Practice SL');priceLine(exposure.target,'#43c9a0','Practice TP');}
    }
    for(const p of market.positions.filter(p=>p.symbol===el('symbol').value&&brokerLevelVisible('position',p)&&p.ticket!==editingPosition?.ticket)){const selected=matched&&p.ticket===focus.position;priceLine(p.price_open,'#a994ef',`${selected?'Selected · ':''}#${p.ticket}`,selected);priceLine(p.sl,'#ef7385','SL',selected);priceLine(p.tp,'#43c9a0','TP',selected);}
    for(const order of market.orders||[])if(order.symbol===el('symbol').value&&brokerLevelVisible('order',order)){const selected=matched&&order.ticket===focus.order;priceLine(order.price,'#e4bd70',`${selected?'Selected · ':''}Pending #${order.ticket}`,selected);priceLine(order.sl,'#ef7385',`#${order.ticket} SL`,selected);priceLine(order.tp,'#43c9a0',`#${order.ticket} TP`,selected);}
    if(first){if(visible&&visible.from<visible.to)restoreDrawingRange(visible);else chart.timeScale().setVisibleLogicalRange({from:Math.max(0,bars.length-110),to:bars.length+8});}
    else if(range)restoreDrawingRange(range);
    lastChartKey=workspaceKey();renderAnalysis();renderChartReview();updateOrderHint();syncDraftLines();updateSelectionPrices();primitive.update();el('chart-empty').hidden=true;
  }
  function setTool(value){if(replayPicking&&value!=='cursor')return;finishPriceAlertDrag(true);finishZoneDrag(true);if(replayMode)pauseReplay();finishConditionDrag(true);conditionPick=null;finishDrawingDrag(true);selectDrawing(-1);tool=value;pending=null;document.querySelectorAll('[data-drawing]').forEach(b=>{b.classList.toggle('selected',b.dataset.drawing===value);b.setAttribute('aria-pressed',String(b.dataset.drawing===value));});chart?.applyOptions({handleScroll:value==='cursor',handleScale:{axisPressedMouseMove:true,mouseWheel:value==='cursor',pinch:value==='cursor'}});el('chart').style.cursor=value==='cursor'?'crosshair':'copy';el('tool-hint').textContent=value==='cursor'?'Scroll to zoom · click drawings to select · drag empty space to pan':value==='level'?'Click anywhere in the price pane to place a full-width level':value==='horizontal'?'Click the start price, then the end point for a horizontal segment':value==='rectangle'?'Drag from one corner to the opposite corner · Escape cancels':isPosition({type:value})?'Click to place entry · drag entry, target, stop or width handles':'Click two anchors · Escape cancels';primitive?.update();}
  function clearMarket(){resetLiveEarlier();clearAnalysis();clearChartReviewLines();finishConditionDrag(true);conditionPick=null;detachConditions('Stopped: connection or chart selection changed.');finishOrderDrag(true);if(draftSymbol&&draftSymbol!==el('symbol').value){endOrderEdit();for(const field of ['order-price','sl','tp'])el(field).value='';}draftSymbol=el('symbol').value;if(!closing)cancelClose();finishPriceAlertDrag(true);finishZoneDrag(true);market=null;renderEquity();renderTrendDashboard(null);queueTicketEstimate();bars=[];renderNoWick();renderTicketHandles(chart.paneSize(0));renderBrokerHandles(chart.paneSize(0));lastChartKey='';invalidate();pending=null;main?.setData([]);for(const series of Object.values(overlays))series.setData([]);for(const line of priceLines)main.removePriceLine(line);priceLines=[];el('chart-empty').hidden=false;el('chart-empty').replaceChildren(text('span','Loading broker candles…'));el('ohlc').textContent='';el('bid').textContent='BID —';el('ask').textContent='ASK —';el('positions').replaceChildren();}
  function selectionChanged(){if(replayMode){changeReplaySelection();return;}revision++;clearMarket();setTool('cursor');persist();renderWatchlist();refresh();}
  function resolveBrokerSymbol(symbol){return W.resolveSymbol(symbol,symbols,tradableSymbols);}
  function chooseSymbol(symbol){const actual=resolveBrokerSymbol(symbol);if(!actual)return;el('symbol').value=actual;el('search').value='';el('search-results').hidden=true;selectionChanged();}
  let recentNoWickSnapshot=null;
  const recentNoWickRows=new Map();
  function currentNoWickAlerts(){
    return W.recentAlerts(recentNoWickSnapshot?.events,recentNoWickSnapshot?.connection);
  }
  function renderRecentNoWick(alerts){
    const list=el('recent-no-wick-list'),items=alerts.slice(0,8),nodes=[];
    el('recent-no-wick-count').textContent=items.length?String(items.length):'';
    el('recent-no-wick').title=recentNoWickSnapshot?.available===false?'Alert status unavailable · showing the last known detections.':'Detections in the last 24 hours · all accounts · retained across restarts';
    for(const event of items){
      const key=JSON.stringify([event.symbol,event.timeframe,event.direction]);let row=recentNoWickRows.get(key);
      if(!row){row=text('button','','terminal-recent-no-wick-row');row.type='button';row.append(text('strong',event.symbol),text('small'));row.onclick=()=>{
        const actual=resolveBrokerSymbol(row._event.symbol);if(replayMode||!actual||!validInterval(row._event.timeframe))return;
        el('symbol').value=actual;el('search').value='';el('search-results').hidden=true;chooseInterval(row._event.timeframe);
      };recentNoWickRows.set(key,row);}
      row._event=event;row.dataset.direction=event.direction;
      row.lastChild.textContent=(event.direction==='BULL'?'↑ Bullish':'↓ Bearish')+' · '+event.timeframe+' · '+W.alertAge(event.at)+' · '+event.server+' / '+event.account;
      row.title='Open '+event.symbol+' · '+event.timeframe+' · '+new Date(event.at).toLocaleString()+' · Detected on '+event.server+' / '+event.account;row.setAttribute('aria-label',row.title);row.disabled=!resolveBrokerSymbol(event.symbol)||replayMode;nodes.push(row);
    }
    const keys=new Set(items.map(e=>JSON.stringify([e.symbol,e.timeframe,e.direction])));
    for(const key of recentNoWickRows.keys())if(!keys.has(key))recentNoWickRows.delete(key);
    if(!nodes.length){if(list.childElementCount!==1||list.firstChild?.tagName!=='P')list.replaceChildren(text('p','No recent No Wick alerts.','terminal-muted'));}
    else if(nodes.length!==list.childElementCount||nodes.some((node,index)=>list.children[index]!==node)){const scroll=list.scrollTop,active=document.activeElement,focused=list.contains(active);list.replaceChildren(...nodes);list.scrollTop=scroll;if(focused)(nodes.includes(active)?active:el('recent-no-wick').querySelector('summary')).focus({preventScroll:true});}
  }
  document.addEventListener('tradetrace:no-wick-status',event=>{
    if(event.detail?.available===false){if(recentNoWickSnapshot)recentNoWickSnapshot.available=false;}
    else recentNoWickSnapshot=event.detail;
    renderWatchlist();
  });
  const watchlist=W.mount(el('watchlist'),{getState:()=>state,onChange:persist,onSelect:chooseSymbol});
  function renderWatchlist(){const recentAlerts=currentNoWickAlerts();renderRecentNoWick(recentAlerts);watchlist.render({scope,selected:el('symbol').value,quotes,symbols,tradableSymbols,replay:replayMode,recentAlerts});}
  el('search').oninput=()=>{const query=el('search').value.trim().toLowerCase();el('search-results').hidden=!query;el('search-results').replaceChildren(...symbols.filter(s=>s.toLowerCase().includes(query)).slice(0,25).map(symbol=>{const button=text('button',symbol);button.type='button';button.onclick=()=>{if(!state.watch.some(value=>W.symbolKey(value)===W.symbolKey(symbol))&&state.watch.length<W.MAX_SYMBOLS)state.watch.push(symbol);chooseSymbol(symbol);};return button;}));};
  el('pin').onclick=()=>{const symbol=el('symbol').value;if(!symbol)return;if(!state.watch.some(value=>W.symbolKey(value)===W.symbolKey(symbol))){if(state.watch.length>=W.MAX_SYMBOLS){status('Watchlist supports up to 200 markets. Remove one to add another.');return;}state.watch.push(symbol);persist();renderWatchlist();}};
  function cancelPriceAlert(id){if(replayMode)return;state.alerts=state.alerts.filter(a=>a.id!==id);persist();renderAlerts();}
  function addPriceAlert(price,direction=null){
    if(replayMode||!market||!Number.isFinite(price)||price<=0)return;
    if(state.alerts.length>=20){status('Remove an alert before adding another (maximum 20).');return;}
    price=planPrice(price);state.alerts.push({id:crypto.randomUUID(),symbol:el('symbol').value,price,direction:['above','below'].includes(direction)?direction:price>=market.bid?'above':'below',fired:null});persist();renderAlerts();status('Price alert added at '+format(price)+' · drag its label to adjust, or click × to cancel.');
  }
  function renderAlerts(){el('alert-list').replaceChildren(...state.alerts.map(alert=>{const row=text('div','',alert.fired?'terminal-alert fired':'terminal-alert');row.dataset.priceAlert=alert.id;row.append(text('strong',`${alert.symbol} ${alert.direction==='above'?'≥':'≤'} ${alert.price}`),text('small',alert.fired?'Triggered '+new Date(alert.fired).toLocaleTimeString():'Armed'));const button=text('button','×');button.type='button';button.title='Cancel alert';button.setAttribute('aria-label','Cancel price alert for '+alert.symbol+' at '+alert.price);button.onclick=()=>cancelPriceAlert(alert.id);row.append(button);return row;}));primitive?.update();}
  el('alert-form').onsubmit=event=>{event.preventDefault();addPriceAlert(Number(el('alert-price').value),el('alert-direction').value);};
  function checkAlerts(){if(priceAlertDrag)return;let changed=false;for(const alert of state.alerts){const quote=quotes[alert.symbol];if(alert.fired||!quote||Date.now()/1000-quote.time>30||quote.time>Date.now()/1000+5)continue;if(alert.direction==='above'?quote.bid>=alert.price:quote.bid<=alert.price){alert.fired=Date.now();changed=true;}}if(changed){persist();renderAlerts();}}
  async function connectWorkspace(auto=false){
    if(replayMode)return;
    if(connecting||(auto&&autoReconnectBlocked))return;connecting=true;nextAutoConnect=Date.now()+10000;el('start').disabled=true;el('start').textContent='Connecting…';if(!auto)autoReconnectBlocked=false;
    try{
      if(auto&&window.mt5Startup)await window.mt5Startup;
      status('Connecting to your running MT5 terminal…');const session=await call('session');if(!session.connected){const account=await call('connect',{path:document.getElementById('path').value||document.getElementById('terminals').value});if(typeof showAccount==='function')showAccount(account);}
      const data=await call('terminal/symbols');const nextScope=JSON.stringify([data.server,data.account]);
      if(scope!==nextScope){endOrderEdit();invalidate();scope=nextScope;renderEquity();const source=saved.workspaces?.[scope]||{};state={...W.snapshot(sharedWatchlist),drawings:sharedDrawings,alerts:safeList(source.alerts).filter(a=>a&&typeof a.symbol==='string'&&Number.isFinite(a.price)).slice(0,20),views:source.views&&typeof source.views==='object'?source.views:{}};W.normalize(state);quotes={};}
      symbols=data.symbols;tradableSymbols=data.tradable_symbols||symbols;el('symbol').replaceChildren(...symbols.map(name=>new Option(name,name)));el('symbol').value='';el('symbol').disabled=!symbols.length;
      if(!symbols.length)throw Error('Your broker returned no symbols. Check MT5 connection.');
      if(!sharedWatchlistInitialized){state.watch=(data.visible?.length?data.visible:symbols).slice(0,6);sharedWatchlistInitialized=true;}
      applyLayout(saved.settings);if(!el('symbol').value)el('symbol').value=state.watch.map(resolveBrokerSymbol).find(Boolean)||tradableSymbols.find(symbol=>symbols.includes(symbol))||symbols[0];
      renderWatchlist();renderAlerts();running=true;selectionChanged();queueNotificationDrawings();
    }catch(error){el('feed').textContent='Waiting for MT5';status(error.message+(auto?' · Will retry automatically.':''));}finally{connecting=false;el('start').disabled=false;el('start').textContent=running?'Reconnect MT5':'Connect & load markets';}
  }
  const collapsedTradeSymbols=new Set();
  function displayLots(value){return Number(value).toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:8});}
  function symbolGroupedRows(kind,items,columns,currency,renderRow){
    const groups=new Map();for(const item of items){if(!groups.has(item.symbol))groups.set(item.symbol,[]);groups.get(item.symbol).push(item);}
    return [...groups].sort(([a],[b])=>a.localeCompare(b)).flatMap(([symbol,members])=>{
      const key=JSON.stringify([scope,kind,symbol]),details=members.map(item=>{const row=renderRow(item);row.dataset.brokerRow=kind;row.dataset.brokerSymbol=symbol;row.hidden=collapsedTradeSymbols.has(key);return row;});
      const header=document.createElement('tr'),cell=document.createElement('th'),button=text('button','','terminal-symbol-group-toggle'),arrow=text('span',collapsedTradeSymbols.has(key)?'▸':'▾');
      header.className='terminal-symbol-group';cell.colSpan=columns;cell.scope='rowgroup';button.type='button';button.dataset.brokerSymbolGroup=kind+':'+symbol;button.setAttribute('aria-expanded',String(!collapsedTradeSymbols.has(key)));arrow.setAttribute('aria-hidden','true');
      button.append(arrow,text('strong',symbol),text('span',`${members.length} ${kind==='position'?(members.length===1?'position':'positions'):(members.length===1?'pending order':'pending orders')}`,'terminal-symbol-group-count'));
      if(kind==='position'){const profit=members.reduce((sum,item)=>sum+Number(item.profit),0),amount=Number.isFinite(profit)?`${profit<0?'−':profit>0?'+':''}${Math.abs(profit).toFixed(2)} ${currency}`:'Profit unavailable';button.append(text('span',amount,'terminal-symbol-group-profit '+(profit<0?'loss':'gain')));}
      button.onclick=()=>{const collapse=!collapsedTradeSymbols.has(key);if(collapse)collapsedTradeSymbols.add(key);else collapsedTradeSymbols.delete(key);button.setAttribute('aria-expanded',String(!collapse));arrow.textContent=collapse?'▸':'▾';for(const row of details)row.hidden=collapse;};
      const content=text('div','','terminal-symbol-group-content');content.append(button);if(kind==='position'){const close=text('button','Close this symbol','terminal-symbol-close-action');close.type='button';close.dataset.closeSymbol=symbol;close.setAttribute('aria-label','Close all positions for '+symbol);close.disabled=closing||closeLoading||submitting;close.onclick=()=>reviewBulkClose(symbol);content.append(close);}cell.append(content);header.append(cell);return [header,...details];
    });
  }
  async function refresh(){
    if(replayMode)return;
    if(loading||!running||drawingDrag||zoneDrag||priceAlertDrag||orderDrag||conditionDrag||el('pane').hidden||document.hidden)return;
    loading=true;const version=revision;
    try{
      const symbol=el('symbol').value,timeframe=el('timeframe').value;
      const next=await call('terminal/market',{symbol,timeframe,trend_dashboard:true,include_closed_m5:!editingOrder&&!editingPosition});if(version!==revision||drawingDrag||zoneDrag||priceAlertDrag||orderDrag||conditionDrag)return;
      if(JSON.stringify([next.server,next.account])!==scope){autoReconnectBlocked=true;running=false;liveEquity=null;clearMarket();throw Error('MT5 account changed. Connect again to load its workspace.');}
      market=next;renderEquity(next);renderTrendDashboard(next.trend_alignment);rememberStructureHistory(timeframe,next);loadStructureDrafts();
      const latest=next.bars.map(b=>({time:b[0]/1000,open:b[1],high:b[2],low:b[3],close:b[4],volume:b[5]||0}));
      const history=liveHistoryEntry();bars=mergeReplayBars(history.bars,latest);history.bars=bars;
      const stale=Date.now()/1000-quoteTimestamp(next)>30||quoteTimestamp(next)>Date.now()/1000+5;
      el('feed').textContent=stale?'Last available quotes':next.demo?'Demo · connected':'Live · connected';el('feed').classList.toggle('online',!stale);
      el('chart-title').textContent=`${symbol} · ${intervalLabel(timeframe)}`;el('ticket-symbol').textContent=symbol;
      el('bid').textContent='BID '+format(next.bid);el('ask').textContent='ASK '+format(next.ask);el('quote-time').textContent=(stale?'STALE · ':'')+new Date(quoteTimestamp(next)*1000).toISOString().replace('T',' ').slice(0,19)+' UTC';
      el('account').replaceChildren(text('strong',`${next.demo?'DEMO':'LIVE'} · ${next.account}`),text('small',next.server),...['balance','equity','margin_free'].map(name=>text('div',`${name==='margin_free'?'Free margin':name[0].toUpperCase()+name.slice(1)}  ${Number(next[name]).toFixed(2)} ${next.currency}`)));
      el('volume').min=next.volume_min;el('volume').max=next.volume_max;el('volume').step=next.volume_step;el('volume-info').textContent=`${next.volume_min}–${next.volume_max} lots · step ${next.volume_step} · spread ${format(next.ask-next.bid)}`;
      el('position-count').textContent=next.positions.length;
      if(closeToken&&closePosition&&!closing){const current=next.positions.find(p=>p.ticket===closePosition.ticket);if(!current||current.volume!==closePosition.volume||current.type!==closePosition.type||current.symbol!==closePosition.symbol){cancelClose(false);el('close-status').textContent='Position changed or is no longer open. Review it again before closing.';}}
      const rows=symbolGroupedRows('position',next.positions,10,next.currency,p=>{const row=document.createElement('tr');for(const value of [p.ticket,p.symbol,p.type===0?'BUY':'SELL',displayLots(p.volume),p.price_open,p.price_current,p.sl||'—',p.tp||'—',Number(p.profit).toFixed(2)])row.append(text('td',value));row.lastChild.className=p.profit>=0?'gain':'loss';const action=document.createElement('td'),edit=text('button','Edit SL / TP');edit.type='button';edit.dataset.editPosition=p.ticket;edit.disabled=p.symbol!==symbol||submitting||closing;edit.onclick=()=>beginPositionEdit(p);action.append(brokerChartButton('position',p),edit);const button=text('button','Close','terminal-close-action');button.type='button';button.dataset.position=p.ticket;button.title='Review closing this entire position';button.disabled=closing||closeLoading||submitting;button.onclick=()=>reviewClose(p);action.append(button);row.append(action);return row;});
      el('positions').replaceChildren(...(rows.length?rows:[(()=>{const row=document.createElement('tr'),cell=text('td','No open positions.');cell.colSpan=10;row.append(cell);return row;})()]));
      if(editingPosition&&!next.positions.some(p=>p.ticket===editingPosition.ticket)){endOrderEdit();for(const field of ['order-price','sl','tp'])el(field).value='';el('order-summary').textContent='Position is no longer open. No amendment sent.';}
      const orders=next.orders||[];el('pending-count').textContent=orders.length;
      if(editingOrder&&!orders.some(order=>order.ticket===editingOrder.ticket)){endOrderEdit();for(const field of ['order-price','sl','tp'])el(field).value='';el('order-summary').textContent='The order is no longer pending. Check positions before creating another order.';}
      if(closeToken&&cancelOrder&&!closing&&!orders.some(o=>o.ticket===cancelOrder.ticket)){cancelClose(false);el('close-status').textContent='Order is no longer pending. Check whether it filled in open positions.';}
      const orderNames={2:'BUY LIMIT',3:'SELL LIMIT',4:'BUY STOP',5:'SELL STOP',6:'BUY STOP LIMIT',7:'SELL STOP LIMIT'};
      el('orders').replaceChildren(...(orders.length?symbolGroupedRows('order',orders,9,next.currency,order=>{const row=document.createElement('tr');for(const value of [order.ticket,order.symbol,orderNames[order.type]||order.type,displayLots(order.volume),order.price,order.sl||'—',order.tp||'—',brokerExpiryTime(order.expires_at_utc??order.expires_at)])row.append(text('td',value));const cell=document.createElement('td'),button=text('button','Cancel','terminal-cancel-action');button.type='button';button.dataset.order=order.ticket;button.disabled=closing||closeLoading||submitting;button.onclick=()=>reviewCancel(order);const edit=text('button','Edit');edit.type='button';edit.dataset.editOrder=order.ticket;edit.disabled=order.symbol!==el('symbol').value||![2,3,4,5].includes(order.type)||submitting||closing;edit.onclick=()=>beginOrderEdit(order);cell.append(brokerChartButton('order',order),edit,button);row.append(cell);return row;}):[(()=>{const row=document.createElement('tr'),cell=text('td','No pending orders.');cell.colSpan=9;row.append(cell);return row;})()]));
      if(tradeTab==='closed'&&(closedScope!==scope||Date.now()-closedAt>15000))loadClosed();
      updateTicket();renderMarket();status(next.protection_warning||(stale?'Market is quiet or closed. Showing the latest available broker candles.':`${symbol} · ${bars.length} broker candles · ${next.interval_note||'Drawings and layouts save locally'}`));
      await checkConditions(next,version);
      const quoteSymbols=[...new Set([...state.watch.map(resolveBrokerSymbol).filter(Boolean),...state.alerts.filter(a=>!a.fired).map(a=>a.symbol)])].filter(symbol=>symbols.includes(symbol));
      if(quoteSymbols.length){try{const batches=[];for(let i=0;i<quoteSymbols.length;i+=40)batches.push(quoteSymbols.slice(i,i+40));const results=await Promise.all(batches.map(symbols=>call('terminal/quotes',{symbols})));if(version===revision){if(results.some(result=>JSON.stringify([result.server,result.account])!==scope))throw Error('Account changed. Reconnect MT5.');quotes=Object.assign({},...results.map(result=>result.quotes));renderWatchlist();checkAlerts();}}catch(error){if(version===revision)status('Chart loaded; watchlist quotes unavailable: '+error.message);}}
    }catch(error){if(version===revision){el('feed').textContent='Disconnected';el('feed').classList.remove('online');status(error.message);detachConditions('Stopped: market connection lost.');running=false;nextAutoConnect=Date.now()+10000;market=null;renderEquity();invalidate();}}
    finally{loading=false;if(version!==revision)refresh();}
  }
  async function loadClosed(){
    if(!market||closedLoading)return;closedLoading=true;const expectedScope=scope;
    if(closedScope!==scope){closedAt=0;el('closed').replaceChildren();}
    el('closed-status').textContent='Loading closed positions from MT5…';
    try{
      const result=await call('terminal/closed',{});if(scope!==expectedScope)return;
      if(JSON.stringify([result.server,result.account])!==scope)throw Error('Account changed. Reconnect MT5.');
      const rows=result.positions.map(p=>{const row=document.createElement('tr');
        for(const value of [p.id,p.symbol,p.side,p.volume,Number(p.entry).toLocaleString('en-US',{maximumFractionDigits:8}),Number(p.exit).toLocaleString('en-US',{maximumFractionDigits:8}),new Date(p.end).toISOString().replace('T',' ').slice(0,19),`${Number(p.net).toFixed(2)} ${result.currency}`])row.append(text('td',value));
        row.lastChild.className=p.net>=0?'gain':'loss';return row;});
      if(!rows.length){const row=document.createElement('tr'),cell=text('td','No supported closed positions in the last 30 days.');cell.colSpan=8;row.append(cell);rows.push(row);}
      el('closed').replaceChildren(...rows);el('closed-status').textContent=result.note;closedAt=Date.now();closedScope=scope;
    }catch(error){if(scope===expectedScope){el('closed-status').textContent=error.message;closedAt=Date.now();}}finally{closedLoading=false;}
  }
  function selectTradeTab(name,focus=false){
    el('close-all').hidden=name!=='open';
    el('open-pnl').hidden=name!=='open';
    tradeTab=name;for(const tab of ['open','pending','closed']){const active=tab===name;el('panel-'+tab).hidden=!active;el('tab-'+tab).setAttribute('aria-selected',String(active));el('tab-'+tab).tabIndex=active?0:-1;}
    if(focus)el('tab-'+name).focus();if(name==='closed'&&(closedScope!==scope||Date.now()-closedAt>15000))loadClosed();
  }
  for(const name of ['open','pending','closed']){
    el('tab-'+name).onclick=()=>selectTradeTab(name);
    el('tab-'+name).onkeydown=event=>{const names=['open','pending','closed'],index=names.indexOf(name);if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();selectTradeTab(names[event.key==='Home'?0:event.key==='End'?2:(index+(event.key==='ArrowRight'?1:2))%3],true);}};
  }
  el('start').onclick=()=>connectWorkspace();
  el('settings').onclick=()=>{const open=document.body.classList.toggle('terminal-connection-open');el('settings').setAttribute('aria-expanded',String(open));document.getElementById('connection-settings').open=open;if(open)document.querySelector('.connection').scrollIntoView({block:'start'});};
  el('symbol').onchange=selectionChanged;el('timeframe').onchange=()=>chooseInterval(el('timeframe').value);
  for(const name of sessionControls)el(name).onchange=()=>{primitive?.update();persist();};
  for(const name of [...indicators.filter(name=>!sessionControls.includes(name)),'style'])el(name).onchange=()=>{buildChart();setTool(tool);persist();};
  document.querySelectorAll('[data-drawing]').forEach(button=>button.onclick=()=>setTool(button.dataset.drawing));
  el('plan-form').onsubmit=event=>{
    event.preventDefault();const item=currentDrawings()[selectedDrawing];if(!isPosition(item)||item.locked)return;
    const updated=structuredClone(item);updated.a.price=planPrice(Number(el('plan-entry').value));updated.b.price=planPrice(Number(el('plan-target').value));updated.c.price=planPrice(Number(el('plan-stop').value));updated.volume=Number(el('plan-volume').value);
    if(!A.positionMetrics(updated)||!Number.isFinite(updated.volume)||updated.volume<=0){el('plan-estimate').textContent='Long: stop < entry < target. Short: target < entry < stop. Enter positive lot volume.';return;}
    if(JSON.stringify(item)!==JSON.stringify(updated))recordDrawingEdit();currentDrawings()[selectedDrawing]=updated;persist();updateSelectionPrices(true);primitive?.update();
  };
  el('plan-close').onclick=()=>el('position-plan').close();
  el('position-plan').addEventListener('close',()=>el('chart').focus({preventScroll:true}));
  el('plan-ticket').onclick=()=>{
    if(replayMode)return;
    selectSetupTab('order');
    const item=currentDrawings()[selectedDrawing],metrics=A.positionMetrics(item);if(!metrics)return;
    el('position-plan').close();
    endOrderEdit();invalidate();el('side').value=metrics.side;el('sl').value=metrics.stop.toFixed(market?.digits??5);el('tp').value=metrics.target.toFixed(market?.digits??5);el('volume').value=item.volume||market.volume_min;
    el('order-kind').value='PENDING';el('order-price').value=metrics.entry.toFixed(market?.digits??5);updateOrderKind();
    el('order-summary').textContent='Plan entry, SL/TP and volume copied to a pending-order draft. Limit or stop is chosen from the entry price. Review the order and broker checks before submitting.';
  };
  el('delete-drawing').onclick=removeSelectedDrawing;
  el('undo').onclick=()=>restoreDrawingEdit();el('redo').onclick=()=>restoreDrawingEdit(true);el('lock-drawing').onclick=toggleDrawingLock;el('clear').onclick=()=>{if(!currentDrawings().some(item=>!item.locked))return;recordDrawingEdit();state.drawings[drawingKey()]=currentDrawings().filter(item=>item.locked);selectDrawing(-1);pending=null;persist();primitive?.update();};
  el('fit').onclick=()=>{clearAnalysisJump();resetAnalysisView();renderAnalysis();chart.timeScale().fitContent();};el('latest').onclick=()=>{if(!bars.length)return;clearAnalysisJump();resetAnalysisView();renderAnalysis();chart.timeScale().setVisibleLogicalRange({from:Math.max(0,bars.length-120),to:bars.length+8});};
  el('layout-save').onclick=()=>{saved.namedLayout=layout();persist();status('Layout saved. Use Restore layout to return to these settings.');};
  el('layout-restore').onclick=()=>{if(!saved.namedLayout){status('Save a layout first.');return;}applyLayout(saved.namedLayout);selectionChanged();buildChart();status('Saved layout restored.');};
  el('pane').addEventListener('keydown',event=>{if(event.target.closest('dialog[open],input,textarea,select,[contenteditable="true"]'))return;if((event.ctrlKey||event.metaKey)&&!event.altKey&&['z','y'].includes(event.key.toLowerCase())&&!document.querySelector('dialog[open]')){event.preventDefault();restoreDrawingEdit(event.key.toLowerCase()==='y'||event.shiftKey);return;}if(event.key==='Escape'){finishPriceAlertDrag(true);finishConditionDrag(true);conditionPick=null;finishOrderDrag(true);setTool('cursor');}if((event.key==='Delete'||event.key==='Backspace')&&selectedDrawing>=0){event.preventDefault();removeSelectedDrawing();}});
  function brokerExpiryTime(stamp){return Number(stamp)>0?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(Number(stamp)*1000))+' Bangkok (UTC+7)':'Good Till Cancelled';}
  function manualExpiry(){return el('pending-expiry-mode').value==='CANDLES'?{mode:'CANDLES',timeframe:el('pending-expiry-frame').value,candles:Number(el('pending-expiry-candles').value)}:{mode:'GTC'};}
  function manualExpiryError(){
    if(el('order-kind').value==='MARKET'||editingOrder||editingPosition||el('pending-expiry-mode').value!=='CANDLES')return '';
    const count=Number(el('pending-expiry-candles').value);if(!Number.isInteger(count)||count<1||count>1000)return 'Choose 1–1000 whole candles.';
    return market?.specified_expiry===false?'This broker does not support specified expiry for this symbol. Choose Good till cancelled or another symbol.':'';
  }
  function updateOrderHint(){
    if(market){el('sell-quote').textContent=Number(market.bid).toFixed(market.digits);el('buy-quote').textContent=Number(market.ask).toFixed(market.digits);}
    document.querySelectorAll('[data-ticket-side]').forEach(button=>{button.setAttribute('aria-pressed',String(button.dataset.ticketSide===el('side').value));button.disabled=!!(editingOrder||editingPosition)||submitting||closing;});
    el('volume-down').disabled=!!(editingOrder||editingPosition);el('volume-up').disabled=!!(editingOrder||editingPosition);
    const isPending=el('order-kind').value!=='MARKET',kind=inferredKind();el('pending-entry').hidden=!isPending&&!editingPosition;el('order-price').required=isPending;
    document.querySelectorAll('[data-ticket-mode]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.ticketMode===el('order-kind').value)));
    el('pending-expiry').hidden=!isPending||!!(editingOrder||editingPosition);const candleExpiry=el('pending-expiry-mode').value==='CANDLES';el('pending-expiry-settings').hidden=!candleExpiry;el('pending-expiry-candles').disabled=!isPending||!candleExpiry||!!(editingOrder||editingPosition);el('pending-expiry-frame').disabled=el('pending-expiry-candles').disabled;el('pending-expiry-mode').disabled=!isPending||!!(editingOrder||editingPosition);el('pending-expiry-candles').required=isPending&&candleExpiry&&!editingOrder&&!editingPosition;el('pending-expiry-note').textContent=manualExpiryError()||(candleExpiry?'The current partial candle counts as the first. Review shows and locks the exact Bangkok deadline. Scheduled closes include market closures. Once accepted, the broker handles expiry even when your laptop is off.':'No expiry deadline. The order remains until filled or cancelled, subject to broker rules.');
    el('inferred-type').textContent=isPending&&kind?(kind==='LIMIT'?'Limit':'Stop'):'';
    el('order-hint').textContent=editingPosition?'Entry and volume are fixed. Drag or type SL / TP; × removes protection. Review to apply.':!isPending?'Drag SL / TP handles from the entry line to add protection.':!kind?'Drag the entry line or type its price.':`${el('side').value} ${kind} · ${editingOrder?'original expiry preserved':candleExpiry?'expires after '+el('pending-expiry-candles').value+' '+el('pending-expiry-frame').value+' closes':'GTC'} · Drag lines to adjust.`;
  }
  function updateOrderKind(){ticketDraftHidden=false;saved.ticketDraftHidden=false;seedPendingEntry();updateOrderHint();invalidate();syncDraftLines();if(draftTemplateSource)saveConditions();}
  for(const side of ['SELL','BUY'])document.querySelector(`[data-ticket-side="${side}"]`).onclick=()=>{if(editingOrder||editingPosition||submitting||closing)return;el('side').value=side;updateOrderKind();};
  for(const field of ['sl','tp'])el('clear-'+field).onclick=()=>{el(field).value='';updateOrderKind();};
  for(const [id,direction] of [['volume-down',-1],['volume-up',1]])el(id).onclick=()=>{if(editingOrder||editingPosition)return;const min=market?.volume_min||.01,max=market?.volume_max||100,step=market?.volume_step||.01;el('volume').value=Number(Math.max(min,Math.min(max,(Number(el('volume').value)||min)+direction*step)).toFixed(8));updateOrderKind();};
  for(const name of ['pending-expiry-mode','pending-expiry-frame','pending-expiry-candles'])el(name).addEventListener('input',()=>{updateOrderHint();invalidate();});
  el('order-kind').onchange=updateOrderKind;el('side').onchange=updateOrderKind;
  document.querySelectorAll('[data-ticket-mode]').forEach(button=>button.onclick=()=>{el('order-kind').value=button.dataset.ticketMode;updateOrderKind();});
  el('show-ticket').onchange=()=>{syncDraftLines();};
  el('ticket').oninput=event=>{if(!['terminal-order-price','terminal-volume','terminal-sl','terminal-tp'].includes(event.target.id))return;ticketDraftHidden=false;saved.ticketDraftHidden=false;updateOrderHint();invalidate();syncDraftLines();};
  el('ticket').onsubmit=async event=>{
    event.preventDefault();if(submitting||reviewing||closing)return;invalidate();reviewing=true;updateTicket();const version=ticketRevision;
    const body={symbol:el('symbol').value,side:el('side').value,order_kind:el('order-kind').value,price:el('order-price').value,volume:el('volume').value,sl:el('sl').value,tp:el('tp').value};
    if(body.order_kind!=='MARKET'&&!editingOrder&&!editingPosition)body.pending_expiry=manualExpiry();
    try{const result=await call(editingPosition?'terminal/position-preview':editingOrder?'terminal/modify-preview':'terminal/preview',editingPosition?{position:editingPosition.ticket,sl:body.sl,tp:body.tp}:editingOrder?{order:editingOrder.ticket,price:body.price,sl:body.sl,tp:body.tp}:body);if(version!==ticketRevision)return;preview=result.preview;
      const r=result.request;const kind=result.order_kind||inferredKind()||body.order_kind;el('order-summary').replaceChildren(text('strong',`${result.demo===false?'LIVE':result.demo===true?'DEMO':market?.demo?'DEMO':'LIVE'} ${result.account} / ${result.server}`),text('p',editingPosition?`AMEND position #${editingPosition.ticket} · SL ${r.sl||'none'} · TP ${r.tp||'none'}. Entry and volume remain fixed.`:editingOrder?`AMEND pending #${editingOrder.ticket} · entry ${r.price} · SL ${r.sl||'none'} · TP ${r.tp||'none'}. Original broker type and expiration are preserved.`:`${body.side} ${kind} · ${r.volume} lots ${r.symbol} ${body.order_kind==='MARKET'?'at market (quote '+r.price+')':'at entry '+r.price+' · '+(r.expiration?'Broker expiry '+brokerExpiryTime(result.expiration_utc??r.expiration):'Good Till Cancelled')}. SL ${r.sl||'none'} · TP ${r.tp||'none'}.`));el('submit').textContent=`Confirm & send ${(result.demo??market?.demo)?'demo':'LIVE'} order`;el('submit').hidden=false;
      expiryTimer=setTimeout(()=>{if(preview===result.preview){invalidate(false);el('order-summary').append(text('p','Preview expired. Review again.'));}},result.expires_in*1000);
    }catch(error){if(version===ticketRevision)el('order-summary').textContent=error.message;}finally{reviewing=false;updateTicket();}
  };
  el('submit').onclick=async()=>{
    if(!preview||submitting||closing)return;
    const body={preview};
    if(!editingOrder&&!editingPosition){
      const checks=Object.fromEntries([...el('no-wick-checklist').querySelectorAll('[data-no-wick-check]')]
        .map(input=>[input.dataset.noWickCheck,input.checked]));
      if(Object.values(checks).some(Boolean))body.no_wick_checklist=checks;
      const shown=el('no-wick-checklist').open?el('no-wick-m5-status').textContent:'';
      body.no_wick_m5_readout=shown||noWickM5Readout(liveQuoteFresh()).message;
    }
    invalidate(false);submitting=true;updateTicket();
    try{const result=await call('terminal/submit',body);
      if([10008,10009,10010].includes(result.retcode)&&!editingOrder&&!editingPosition)clearNoWickChecklist();
      el('order-summary').replaceChildren(text('strong',`Broker result ${result.retcode}: ${result.comment}`),text('p',result.operation==='position-sltp'?`Position SL / TP amendment result. ${result.message}`:result.operation==='modify'?`Pending amendment result for order ${result.order}. Check the broker order list for final levels. ${result.message}`:result.operation==='pending'?`Pending order ${result.order}. Broker result determines acceptance; this is not a filled position. ${result.message}`:`Order ${result.order} · deal ${result.deal} · filled ${result.volume} at ${result.price}. ${result.message}`));if(result.protection_warning)el('order-summary').append(text('p',result.protection_warning));if(result.no_wick_checklist_warning)el('order-summary').append(text('p',result.no_wick_checklist_warning));if(result.journal_warning)el('order-summary').append(text('p',result.journal_warning));else if(result.journal_recorded)el('order-summary').append(text('p','Condition setup saved to journal.'));if(result.operation==='pending'){selectTradeTab('pending');for(const field of ['order-price','sl','tp'])el(field).value='';updateOrderHint();syncDraftLines();}}
    catch(error){el('order-summary').textContent=error.message+' Check MT5 before retrying.';}finally{submitting=false;updateTicket();refresh();}
  };
  el('journal').onclick=()=>{if(typeof allowJournalSwitch==='function'&&!allowJournalSwitch())return;document.getElementById('journal-search').value=el('symbol').value;showJournalView('journal');};
  el('sync-journal').onclick=async()=>{if(typeof task!=='function')return;await task(async()=>{await loadHistory();status('Closed trades synced to your journal for the selected history dates.');});};
  // Capture selected-object drags before the chart can interpret them as panning.
  el('chart').addEventListener('pointerdown',event=>{
    if(replayPicking){replayPickerPointer={x:event.clientX,y:event.clientY,id:event.pointerId};return;}
    if(tool==='rectangle'&&market&&event.button===0){
      const p=pointerPoint(event),size=chart.paneSize(0);if(zoneDrag||p.x<0||p.y<0||p.x>size.width||p.y>size.height)return;
      const a=zonePoint(event);if(!a)return;
      zoneDrag={a,b:a,x:p.x,y:p.y,moved:false,pointerId:event.pointerId};el('chart').focus({preventScroll:true});el('chart').setPointerCapture(event.pointerId);event.preventDefault();event.stopImmediatePropagation();primitive?.update();return;
    }
    if(tool!=='cursor'||!market||event.button!==0)return;
    const p=pointerPoint(event),size=chart.paneSize(0);if(p.x<0||p.y<0||p.x>size.width||p.y>size.height)return;
    const alertHit=hitPriceAlert(p);
    if(alertHit){event.preventDefault();event.stopImmediatePropagation();if(alertHit.cancel){cancelPriceAlert(alertHit.alert.id);return;}priceAlertDrag={alert:alertHit.alert,scope,price:alertHit.alert.price,direction:alertHit.alert.direction,pointerId:event.pointerId,offset:p.y-main.priceToCoordinate(alertHit.alert.price)};el('chart').focus({preventScroll:true});el('chart').setPointerCapture(event.pointerId);return;}
    if(!replayMode&&pickConditionPrice(event,p))return;
    const conditionHit=replayMode?null:conditionLineHit(p);if(conditionHit&&!drawingHit(p)){startConditionDrag(event,conditionHit);return;}
    const hit=drawingHit(p),draft=draftLevelHit(p),broker=pendingLevelHit(p),position=(market.positions||[]).filter(item=>item.symbol===el('symbol').value&&brokerLevelVisible('position',item)).flatMap(item=>['sl','tp'].map(field=>({position:item,field,y:item[field]>0?main.priceToCoordinate(item[field]):null}))).find(item=>Number.isFinite(item.y)&&Math.abs(item.y-p.y)<=6);
    if(!submitting&&!closing&&!hit&&!draft&&!broker&&position&&market){if(beginPositionEdit(position.position))startTicketDrag(event,position.field);return;}
    if(!submitting&&!closing&&!hit&&(draft||broker)){
      const field=draft?.field||broker.field;if(!draft&&!beginOrderEdit(broker.order))return;
      startTicketDrag(event,field);return;
    }
    selectDrawing(hit?.index??-1,hit?.anchor??null);
    if(!hit||currentDrawings()[hit.index]?.locked)return;
    el('chart').focus({preventScroll:true});event.preventDefault();event.stopImmediatePropagation();
    const list=currentDrawings(),original=structuredClone(list[hit.index]);
    drawingDrag={...hit,list,original,pointerId:event.pointerId,x:p.x,y:p.y,shiftAxis:null,logical:chart.timeScale().coordinateToLogical(p.x),price:main.coordinateToPrice(p.y)};
    el('chart').setPointerCapture(event.pointerId);
  },true);
  el('chart').addEventListener('pointermove',event=>{
    if(priceAlertDrag){if(event.pointerId!==priceAlertDrag.pointerId)return;const p=pointerPoint(event),size=chart.paneSize(0),price=main.coordinateToPrice(Math.max(0,Math.min(size.height,p.y-priceAlertDrag.offset)));if(Number.isFinite(price)&&price>0){priceAlertDrag.alert.price=planPrice(price);priceAlertDrag.alert.direction=price>=market.bid?'above':'below';primitive?.update();}event.preventDefault();event.stopImmediatePropagation();return;}
    if(zoneDrag){if(event.pointerId!==zoneDrag.pointerId)return;const b=zonePoint(event),p=pointerPoint(event);if(b){zoneDrag.b=b;zoneDrag.moved=Math.abs(p.x-zoneDrag.x)>=3&&Math.abs(p.y-zoneDrag.y)>=3;primitive?.update();}event.preventDefault();event.stopImmediatePropagation();return;}
    if(replayPicking){if(replayPickerPointer&&Math.hypot(event.clientX-replayPickerPointer.x,event.clientY-replayPickerPointer.y)>6)replayPickerPointer.dragged=true;previewReplayStart(event);return;}
    if(!market||tool!=='cursor')return;
    const p=pointerPoint(event);
    const hovered=drawingHit(p);hoverDrawingHandle(hovered?.anchor&&isPosition(currentDrawings()[hovered.index])&&!currentDrawings()[hovered.index].locked?hovered.index:-1);
    if(conditionDrag){moveConditionDrag(event);return;}
    if(orderDrag){event.preventDefault();event.stopImmediatePropagation();if(event.pointerId!==orderDrag.pointerId)return;const pointerPrice=main.coordinateToPrice(p.y),price=Number.isFinite(pointerPrice)?orderDrag.levelPrice+pointerPrice-orderDrag.pointerPrice:null;if(Number.isFinite(price)&&price>0){el(orderDrag.field).value=dragProtectionPrice(orderDrag.field,price).toFixed(market.digits);updateOrderKind();}el('chart').style.cursor='ns-resize';return;}
    if(!drawingDrag&&conditionLineHit(p)){el('chart').style.cursor='ns-resize';return;}
    if(!drawingDrag){const alertHit=hitPriceAlert(p);if(alertHit){el('chart').style.cursor=alertHit.cancel?'pointer':'ns-resize';return;}const size=chart.paneSize(0);el('chart').style.cursor=p.x>=0&&p.y>=0&&p.x<size.width&&p.y<size.height&&draftLevelHit(p)||pendingLevelHit(p)?'ns-resize':drawingHit(p)?(currentDrawings()[drawingHit(p).index]?.locked?'pointer':'move'):'crosshair';return;}
    event.preventDefault();event.stopImmediatePropagation();
    const drag=drawingDrag,size=chart.paneSize(0);let x=Math.max(0,Math.min(size.width,p.x)),y=Math.max(0,Math.min(size.height,p.y));
    if(event.shiftKey){
      if(!drag.shiftAxis){if(Math.hypot(p.x-drag.x,p.y-drag.y)<3)return;drag.shiftAxis=Math.abs(p.x-drag.x)>=Math.abs(p.y-drag.y)?'horizontal':'vertical';}
      if(drag.shiftAxis==='horizontal')y=drag.y;else x=drag.x;
    }else drag.shiftAxis=null;
    const logical=chart.timeScale().coordinateToLogical(x),rawPrice=main.coordinateToPrice(y);if(logical===null||rawPrice===null)return;
    const snapped=drag.anchor&&drag.anchor!=='width'?snapDrawingPoint(x,y,logical,event):null;
    const originalAnchor=drag.original[drag.anchor],price=drag.shiftAxis==='horizontal'?(originalAnchor?.price??drag.price):(snapped?.price??rawPrice);
    const updated=structuredClone(drag.original);
    if(isPosition(updated)&&drag.anchor){
      const direction=updated.type==='long-position'?1:-1,tick=market.tick_size||10**-market.digits;
      if(drag.anchor==='width')updated.b.time=drag.shiftAxis==='vertical'?drag.original.b.time:Math.max(updated.a.time+intervalSeconds(),drawingTime(logical));
      else if(drag.anchor==='a'){const low=Math.min(updated.b.price,updated.c.price)+tick,high=Math.max(updated.b.price,updated.c.price)-tick;updated.a.price=planPrice(Math.max(low,Math.min(high,price)));}
      else if(drag.anchor==='b')updated.b.price=planPrice(direction===1?Math.max(updated.a.price+tick,price):Math.max(tick,Math.min(updated.a.price-tick,price)));
      else updated.c.price=planPrice(direction===1?Math.max(tick,Math.min(updated.a.price-tick,price)):Math.max(updated.a.price+tick,price));
    }else if(drag.anchor)updated[drag.anchor]={time:drag.shiftAxis==='vertical'?originalAnchor.time:snapped?.time??drawingTime(logical),price};
    else for(const name of ['a','b','c'])if(updated[name])updated[name]={time:drag.shiftAxis==='vertical'?drag.original[name].time:drawingTime(drawingLogical(drag.original[name].time)+logical-drag.logical),price:drag.shiftAxis==='horizontal'?drag.original[name].price:isPosition(updated)?planPrice(drag.original[name].price+price-drag.price):drag.original[name].price+price-drag.price};
    if(updated.horizontal&&['a','b'].includes(drag.anchor))updated[drag.anchor==='a'?'b':'a'].price=updated[drag.anchor].price;
    if(isPosition(updated)&&!A.positionMetrics(updated))return;
    drag.list[drag.index]=updated;updateSelectionPrices();el('chart').style.cursor=drag.shiftAxis==='horizontal'?'ew-resize':drag.shiftAxis==='vertical'?'ns-resize':'grabbing';primitive?.update();
  },true);
  el('chart').addEventListener('pointerup',event=>{if(priceAlertDrag){if(event.pointerId!==priceAlertDrag.pointerId)return;event.preventDefault();event.stopImmediatePropagation();finishPriceAlertDrag();return;}if(zoneDrag){if(event.pointerId!==zoneDrag.pointerId)return;zoneDrag.b=zonePoint(event)||zoneDrag.b;event.preventDefault();event.stopImmediatePropagation();finishZoneDrag();return;}if(conditionDrag){event.preventDefault();event.stopImmediatePropagation();finishConditionDrag();return;}if(orderDrag){event.preventDefault();event.stopImmediatePropagation();finishOrderDrag();return;}if(!drawingDrag)return;event.preventDefault();event.stopImmediatePropagation();finishDrawingDrag();},true);
  el('chart').addEventListener('pointercancel',()=>{finishPriceAlertDrag(true);finishZoneDrag(true);finishConditionDrag(true);finishOrderDrag(true);finishDrawingDrag(true);},true);
  el('chart').addEventListener('lostpointercapture',()=>{if(priceAlertDrag)finishPriceAlertDrag(true);if(zoneDrag)finishZoneDrag(true);});
  const C=window.TerminalConditions;
  let analysisMarkers=null,analysisLines=[],analysisRenderKey='',analysisPreferenceKey='',analysisSelection=null,analysisMarkerItems=new Map(),analysisLocated=null,analysisJumpView=null;
  const analysisCache=new WeakMap();
  function applyAnalysisScale(){
    if(!main)return;
    main.applyOptions({autoscaleInfoProvider:base=>{
      const info=base();if(!info?.priceRange)return info;
      const prices=[analysisLocated?.level,...(chartReviewFit?chartReviewLines.map(line=>line.options().price):[])].filter(value=>Number.isFinite(value)&&value>0);
      return prices.length?{...info,priceRange:{minValue:Math.min(info.priceRange.minValue,...prices),maxValue:Math.max(info.priceRange.maxValue,...prices)}}:info;
    }});
  }
  function resetAnalysisView(){analysisLocated=null;el('analysis-reset-view').hidden=true;applyAnalysisScale();main?.priceScale().applyOptions({autoScale:true});analysisRenderKey='';}
  function locateAnalysis(item){
    if(!market||!Number.isFinite(item.level)||item.level<=0)return;
    analysisLocated={label:item.label||C.rules[item.rule],level:item.level};
    el('analysis-reset-view').hidden=false;el('analysis-reset-view').textContent='Reset price view';
    applyAnalysisScale();main.priceScale().applyOptions({autoScale:true});analysisRenderKey='';renderAnalysis();
    status(`${analysisLocated.label} at ${format(item.level)} highlighted. Price scale includes the level and visible candles; time zoom is unchanged.`);
  }
  function toggleAnalysisLevel(item,inspect=false){
    const label=item.label||C.rules[item.rule];
    if(analysisLocated?.label===label&&analysisLocated.level===item.level){resetAnalysisView();renderAnalysis();status('Level highlight cleared. Normal price scaling restored.');return;}
    if(inspect)inspectAnalysis(item);else locateAnalysis(item);
  }
  function collapseAnalysisDetails(){el('analysis-details-body').hidden=true;el('analysis-details-toggle').setAttribute('aria-expanded','false');el('analysis-details-icon').textContent='▸';}
  el('analysis-details-toggle').onclick=()=>{const open=el('analysis-details-body').hidden;el('analysis-details-body').hidden=!open;el('analysis-details-toggle').setAttribute('aria-expanded',String(open));el('analysis-details-icon').textContent=open?'▾':'▸';};
  el('analysis-panel').querySelector('.terminal-analysis-strip').onclick=event=>{if(!event.target.closest('button,a,input,select,textarea'))el('analysis-details-toggle').click();};
  el('analysis-reset-view').onclick=()=>{resetAnalysisView();renderAnalysis();};
  function clearAnalysis(){
    clearAnalysisJump();collapseAnalysisDetails();resetAnalysisView();
    if(main)for(const line of analysisLines)main.removePriceLine(line);
    analysisLines=[];analysisMarkers?.setMarkers([]);analysisRenderKey='';analysisSelection=null;analysisMarkerItems.clear();
    el('analysis-panel').hidden=true;el('analysis-condition').disabled=true;
  }
  function analysisPreferences(save=false){
    const legacyKey='tradetrace.chartAnalysis.v1:'+scope+':'+el('symbol').value,key=legacyKey+':'+el('timeframe').value;
    if(save){try{localStorage.setItem(key,JSON.stringify({enabled:el('analysis-enabled').checked,sensitivity:el('analysis-sensitivity').value,higher:el('analysis-higher').value,keyLevels:el('analysis-key-levels').checked}));}catch(_){}return;}
    if(key===analysisPreferenceKey)return;analysisPreferenceKey=key;
    let value={};try{value=JSON.parse(localStorage.getItem(key)||localStorage.getItem(legacyKey)||'{}')||{};}catch(_){}
    el('analysis-enabled').checked=value.enabled===true;el('analysis-key-levels').checked=value.keyLevels===true;
    el('analysis-sensitivity').value=['1','2','3','5'].includes(value.sensitivity)?value.sensitivity:'2';
    el('analysis-higher').value=['H1','H4','D1'].includes(value.higher)?value.higher:'H4';
  }
  function chartStructure(tf,n){
    const history=structureHistories.get(structureKey(tf));if(!history||history.error)return null;
    // Rebuild only when completed candle data changes, never on every quote.
    if(!analysisCache.has(history))analysisCache.set(history,new Map());
    const cache=analysisCache.get(history);if(!cache.has(n))cache.set(n,A.structureAnalysis(C,history.candles,n));
    return cache.get(n);
  }
  function clearAnalysisJump(){analysisJumpView=null;el('analysis-back').hidden=true;}
  function jumpAnalysisEvent(item){
    if(!item.historical||!market)return;const logical=drawingLogical(item.time);if(!Number.isFinite(logical))return;
    if(!analysisJumpView)analysisJumpView={key:workspaceKey(),range:visibleDrawingRange(),located:analysisLocated?{...analysisLocated}:null};
    inspectAnalysis(item);chart.timeScale().setVisibleLogicalRange({from:Math.max(0,logical-25),to:logical+25});el('analysis-back').hidden=false;
    status('Showing the confirmed '+item.label+' candle. Back to view restores your previous time view.');
  }
  el('analysis-back').onclick=()=>{const previous=analysisJumpView;clearAnalysisJump();if(!previous||previous.key!==workspaceKey())return;analysisLocated=previous.located;el('analysis-reset-view').hidden=!analysisLocated;analysisRenderKey='';renderAnalysis();applyAnalysisScale();if(previous.range)restoreDrawingRange(previous.range);};
  function inspectAnalysis(item){
    locateAnalysis(item);analysisSelection=item;if(el('analysis-details-body').hidden)el('analysis-details-toggle').title='Selected level: click this summary to see details';
    el('analysis-inspect').textContent=item.swing?`${item.label} at ${format(item.level)}: a confirmed local ${item.kind==='high'?'peak':'bottom (not stop loss)'}. Swing candle ${new Date(item.time*1000).toLocaleString()}; confirmation candle ${new Date(item.confirmed*1000).toLocaleString()} (local). The marker is drawn on the confirming candle.`:item.historical?`${item.label} at ${format(item.level)}. Break candle opened ${new Date(item.time*1000).toLocaleString()} (local); confirmed only at its close. Historical event; a new condition waits for a future matching break.`:`${C.rules[item.rule]} watches ${format(item.level)}. Swing confirmed by candle ${new Date(item.confirmed_time*1000).toLocaleString()} (local). Tracking level may move when new swings confirm.`;
    el('analysis-condition').disabled=!item.rule||!C.frames.includes(el('timeframe').value);
  }
  function renderAnalysis(){
    if(replayMode){if(!el('analysis-panel').hidden||analysisLines.length||analysisLocated)clearAnalysis();return;}
    if(!market||!main)return;analysisPreferences();
    const showStructure=el('analysis-enabled').checked,showKeyLevels=el('analysis-key-levels').checked;
    document.querySelectorAll('[data-analysis-preset]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.analysisPreset==='clean'?!showStructure&&!showKeyLevels:button.dataset.analysisPreset==='structure'?showStructure&&!showKeyLevels:showKeyLevels&&!showStructure)));
    if(!showStructure&&!showKeyLevels){if(!el('analysis-panel').hidden||analysisLines.length||analysisLocated)clearAnalysis();return;}
    el('analysis-panel').hidden=false;
    const tf=el('timeframe').value,n=Number(el('analysis-sensitivity').value),higher=el('analysis-higher').value,result=showStructure?chartStructure(tf,n):null,htf=showStructure?chartStructure(higher,n):null;
    const bias=value=>value===1?'Bullish':value===-1?'Bearish':'Undetermined';
    const stale=Date.now()/1000-quoteTimestamp(market)>30;
    el('analysis-freshness').textContent=stale?'Stale quotes':'';el('analysis-freshness').hidden=!stale;
    const higherValid=(()=>{const seconds=code=>{const [,unit,n]=intervalParts(code);return Number(n)*intervalUnits[unit][3];};return seconds(higher)>seconds(tf);})();
    el('analysis-summary').textContent=`${intervalLabel(tf)} structure · ${result?bias(result.bias):'Loading'}`;
    el('analysis-context').textContent=`${stale?'STALE QUOTES · Historical context only. ':''}${higherValid?`${higher}: ${htf?bias(htf.bias):'Loading broker history'}`:'Choose a higher timeframe in Analysis.'} · ${n} swing candles each side · ${result?.count||0} completed candles. ${result&&!result.bias?'Waiting for clear structure. ':''}Wicks do not count as breaks. Based on loaded broker history.`;
    if(!showStructure){el('analysis-summary').textContent='Previous broker day / week levels';el('analysis-context').textContent=`${stale?'STALE QUOTES · Historical context only. ':''}Highs and lows from completed broker D1/W1 candles. Levels outside the visible price range may not appear on the chart.`;}
    el('analysis-legend').hidden=!showStructure;el('analysis-events').parentElement.hidden=!showStructure;el('analysis-inspect').hidden=el('analysis-condition').hidden=!showStructure;
    el('analysis-frames').hidden=!showStructure;
    if(showStructure){const framesKey=JSON.stringify(['M15','H1','H4'].map(frame=>{const value=chartStructure(frame,n),history=structureHistories.get(structureKey(frame));return [frame,value?.bias,!!history?.error,frame===tf];}));if(el('analysis-frames').dataset.key!==framesKey){el('analysis-frames').dataset.key=framesKey;el('analysis-frames').replaceChildren(...['M15','H1','H4'].map(frame=>{const value=chartStructure(frame,n),history=structureHistories.get(structureKey(frame)),label=history?.error?'Unavailable':!value?'Loading':value.bias===1?'↑':value.bias===-1?'↓':'—',button=text('button',frame+' '+label);button.type='button';button.dataset.analysisFrame=frame;button.title=frame+': '+(history?.error?'broker history unavailable':value?bias(value.bias):'loading completed broker candles')+'. Click to open this timeframe; analysis snapshots refresh up to every 30 seconds.';button.setAttribute('aria-pressed',String(frame===tf));button.onclick=()=>{if(frame===el('timeframe').value)return;const legacy='tradetrace.chartAnalysis.v1:'+scope+':'+el('symbol').value,key=legacy+':'+frame;try{if(!localStorage.getItem(key)&&!localStorage.getItem(legacy))localStorage.setItem(key,JSON.stringify({enabled:true,keyLevels:false,sensitivity:String(n),higher}));}catch(_){}el('timeframe').value=frame;renderIntervals();selectionChanged();};return button;}));}}
    const latestBreak=result?.events.at(-1);if(latestBreak)el('analysis-context').textContent+=` Latest confirmed: ${latestBreak.direction===1?'bullish':'bearish'} ${latestBreak.type} at ${format(latestBreak.level)}.`;
    const keyLevels=el('analysis-key-levels').checked?['D1','W1'].flatMap(frame=>{const history=structureHistories.get(structureKey(frame)),bar=history?.candles?.at(-1);return bar?[{label:frame==='D1'?'Previous day high':'Previous week high',level:bar.high},{label:frame==='D1'?'Previous day low':'Previous week low',level:bar.low}]:[];}):[];
    if(el('analysis-key-levels').checked&&keyLevels.length<4)el('analysis-context').textContent+=' Previous broker day/week history loading or unavailable.';
    const key=JSON.stringify([analysisPreferenceKey,tf,n,showStructure,showKeyLevels,result,keyLevels,analysisLocated]);if(key===analysisRenderKey)return;analysisRenderKey=key;
    for(const line of analysisLines)main.removePriceLine(line);analysisLines=[];analysisSelection=null;el('analysis-condition').disabled=true;
    el('analysis-inspect').textContent='Select a level or event to inspect it. Historical breaks are context, not fresh entry signals.';
    const levels=result?.levels||[],events=(result?.events||[]).slice(-8),swings=(result?.swings||[]).slice(-8);
    analysisMarkerItems.clear();
    swings.slice(-4).forEach(p=>analysisMarkerItems.set('swing:'+p.time,{swing:true,kind:p.kind,label:p.kind==='high'?'Swing high':'Swing low',level:p.price,time:p.time,confirmed:p.confirmed}));
    events.forEach((e,i)=>analysisMarkerItems.set('analysis:'+i,{rule:e.type+(e.direction===1?'_UP':'_DOWN'),level:e.level,time:e.candle.time,historical:true,label:C.rules[e.type+(e.direction===1?'_UP':'_DOWN')]}));
    const markers=[...swings.slice(-4).map(p=>({id:'swing:'+p.time,time:p.confirmed,position:p.kind==='high'?'aboveBar':'belowBar',color:'#97abc6',shape:'circle',text:p.kind==='high'?'Swing high':'Swing low'})),...events.map((e,i)=>({id:'analysis:'+i,time:e.candle.time,position:e.direction===1?'belowBar':'aboveBar',color:e.direction===1?'#70e4c2':'#ef8798',shape:e.direction===1?'arrowUp':'arrowDown',text:`${e.direction===1?'↑':'↓'} ${e.type}`})).slice(-4)].sort((a,b)=>a.time-b.time);
    if(!analysisMarkers&&L.createSeriesMarkers)analysisMarkers=L.createSeriesMarkers(main,[],{autoScale:false});analysisMarkers?.setMarkers(markers);
    el('analysis-levels').replaceChildren(...levels.map(item=>{const button=text('button',`${C.rules[item.rule]} · ${format(item.level)} · tracking`);button.type='button';button.setAttribute('aria-pressed',String(analysisLocated?.label===C.rules[item.rule]&&analysisLocated.level===item.level));button.title='Click to highlight this level; click again to clear';button.onclick=()=>toggleAnalysisLevel(item,true);analysisLines.push(main.createPriceLine({price:item.level,color:item.rule.endsWith('UP')?'#70e4c2':'#b7a2ef',lineWidth:1,lineStyle:L.LineStyle.Dashed,axisLabelVisible:true,title:`${C.rules[item.rule]} · tracking`}));return button;}));
    for(const item of keyLevels){const button=text('button',`${item.label} · ${format(item.level)}`,'terminal-key-level-value');button.type='button';button.title='Locate and highlight '+item.label+' on the chart';button.setAttribute('aria-pressed',String(analysisLocated?.label===item.label));button.onclick=()=>toggleAnalysisLevel(item);el('analysis-levels').append(button);analysisLines.push(main.createPriceLine({price:item.level,color:analysisLocated?.label===item.label?'#ffe08a':'#bca574',lineWidth:analysisLocated?.label===item.label?3:1,lineStyle:L.LineStyle.Dotted,axisLabelVisible:true,title:item.label+' · broker candles'}));}
    if(analysisLocated)analysisLines.push(main.createPriceLine({price:analysisLocated.level,color:'#ffe08a',lineWidth:3,lineStyle:L.LineStyle.Solid,axisLabelVisible:true,title:'Located · '+analysisLocated.label}));
    applyAnalysisScale();
    if(showStructure&&!levels.length)el('analysis-levels').append(text('span','No eligible unbroken level yet.','terminal-muted'));
    el('analysis-events').replaceChildren(...[...events].reverse().map(event=>{const rule=event.type+(event.direction===1?'_UP':'_DOWN'),item={rule,level:event.level,time:event.candle.time,historical:true,label:C.rules[rule]};const button=text('button',`${item.label} · ${format(item.level)} · ${new Date(item.time*1000).toLocaleString()}`);button.type='button';button.title='Jump to this confirmed break candle';button.onclick=()=>jumpAnalysisEvent(item);return button;}));
    if(!events.length)el('analysis-events').append(text('p','No confirmed BOS/MS in loaded history.','terminal-muted'));
  }
  document.querySelectorAll('[data-analysis-preset]').forEach(button=>button.onclick=()=>{
    el('analysis-enabled').checked=button.dataset.analysisPreset==='structure';el('analysis-key-levels').checked=button.dataset.analysisPreset==='levels';
    resetAnalysisView();analysisPreferences(true);renderAnalysis();loadStructureDrafts();el('analysis-menu').open=false;
  });
  for(const name of ['analysis-enabled','analysis-sensitivity','analysis-higher','analysis-key-levels'])el(name).onchange=()=>{resetAnalysisView();analysisPreferences(true);analysisRenderKey='';renderAnalysis();loadStructureDrafts();};
  el('analysis-hide').onclick=()=>{el('analysis-enabled').checked=false;el('analysis-key-levels').checked=false;analysisPreferences(true);clearAnalysis();};
  el('analysis-position').onclick=()=>{el('analysis-menu').open=false;setTool('long-position');status('Click the chart to place a Long measurement. Drag its stop and target handles to compare risk / reward. Choose Short in the drawing toolbar for a sell measurement.');};
  el('analysis-condition').onclick=()=>{
    if(!analysisSelection?.rule||!C.frames.includes(el('timeframe').value))return;
    const item=analysisSelection;restoreConditions();
    const row=conditionRow({rule:item.rule,mode:'CANDLE',timeframe:el('timeframe').value,sensitivity:Number(el('analysis-sensitivity').value),visible:true});
    selectSetupTab('conditions');selectCondition(row);openSetupBuilder('conditions');
    status('Structure condition added to your draft. It watches future breaks; review before explicitly starting.');
  };

  let conditionRun=null,conditionBusy=false,conditionDraftScope='',conditionFinished='',conditionLastResult='',conditionApplied=null,conditionDraftValid=true;
  const conditionMessage=message=>{if(el('condition-status').textContent!==message)el('condition-status').textContent=message;const phase=serverMonitorActive()?(serverMonitor.phase==='review'?'Review':serverMonitor.phase==='paused'?'Paused':serverMonitor.phase==='resuming'?'Checking restart':'Running'):serverMonitor?.phase==='saved'?'Saved':serverMonitor?.phase==='stopped'&&serverMonitor.interruption?.enabled?'Interrupted':conditionFinished?(conditionFinished.startsWith('Invalidated')?'Invalidated':conditionFinished.startsWith('Skipped')?'Skipped':'Finished'):conditionBusy?'Finishing':message.startsWith('Stopped')?'Stopped':'Draft';el('setup-phase').textContent=phase;el('setup-phase').dataset.phase=phase.toLowerCase();el('condition-stop').disabled=!serverMonitorActive()&&!conditionBusy;el('setup-new').disabled=conditionBusy||submitting||reviewing||closing;};
  const conditionStorage=()=>`tradetrace.conditions.v1:${scope}:${el('symbol').value}`;
  function detachConditions(message){serverStateKey='' ;if(serverMonitorActive()){conditionMessage(`${serverMonitor.symbol} · server monitoring continues. Reconnecting the display does not stop it.`);return;}conditionRun=null;if(conditionApplied?.state==='running')conditionApplied.state='stopped';if(el('condition-status'))conditionMessage(conditionFinished||message);renderConditionProgress();}
  function conditionRows(){return [...el('condition-list').children].map(row=>({id:row.dataset.conditionId,visible:row.dataset.visible!=='false',...Object.fromEntries([...row.querySelectorAll('[data-field]')].map(input=>[input.dataset.field,['level','low','high','sensitivity'].includes(input.dataset.field)?Number(input.value):input.value]))}));}
  function saveConditions(){recordConditionUndo();try{localStorage.setItem(conditionStorage(),JSON.stringify({executor:el('executor').value,draftSide:el('side').value,templateSource:draftTemplateSource,rows:conditionRows(),sizing:el('condition-sizing').value,autoPlan:readAutoPlan(),invalidation:readInvalidation(),entryQuality:readEntryQuality(),monitoring:readMonitorSettings(),timeout:el('condition-timeout').value,gap:el('condition-gap').value,finished:conditionFinished,lastResult:conditionLastResult,applied:conditionApplied?.state==='finished'?conditionApplied:null,showLevels:el('condition-show-levels').checked,showZones:el('condition-show-zones').checked}));}catch(_){conditionMessage('Cannot save condition draft locally.');}updateConditionSummaries();primitive?.update();}
  function conditionRow(value={rule:'TRADED_ABOVE',mode:'LIVE',timeframe:'H1',level:0,low:0,high:0}){
    const row=text('div','','terminal-condition-row');row.dataset.visible=String(value.visible!==false);row.dataset.conditionId=typeof value.id==='string'&&value.id&&!([...el('condition-list').children].some(item=>item.dataset.conditionId===value.id))?value.id:crypto.randomUUID();
    const header=text('div','','terminal-condition-row-header'),summary=text('button','','terminal-condition-summary'),editor=text('div','','terminal-condition-editor');summary.type='button';summary.setAttribute('aria-expanded','true');summary.onclick=()=>selectCondition(selectedConditionRow===row?null:row);const badge=text('span','Draft','terminal-condition-progress');badge.dataset.progress='draft';badge.setAttribute('aria-label','Condition progress');const duplicate=text('button','⧉','terminal-condition-duplicate');duplicate.type='button';duplicate.title='Duplicate condition';duplicate.setAttribute('aria-label','Duplicate condition');duplicate.onclick=event=>{event.stopPropagation();duplicateCondition(row);};header.append(summary,badge,duplicate);row.append(header,editor);
    row.onfocusin=event=>{if(event.target.matches('[data-field]'))conditionHistoryGroup={label:'Edit '+event.target.getAttribute('aria-label'),recorded:false};if(!event.target.closest('.terminal-condition-summary'))selectCondition(row);};row.onfocusout=event=>{if(event.target.matches('[data-field]'))conditionHistoryGroup=null;};row.onclick=event=>{if(row.isConnected&&!event.target.closest('.terminal-condition-summary'))selectCondition(row);};
    const visibility=text('label','Show on chart'),check=document.createElement('input');check.type='checkbox';check.checked=value.visible!==false;check.setAttribute('aria-label','Show condition on chart');check.onchange=()=>{row.dataset.visible=String(check.checked);saveConditions();};visibility.prepend(check);header.append(visibility);
    const add=(title,name,options)=>{const label=text('label',title),input=document.createElement(options?'select':'input');input.dataset.field=name;input.setAttribute('aria-label',title);if(options)for(const [code,label] of options)input.append(new Option(label,code));else{input.type='number';input.step='any';input.min='0';}input.value=value[name];label.append(input);if(!options&&name!=='sensitivity'){const pick=text('button','Pick on chart');pick.type='button';pick.onclick=()=>{setTool('cursor');selectCondition(row);conditionPick={row,field:name};if(el('setup-builder').open)closeSetupBuilder(true);el('tool-hint').textContent='Click the chart to set condition '+name+' · Escape cancels';};label.append(pick);}editor.append(label);return input;};
    const rule=add('Rule','rule',Object.entries(C.rules)),mode=add('Evaluate','mode',[['LIVE','Live Bid'],['CANDLE','Completed candle']]),tf=add('Timeframe','timeframe',C.frames.map(f=>[f,f]));
    value={sensitivity:2,...value};
    const sensitivity=add('Swing candles each side','sensitivity');sensitivity.min='1';sensitivity.max='10';sensitivity.step='1';
    const structureNote=text('p','','terminal-muted');editor.append(structureNote);
    const level=add('Price level','level'),low=add('Zone low','low'),high=add('Zone high','high');
    const update=()=>{conditionPick=null;if(C.candleOnly(rule.value))mode.value='CANDLE';mode.disabled=C.candleOnly(rule.value);tf.parentNode.hidden=mode.value==='LIVE';level.parentNode.hidden=C.zone(rule.value)||C.structure(rule.value);sensitivity.disabled=!C.structure(rule.value);sensitivity.parentNode.hidden=structureNote.hidden=!C.structure(rule.value);structureNote.textContent='Confirmed swings only. A swing needs '+sensitivity.value+' closed candles to its right. Wicks do not count as breaks.';low.parentNode.hidden=high.parentNode.hidden=!C.zone(rule.value);saveConditions();};
    row.onchange=event=>{const apply=()=>{if(event.target===rule){if(C.zone(rule.value))seedConditionZone(row);else if(!C.structure(rule.value))seedConditionLevel(row);}update();};if(event.target.matches('select[data-field]'))conditionHistoryTransaction('Edit '+event.target.getAttribute('aria-label'),apply);else apply();};row.oninput=event=>{if(event.target.tagName!=='SELECT'){structureNote.textContent='Confirmed swings only. A swing needs '+sensitivity.value+' closed candles to its right. Wicks do not count as breaks.';saveConditions();}};
    for(const [label,action] of [['↑',()=>{if(row.previousElementSibling)row.previousElementSibling.before(row);}],['↓',()=>{if(row.nextElementSibling)row.nextElementSibling.after(row);}],['Remove',()=>row.remove()]]){const button=text('button',label);button.type='button';button.setAttribute('aria-label',label==='↑'?'Move condition up':label==='↓'?'Move condition down':'Remove condition');button.onclick=event=>{event.stopPropagation();conditionHistoryTransaction(label==='Remove'?'Remove condition':label==='↑'?'Move condition up':'Move condition down',action);};editor.append(button);}
    el('condition-list').append(row);selectCondition(row);update();return row;
  }
  function restoreConditions(){
    const key=conditionStorage();if(conditionDraftScope===key)return;conditionHistorySuspended=true;conditionDraftScope=key;
    let value={};try{value=JSON.parse(localStorage.getItem(key)||'{}');}catch(_){}
    restoreConditionEvents();
    const applied=value.applied;conditionApplied=applied?.state==='finished'&&Array.isArray(applied.rows)&&applied.index===applied.rows.length?applied:null;
    conditionLastResult=typeof value.lastResult==='string'?value.lastResult:typeof value.finished==='string'?value.finished:'';renderSetupResult();
    conditionFinished=typeof value.finished==='string'?value.finished:'';detachConditions('Stopped. Review the restored draft and start when ready.');
    selectedConditionRow=null;conditionPick=null;
    el('condition-show-levels').checked=value.showLevels!==false;el('condition-show-zones').checked=value.showZones!==false;
    el('condition-list').replaceChildren();el('condition-action').value='ALERT';
    el('condition-sizing').value=restoreSizing(value.sizing);setAutoPlan(value.autoPlan);setInvalidation(value.invalidation);setEntryQuality(value.entryQuality);setMonitorSettings(value.monitoring);draftTemplateSource=value.templateSource||null;el('executor').value=value.executor==='EA'?'EA':'PYTHON';renderEAControls();if(['BUY','SELL'].includes(value.draftSide))el('side').value=value.draftSide;
    for(const name of ['timeout','gap'])el('condition-'+name).value=Number.isFinite(Number(value[name]))&&Number(value[name])>=0?value[name]:(name==='gap'?300:0);
    if(Array.isArray(value.rows))for(const row of value.rows)if(row&&typeof row==='object')conditionRow(row);
    resetConditionUndo();renderConditionValidation();if(conditionEvents.length)logConditionEvent('Restored','Saved draft restored. Monitoring was not resumed.');
  }
  for(const id of ['condition-show-levels','condition-show-zones'])el(id).onchange=()=>{finishConditionDrag(true);conditionPick=null;saveConditions();};
  el('condition-add').onclick=()=>{restoreConditions();conditionHistoryTransaction('Add condition',()=>{const row=conditionRow();seedConditionLevel(row);});};
  for(const name of ['sizing','timeout','gap'])el('condition-'+name).addEventListener('change',saveConditions);
  for(const name of ['timeout','gap'])el('condition-'+name).addEventListener('input',renderConditionValidation);
  el('condition-sizing').addEventListener('change',()=>{syncCustomSizing();ticketEstimateVersion++;ticketEstimatePending=false;clearTimeout(ticketEstimateTimer);ticketEstimate=null;ticketEstimateKey='';ticketEstimateAt=0;invalidate();syncDraftLines();});
  function syncCustomSizing(){const input=el('custom-risk-percent');el('custom-risk-field').hidden=!customSizing()||el('condition-sizing').disabled;input.setCustomValidity(invalidCustomSizing()?'Enter an equity percentage from 0.01 to 100.':'');}
  el('custom-risk-percent').addEventListener('input',()=>{
    const raw=el('custom-risk-percent').value,option=el('sizing-custom-option');option.value='PERCENT:'+raw;el('condition-sizing').value=option.value;
    syncCustomSizing();if(!invalidCustomSizing())saveConditions();ticketEstimateVersion++;ticketEstimatePending=false;ticketEstimate=null;ticketEstimateKey='';clearTimeout(ticketEstimateTimer);invalidate();syncDraftLines();
  });
  el('condition-action').onchange=()=>{syncConditionStartLabel();renderConditionComparison();};
  el('conditions-panel').addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.tagName==='INPUT')event.preventDefault();});
  const monitorEstimates=new Map(),monitorEstimateOpen=new Set();let monitorEstimateBusy='';
  let serverRegistryId='',serverSnapshotRevision=-1,serverMonitors=[],selectedMonitorId=null,serverMonitor=null,serverPollBusy=false,serverReviewShown='',serverStateKey='',serverDetachedId='';
  let keepAwakeState=null,keepAwakeBusy=false;
  function renderKeepAwake(value){
    if(value)keepAwakeState=value;const state=keepAwakeState;if(!state)return;
    const input=el('keep-awake-enabled');input.checked=state.enabled;input.disabled=keepAwakeBusy||['unavailable','closed'].includes(state.state);
    const node=el('keep-awake-status'),message=state.message+(state.preference_error?' '+state.preference_error:'');if(node.textContent!==message)node.textContent=message;node.dataset.state=state.state;
    const label=({active:'Keeping PC awake',idle:'Sleep allowed',closed:'Awake request released',off:'Sleep protection off',battery:'Plug in · battery',unknown:'Awake · verify power',error:'Sleep protection issue',unavailable:'Protection unavailable',waiting:'Requesting awake'})[state.state]||'Awake status unknown';
    const chip=el('awake-chip');if(chip.textContent!==label)chip.textContent=label;chip.title=message;chip.dataset.state=state.state;
  }
  el('awake-chip').onclick=()=>{if(monitorFilter==='results')el('monitor-filters').querySelector('[data-monitor-filter=all]').click();showMonitorWorkspace();el('keep-awake-enabled').focus({preventScroll:true});el('keep-awake-status').scrollIntoView({block:'nearest'});};
  el('keep-awake-enabled').onchange=async()=>{
    const enabled=el('keep-awake-enabled').checked;keepAwakeBusy=true;el('keep-awake-enabled').disabled=true;el('keep-awake-error').hidden=true;
    try{receiveServerConditions(await call('terminal/keep-awake',{enabled}));}catch(error){el('keep-awake-error').textContent='Keep-awake change not confirmed: '+error.message;el('keep-awake-error').hidden=false;}finally{keepAwakeBusy=false;renderKeepAwake();}
  };
  let restartResumeState=null,restartResumeBusy=false;
  let monitorHealth=null,monitorHealthReceived=0,monitorHealthError=false;
  function renderMonitorHealth(){
    const age=monitorHealthReceived?Math.max(0,(Date.now()-monitorHealthReceived)/1000):Infinity;
    const unavailable=monitorHealthError||age>10;
    const count=phase=>serverMonitors.filter(run=>run.phase===phase).length;
    const observed=serverMonitors.filter(run=>['running','review','paused'].includes(run.phase));
    const now=(monitorHealth?.checked_at||0)/1000+age;
    const fresh=observed.filter(run=>Number.isFinite(run.last_quote_time)&&now-run.last_quote_time>=-5&&now-run.last_quote_time<=30).length;
    const parts=[`${count('running')} monitoring`,`${count('paused')} paused`];
    if(count('resuming'))parts.push(`${count('resuming')} checking restart`);
    if(count('review'))parts.push(`${count('review')} awaiting review`);
    parts.push(unavailable?'Server status unavailable · monitoring status unknown':observed.length?`Fresh quotes ${fresh}/${observed.length} setups`:'No active quote checks');
    const message=parts.join(' · ');
    for(const name of ['monitor-health','monitor-health-workspace']){const node=el(name);if(node.textContent!==message)node.textContent=message;node.dataset.state=unavailable||count('paused')||fresh<observed.length?'warning':'ok';}
    const ready=el('monitor-readiness');
    ready.textContent=unavailable?'Restart readiness unknown until server reconnects.':!restartResumeState?.enabled?'Restart resume off · saved setups require manual Start.':`Restart resume on · ${monitorHealth?.restart_candidates||0} current candidate(s). Clean shutdown within 30 seconds required; account, quotes and candle checks still apply at restart.`;
  }
  setInterval(renderMonitorHealth,2000);

  function renderRestartResume(value){if(value)restartResumeState=value;const state=restartResumeState;if(!state)return;el('restart-resume-enabled').checked=state.enabled;el('restart-resume-enabled').disabled=restartResumeBusy;el('restart-resume-status').textContent=state.error||(!state.enabled?'Automatic restart resume off · saved setups require explicit Start.':state.checking?`Checking ${state.checking} setup(s) after restart. Orders remain blocked until continuity checks pass.`:'Automatic restart resume on · clean restarts within 30 seconds only. Unsafe setups remain disarmed.');}
  el('restart-resume-enabled').onchange=async()=>{const enabled=el('restart-resume-enabled').checked;restartResumeBusy=true;el('restart-resume-enabled').disabled=true;el('restart-resume-error').hidden=true;try{receiveServerConditions(await call('terminal/restart-resume',{enabled}));}catch(error){el('restart-resume-error').textContent='Restart setting not confirmed: '+error.message;el('restart-resume-error').hidden=false;}finally{restartResumeBusy=false;renderRestartResume();}};
  function serverMonitorActive(){return !!serverMonitor&&['running','paused','resuming','review','finishing'].includes(serverMonitor.phase);}
  function receiveServerConditions(payload){
    if(payload.journal_sync){const sync=payload.journal_sync;el('monitor-journal-sync').textContent=sync.error?'Automatic setup journal sync waiting: '+sync.error:sync.unsupported?'Automatic journal sync: some positions have incomplete history or scale-ins/partial closes unsupported by replay. Check MT5.':'Setup trades sync to journal automatically after closing. Open Journal to review or replay them.';}
    if(payload.storage_warning!==undefined){const warning=el('monitor-storage-status');if(warning.textContent!==payload.storage_warning)warning.textContent=payload.storage_warning;warning.hidden=!payload.storage_warning;}
    if(payload.registry_id){
      if(payload.registry_id===serverRegistryId&&payload.snapshot_revision<serverSnapshotRevision)return;
      if(serverRegistryId&&payload.registry_id!==serverRegistryId){serverMonitors=[];monitorEstimates.clear();monitorEstimateOpen.clear();serverMonitor=null;selectedMonitorId=null;serverStateKey='';invalidate();}
      serverRegistryId=payload.registry_id;serverSnapshotRevision=payload.snapshot_revision;
    }
    monitorHealthReceived=Date.now();monitorHealthError=false;monitorHealth=payload.health||null;
    if(payload.ea){eaState=payload.ea;renderEAControls();}
    if(payload.keep_awake)renderKeepAwake(payload.keep_awake);
    if(payload.restart_resume)renderRestartResume(payload.restart_resume);
    if(Array.isArray(payload.runs)){serverMonitors=payload.runs;const ids=new Set(serverMonitors.map(run=>run.id));for(const id of monitorEstimates.keys())if(!ids.has(id)){monitorEstimates.delete(id);monitorEstimateOpen.delete(id);}}
    else if(payload.run){const index=serverMonitors.findIndex(r=>r.id===payload.run.id);if(index<0)serverMonitors.push(payload.run);else serverMonitors[index]=payload.run;}
    if(selectedMonitorId===null&&payload.run)selectedMonitorId=payload.run.id;
    const run=selectedMonitorId===null?payload.run:serverMonitors.find(r=>r.id===selectedMonitorId)||null;
    renderMonitorList();
    // Runs remain in server memory after Stop/finish. An empty reply arriving
    // after a Start response belongs to an earlier poll, not a stopped setup.
    if(!run&&serverMonitor&&!Array.isArray(payload.runs))return;
    if(run&&serverMonitor&&run.id===serverMonitor.id&&(run.generation<serverMonitor.generation||run.generation===serverMonitor.generation&&run.revision<serverMonitor.revision))return;
    serverMonitor=run||null;
    if(!run){conditionRun=null;if(conditionApplied?.state==='running'){conditionApplied.state='stopped';conditionMessage('Server has no active setup. Review and Start explicitly.');}updateTicket();return;}
    const active=serverMonitorActive(),same=run.scope===scope&&run.symbol===el('symbol').value&&run.id!==serverDetachedId;
    if(run.id===serverDetachedId&&!active){conditionRun=null;updateTicket();return;}
    conditionRun=active?{...run,sequence:{rows:run.rows,index:run.applied.index,structureState:run.structureState}}:null;
    const eventKey='tradetrace.serverConditionEvents:'+run.id;
    let seen=-1;try{seen=Number(localStorage.getItem(eventKey)??-1);}catch(_){}
    for(const event of run.events||[])if(event.id>seen){logConditionEvent(event.type,event.message,run);seen=event.id;}
    try{localStorage.setItem(eventKey,String(seen));}catch(_){}
    const key=JSON.stringify([scope,el('symbol').value,run.id,run.phase,run.message,run.applied,run.structureState,run.review?.preview]);
    if(key!==serverStateKey){
      serverStateKey=key;
      if(same){
        conditionApplied=run.applied;conditionFinished=['finished','invalidated','skipped'].includes(run.phase)?run.message:'';
        if(['finished','invalidated','skipped'].includes(run.phase)){conditionLastResult=run.message;renderSetupResult();}
        saveConditions();renderConditionProgress();
      }
      conditionMessage((same?'':`${run.symbol} · account ${run.account} · `)+run.message);
      el('setup-phase').textContent=run.phase==='review'?'Review':run.phase==='paused'?'Paused':run.phase==='resuming'?'Checking restart':run.phase==='running'?'Running':run.phase==='saved'?'Saved':run.phase==='stopped'?(run.interruption?.enabled?'Interrupted':'Stopped'):run.phase==='invalidated'?'Invalidated':run.phase==='skipped'?'Skipped':'Finished';
    }
    if(run.phase==='review'&&same&&run.review&&run.review.preview!==serverReviewShown){
      const result=run.review;serverReviewShown=result.preview;
      selectSetupTab('order');invalidate();
      el('side').value=run.settings.ticket.side;el('order-kind').value=result.order_kind==='MARKET'?'MARKET':'PENDING';
      el('order-price').value=result.order_kind==='MARKET'?'':result.request.price;
      for(const field of ['volume','sl','tp'])el(field).value=result.request[field];
      ticketDraftHidden=false;updateOrderHint();syncDraftLines();preview=result.preview;
      const r=result.request;el('order-summary').textContent=`CONDITIONS COMPLETE · ${result.demo?'DEMO':'LIVE'} ${result.account} / ${result.server} · ${run.settings.ticket.side} ${result.order_kind} · ${r.volume} lots ${r.symbol} at ${r.price} · SL ${r.sl} · TP ${r.tp}. Frozen server setup; confirm below.`;
      if(result.calculation)el('order-summary').append(text('p',autoPlanSummary(result.calculation)));
      el('submit').textContent=`Confirm & send ${result.demo?'demo':'LIVE'} order`;el('submit').hidden=false;
      expiryTimer=setTimeout(()=>{if(preview===result.preview){invalidate(false);el('order-summary').append(text('p','Condition review expired. Start explicitly for a new setup.'));}},Math.max(0,run.review_expires*1000-Date.now()));
      if(el('setup-builder').open){el('builder-manual-review').open=true;setBuilderStep('review');}
      el('submit').scrollIntoView({block:'nearest'});
    }
    if(run.phase!=='review'&&preview&&preview===serverReviewShown)invalidate(false);
    updateTicket();
  }
  async function pollServerConditions(){
    if(serverPollBusy)return;serverPollBusy=true;
    try{receiveServerConditions(await call('terminal/conditions/status',selectedMonitorId?{id:selectedMonitorId}:{}));}
    catch(error){monitorHealthError=true;renderMonitorHealth();el('awake-chip').textContent='Awake status unknown';el('awake-chip').dataset.state='error';el('awake-chip').title='Server status unavailable; protection cannot be verified.';el('keep-awake-status').dataset.state='error';el('keep-awake-status').textContent='Server status unavailable. Keep-awake protection cannot be verified.';if(serverMonitorActive())conditionMessage('Server status unavailable. Monitoring status is unknown; verify the TradeTrace server and MT5. '+error.message);}
    finally{serverPollBusy=false;}
  }
  async function stopServerConditions(reason='Stopped by user. Already submitted orders remain in MT5.'){
    const id=serverMonitor?.id;if(!id)return true;
    try{const result=await call('terminal/conditions/stop',{id,reason});receiveServerConditions(result);if(result.run&&['running','paused','resuming','review','finishing'].includes(result.run.phase)){conditionMessage('A different server setup is active. Stop it before clearing this draft.');return false;}return true;}
    catch(error){conditionMessage('Stop not confirmed. The server may still be monitoring. Check the server and retry Stop. '+error.message);return false;}
  }
  async function stopBeforeDraft(reason){if(conditionBusy||submitting||reviewing||closing)return false;conditionBusy=true;updateTicket();try{return await stopServerConditions(reason);}finally{conditionBusy=false;updateTicket();}}
  el('condition-stop').onclick=()=>stopServerConditions();
  el('condition-start').onclick=async()=>{
    if(conditionBusy||submitting||reviewing||closing)return;
    try{
      if(!market)throw Error('Connect MT5 first.');
      const checks=setupReadiness(),blocked=checks.find(item=>item.state==='blocked');if(blocked)throw Error(blocked.message);
      const rows=C.validate(conditionRows()),settings=conditionComparisonSettings();
      if(readMonitorSettings().group_policy==='FIRST_ENTRY'&&!readMonitorSettings().group)throw Error('Name a linked group for first-entry cancellation.');
      conditionBusy=true;updateTicket();invalidate();
      const result=await call('terminal/conditions/start',{executor:el('executor').value,request_id:crypto.randomUUID(),multiple:true,replace_id:serverMonitor?.scope===scope&&serverMonitor.symbol===el('symbol').value&&serverMonitor.id!==serverDetachedId?serverMonitor.id:null,...readMonitorSettings(),symbol:el('symbol').value,expected_account:market.account,expected_server:market.server,rows,settings});
      conditionFinished='';serverStateKey='';selectedMonitorId=result.run?.id||selectedMonitorId;serverDetachedId='';receiveServerConditions(result);
    }catch(error){logConditionEvent('Start blocked',error.message);conditionMessage('Start not confirmed: '+error.message);await pollServerConditions();}
    finally{conditionBusy=false;updateTicket();}
  };
  async function checkConditions(){restoreConditions();await pollServerConditions();}


  let selectedConditionRow=null,conditionPick=null;
  const conditionHandleNodes=new Map();
  const conditionInput=(row,field)=>row.querySelector(`[data-field="${field}"]`);
  function seedConditionLevel(row){
    if(!market||!main)return;
    const input=conditionInput(row,'level');if(Number(input.value)>0)return;
    const size=chart.paneSize(0),p1=main.coordinateToPrice(0),p2=main.coordinateToPrice(size.height);
    const top=Math.max(p1,p2),bottom=Math.min(p1,p2),margin=(top-bottom)*.05;
    const inside=value=>Number.isFinite(value)&&value>0&&value>=bottom+margin&&value<=top-margin;
    const low=Number(conditionInput(row,'low').value),high=Number(conditionInput(row,'high').value),middle=(low+high)/2;
    const center=low>0&&high>low&&inside(middle)?middle:inside(market.bid)?market.bid:Number.isFinite(top+bottom)&&top>bottom?(top+bottom)/2:market.bid;
    const price=planPrice(center);if(price>0)input.value=price.toFixed(market.digits);
  }
  function seedConditionZone(row){
    if(!market||!main)return;
    const lowInput=conditionInput(row,'low'),highInput=conditionInput(row,'high');
    let low=Number(lowInput.value),high=Number(highInput.value);
    if(low>0&&high>0)return;
    const tick=market.tick_size||10**-market.digits,size=chart.paneSize(0);
    const p1=main.coordinateToPrice(0),p2=main.coordinateToPrice(size.height);
    const top=Math.max(p1,p2),bottom=Math.min(p1,p2);
    const span=Number.isFinite(top-bottom)&&top>bottom?top-bottom:Math.max(Math.abs(market.ask-market.bid)*4,tick*20);
    const half=Math.max(tick*2,span*.06);
    if(low>0)high=planPrice(low+half*2);
    else if(high>0)low=planPrice(Math.max(tick,high-half*2));
    else{
      const level=Number(conditionInput(row,'level').value),inside=value=>Number.isFinite(value)&&value>=bottom+half&&value<=top-half;
      const center=inside(level)?level:inside(market.bid)?market.bid:Number.isFinite(top+bottom)&&top>bottom?(top+bottom)/2:market.bid;
      low=planPrice(Math.max(tick,center-half));high=planPrice(center+half);
    }
    if(low>0&&high>low){lowInput.value=low.toFixed(market.digits);highInput.value=high.toFixed(market.digits);}
  }
  function selectCondition(row){
    selectedConditionRow=row;
    for(const item of el('condition-list').children){item.classList.toggle('active',item===row);item.querySelector('.terminal-condition-editor').hidden=item!==row;item.querySelector('.terminal-condition-summary').setAttribute('aria-expanded',String(item===row));}
    primitive?.update();
  }
  const structureHistories=new Map(),structureRequests=new Map();
  const structureKey=tf=>JSON.stringify([scope,el('symbol').value,tf]);
  function rememberStructureHistory(tf,data){
    const key=structureKey(tf),candles=data.bars.slice(0,-1).map(b=>({time:b[0]/1000,open:b[1],high:b[2],low:b[3],close:b[4]}));
    const prior=structureHistories.get(key);if(prior?.last===candles.at(-1)?.time&&JSON.stringify(prior.candles)===JSON.stringify(candles)){prior.fetched=Date.now();prior.formingTime=data.bars.at(-1)?.[0]/1000;prior.quoteTime=data.quote_time;return;}
    structureHistories.set(key,{candles,last:candles.at(-1)?.time,formingTime:data.bars.at(-1)?.[0]/1000,quoteTime:data.quote_time,fetched:Date.now(),analyses:new Map()});
    if(structureHistories.size>40)structureHistories.delete(structureHistories.keys().next().value);
  }
  function draftStructure(row){
    const key=structureKey(row.timeframe),history=structureHistories.get(key);
    if(!history)return {status:'Loading completed candles',bias:0};
    if(history.error)return {status:history.error,bias:0};
    if(!history.analyses.has(row.sensitivity)){const model=new C.Structure(row.sensitivity);for(const candle of history.candles)model.push(candle);history.analyses.set(row.sensitivity,model);}
    return history.analyses.get(row.sensitivity).snapshot(row.rule);
  }
  function loadStructureDrafts(){
    if(replayMode)return;
    if(!market)return;
    const guard=readInvalidation(),frames=conditionRows().filter(row=>C.structure(row.rule)).map(row=>row.timeframe);if(guard.enabled&&guard.source==='SWING')frames.push(guard.timeframe);
    if(serverMonitor?.scope===scope&&serverMonitor.symbol===el('symbol').value&&serverMonitor.phase==='running'){const active=serverMonitor.rows[serverMonitor.applied.index];if(active?.mode==='CANDLE')frames.push(active.timeframe);}
    const conditionFrames=new Set(frames);
    if(el('analysis-enabled').checked)frames.push(el('analysis-higher').value,'M15','H1','H4');
    if(el('analysis-key-levels').checked)frames.push('D1','W1');
    for(const tf of new Set(frames)){
      if(tf===el('timeframe').value)continue;
      const key=structureKey(tf);if(structureRequests.has(key)||Date.now()-(structureHistories.get(key)?.fetched||0)<(conditionFrames.has(tf)?1500:30000))continue;
      const requestScope=scope,symbol=el('symbol').value;structureRequests.set(key,true);
      call('terminal/market',{symbol,timeframe:tf}).then(data=>{
        if(scope!==requestScope||el('symbol').value!==symbol||JSON.stringify([data.server,data.account])!==scope)return;
        rememberStructureHistory(tf,data);renderAnalysis();renderConditionComparison();primitive?.update();
      }).catch(()=>{if(scope===requestScope&&el('symbol').value===symbol)structureHistories.set(key,{error:'Completed candles unavailable; check broker history',fetched:Date.now()});}).finally(()=>structureRequests.delete(key));
    }
  }
  function matchingAppliedCondition(row,index){return serverMonitor?.id!==serverDetachedId&&serverMonitor?.scope===scope&&serverMonitor.symbol===el('symbol').value&&conditionSignature(row)===conditionSignature(serverMonitor.rows[index])&&(!row?.id||row.id===serverMonitor.rows[index]?.id);}
  function renderConditionWaiting(){
    let message='';const run=serverMonitor;
    if(run&&run.id!==serverDetachedId&&run.scope===scope&&run.symbol===el('symbol').value&&['running','paused','resuming'].includes(run.phase)){
      const row=run.rows[run.applied.index],history=row?structureHistories.get(structureKey(row.timeframe)):null;
      message=['paused','resuming'].includes(run.phase)?run.message:run.retest_confirmation?.message||C.waitingDescription(row,run.structureState,{digits:market?.digits,now:Date.now()/1000,formingTime:history?.formingTime,quoteTime:history?.quoteTime});
      if(row&&conditionSignature(conditionRows()[run.applied.index])!==conditionSignature(row))message+=' Uses applied settings; draft edits are not active.';
    }
    for(const id of ['condition-waiting','monitor-waiting']){const node=el(id);if(node.textContent!==message)node.textContent=message;node.hidden=!message;}
  }
  function conditionChartItems(){
    if(replayMode)return [];
    if(!market||!main||conditionDraftScope!==conditionStorage())return [];
    const drafts=conditionRows(),items=[...el('condition-list').children].flatMap((row,index)=>{
      if(row.dataset.visible==='false')return [];
      const rule=conditionInput(row,'rule').value,zone=C.zone(rule);
      if(C.structure(rule)){
        const draft=drafts[index];if(Object.keys(C.fieldErrors(draft)).length)return [];
        if(!el('condition-show-levels').checked&&row!==selectedConditionRow)return [];
        const applied=matchingAppliedCondition(draft,index),passed=applied&&index<serverMonitor.applied.index?serverMonitor.observations?.findLast(event=>event.type==='passed'&&event.index===index&&event.structure):null;
        const active=applied&&serverMonitor.phase==='running'&&serverMonitor.applied.index===index&&serverMonitor.structureState;
        const model=passed?{level:passed.structure.level,broken:false}:active?serverMonitor.structureState:draftStructure(draft),price=model.level,y=price?main.priceToCoordinate(price):null;
        const levelState=passed?'passed':active?'tracking':'draft',behavior=passed?'Passed · fixed':active?'Tracking · may move':'Draft preview · may move';
        return price>0&&!model.broken&&Number.isFinite(y)?[{row,index,field:'structure',price,y,color:passed?'#70d7b7':'#bba2ff',readonly:true,levelState,label:`${C.rules[rule]} ${conditionInput(row,'timeframe').value} · ${behavior}`}]:[];
      }
      if(!(zone?el('condition-show-zones'):el('condition-show-levels')).checked&&row!==selectedConditionRow)return [];
      const low=Number(conditionInput(row,'low').value),high=Number(conditionInput(row,'high').value);
      if(zone&&!(low>0&&high>low))return [];
      const color=row===selectedConditionRow?'#e4bd70':'#78a7ff';
      return (zone?['low','high','zone']:['level']).flatMap(field=>{
        const price=field==='zone'?(low+high)/2:Number(conditionInput(row,field).value),y=main.priceToCoordinate(price);
        const applied=matchingAppliedCondition(drafts[index],index),passed=applied&&index<serverMonitor.applied.index;
        return price>0&&Number.isFinite(y)?[{row,index,field,price,y,color,low,high,levelState:passed?'passed':applied?'fixed':'draft',behavior:passed?'Passed · fixed':applied?'Applied · fixed at Start':'Draft'}]:[];
      });
    });
    const applied=serverMonitor?.id!==serverDetachedId&&serverMonitor?.scope===scope&&serverMonitor.symbol===el('symbol').value&&(['running','review'].includes(serverMonitor.phase)||serverMonitor.phase==='invalidated')?serverMonitor.invalidation:null;
    const guard=applied?.enabled?applied:invalidationPreview(),y=guard.level?main.priceToCoordinate(guard.level):null;
    if(el('invalidation-visible').checked&&guard.enabled&&guard.level>0&&Number.isFinite(y))items.push({row:null,index:-1,field:'invalidation',price:guard.level,y,color:'#ff7888',readonly:true,guard:true,levelState:applied?'frozen':'draft',label:`${applied?'Frozen at Start · cancellation':'Draft cancellation'} ${guard.direction==='BELOW'?'≤':'≥'}`});
    return items;
  }
  function renderConditionPreviews(ctx,size){
    const items=conditionChartItems(),visible=new Set();
    ctx.save();ctx.lineWidth=1;ctx.setLineDash([5,4]);
    for(const item of items){
      if(item.field==='zone'){
        const top=main.priceToCoordinate(item.high),bottom=main.priceToCoordinate(item.low);
        if(Number.isFinite(top)&&Number.isFinite(bottom)){ctx.fillStyle=item.row===selectedConditionRow?'rgba(228,189,112,.10)':'rgba(120,167,255,.08)';ctx.fillRect(0,Math.max(0,top),size.width,Math.max(0,Math.min(size.height,bottom)-Math.max(0,top)));}
      }else if(item.y>=0&&item.y<=size.height){ctx.strokeStyle=item.color;ctx.beginPath();ctx.moveTo(0,item.y);ctx.lineTo(size.width,item.y);ctx.stroke();}
      if(item.y<0||item.y>size.height)continue;
      const key=`${item.index}:${item.field}`;visible.add(key);
      let button=conditionHandleNodes.get(key);
      if(!button){button=text('button','','terminal-condition-handle');button.type='button';button.dataset.conditionGrip=item.field;button.onpointerdown=event=>startConditionDrag(event,button._condition);el('ticket-handles').append(button);conditionHandleNodes.set(key,button);}
      button.dataset.levelState=item.levelState||'draft';button._condition=item;button.style.setProperty('--condition-color',item.color);
      button.style.top=Math.max(0,Math.min(size.height-25,item.y-12))+'px';
      const label=item.guard?`${item.label} · ${item.price.toFixed(market.digits)}`:`C${item.index+1} ${item.readonly?item.label:item.field==='zone'?'Move zone':item.field==='level'?'Level':item.field==='low'?'Zone low':'Zone high'}${!item.readonly?' · '+item.behavior:''} · ${item.price.toFixed(market.digits)}`;
      if(button.textContent!==label)button.textContent=label;
      button.style.left=Math.max(0,Math.min(item.field==='zone'?180:8,size.width-button.offsetWidth-4))+'px';
      button.title=item.guard?(item.levelState==='frozen'?'Frozen cancellation from Start; later swings and draft edits do not move it. ':'Draft cancellation recalculated when Start is clicked. ')+'Click to inspect settings. Not an order stop loss.':item.readonly?(item.levelState==='passed'?'Passed break price, fixed from the recorded signal. ':item.levelState==='tracking'?'Tracking: this level may change as confirmed swings form. ':'Draft preview only, not the active server tracker. ')+'Calculated confirmed swing. A completed candle close is required; wicks do not count.':'Drag to change this condition draft. Start is required to apply changes to monitoring.';button.style.cursor=item.readonly?'pointer':'';
    }
    for(const [key,node] of conditionHandleNodes)if(!visible.has(key)){node.remove();conditionHandleNodes.delete(key);}
    ctx.restore();
  }
  function conditionLineHit(p){return conditionChartItems().filter(item=>!item.readonly&&item.row===selectedConditionRow&&item.field!=='zone'&&Math.abs(item.y-p.y)<=6).sort((a,b)=>Math.abs(a.y-p.y)-Math.abs(b.y-p.y))[0];}
  function startConditionDrag(event,item){
    if(event.button!==0||!market||!item)return;if(item.readonly){event.preventDefault();event.stopPropagation();if(item.guard){if(!el('setup-builder').open){openSetupBuilder('entry');if(!el('setup-builder').classList.contains('builder-advanced'))el('builder-mode').click();}el('invalidation-settings').open=true;if(!el('invalidation-level').disabled)el('invalidation-level').focus();}else selectCondition(item.row);return;}
    setTool('cursor');selectCondition(item.row);selectDrawing(-1);
    const original=Object.fromEntries(['level','low','high'].map(field=>[field,conditionInput(item.row,field).value]));
    const y=event.clientY-el('chart').getBoundingClientRect().top;
    conditionDrag={...item,original,scopeKey:conditionStorage(),offset:main.coordinateToPrice(y)-item.price,pointerId:event.pointerId};
    el('chart').focus({preventScroll:true});el('chart').setPointerCapture(event.pointerId);event.preventDefault();event.stopImmediatePropagation();
    el('tool-hint').textContent='Editing condition draft · Escape cancels · Start applies changes';
  }
  function moveConditionDrag(event){
    const drag=conditionDrag,size=chart.paneSize(0),y=Math.max(0,Math.min(size.height,event.clientY-el('chart').getBoundingClientRect().top));
    const price=planPrice(main.coordinateToPrice(y)-drag.offset),tick=market.tick_size||10**-market.digits;
    if(price<=0)return;
    if(drag.field==='zone'){
      const delta=price-drag.price,low=planPrice(Number(drag.original.low)+delta),high=planPrice(Number(drag.original.high)+delta);
      if(low<=0||high<=low)return;
      conditionInput(drag.row,'low').value=low.toFixed(market.digits);conditionInput(drag.row,'high').value=high.toFixed(market.digits);
    }else{
      if(drag.field==='low'&&price>=Number(conditionInput(drag.row,'high').value)-tick/2)return;
      if(drag.field==='high'&&price<=Number(conditionInput(drag.row,'low').value)+tick/2)return;
      conditionInput(drag.row,drag.field).value=price.toFixed(market.digits);
    }
    primitive?.update();event.preventDefault();event.stopImmediatePropagation();
  }
  function finishConditionDrag(cancel=false){
    if(!conditionDrag)return;const drag=conditionDrag;conditionDrag=null;
    if(cancel)for(const [field,value] of Object.entries(drag.original))conditionInput(drag.row,field).value=value;
    if(el('chart').hasPointerCapture(drag.pointerId))el('chart').releasePointerCapture(drag.pointerId);
    if(drag.scopeKey===conditionStorage())saveConditions();primitive?.update();
  }
  function pickConditionPrice(event,p){
    if(!conditionPick)return false;
    const {row,field}=conditionPick,price=planPrice(main.coordinateToPrice(p.y));
    if(price>0){conditionInput(row,field).value=price.toFixed(market.digits);saveConditions();}
    conditionPick=null;event.preventDefault();event.stopImmediatePropagation();return true;
  }

  function selectSetupTab(name,focus=false){
    if(el('setup-builder').open){setBuilderStep(name==='order'?'entry':'conditions');return;}
    for(const tab of ['order','conditions']){
      const selected=tab===name,button=el('setup-tab-'+tab);
      button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
      el(tab==='order'?'setup-order-panel':'conditions-panel').hidden=!selected;
      if(selected&&focus)button.focus();
    }
    el('ticket').scrollTop=0;
  }
  for(const name of ['order','conditions']){
    const button=el('setup-tab-'+name);button.onclick=()=>selectSetupTab(name);
    button.onkeydown=event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();selectSetupTab(event.key==='Home'?'order':event.key==='End'?'conditions':name==='order'?'conditions':'order',true);}};
  }
  function updateConditionSummaries(){
    for(const [index,row] of [...el('condition-list').children].entries()){
      const value=field=>conditionInput(row,field)?.value||'',zone=C.zone(value('rule'));
      const prices=C.structure(value('rule'))?`${value('sensitivity')} each side`:zone?`${value('low')||'…'}–${value('high')||'…'}`:value('level')||'…';
      const summary=`${index+1}. ${C.rules[value('rule')]||'Choose rule'} · ${prices} · ${value('mode')==='LIVE'?'Bid':value('timeframe')}`;
      const button=row.querySelector('.terminal-condition-summary');if(button.textContent!==summary)button.textContent=summary;
    }
    loadStructureDrafts();
    el('condition-empty').hidden=el('condition-list').children.length>0;renderConditionProgress();renderConditionValidation();
  }
  function renderSetupResult(){
    el('setup-last-result').hidden=!conditionLastResult;
    if(el('setup-last-result-text').textContent!==conditionLastResult)el('setup-last-result-text').textContent=conditionLastResult;
  }
  function clearSetupDraft(){
    if(conditionBusy||submitting||reviewing||closing){conditionMessage('Wait for the current broker request to finish before creating a new draft.');return;}
    finishConditionDrag(true);conditionPick=null;draftTemplateSource=null;
    if(conditionFinished)conditionLastResult=conditionFinished;
    el('executor').value='PYTHON';renderEAControls();conditionFinished='';conditionRun=null;conditionApplied=null;selectedConditionRow=null;el('condition-list').replaceChildren();
    el('condition-action').value='ALERT';setAutoPlan();setInvalidation();setEntryQuality();setMonitorSettings();el('condition-start').textContent='Start conditions';
    endOrderEdit();dismissTicketDraft();el('volume').value=market?.volume_min||.01;
    logConditionEvent('New draft','New setup draft created. Automatic entry is off.');
    conditionMessage('Draft. Configure conditions and order, then Start.');
    saveConditions();renderSetupResult();selectSetupTab('conditions');if(el('setup-builder').open)el('builder-templates').open=true;
  }
  el('setup-new').onclick=()=>createIndependentSetupDraft();
  const conditionSignature=row=>JSON.stringify(['rule','mode','timeframe','level','low','high','sensitivity'].map(key=>key==='sensitivity'&&!C.structure(row?.rule)?null:row?.[key]));
  function renderConditionProgress(){
    const draft=conditionRows();
    for(const [index,row] of [...el('condition-list').children].entries()){
      const badge=row.querySelector('.terminal-condition-progress');if(!badge)continue;
      const appliedIndex=conditionApplied?.rows.findIndex(item=>item?.id===row.dataset.conditionId)??-1;
      let label='Draft',kind='draft',hint='Not applied. Start conditions to monitor this rule.';
      if(appliedIndex>=0){
        const unchanged=appliedIndex===index&&conditionSignature(draft[index])===conditionSignature(conditionApplied.rows[appliedIndex]);
        if(!unchanged){label='Edited';kind='edited';hint=`Draft differs from applied step ${appliedIndex+1}. Monitoring uses the frozen setup from Start.`;}
        else if(appliedIndex<conditionApplied.index){label='Passed';kind='passed';hint=`Applied step ${appliedIndex+1} has passed.`;}
        else if(conditionApplied.state==='running'){label=appliedIndex===conditionApplied.index?'Watching':'Waiting';kind=label.toLowerCase();hint=label==='Watching'?'This is the only step currently being monitored.':'Waiting for earlier steps to pass.';}
        else{label='Stopped';kind='stopped';hint='Monitoring is stopped. Start conditions to begin a new run.';}
      }
      if(badge.textContent!==label)badge.textContent=label;badge.dataset.progress=kind;badge.title=hint;
    }
    renderConditionComparison();
  }
  el('drawing-condition').onclick=()=>{
    const drawing=currentDrawings()[selectedDrawing];if(!drawing||!['level','rectangle'].includes(drawing.type))return;
    const level=planPrice(drawing.a.price),low=drawing.b?planPrice(Math.min(drawing.a.price,drawing.b.price)):0,high=drawing.b?planPrice(Math.max(drawing.a.price,drawing.b.price)):0;
    if(drawing.type==='rectangle'&&(!(low>0)||high<=low)){status('The zone needs two different positive prices before it can become a condition.');return;}
    if(drawing.type==='level'&&!(level>0)){status('Choose a positive price level.');return;}
    restoreConditions();
    const row=conditionRow({rule:drawing.type==='level'?'TRADED_ABOVE':'ZONE_ENTER',mode:'LIVE',timeframe:C.frames.includes(el('timeframe').value)?el('timeframe').value:'H1',level:drawing.type==='level'?level:0,low,high,visible:true});
    if(smallPanels())el('pane').classList.add('mobile-ticket-open');else el('pane').classList.remove('ticket-collapsed');sizePanels();
    setTool('cursor');selectSetupTab('conditions');selectCondition(row);if(!el('setup-builder').open)openSetupBuilder('conditions');
    row.scrollIntoView({block:'nearest'});
    el('tool-hint').textContent='Condition draft copied from drawing. Choose its rule, then Start to apply.';
  };

  let conditionEvents=[],conditionEventScope='';
  const eventStorage=(run=null)=>`tradetrace.conditionEvents.v1:${run?.scope||scope}:${run?.symbol||el('symbol').value}`;
  function readConditionEvents(key){
    try{const value=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(value)?value.filter(item=>item&&Number.isFinite(item.at)&&Number.isFinite(new Date(item.at).getTime())&&typeof item.type==='string'&&typeof item.message==='string').slice(-100):[];}catch(_){return [];}
  }
  function renderConditionEvents(){
    el('condition-event-count').textContent=String(conditionEvents.length);
    el('condition-event-empty').hidden=conditionEvents.length>0;
    el('condition-events').replaceChildren(...[...conditionEvents].reverse().map(event=>{
      const row=text('li','','terminal-condition-event'),time=text('time',new Date(event.at).toLocaleTimeString());time.dateTime=new Date(event.at).toISOString();time.title=new Date(event.at).toLocaleString();
      row.append(time,text('strong',event.type),text('span',event.message));return row;
    }));
  }
  function restoreConditionEvents(){conditionEventScope=eventStorage();conditionEvents=readConditionEvents(conditionEventScope);renderConditionEvents();}
  function logConditionEvent(type,message,run=null){
    const key=eventStorage(run),current=key===eventStorage();
    if(current&&conditionEventScope!==key){conditionEventScope=key;conditionEvents=readConditionEvents(key);}
    const events=current?conditionEvents:readConditionEvents(key);
    events.push({at:Date.now(),type,message:String(message).slice(0,1500)});if(events.length>100)events.splice(0,events.length-100);
    try{localStorage.setItem(key,JSON.stringify(events));}catch(_){}
    if(current)renderConditionEvents();
  }
  function renderConditionValidation(){
    const rows=conditionRows();let invalid=0;
    for(const [index,row] of [...el('condition-list').children].entries()){
      const errors=C.fieldErrors(rows[index]),hasErrors=Object.keys(errors).length>0;
      if(hasErrors)invalid++;row.classList.toggle('has-errors',hasErrors);
      let warning=row.querySelector('.terminal-condition-invalid');
      if(!warning){warning=text('span','!','terminal-condition-invalid');warning.setAttribute('aria-label','Condition needs attention');row.querySelector('.terminal-condition-row-header').append(warning);}
      warning.hidden=!hasErrors;warning.title=Object.values(errors).join(' ');
      for(const field of ['rule','mode','timeframe','level','low','high','sensitivity']){
        const input=conditionInput(row,field);let note=input.parentElement.querySelector(`[data-error-for="${field}"]`);
        if(!note){note=text('small','','terminal-condition-field-error');note.dataset.errorFor=field;note.id=`condition-${row.dataset.conditionId}-${field}-error`;input.parentElement.append(note);input.setAttribute('aria-describedby',note.id);}
        const message=errors[field]||'';if(note.textContent!==message)note.textContent=message;note.hidden=!message;input.setAttribute('aria-invalid',String(!!message));
      }
    }
    let timingInvalid=false;
    for(const name of ['timeout','gap']){
      const input=el('condition-'+name),value=Number(input.value),valid=input.value.trim()!==''&&Number.isFinite(value)&&value>=0;
      let note=el('condition-'+name+'-error');if(!note){note=text('small','','terminal-condition-field-error');note.id='terminal-condition-'+name+'-error';input.parentElement.append(note);input.setAttribute('aria-describedby',note.id);}
      note.textContent=valid?'':'Enter zero (off) or a positive number.';note.hidden=valid;input.setAttribute('aria-invalid',String(!valid));timingInvalid||=!valid;
    }
    conditionDraftValid=invalid===0&&!timingInvalid;
    const summary=el('condition-validation-summary');summary.hidden=conditionDraftValid;
    const message=invalid?`${invalid} condition${invalid===1?' needs':'s need'} attention. Open Conditions to fix the highlighted fields.`:'Check the timing and reset settings.';
    if(summary.textContent!==message)summary.textContent=message;
    el('condition-start').disabled=!conditionDraftValid||conditionBusy||submitting||reviewing||closing;renderConditionComparison();
  }

  let conditionUndoStack=[],conditionHistoryBaseline=null,conditionHistoryGroup=null,conditionHistorySuspended=false;
  const conditionDraftSnapshot=()=>({templateSource:structuredClone(draftTemplateSource),rows:structuredClone(conditionRows()),selectedId:selectedConditionRow?.dataset.conditionId||null});
  function renderConditionUndo(){
    const button=el('condition-undo');button.disabled=!conditionUndoStack.length;
    button.title=conditionUndoStack.length?`Undo: ${conditionUndoStack.at(-1).label}. Draft only; running setup is unchanged.`:'No condition draft changes to undo.';
  }
  function resetConditionUndo(){
    conditionUndoStack=[];conditionHistoryGroup=null;conditionHistoryBaseline=conditionDraftSnapshot();conditionHistorySuspended=false;renderConditionUndo();
  }
  function recordConditionUndo(){
    if(conditionHistorySuspended)return;
    const current=conditionDraftSnapshot();
    if(conditionHistoryBaseline&&JSON.stringify(current.rows)!==JSON.stringify(conditionHistoryBaseline.rows)){
      if(!conditionHistoryGroup?.recorded){
        const selectedId=conditionHistoryBaseline.rows.some(row=>row.id===current.selectedId)?current.selectedId:conditionHistoryBaseline.selectedId;
        conditionUndoStack.push({...structuredClone(conditionHistoryBaseline),selectedId,label:conditionHistoryGroup?.label||'Edit conditions'});
        if(conditionUndoStack.length>30)conditionUndoStack.shift();
        if(conditionHistoryGroup)conditionHistoryGroup.recorded=true;
      }
    }
    conditionHistoryBaseline=current;renderConditionUndo();
  }
  function conditionHistoryTransaction(label,action){
    const previous=conditionHistoryGroup;conditionHistoryGroup={label,recorded:false};
    try{action();saveConditions();}finally{conditionHistoryGroup=previous;}
  }
  function duplicateCondition(row){
    const original=conditionRows().find(item=>item.id===row.dataset.conditionId);if(!original)return;
    conditionHistoryTransaction('Duplicate condition',()=>{
      const copy=conditionRow({...structuredClone(original),id:crypto.randomUUID()});row.after(copy);selectCondition(copy);
    });
    logConditionEvent('Duplicated','Condition copied into an independent draft row. Monitoring was not changed.');
  }
  function undoConditionEdit(){
    if(conditionDrag){finishConditionDrag(true);return;}
    if(!conditionUndoStack.length)return;
    conditionPick=null;conditionHistoryGroup=null;
    const previous=conditionUndoStack.pop();conditionHistorySuspended=true;
    try{
      draftTemplateSource=previous.templateSource||null;selectedConditionRow=null;el('condition-list').replaceChildren();
      for(const row of previous.rows)conditionRow(row);
      selectCondition([...el('condition-list').children].find(row=>row.dataset.conditionId===previous.selectedId)||el('condition-list').firstElementChild||null);
      saveConditions();
    }finally{conditionHistorySuspended=false;conditionHistoryBaseline=conditionDraftSnapshot();renderConditionUndo();}
    logConditionEvent('Draft undo',`${previous.label} undone. Running setup and broker orders were not changed.`);
  }
  el('condition-undo').onclick=undoConditionEdit;
  el('pane').addEventListener('keydown',event=>{
    if(!(event.ctrlKey||event.metaKey)||event.shiftKey||event.key.toLowerCase()!=='z'||event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
    const conditionContext=el('conditions-panel').contains(event.target)||(event.target===el('chart')&&selectedDrawing<0&&selectedConditionRow);
    if(conditionContext&&(conditionUndoStack.length||conditionDrag)){event.preventDefault();undoConditionEdit();}
  });
  renderConditionUndo();

  let conditionComparisonKey='';
  function conditionComparisonSettings(){
    return {executor:el('executor').value,template:draftTemplateSource?structuredClone(draftTemplateSource):null,action:el('condition-action').value,sizing:el('condition-sizing').value,autoPlan:readAutoPlan(),invalidation:readInvalidation(),entryQuality:readEntryQuality(),monitoring:readMonitorSettings(),timeout:el('condition-timeout').value,gap:el('condition-gap').value,ticket:Object.fromEntries(['side','order-kind','order-price','volume','sl','tp'].map(name=>[name,el(name).value]))};
  }
  function comparisonPrice(value){const n=Number(value);return Number.isFinite(n)&&n>0?n.toLocaleString('en-US',{maximumFractionDigits:8}):'Not set';}
  function comparisonSettings(settings){
    if(!settings)return null;const ticket=settings.ticket||{};
    const timing=(value,unit)=>value===''||!Number.isFinite(Number(value))||Number(value)<0?'Invalid':Number(value)===0?'Off':`${Number(value)} ${unit}`;
    const result={action:{ALERT:'Alerts only',REVIEW:'Prepare for review',AUTO:'Automatic entry'}[settings.action]||'Not set',sizing:equitySizingPercent(settings.sizing)>0?equitySizingLabel(settings.sizing):'Manual lots',side:ticket.side||'Not set',kind:ticket['order-kind']==='PENDING'?'Pending':'Market',entry:ticket['order-kind']==='PENDING'?comparisonPrice(ticket['order-price']):'Market quote',volume:equitySizingPercent(settings.sizing)>0?'Auto ('+equitySizingLabel(settings.sizing)+')':comparisonPrice(ticket.volume),sl:comparisonPrice(ticket.sl),tp:comparisonPrice(ticket.tp),timeout:timing(settings.timeout,'min'),gap:timing(settings.gap,'s'),invalidation:invalidationDescription(settings.invalidation),quality:qualityDescription(settings.entryQuality),monitoring:settings.monitoring?`${settings.monitoring.name||'Automatic name'} · ${settings.monitoring.group||'No linked group'} · ${settings.monitoring.group_policy==='FIRST_ENTRY'?'First entry stops others':'All may enter'}`:'Independent setup',plan:settings.autoPlan?.enabled?`${settings.autoPlan.entry} · ${settings.autoPlan.timeframe} swing ${settings.autoPlan.sensitivity} · buffer ${settings.autoPlan.buffer} ticks · ${settings.autoPlan.rr}R · ${settings.autoPlan.risk}% risk · expiry ${settings.autoPlan.expiry} min${settings.autoPlan.stop_basis==='SIGNAL'?' · signal-candle stop':''}${settings.autoPlan.hold_breakout&&settings.autoPlan.entry==='MARKET'?' · breakout holding required':''}`:'Off'};
    if(settings.autoPlan?.enabled){const plan=settings.autoPlan;Object.assign(result,{sizing:`Automatic ${plan.risk}% equity`,kind:plan.entry==='RETEST'?'Retest limit':plan.entry==='CONFIRM'?'Retest + confirmation market':'Market',entry:plan.entry==='RETEST'?'Matching BOS/MS break':plan.entry==='CONFIRM'?'Market after retest rejection close':'Market quote at completion',volume:'Calculate at completion',sl:`${plan.timeframe} confirmed swing + ${plan.buffer} ticks`,tp:`${plan.rr}R price distance`});}
    return result;
  }
  function comparisonCondition(row){
    if(!row)return '—';const price=C.structure(row.rule)?`${row.sensitivity} candles each side`:C.zone(row.rule)?`${comparisonPrice(row.low)} – ${comparisonPrice(row.high)}`:comparisonPrice(row.level);
    return `${C.rules[row.rule]||'Choose rule'} · ${price} · ${row.mode==='LIVE'?'Live Bid':row.timeframe+' candle'}`;
  }
  function renderConditionComparison(){
    renderConditionPreview();renderInvalidationControls();renderEntryQualityControls();renderSetupReadiness();renderBuilderSummary();renderConditionWaiting();
    const applied=conditionApplied,draft=conditionRows(),currentSettings=comparisonSettings(conditionComparisonSettings()),appliedSettings=comparisonSettings(applied?.settings);
    const key=JSON.stringify([applied,draft.map(({visible,...row})=>row),currentSettings]);if(key===conditionComparisonKey)return;conditionComparisonKey=key;
    const pairs=[];let changes=0;
    for(const [index,row] of (applied?.rows||[]).entries()){
      const draftIndex=draft.findIndex(item=>item.id===row.id),current=draft[draftIndex];
      const edited=current&&conditionSignature(row)!==conditionSignature(current),moved=current&&draftIndex!==index;
      const change=!current?'removed':edited?'changed':moved?'moved':'unchanged';if(change!=='unchanged')changes++;
      pairs.push({row,current,index,draftIndex,change,moved});
    }
    for(const [draftIndex,current] of draft.entries())if(!(applied?.rows||[]).some(row=>row.id===current.id)){pairs.push({row:null,current,index:-1,draftIndex,change:applied?'added':'draft',moved:false});if(applied)changes++;}
    const settings=Object.entries(currentSettings).map(([field,value])=>({field,value,previous:appliedSettings?.[field],changed:!!appliedSettings&&appliedSettings[field]!==value}));
    const settingsChanges=settings.filter(item=>item.changed).length,total=changes+settingsChanges;
    el('condition-comparison-count').textContent=!applied?'No applied setup':total?`${total} unapplied change${total===1?'':'s'}`:'Draft matches applied';
    const state=applied?.state;
    el('condition-comparison-status').textContent=!applied?'No applied setup yet. Start conditions to capture the rules and settings.':state==='running'?`Applied setup is running at step ${Math.min(applied.index+1,applied.rows.length)} of ${applied.rows.length}.`:`Applied setup is ${state==='finished'?'finished':'stopped'}. No monitoring is active.`;
    const fragment=document.createDocumentFragment();
    for(const pair of pairs){
      const card=text('section','','terminal-condition-comparison-card');card.dataset.comparisonChange=pair.change;
      const heading=pair.change==='draft'?'Draft only':pair.change==='unchanged'?'Unchanged':pair.change==='removed'?'Removed from draft':pair.change==='added'?'Added to draft':pair.change==='moved'?'Reordered':pair.moved?'Changed and reordered':'Changed';
      card.append(text('strong',heading));const columns=text('div','','terminal-condition-comparison-columns');
      for(const side of ['applied','draft']){
        const cell=text('div');cell.dataset.comparisonSide=side;
        const original=side==='applied',row=original?pair.row:pair.current,index=original?pair.index:pair.draftIndex;
        let progress='';if(original&&row)progress=index<applied.index?' · Passed':state==='running'&&index===applied.index?' · Watching':state==='running'?' · Waiting':' · Stopped';
        cell.append(text('small',`${original?'Applied':'Draft'}${row?' #'+(index+1):''}${progress}`),text('p',comparisonCondition(row)));columns.append(cell);
      }
      card.append(columns);fragment.append(card);
    }
    if(!pairs.length)fragment.append(text('p','No conditions in this setup.','terminal-muted'));
    el('condition-comparison-rows').replaceChildren(fragment);
    const table=el('condition-comparison-settings');table.replaceChildren();
    if(applied&&!appliedSettings){el('condition-comparison-settings-note').textContent='This older setup has no saved order/timing snapshot. Start a new run to capture one.';return;}
    el('condition-comparison-settings-note').textContent='Order and timing settings from Start. Order fields are inactive in alerts-only mode.';
    const head=document.createElement('thead'),header=document.createElement('tr');for(const name of ['Setting','Applied','Draft'])header.append(text('th',name));head.append(header);table.append(head);
    const body=document.createElement('tbody'),labels={action:'Action',sizing:'Sizing',side:'Side',kind:'Order',entry:'Entry',volume:'Lots',sl:'Stop loss',tp:'Take profit',timeout:'Timeout',gap:'Quote gap',plan:'Automatic plan',invalidation:'Invalidation',quality:'Entry quality',monitoring:'Monitoring'};
    for(const item of settings){const row=document.createElement('tr');row.dataset.setting=item.field;row.dataset.changed=String(item.changed);row.append(text('th',labels[item.field]),text('td',item.previous??'—'),text('td',item.value));body.append(row);}table.append(body);
  }

  const templateStorage='tradetrace.conditionTemplates.v1';
  function readConditionTemplates(){try{const value=JSON.parse(localStorage.getItem(templateStorage)||'[]');return Array.isArray(value)?value.filter(item=>item&&typeof item.id==='string'&&typeof item.name==='string'&&Array.isArray(item.rows)).slice(0,30):[];}catch(_){return [];}}
  let conditionTemplates=readConditionTemplates();
  const templateMessage=message=>{el('condition-template-status').textContent=message;};
  function renderConditionTemplates(selected=el('condition-template-select').value){
    const select=el('condition-template-select');select.replaceChildren(new Option('Choose a template…',''),...conditionTemplates.map(item=>new Option(`${item.name} · ${item.symbol||'saved symbol'}`,item.id)));
    select.value=conditionTemplates.some(item=>item.id===selected)?selected:'';
    el('condition-template-load').disabled=!select.value;el('condition-template-delete').disabled=!select.value;
  }
  function persistConditionTemplates(next,selected){localStorage.setItem(templateStorage,JSON.stringify(next));conditionTemplates=next;renderConditionTemplates(selected);}
  el('condition-template-select').onchange=()=>{const item=conditionTemplates.find(item=>item.id===el('condition-template-select').value);if(item)el('condition-template-name').value=item.name;renderConditionTemplates();};
  el('condition-template-save').onclick=()=>{
    try{
      const name=el('condition-template-name').value.trim();if(!name||name.length>60)throw Error('Enter a template name of 1–60 characters.');
      const rows=C.validate(conditionRows());if(!rows.length)throw Error('Add at least one valid condition before saving.');
      const settings=conditionComparisonSettings();if(entryQualityErrors(settings.entryQuality,rows).length)throw Error(entryQualityErrors(settings.entryQuality,rows)[0]);if(autoPlanErrors(settings.autoPlan).length)throw Error(autoPlanErrors(settings.autoPlan)[0]);if(invalidationErrors(settings.invalidation||{enabled:false}).length)throw Error(invalidationErrors(settings.invalidation)[0]);if(![settings.timeout,settings.gap].every(value=>value!==''&&Number.isFinite(Number(value))&&Number(value)>=0))throw Error('Fix the timing settings before saving.');
      const prices=rows.filter(row=>!C.structure(row.rule)).flatMap(row=>C.zone(row.rule)?[row.low,row.high]:[row.level]);if(settings.invalidation?.enabled&&settings.invalidation.source==='LEVEL')prices.push(settings.invalidation.level);const anchor=prices.length?(Math.min(...prices)+Math.max(...prices))/2:(market?.bid||0);
      const previous=conditionTemplates.find(item=>item.name.toLowerCase()===name.toLowerCase());if(!previous&&conditionTemplates.length>=30)throw Error('The template library is full (30 templates). Remove one before saving another.');
      const template={id:previous?.id||crypto.randomUUID(),name,symbol:el('symbol').value,rows:structuredClone(rows),settings:structuredClone(settings),anchor,version:(previous?.version||1)+(previous?1:0),updated:Date.now()};
      persistConditionTemplates([...conditionTemplates.filter(item=>item.id!==template.id),template].sort((a,b)=>a.name.localeCompare(b.name)),template.id);
      draftTemplateSource={id:template.id,name:template.name,kind:'personal',version:template.version};saveConditions();
      logConditionEvent('Template saved',`${name} saved locally. Running setup was not changed.`);templateMessage(`Saved “${name}”. Loads as an inactive, alert-only draft.`);
    }catch(error){templateMessage(error.message);}
  };
  async function loadConditionTemplate(template,reposition=false){
    try{
      if(conditionBusy||submitting||reviewing||closing)throw Error('Wait for the current broker request to finish before loading a template.');
      if(!template)throw Error('Choose a saved template.');
      if(!market)throw Error('Connect a market before loading a template.');
      if(!reposition&&template.symbol!==el('symbol').value)throw Error(`Saved prices belong to ${template.symbol}. Choose Reposition for this chart when changing symbols.`);
      const rows=structuredClone(template.rows);C.validate(rows);const settings=template.settings||{},ticket=settings.ticket||{};if(entryQualityErrors(settings.entryQuality,rows).length)throw Error(entryQualityErrors(settings.entryQuality,rows)[0]);if(autoPlanErrors(settings.autoPlan||{enabled:false}).length)throw Error(autoPlanErrors(settings.autoPlan)[0]);if(invalidationErrors(settings.invalidation||{enabled:false}).length)throw Error(invalidationErrors(settings.invalidation)[0]);
      if(![settings.timeout,settings.gap].every(value=>value!==undefined&&value!==''&&Number.isFinite(Number(value))&&Number(value)>=0))throw Error('This template has invalid timing settings.');
      let ratio=1;
      if(reposition){
        const size=chart.paneSize(0),p1=main.coordinateToPrice(0),p2=main.coordinateToPrice(size.height),center=(p1+p2)/2;
        if(!(Number.isFinite(center)&&center>0&&Number.isFinite(template.anchor)&&template.anchor>0))throw Error('Load visible chart prices before repositioning this template.');ratio=center/template.anchor;
      }
      const price=value=>Number(value)>0?(reposition?planPrice(Number(value)*ratio):Number(value)):0;
      for(const row of rows){row.id=crypto.randomUUID();if(reposition&&!C.structure(row.rule)){if(C.zone(row.rule)){row.low=price(row.low);row.high=planPrice(Math.max(price(row.high),row.low+(market.tick_size||10**-market.digits)));row.level=0;}else{row.level=price(row.level);row.low=0;row.high=0;}}}
      C.validate(rows);
      serverDetachedId=serverMonitor?.id||'';if(!await stopBeforeDraft('Stopped: template load requested. Already submitted orders remain in MT5.')){templateMessage('Stop not confirmed. Draft unchanged. Check server status.');return false;}
      conditionHistoryTransaction('Load template',()=>{
        clearSetupDraft();
        el('condition-sizing').value=restoreSizing(settings.sizing);setAutoPlan(settings.autoPlan);setEntryQuality(settings.entryQuality?{...settings.entryQuality,target:price(settings.entryQuality.target),max_distance:settings.entryQuality.max_distance*ratio}:undefined);setMonitorSettings(settings.monitoring);setInvalidation(settings.invalidation?{...settings.invalidation,level:settings.invalidation.source==='LEVEL'?price(settings.invalidation.level):settings.invalidation.level}:undefined);
        for(const name of ['timeout','gap'])el('condition-'+name).value=settings[name];
        el('side').value=ticket.side==='SELL'?'SELL':'BUY';el('order-kind').value=ticket['order-kind']==='PENDING'?'PENDING':'MARKET';
        el('volume').value=Number(ticket.volume)>0?Number(ticket.volume):market.volume_min;
        for(const [field,saved] of [['order-price','order-price'],['sl','sl'],['tp','tp']])el(field).value=price(ticket[saved])||'';
        for(const row of rows)conditionRow(row);
      });
      el('executor').value=settings.executor==='EA'?'EA':'PYTHON';renderEAControls();
      draftTemplateSource={id:template.id||'starter:'+template.key,name:template.name,kind:template.id?'personal':'starter',version:template.version||1};saveConditions();
      updateOrderHint();invalidate();syncDraftLines();selectSetupTab('conditions');
      conditionMessage(`Draft loaded from “${template.name}”. Monitoring stopped; automatic entry off. Review conditions and Order before Start.`);
      logConditionEvent('Template loaded',`${template.name} loaded as an inactive alert-only draft with ${reposition?'repositioned':'saved'} prices.`);
      templateMessage(`Loaded “${template.name}”${reposition?' near the current chart':''}. Review prices before Start.`);return true;
    }catch(error){templateMessage(error.message);return false;}
  }
  el('condition-template-load').onclick=()=>loadConditionTemplate(conditionTemplates.find(item=>item.id===el('condition-template-select').value),el('condition-template-prices').value==='REPOSITION');
  el('condition-template-delete').onclick=()=>{
    try{const template=conditionTemplates.find(item=>item.id===el('condition-template-select').value);if(!template)return;persistConditionTemplates(conditionTemplates.filter(item=>item.id!==template.id),'');templateMessage(`Removed “${template.name}”. Current draft and monitoring were not changed.`);}catch(error){templateMessage(error.message);}
  };
  function renderConditionPreview(){
    const phrase=row=>{
      if(Object.keys(C.fieldErrors(row)).length)return 'This condition needs valid fields before it can be previewed';
      if(C.structure(row.rule))return `${C.rules[row.rule]} on ${row.timeframe}: a candle closes ${row.rule.endsWith('_UP')?'above a confirmed swing high':'below a confirmed swing low'}, ${row.rule.startsWith('BOS')?'continuing':'changing'} structure direction, using ${row.sensitivity} candles each side`;
      const live=row.mode==='LIVE',candle=`a newly closed ${row.timeframe} candle`,level=comparisonPrice(row.level),zone=`${comparisonPrice(row.low)}–${comparisonPrice(row.high)}`;
      switch(row.rule){
        case 'ZONE_ENTER':return live?`Bid enters ${zone} from outside`:`${candle} overlaps ${zone} after the previous candle range was outside`;
        case 'ZONE_TOUCH':return live?`Bid is inside ${zone}`:`${candle} touches ${zone}`;
        case 'TRADED_ABOVE':return live?`Bid trades above ${level}`:`${candle} has a high above ${level}`;
        case 'TRADED_BELOW':return live?`Bid trades below ${level}`:`${candle} has a low below ${level}`;
        case 'SWEEP_ABOVE_REJECT':return live?`Bid trades above ${level}, then returns below it while this step is active`:`${candle} has a high above ${level} and closes below it`;
        case 'SWEEP_BELOW_RECLAIM':return live?`Bid trades below ${level}, then returns above it while this step is active`:`${candle} has a low below ${level} and closes above it`;
        case 'CLOSE_ABOVE':return `${candle} closes above ${level}`;
        case 'CLOSE_BELOW':return `${candle} closes below ${level}`;
        case 'CROSS_ABOVE':return `${candle} closes above ${level} after the previous close was at or below it`;
        case 'CROSS_BELOW':return `${candle} closes below ${level} after the previous close was at or above it`;
        case 'CLOSE_IN_ZONE':return `${candle} closes inside ${zone}`;
      }
    };
    const rows=conditionRows(),action=el('condition-action').value;
    const outcome=action==='AUTO'?'attempt one order and finish, without automatic retries':action==='REVIEW'?'prepare an order for your confirmation':'show an alert and finish';
    const message=rows.length?`${rows.map((row,index)=>(index?'Then ':'')+phrase(row)).join('. ')}. When all steps pass, ${outcome}.`:`No conditions. Start will immediately ${outcome}.`;
    const plan=readAutoPlan(),description=plan.enabled&&action!=='ALERT'?` Automatic trade plan: ${plan.entry==='RETEST'?'limit retest of the matching structure break':plan.entry==='CONFIRM'?'retest then rejection close, followed by market entry':'market entry'}, SL from a confirmed ${plan.timeframe} swing with ${plan.buffer} ticks buffer, TP ${plan.rr}R, lots for ${plan.risk}% equity${plan.entry==='RETEST'?', broker expiry '+plan.expiry+' minutes':''}.`:'';
    const node=el('condition-preview-text');const guard=readInvalidation(),cancel=guard.enabled?' Cancel the waiting setup if '+invalidationDescription(guard)+'. This guard is checked before entry and remains active during review.':'';if(node.textContent!==message+description+cancel+(readEntryQuality().enabled?' Entry quality: '+qualityDescription(readEntryQuality())+'.':''))node.textContent=message+description+cancel+(readEntryQuality().enabled?' Entry quality: '+qualityDescription(readEntryQuality())+'.':'');
  }
  renderConditionTemplates();

  for(const button of el('starter-shortcuts').querySelectorAll('button'))button.onclick=()=>{const direction=el('starter-side').value;el('condition-starter').value=button.dataset.starter==='RETEST'?`BOS_${direction}_RETEST`:`${button.dataset.starter}_${direction}`;renderStarter();};
  function openPersonalTemplates(save=false){openSetupBuilder('conditions');el('builder-templates').open=true;el('condition-templates').open=true;if(save){el('condition-template-name').focus();}else el('condition-template-select').focus();el('condition-templates').scrollIntoView({block:'nearest'});}
  el('my-templates').onclick=()=>openPersonalTemplates();el('save-template-shortcut').onclick=()=>openPersonalTemplates(true);
  function shortDraftStory(){
    const rows=conditionRows(),action=el('condition-action').value,plan=readAutoPlan(),side=el('side').value==='BUY'?'buy':'sell';
    const steps=rows.slice(0,3).map(row=>C.structure(row.rule)?`${row.timeframe} ${row.rule.endsWith('_UP')?'bullish':'bearish'} ${row.rule.startsWith('BOS')?'BOS':'MS'} candle close`:comparisonCondition(row));
    const wait=steps.length?'Wait for '+steps.join(', then ')+(rows.length>3?`, then ${rows.length-3} more condition(s)`:''):'No conditions: Start acts immediately';
    const entry=plan.enabled?(plan.entry==='RETEST'?`a ${side} limit at the broken structure level`:plan.entry==='CONFIRM'?`a ${side} market order after a retest and rejection close`:`a ${side} market order`):`${side} ${el('order-kind').value==='PENDING'?'pending order at '+(el('order-price').value||'an unset price'):'market order'}`;
    return wait+'. '+(action==='ALERT'?'Then alert only; order entry is off.':action==='REVIEW'?`Then prepare ${entry} for your confirmation.`:`Then attempt ${entry} once.`)+(action!=='ALERT'&&plan.enabled?` Risk ${plan.risk}% equity; target ${plan.rr}R.`:'');
  }
  function starterSettings(){
    const key=el('condition-starter').value,retest=key.endsWith('_RETEST'),rule=retest?key.slice(0,-7):key;
    return {key,rule,retest,side:rule.endsWith('_UP')?'BUY':'SELL',timeframe:el('condition-starter-frame').value,risk:Number(el('condition-starter-risk').value)};
  }
  function renderStarter(){
    const preset=starterSettings(),valid=Number.isFinite(preset.risk)&&preset.risk>=.01&&preset.risk<=2;
    const trigger=preset.rule.startsWith('MS')?'a change in structure direction':'continuation of the current structure direction';
    el('condition-starter-description').textContent=`${preset.side} · wait for ${trigger} on ${preset.timeframe}, then ${preset.retest?'place a limit at the broken swing level (30-minute broker expiry)':'use market entry'}. Confirmed swings: 2 candles each side. Invalidation: cancel if the starting confirmed swing is breached (10-tick buffer). Automatic SL beyond both the confirmed swing and matching signal candle + 10 broker ticks; ${preset.retest?'retest limit does not use the market breakout-holding check':'market entry requires '+(preset.side==='BUY'?'Bid above':'Ask below')+' the broken level again at submission'}; TP 2R; lots for ${preset.risk}% modeled equity risk. Adjust buffer and risk for your symbol. These are starting settings, not tested strategies.`;
    el('condition-starter-load').disabled=!valid||!C.frames.includes(preset.timeframe);
  }
  for(const name of ['starter','starter-frame','starter-risk'])el('condition-'+name).addEventListener(name==='starter-risk'?'input':'change',renderStarter);
  el('condition-starter-load').onclick=async()=>{
    const preset=starterSettings();
    if(!Number.isFinite(preset.risk)||preset.risk<.01||preset.risk>2||!C.frames.includes(preset.timeframe))return;
    if(!C.structure(preset.rule)){el('condition-starter-status').textContent='Choose a valid starter setup.';return;}
    const name=el('condition-starter').selectedOptions[0].textContent;
    const template={name,key:preset.key,version:1,symbol:el('symbol').value,anchor:market?.bid||0,
      rows:[{rule:preset.rule,mode:'CANDLE',timeframe:preset.timeframe,sensitivity:2,level:0,low:0,high:0,visible:true}],
      settings:{action:'ALERT',sizing:'MANUAL',timeout:'0',gap:'300',invalidation:{enabled:true,source:'SWING',direction:preset.side==='BUY'?'BELOW':'ABOVE',level:0,timeframe:preset.timeframe,sensitivity:2,buffer:10,visible:true},
        autoPlan:{enabled:true,entry:preset.retest?'RETEST':'MARKET',stop_basis:'SIGNAL',hold_breakout:!preset.retest,timeframe:preset.timeframe,sensitivity:2,buffer:10,rr:2,risk:preset.risk,expiry:30},
        ticket:{side:preset.side,'order-kind':'MARKET','order-price':'',volume:market?.volume_min||.01,sl:'',tp:''}}};
    if(await loadConditionTemplate(template)){
      el('condition-starter-status').textContent=`Loaded “${name}” for ${template.symbol}. Inactive, alerts only. Next: inspect Automatic trade plan settings; choose Prepare order for review, then Start when ready. Save a named template to keep your changes.`;
      el('auto-plan').open=true;el('condition-preview').open=true;el('invalidation-settings').open=true;if(el('setup-builder').open)el('builder-templates').open=false;
    }else el('condition-starter-status').textContent=el('condition-template-status').textContent;
  };
  renderStarter();


  function setupReadiness(){
    const checks=[],add=(name,state,message)=>checks.push({name,state,message}),trade=el('condition-action').value!=='ALERT';
    const fresh=market&&Date.now()/1000-quoteTimestamp(market)<=30&&quoteTimestamp(market)<=Date.now()/1000+5;
    const monitoring=readMonitorSettings();if(monitoring.group_policy==='FIRST_ENTRY'&&!monitoring.group)add('Linked setups','blocked','Name a linked group for first-entry cancellation.');
    add('Quotes',fresh?'ready':'blocked',!market?'Connect MT5 and load this market.':fresh?'Current broker quote available.':'Quote is stale. Wait for a fresh quote or reconnect.');
    if(el('executor').value==='EA'){
      add('EA connection',eaState?.connected&&!eaState?.error?'ready':'blocked',eaState?.error||eaState?.message||'Attach the matching TradeTrace EA to MT5.');
      if(!conditionRows().length)add('EA conditions','blocked','EA mode needs at least one condition.');
      if(el('condition-action').value==='REVIEW')add('EA execution','blocked','EA v1 supports alerts or automatic entry; choose Python for review-before-entry.');
      if(readAutoPlan().enabled&&readAutoPlan().entry==='CONFIRM')add('EA plan','blocked','Retest + confirmation remains Python-only in EA v1.');
      if(monitoring.group||monitoring.group_policy!=='ALL')add('EA linked setups','blocked','Clear linked group settings; EA v1 runs independent setups.');
      if(trade&&(!eaState?.orders_enabled||market&&!market.demo&&!eaState?.live_enabled))add('EA permissions','blocked','Enable the companion EA order inputs and Algo Trading in MT5; LIVE also needs InpEnableLiveOrders.');
      if(serverMonitor&&serverMonitorActive()&&serverMonitor.id!==serverDetachedId)add('EA ownership','blocked','Stop the selected setup and wait for acknowledgement before applying a new EA Start. Use New setup for an independent monitor.');
    }
    const rows=conditionRows(),invalid=rows.map((row,index)=>Object.keys(C.fieldErrors(row)).length?index+1:0).filter(Boolean);
    add('Conditions',conditionDraftValid?'ready':'blocked',invalid.length?`Fix highlighted fields in condition ${invalid.join(', ')}.`:!conditionDraftValid?'Fix timeout or quote-gap settings.':rows.length?`${rows.length} valid condition${rows.length===1?'':'s'}, in order.`:'No conditions: Start acts immediately.');
    for(const [index,row] of rows.entries())if(C.structure(row.rule)&&!Object.keys(C.fieldErrors(row)).length){const info=draftStructure(row);add(`Structure step ${index+1}`,'waiting',`${row.timeframe} · ${info.status}. Only a new close while this step is active can pass.`);}
    const guard=readInvalidation();if(guard.enabled){const errors=invalidationErrors(guard);for(const error of errors)add('Invalidation','blocked',error);if(!errors.length){const calculated=invalidationPreview();add('Invalidation',calculated.error?'blocked':calculated.level?'ready':'waiting',calculated.error|| (calculated.level?`Cancel if Bid is ${calculated.direction==='BELOW'?'at/below':'at/above'} ${comparisonPrice(calculated.level)}. Swing levels freeze at Start.`:'Waiting for cancellation swing history. The server requires a usable swing at Start.'));}}
    if(trade){
      for(const error of entryQualityErrors(readEntryQuality(),rows))add('Entry quality','blocked',error);
      if(readEntryQuality().enabled)add('Entry quality','pending',qualityDescription(readEntryQuality())+' Checked at execution; failure skips without retry.');
      if(el('executor').value!=='EA')add('Trading permissions',market?.trading_allowed===false?'blocked':market?.trading_allowed===true?'ready':'pending',market?.trading_allowed===false?'Enable account trading, Algo Trading and external Python trading in MT5.':market?.trading_allowed===true?'MT5 trading permissions enabled.':'Permissions will be checked by MT5 before execution.');
      if(readAutoPlan().enabled){
        const protectionPlan=readAutoPlan();if((protectionPlan.stop_basis==='SIGNAL'||protectionPlan.hold_breakout&&protectionPlan.entry==='MARKET')&&!rows.some(row=>C.structure(row.rule)&&row.rule.endsWith(el('side').value==='BUY'?'_UP':'_DOWN')))add('Automatic plan','blocked','Add a matching BOS/MS condition for breakout holding or signal-candle stop placement.');
        for(const error of autoPlanErrors(readAutoPlan()))add('Automatic plan','blocked',error);
        if(['RETEST','CONFIRM'].includes(readAutoPlan().entry)&&!rows.some(row=>C.structure(row.rule)&&row.rule.endsWith(el('side').value==='BUY'?'_UP':'_DOWN')))add('Retest','blocked','Add a matching bullish/bearish BOS or MS condition for this order side.');
        add('Automatic plan','pending',`${readAutoPlan().entry==='RETEST'?'Retest limit':'Market'} · swing-based SL · ${readAutoPlan().rr}R target · ${readAutoPlan().risk}% modeled equity risk. Prices and lots are calculated when conditions pass.`);
      }else{
      const sl=Number(el('sl').value),tp=Number(el('tp').value),pending=el('order-kind').value!=='MARKET',entry=Number(el('order-price').value),buy=el('side').value==='BUY';
      const reference=pending?entry:buy?market?.bid:market?.ask,distance=market?.stops_distance||0;
      const protection=Number.isFinite(sl)&&Number.isFinite(tp)&&sl>0&&tp>0&&reference>0&&(buy?sl<reference-distance&&tp>reference+distance:sl>reference+distance&&tp<reference-distance);
      add('SL / TP',protection?'ready':'blocked',protection?'Protection is on the correct side of entry at current broker distance.':'Set positive SL and TP on the correct sides of entry in Order, respecting broker stop distance.');
      if(pending)add('Pending entry',Number.isFinite(entry)&&entry>0?'ready':'blocked',Number.isFinite(entry)&&entry>0?`${buy?'BUY':'SELL'} ${inferredKind()||'pending'} at ${comparisonPrice(entry)}; broker validates distance at execution.`:'Enter a positive pending entry price in Order.');
      if(equitySizingPercent()>0){
        const valid=Number.isFinite(market?.equity)&&market.equity>0;
        add('Sizing',valid?'pending':'blocked',valid?equitySizingLabel()+': lots are calculated when conditions pass; minimum lots and risk budget are checked then.':equitySizingLabel()+' sizing needs positive account equity.');
      }else{
        const volume=Number(el('volume').value),step=market?.volume_step,units=volume/step;
        const valid=market&&Number.isFinite(volume)&&volume>=market.volume_min&&volume<=market.volume_max&&step>0&&Math.abs(units-Math.round(units))<1e-6;
        add('Sizing',valid?'ready':'blocked',valid?`${volume} lots within broker limits.`:`Enter lots within ${market?.volume_min??'broker minimum'}–${market?.volume_max??'broker maximum'}, step ${step||'as specified by broker'}, in Order.`);
      }
      }
      if(editingOrder||editingPosition)add('Ticket','blocked','Finish or discard the amendment; conditions require a new order ticket.');
    }else add('Order fields','ready','Alert only: SL / TP, lots and trading permissions are not required.');
    if(conditionBusy||submitting||reviewing||closing)add('Busy','blocked','Wait for the current order request or review to finish.');
    return checks;
  }
  function renderSetupReadiness(){
    const checks=setupReadiness(),blocked=checks.filter(item=>item.state==='blocked'),action=el('condition-action').value;
    const type=market?.demo?'DEMO':'LIVE',account=market?`${type} · ${market.account} · ${market.server}`:'No connected account';
    const outcome=action==='AUTO'?`Start arms one automatic ${type} order attempt when all steps pass. No retries.`:action==='REVIEW'?'Start monitors the steps, then prepares an order. Your confirmation is required to send.':'Start monitors the steps, then shows an alert. No order is sent.';
    const set=(id,value)=>{if(el(id).textContent!==value)el(id).textContent=value;};
    set('setup-readiness-account',account);el('setup-readiness-account').dataset.live=String(!!market&&!market.demo);
    set('setup-readiness-action',outcome);
    set('setup-readiness-state',blocked.length?`${blocked.length} to fix`:'Ready to start');
    const next=blocked[0],waiting=checks.find(item=>item.name==='Invalidation'&&item.state==='waiting');
    set('builder-readiness',next?'Next: '+next.message:waiting?'Next: '+waiting.message:!conditionRows().length?'Next: Add a condition or template. With no conditions, Start acts immediately.':'Ready to start · '+outcome);
    el('builder-readiness').dataset.ready=String(!next&&!waiting&&conditionRows().length>0);
    el('builder-fix').hidden=!next;
    el('builder-fix').onclick=()=>{const step=next&&['Conditions','Linked setups'].includes(next.name)?'conditions':'entry';openSetupBuilder(step);if(next?.name==='Quotes')el('builder-readiness').textContent='Next: Return to the chart and reconnect MT5 for a fresh quote.';else if(next&&['Invalidation','Entry quality'].includes(next.name)){el('setup-builder').classList.add('builder-advanced');el('builder-mode').textContent='Simple view';el('builder-mode').setAttribute('aria-pressed','true');} };

    const list=el('setup-readiness-checks'),key=JSON.stringify(checks);
    if(list.dataset.key!==key){list.dataset.key=key;list.replaceChildren(...checks.map(item=>{const row=text('li',`${item.state==='blocked'?'Fix':item.state==='pending'?'At execution':item.state==='waiting'?'While monitoring':'OK'} · ${item.name}: ${item.message}`);row.dataset.state=item.state;return row;}));}
    el('condition-start').disabled=!!blocked.length;
  }


  function readAutoPlan(){
    const value={enabled:el('auto-plan-enabled').checked,hold_breakout:el('auto-plan-hold_breakout').checked,stop_basis:el('auto-plan-stop_basis').value};
    for(const name of ['entry','timeframe','sensitivity','buffer','rr','risk','expiry']){
      const raw=el('auto-plan-'+name).value;value[name]=['entry','timeframe'].includes(name)?raw:raw.trim()===''?NaN:Number(raw);
    }return value;
  }
  function setAutoPlan(value={}){
    const settings={enabled:false,entry:'MARKET',timeframe:'M5',sensitivity:2,buffer:10,rr:2,risk:2,expiry:30,...value};
    el('auto-plan-enabled').checked=settings.enabled===true;el('auto-plan-hold_breakout').checked=settings.hold_breakout===true;el('auto-plan-stop_basis').value=settings.stop_basis||'SWING';
    for(const name of ['entry','timeframe','sensitivity','buffer','rr','risk','expiry'])el('auto-plan-'+name).value=settings[name];
    renderAutoPlanControls();
  }
  function autoPlanErrors(plan){
    if(!plan.enabled)return [];const errors=[];
    if(!['MARKET','RETEST','CONFIRM'].includes(plan.entry)||!C.frames.includes(plan.timeframe))errors.push('Choose an entry method and swing timeframe.');
    if(!Number.isInteger(plan.sensitivity)||plan.sensitivity<1||plan.sensitivity>10)errors.push('Stop swing sensitivity must be 1–10 candles each side.');
    if(!Number.isInteger(plan.buffer)||plan.buffer<0||plan.buffer>1000000)errors.push('SL buffer must be 0–1,000,000 broker ticks.');
    if(!Number.isFinite(plan.rr)||plan.rr<.1||plan.rr>100)errors.push('Target distance must be 0.1–100 R.');
    if(!Number.isFinite(plan.risk)||plan.risk<.01||plan.risk>2)errors.push('Equity risk must be 0.01–2% per order.');
    if(['RETEST','CONFIRM'].includes(plan.entry)&&(!Number.isInteger(plan.expiry)||plan.expiry<1||plan.expiry>1440))errors.push('Retest expiry must be 1–1,440 whole minutes.');
    return errors;
  }
  function renderAutoPlanControls(){
    const plan=readAutoPlan();
    if(plan.entry==='CONFIRM')el('auto-plan-hold_breakout').checked=true;
    el('auto-plan-stop_basis').disabled=!plan.enabled;el('auto-plan-hold_breakout').disabled=!plan.enabled||plan.entry!=='MARKET';
    for(const name of ['entry','timeframe','sensitivity','buffer','rr','risk','expiry'])el('auto-plan-'+name).disabled=!plan.enabled||(name==='expiry'&&!['RETEST','CONFIRM'].includes(plan.entry));
    const setupSizing=plan.enabled&&!normalOrderMode();
    el('condition-sizing').disabled=setupSizing;if(setupSizing)el('condition-sizing').value='MANUAL';
    el('condition-sizing').querySelector('[value=MANUAL]').textContent=setupSizing?'Automatic plan controls lots':'Manual lots';
    syncCustomSizing();
    el('auto-plan-status').textContent=plan.enabled?autoPlanErrors(plan).join(' ')||'Enabled for condition entries. Use Prepare order for review to inspect calculated prices and risk.':'Off — condition entries use the Order ticket.';
  }
  function autoPlanSummary(calc){return `Automatic plan · equity budget ${calc.budget.toFixed(2)} ${calc.currency} · modeled loss ${calc.modeled_loss.toFixed(2)} · modeled reward ${calc.modeled_reward.toFixed(2)} · ${calc.rr}R price distance. ${calc.stop_basis==='SIGNAL'?'Stop beyond swing and signal candle. ':''}${calc.hold_breakout?'Breakout must hold at submission. ':''}Modeled entry ${calc.modeled_entry}. ${calc.expires_at?'Broker expiry '+new Date((calc.expires_at_utc??calc.expires_at)*1000).toISOString():''} Costs and actual slippage are excluded.`;}
  for(const name of ['enabled','entry','timeframe','sensitivity','buffer','rr','risk','expiry','stop_basis','hold_breakout']){
    const input=el('auto-plan-'+name),edit=()=>{renderAutoPlanControls();invalidate();saveConditions();syncDraftLines();};
    input.addEventListener(input.type==='number'?'input':'change',edit);
  }
  renderAutoPlanControls();


  function readEntryQuality(){const value={enabled:el('quality-enabled').checked};for(const name of ['max_distance','min_rr','target','reference_step']){const input=el('quality-'+name),raw=name==='reference_step'?(input.value||input.dataset.pending||'1'):input.value;value[name]=raw.trim()===''?NaN:Number(raw);}return value;}
  function setEntryQuality(value={}){const settings={enabled:false,max_distance:0,min_rr:2,target:0,reference_step:1,...value};el('quality-enabled').checked=settings.enabled===true;for(const name of ['max_distance','min_rr','target'])el('quality-'+name).value=settings[name];el('quality-reference_step').dataset.pending=String(settings.reference_step);renderEntryQualityControls();}
  function entryQualityErrors(value,rows=conditionRows()){
    if(!value?.enabled)return [];const errors=[];
    if(!['max_distance','min_rr','target'].every(name=>Number.isFinite(value[name])&&value[name]>=0)||value.min_rr>100)errors.push('Entry quality needs nonnegative values and minimum RR no greater than 100.');
    if(!value.max_distance&&!value.min_rr)errors.push('Set maximum distance or minimum RR above zero.');
    if(value.max_distance>0&&(!Number.isInteger(value.reference_step)||value.reference_step<1||value.reference_step>rows.length))errors.push('Choose an existing reference condition for the distance check.');return errors;
  }
  function qualityDescription(value){if(!value?.enabled)return 'Off';return [value.max_distance>0?`Entry within ${value.max_distance} price units of condition ${value.reference_step}`:'',value.min_rr>0?`minimum RR 1:${value.min_rr}${value.target>0?' to the nearer of TP and '+comparisonPrice(value.target):' to order TP'}`:''].filter(Boolean).join('; ');}
  function renderEntryQualityControls(){
    const select=el('quality-reference_step'),chosen=select.dataset.pending||select.value||'1',rows=conditionRows(),options=JSON.stringify(rows.map(r=>[r.rule,r.level,r.low,r.high]));
    if(select.dataset.options!==options){select.replaceChildren(...rows.map((r,i)=>new Option(`${i+1}: ${C.rules[r.rule]||r.rule}`,String(i+1))));select.dataset.options=options;}
    select.value=chosen;const value=readEntryQuality();for(const name of ['max_distance','min_rr','target'])el('quality-'+name).disabled=!value.enabled;select.disabled=!value.enabled||!(value.max_distance>0);el('quality-target').disabled=!value.enabled||!(value.min_rr>0);
    el('quality-status').textContent=value.enabled?entryQualityErrors(value,rows).join(' ')||qualityDescription(value)+'. Frozen at Start.':'Off — existing entry behavior is unchanged.';
  }
  for(const name of ['enabled','max_distance','min_rr','target','reference_step'])el('quality-'+name).addEventListener(['enabled','reference_step'].includes(name)?'change':'input',()=>{if(name==='reference_step')el('quality-reference_step').dataset.pending=el('quality-reference_step').value;renderEntryQualityControls();invalidate();saveConditions();});
  renderEntryQualityControls();

  function readMonitorSettings(){return {name:el('monitor-name').value.trim(),group:el('monitor-group').value.trim(),group_policy:el('monitor-policy').value};}
  function setMonitorSettings(value={}){el('monitor-name').value=value.name||'';el('monitor-group').value=value.group||'';el('monitor-policy').value=value.group_policy==='FIRST_ENTRY'?'FIRST_ENTRY':'ALL';}
  function fillMonitorEstimate(details,run){
    const body=details.querySelector('.terminal-monitor-estimate-body'),cached=monitorEstimates.get(run.id),estimate=cached?.value;body.replaceChildren();
    if(estimate){
      const status={would_pass:'Would pass local checks',would_skip:'Would skip at this quote',unavailable:'Not enough information',alert:'Alerts only'}[estimate.status]||'Unavailable';
      const badge=text('strong',status,'terminal-estimate-outcome');badge.dataset.outcome=estimate.status;body.append(badge);
      const price=value=>Number.isFinite(value)?value.toFixed(estimate.digits??5):'—',money=value=>Number.isFinite(value)?value.toFixed(2)+' '+(estimate.currency||''):'—';
      if(Number.isFinite(estimate.entry))body.append(text('p',`${estimate.side} ${estimate.order_kind} · entry ${price(estimate.entry)} · SL ${price(estimate.sl)} · TP ${price(estimate.tp)}`));
      if(Number.isFinite(estimate.volume))body.append(text('p',`${estimate.volume} lots · modeled risk ${money(estimate.risk)}${Number.isFinite(estimate.risk_percent)?' ('+estimate.risk_percent.toFixed(2)+'% equity)':''}`));
      if(Number.isFinite(estimate.rr))body.append(text('p',`Available RR 1:${estimate.rr.toFixed(2)}${estimate.min_rr>0?' · minimum 1:'+estimate.min_rr:''}`));
      if(estimate.quality_target>0)body.append(text('p',`Available RR uses the nearer of TP and ${price(estimate.quality_target)}.`));
      if(Number.isFinite(estimate.distance))body.append(text('p',`Distance ${price(estimate.distance)} · maximum ${estimate.max_distance} price units`));
      body.append(text('p',estimate.reason||''));const age=text('small','','terminal-estimate-age');age.dataset.received=cached.received;age.dataset.at=estimate.at;body.append(age);
    }else body.append(text('p',monitorEstimateBusy===run.id?'Calculating from frozen settings…':'Expand to calculate from the current broker quote.'));
    body.append(text('p','Estimate only—conditions have not passed. Recalculated at execution; final broker checks still apply.','terminal-muted'));
    const refresh=text('button',monitorEstimateBusy===run.id?'Calculating…':'Refresh estimate');refresh.type='button';refresh.disabled=!!monitorEstimateBusy||run.scope!==scope;refresh.onclick=()=>loadMonitorEstimate(run.id);body.append(refresh);
    updateMonitorEstimateAges();
  }
  function updateMonitorEstimateAges(){for(const node of el('monitor-list').querySelectorAll('.terminal-estimate-age')){const age=Math.max(0,Math.floor(Math.max(Date.now()-Number(node.dataset.received),Date.now()-Number(node.dataset.at))/1000)),value=`As of ${new Date(Number(node.dataset.at)).toLocaleTimeString([], {hour12:false})} local${age>15?' · Old estimate—refresh before relying on it':''}`;if(node.textContent!==value)node.textContent=value;node.closest('details').dataset.stale=String(age>15);}}
  async function loadMonitorEstimate(id){
    if(monitorEstimateBusy)return;const run=serverMonitors.find(run=>run.id===id);if(!run||run.scope!==scope||run.phase!=='running')return;
    monitorEstimateBusy=id;for(const detail of el('monitor-list').querySelectorAll('[data-estimate-id]')){const item=serverMonitors.find(run=>run.id===detail.dataset.estimateId);if(item)fillMonitorEstimate(detail,item);}
    try{const result=await call('terminal/conditions/estimate',{id});if(!result.estimate)throw Error('Server did not return an estimate. Restart TradeTrace to load the updated server.');monitorEstimates.set(id,{value:result.estimate,received:Date.now(),index:run.applied.index,phase:run.phase});}
    catch(error){monitorEstimates.set(id,{value:{status:'unavailable',at:Date.now(),reason:error.message},received:Date.now(),index:run.applied.index,phase:run.phase});}
    finally{monitorEstimateBusy='';renderChartReview();for(const detail of el('monitor-list').querySelectorAll('[data-estimate-id]')){const item=serverMonitors.find(run=>run.id===detail.dataset.estimateId);if(item)fillMonitorEstimate(detail,item);}}
  }
  function recoveryDescription(run){
    const info=run.interruption;if(!info)return '';const stamp=value=>Number.isFinite(value)?new Date(value*1000).toLocaleString()+' local':'unavailable';
    const seconds=Math.max(0,Math.round(info.gap_seconds)),gap=seconds>=3600?`${Math.floor(seconds/3600)}h ${Math.floor(seconds%3600/60)}m ${seconds%60}s`:seconds>=60?`${Math.floor(seconds/60)}m ${seconds%60}s`:`${seconds}s`;
    return `${info.recovery_message} Last fresh quote: ${stamp(info.last_quote_time)}. Gap at detection: ${gap}.${info.ready?' Fresh quote now: '+stamp(info.current_quote_time)+'.':''} Every step starts over only after your explicit Start.`;
  }
  async function reviewInterruptedSetup(id){
    if(conditionBusy||submitting||reviewing||closing)return;
    try{const payload=await call('terminal/conditions/recovery',{id});receiveServerConditions(payload);const run=serverMonitors.find(run=>run.id===id);
      if(!run?.interruption?.ready||run.phase!=='stopped')return;
      await openMonitoredSetup(id);if(selectedMonitorId===id){openSetupBuilder('review');syncConditionStartLabel();renderBuilderSummary();}
    }catch(error){conditionMessage('Review unavailable: '+error.message);}
  }
  function renderEAControls(){const native=el('executor').value==='EA';el('ea-status').hidden=!native;el('ea-status').textContent=eaState?.error||eaState?.message||'Checking companion EA connection…';}
  el('executor').onchange=()=>{renderEAControls();syncConditionStartLabel();invalidate();saveConditions();renderSetupReadiness();renderBuilderSummary();};
  function syncConditionStartLabel(){el('condition-start').textContent=(el('executor').value==='EA'?'EA · ':'')+(el('condition-action').value==='AUTO'?'Arm automatic entry':el('condition-action').value==='REVIEW'?'Start conditions for review':'Start conditions');}
  const monitorOutcomes=new Map();
  let outcomeRevision=0;
  let monitorFilter='all',monitorOpener=null,historyPage=0;
  let historyFilters={search:'',symbol:'',status:'',period:'0'};
  const monitorDetailsOpen=new Set();
  try{const saved=JSON.parse(localStorage.getItem('tradetrace.monitorView')||'{}');if(['all','active','attention','history','results'].includes(saved.filter))monitorFilter=saved.filter;if(saved.history&&typeof saved.history==='object')for(const key of Object.keys(historyFilters))if(typeof saved.history[key]==='string')historyFilters[key]=saved.history[key];for(const id of (Array.isArray(saved.expanded)?saved.expanded:[]).slice(0,100))if(typeof id==='string')monitorDetailsOpen.add(id);}catch(_){}
  function saveMonitorView(){try{localStorage.setItem('tradetrace.monitorView',JSON.stringify({filter:monitorFilter,history:historyFilters,expanded:[...monitorDetailsOpen].slice(-100)}));}catch(_){}}
  for(const item of el('monitor-filters').querySelectorAll('button'))item.setAttribute('aria-pressed',String(item.dataset.monitorFilter===monitorFilter));
  for(const key of ['search','status','period'])el('history-'+key).value=historyFilters[key];
  for(const key of Object.keys(historyFilters))el('history-'+key).addEventListener(key==='search'?'input':'change',()=>{historyFilters[key]=el('history-'+key).value;historyPage=0;saveMonitorView();renderMonitorList();});
  el('history-clear').onclick=()=>{historyFilters={search:'',symbol:'',status:'',period:'0'};for(const key of Object.keys(historyFilters))el('history-'+key).value=historyFilters[key];historyPage=0;saveMonitorView();renderMonitorList();};
  el('history-prev').onclick=()=>{historyPage=Math.max(0,historyPage-1);renderMonitorList();};el('history-next').onclick=()=>{historyPage++;renderMonitorList();};
  el('monitor-toolbar').onclick=()=>showMonitorWorkspace();
  for(const button of el('monitor-filters').querySelectorAll('button'))button.onclick=()=>{monitorFilter=button.dataset.monitorFilter;if(monitorFilter==='results')loadSetupResults();for(const item of el('monitor-filters').querySelectorAll('button'))item.setAttribute('aria-pressed',String(item===button));saveMonitorView();renderMonitorList();};
  function monitorDisplayName(run){
    const side=run.settings.ticket.side,legacy=`${run.symbol} ${side} #`,name=run.name||'';
    if(name&&!((name.startsWith(legacy)&&/^\d+$/.test(name.slice(legacy.length)))||name===run.symbol+' saved setup'))return name;
    const row=run.rows[0],rule=row?(C.rules[row.rule]||row.rule).replace('Bullish ','').replace('Bearish ','').replace('MS','market shift').replace('BOS','structure break'):'conditions';
    return `${run.symbol} · ${side==='BUY'?'Buy':'Sell'} after ${row?.mode==='CANDLE'?row.timeframe+' ':''}${rule}${run.rows.length>1?' + '+(run.rows.length-1)+' more':''}`;
  }
  function showMonitorWorkspace(){
    if(monitorFilter==='results'&&!setupResultsModel)loadSetupResults();
    if(el('monitor-workspace').hidden)monitorOpener=document.activeElement;
    const panel=el('monitor-workspace');panel.hidden=false;panel.classList.add('is-expanded');el('monitors-panel').open=true;
    el('monitor-workspace-close').focus({preventScroll:true});
  }
  el('monitor-workspace-open').onclick=()=>showMonitorWorkspace();
  function hideMonitorWorkspace(){el('monitor-workspace').hidden=true;el('monitor-workspace').classList.remove('is-expanded');if(monitorOpener?.isConnected)monitorOpener.focus({preventScroll:true});}
  el('monitor-workspace-close').onclick=hideMonitorWorkspace;
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!el('setup-builder').open&&!el('monitor-workspace').hidden)hideMonitorWorkspace();});

  let setupResultsModel=null,setupResultsBusy=false,setupResultsError='',setupResultsLoaded='';
  async function loadSetupResults(account){
    if(setupResultsBusy)return;setupResultsBusy=true;setupResultsError='';renderSetupResults();
    try{
      setupResultsModel=await call('journal/overview',account?{account}:setupResultsModel?.account?{account:setupResultsModel.account}:{});
      const select=el('results-account');select.replaceChildren(...setupResultsModel.accounts.map(row=>new Option(`${row.server} · ${row.login} · ${row.currency}`,row.id)));select.value=setupResultsModel.account||'';setupResultsLoaded=new Date().toLocaleTimeString();
    }catch(error){setupResultsError=error.message;if(setupResultsModel)el('results-account').value=setupResultsModel.account||'';}
    finally{setupResultsBusy=false;renderSetupResults();}
  }
  function renderSetupResults(){
    const model=setupResultsModel,rows=model?.setup_results||[],account=model?.accounts.find(row=>row.id===model.account),currency=account?.currency||'';
    el('results-refresh').disabled=setupResultsBusy;el('results-account').disabled=setupResultsBusy;
    el('results-status').textContent=setupResultsError?'Results unavailable: '+setupResultsError+(model?' · previous results shown.':''):setupResultsBusy?'Loading journal results…':model?`Journal snapshot · refreshed ${setupResultsLoaded} · ${currency}`:'Select Results or Refresh results to load your journal.';
    const summary=el('results-summary');summary.replaceChildren();
    const current=serverMonitors.filter(run=>JSON.stringify([String(run.account),run.server])===model?.account);
    for(const [label,items] of [['Pending',current.filter(monitorPending)],['Open',current.filter(run=>monitorTradeOutcome(run)?.state==='open')],['Skipped',current.filter(run=>run.phase==='skipped')]])summary.append(text('span',`${label}: ${items.length}`));
    summary.append(text('span',`Closed linked trades: ${rows.length}`),text('p','Pending, open and skipped counts reflect retained monitoring records for this account. Refresh trade outcomes in Monitoring for current broker status.','terminal-muted'));
    const measure=items=>{const known=items.filter(row=>Number.isFinite(row.net)),rs=items.filter(row=>Number.isFinite(row.r_multiple));return [items.length,known.filter(row=>row.net>0).length,known.filter(row=>row.net<0).length,known.filter(row=>row.net===0).length,known.length?(known.filter(row=>row.net>0).length/known.length*100).toFixed(1)+'%':'—',known.length?known.reduce((sum,row)=>sum+row.net,0).toFixed(2)+' '+currency:'—',rs.length?(rs.reduce((sum,row)=>sum+row.r_multiple,0)/rs.length).toFixed(2)+'R':'—',`${rs.length}/${items.length}`];};
    const table=(titles,values)=>{const wrap=text('div','','terminal-results-table'),table=document.createElement('table'),head=document.createElement('thead'),tr=document.createElement('tr');for(const title of titles)tr.append(text('th',title));head.append(tr);table.append(head);const body=document.createElement('tbody');for(const valuesRow of values){const row=document.createElement('tr');for(const value of valuesRow){const td=document.createElement('td');if(value instanceof Node)td.append(value);else td.textContent=String(value);row.append(td);}body.append(row);}table.append(body);wrap.append(table);return wrap;};
    const groups=new Map(),by=el('results-group').value;
    for(const row of rows){const key=by==='template'?row.template_key||'Unattributed':row[by]||'Unknown';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);}
    const host=el('results-groups');host.replaceChildren();
    if(rows.length)host.append(table(['Group','Trades','Wins','Losses','Flat','Win rate','Net P/L','Avg R','R sample'],[['All linked trades',...measure(rows)],...[...groups].sort(([a],[b])=>a.localeCompare(b)).map(([key,items])=>[by==='template'?items[0].template||'Unattributed':key,...measure(items)])]));
    else host.append(text('p','No linked closed setup trades in this journal account yet. Trades appear after closure and journal sync.'));
    const trades=el('results-trades');trades.replaceChildren();
    const waiting=current.map(run=>({run,state:monitorPending(run)?'Pending':monitorTradeOutcome(run)?.state==='open'?'Open':run.phase==='skipped'?'Skipped':null})).filter(item=>item.state);
    if(waiting.length){trades.append(text('h4','Pending, open & skipped · retained setups'));trades.append(table(['Setup','Symbol','Status','Inspect'],waiting.map(({run,state})=>{const button=text('button','Open setup');button.type='button';button.disabled=run.scope!==scope;button.onclick=()=>openMonitoredSetup(run.id);return [monitorDisplayName(run),run.symbol,state,button];})));}

    if(rows.length){trades.append(text('h4','Recent closed setup trades · latest 50'));trades.append(table(['Closed','Setup','Symbol','Result','R','Review'],rows.slice(0,50).map(row=>{const actions=text('div','','terminal-monitor-actions');for(const replay of [false,true]){const button=text('button',replay?'Replay':'Journal');button.type='button';button.onclick=async()=>{if(typeof allowJournalSwitch==='function'&&!allowJournalSwitch())return;button.disabled=true;try{await refreshJournal(model.account);document.getElementById('journal-search').value='';await openJournalTrade(row.position);hideMonitorWorkspace();showJournalView('journal');if(replay&&journalPosition===row.position)document.getElementById('journal-replay').click();}catch(error){el('results-status').textContent='Cannot open trade: '+error.message;}finally{button.disabled=false;}};actions.append(button);}return [new Date(row.end).toLocaleString(),row.name,row.symbol+' '+row.side,Number.isFinite(row.net)?row.net.toFixed(2)+' '+currency:'Unknown',Number.isFinite(row.r_multiple)?row.r_multiple.toFixed(2)+'R':'—',actions];})));}
  }
  el('results-refresh').onclick=()=>loadSetupResults();el('results-account').onchange=()=>loadSetupResults(el('results-account').value);el('results-group').onchange=renderSetupResults;
  function monitorTradeOutcome(run){const local=monitorOutcomes.get(run.id)?.value,remote=run.trade_outcome;return local&&(!remote||local.checked_at>=remote.checked_at)?local:remote;}
  function monitorPending(run){const state=monitorTradeOutcome(run)?.state;return run.result?.operation==='pending'&&[10008,10009,10010].includes(run.result.retcode)&&(!state||['pending','unknown'].includes(state));}
  function renderMonitorList(){
    renderMonitorHealth();renderChartReview();
    el('monitor-workspace').classList.toggle('is-results',monitorFilter==='results');
    el('monitor-results').hidden=monitorFilter!=='results';el('monitor-list').hidden=monitorFilter==='results';
    if(monitorFilter==='results')renderSetupResults();
    const pendingRuns=serverMonitors.filter(monitorPending);
    const active=serverMonitors.filter(r=>['running','paused','resuming','review','finishing'].includes(r.phase)),saved=serverMonitors.filter(r=>r.phase==='saved');el('monitor-count').textContent=`${active.length} active${saved.length?' · '+saved.length+' saved':''}${pendingRuns.length?' · '+pendingRuns.length+' pending':''}`;
    const attentionCount=serverMonitors.filter(r=>r.phase==='review'||r.phase==='saved'||(r.phase==='stopped'&&r.interruption?.enabled)).length;
    el('monitor-toolbar').replaceChildren(document.createTextNode(`Monitoring · ${active.length}${pendingRuns.length?' · '+pendingRuns.length+' pending':''}`));
    if(attentionCount)el('monitor-toolbar').append(text('span',`${attentionCount} need attention`,'terminal-monitor-attention-badge'));
    el('monitor-toolbar').title=attentionCount?`${attentionCount} setups need review or restart`:'Open monitoring workspace';
    el('monitor-overview').textContent=el('monitor-count').textContent+' · all symbols';
    el('monitor-stop-all').disabled=!active.length&&!saved.length;el('monitor-add').disabled=conditionBusy||submitting||reviewing||closing;
    const key=JSON.stringify(serverMonitors.map(r=>[r.id,r.phase,r.message,r.applied?.index,r.revision,r.review?.preview,r.interruption?.checked_at,r.interruption?.enabled,r.trade_outcome,r.outcome_error,r.retest_confirmation,r.quote_pause,r.safe_resume]).concat([selectedMonitorId,scope,conditionBusy,submitting,reviewing,closing,monitorFilter,outcomeRevision,historyFilters,historyPage]));
    if(el('monitor-list').dataset.key===key)return;el('monitor-list').dataset.key=key;
    const previousHistory=el('monitor-list').querySelector('.terminal-monitor-history'),historyOpen=previousHistory?.open===true;
    const liveCards=[],pendingCards=[],attentionCards=[],historyCards=[];
    const cards=serverMonitors.slice().reverse().sort((a,b)=>a.symbol.localeCompare(b.symbol)).map(run=>{
      const card=text('article','','terminal-monitor-card');card.dataset.monitorId=run.id;card.dataset.selected=String(run.id===selectedMonitorId);
      card.dataset.phase=run.phase;card.dataset.symbol=run.symbol;card.dataset.started=String(run.started||0);
      const live=['running','paused','resuming','review','finishing'].includes(run.phase),attention=run.phase==='saved'||(run.interruption?.enabled&&run.phase==='stopped');
      const pending=monitorPending(run);
      (live?liveCards:pending?pendingCards:attention?attentionCards:historyCards).push(card);
      const heading=text('div','','terminal-monitor-heading'),status=pending?(monitorTradeOutcome(run)?.state==='pending'?'Pending · waiting to fill':'Pending submitted · checking'):monitorTradeOutcome(run)?.state==='open'?'Position open':run.phase==='resuming'?'Checking restart':run.phase==='paused'?'Paused · quote gap':run.phase==='running'?'Monitoring':run.phase==='review'?'Review needed':run.phase==='finishing'?'Submitting':run.phase==='saved'?'Saved · not armed':attention?'Interrupted':run.phase;
      const inspect=text('button',`${run.symbol} · ${run.settings.ticket.side}`,'terminal-monitor-inspect');inspect.type='button';inspect.title='Review this setup on the chart';inspect.setAttribute('aria-label','Review '+monitorDisplayName(run)+' on chart');inspect.disabled=run.scope!==scope;inspect.onclick=()=>reviewSetupOnChart(run.id);heading.append(inspect,text('span',status,'terminal-monitor-badge'));card.append(heading);
      if(run.safe_resume?.state==='resumed')card.append(text('p','Resumed after restart · progress retained.','terminal-monitor-recovered'));
      if(run.safe_resume?.state==='blocked')card.append(text('p','Restart blocked · '+run.message,'terminal-recovery-notice'));
      const recoveryEvents=(run.events||[]).filter(event=>/interrupt|quote pause|quote resumed|restart resum|restart.*block/i.test(event.type));
      if(recoveryEvents.length||run.interruption){
        const history=document.createElement('details');history.className='terminal-monitor-interruptions';history.append(text('summary','Connection & recovery history'));
        if(run.interruption){const info=run.interruption;history.append(text('p',`Detected ${new Date(info.detected_at).toLocaleString()} · gap about ${Math.round(info.gap_seconds||0)}s. ${info.detail||''} ${info.recovered_at?'Fresh quotes returned '+new Date(info.recovered_at).toLocaleString()+'. Manual restart required.':'Setup remains stopped; review before restarting.'}`));}
        for(const event of recoveryEvents.slice(-6).reverse())history.append(text('p',new Date(event.at).toLocaleString()+' · '+event.type+' · '+event.message));
        card.append(history);
      }
      card.append(text('span',monitorDisplayName(run)+(run.id===selectedMonitorId?' · Selected':''),'terminal-monitor-name'));
      if(pending){const ticket=run.settings.ticket;const recordedLevel=monitorTradeOutcome(run)?.price||run.result.requested_price;const level=recordedLevel||(run.settings.autoPlan?.entry==='RETEST'? [...(run.observations||[])].reverse().find(event=>event.structure?.direction===(ticket.side==='BUY'?1:-1))?.structure?.level:ticket['order-price']);card.append(text('p',`Order #${run.result.order} · ${ticket.side} ${run.settings.autoPlan?.entry==='RETEST'?'LIMIT':'pending'}${Number(level)>0?' at '+level:''}. Broker order remains until filled, cancelled or expired.`,'terminal-monitor-pending-info'));if(run.outcome_error)card.append(text('p','Status refresh unavailable: '+run.outcome_error,'terminal-monitor-meta'));}
      const row=run.rows[run.applied.index];
      if(row)card.append(text('strong',`Step ${run.applied.index+1} of ${run.rows.length} · ${row.mode==='CANDLE'?row.timeframe+' · ':''}${C.rules[row.rule]||row.rule}`,'terminal-monitor-rule'));
      const facts=text('div','','terminal-monitor-facts');facts.append(text('span',run.executor==='EA'?'MT5 EA execution owner':'Python execution owner'));
      facts.append(text('span',run.action==='AUTO'?'Automatic entry':run.action==='REVIEW'?'Review before entry':'Alert only'),text('span',run.settings.autoPlan?.enabled?'Risk '+run.settings.autoPlan.risk+'%':equitySizingPercent(run.settings.sizing)>0?'Risk '+equitySizingPercent(run.settings.sizing)+'%':'Lots '+run.settings.ticket.volume));card.append(facts);
      if(run.invalidation?.enabled)card.append(text('span',(run.phase==='saved'?'Previous cancellation: Bid ':'Cancel if Bid ')+(run.invalidation.direction==='BELOW'?'≤ ':'≥ ')+run.invalidation.level,'terminal-monitor-cancel'));
      if(run.group)card.append(text('span',`${run.group} · ${run.group_policy==='FIRST_ENTRY'?'First entry stops others':'All may enter'}`,'terminal-monitor-meta'));
      card.append(text('p',run.phase==='running'?run.retest_confirmation?.message||C.waitingDescription(run.rows[run.applied.index],run.structureState,{digits:run.symbol===el('symbol').value?market?.digits:undefined}):run.message,'terminal-monitor-waiting-text'));const actions=document.createElement('div'),open=text('button',run.phase==='review'?'Open review':'Open setup'),stop=text('button',run.phase==='saved'?'Dismiss saved':'Stop');open.type=stop.type='button';
      open.disabled=run.scope!==scope||conditionBusy||submitting||reviewing||closing;open.onclick=()=>openMonitoredSetup(run.id);
      stop.disabled=!['running','paused','resuming','review','finishing','saved'].includes(run.phase);stop.onclick=async()=>{try{receiveServerConditions(await call('terminal/conditions/stop',{id:run.id}));}catch(error){conditionMessage('Stop not confirmed: '+error.message);}};
      if(run.phase==='saved'){const resume=text('button','Review saved setup');resume.type='button';resume.disabled=run.scope!==scope||conditionBusy||submitting||reviewing||closing;resume.onclick=async()=>{await openMonitoredSetup(run.id);if(selectedMonitorId===run.id){openSetupBuilder('review');syncConditionStartLabel();renderBuilderSummary();}};card.append(resume);}
      if(run.interruption?.enabled&&run.phase==='stopped'){
        const recovery=text('div','','terminal-monitor-recovery');recovery.append(text('strong',run.interruption.ready?'Connection restored—review and restart':'Monitoring interrupted'),text('p',recoveryDescription(run)));
        const check=text('button','Check connection'),restart=text('button','Review & restart');check.type=restart.type='button';
        check.disabled=run.scope!==scope;restart.disabled=!run.interruption.ready||run.scope!==scope||conditionBusy||submitting||reviewing||closing;
        check.onclick=async()=>{check.disabled=true;try{receiveServerConditions(await call('terminal/conditions/recovery',{id:run.id}));}catch(error){conditionMessage('Recovery check failed: '+error.message);}finally{check.disabled=false;}};
        restart.onclick=()=>reviewInterruptedSetup(run.id);recovery.append(check,restart);card.append(recovery);
      }
      actions.className='terminal-monitor-row-actions';
      const view=text('button','View on chart');view.type='button';view.disabled=open.disabled;view.onclick=()=>reviewSetupOnChart(run.id);
      open.title='Edit draft. Running settings change only after explicit Start.';
      const duplicate=text('button','Duplicate draft');duplicate.type='button';duplicate.disabled=open.disabled;duplicate.onclick=()=>duplicateMonitoredSetup(run.id);
      actions.append(open,stop,view,duplicate);
      if(run.result&&[10008,10009,10010].includes(run.result.retcode)){const highlight=text('button','Highlight order');highlight.type='button';highlight.disabled=open.disabled;highlight.onclick=async()=>{focusedBrokerSetupId=run.id;await openMonitoredSetup(run.id,false);if(market)renderMarket();};actions.append(highlight);}
      card.append(actions);
      if(!['running','paused','resuming','review','finishing','saved'].includes(run.phase)){
        const area=text('div','','terminal-monitor-outcome'),cached=monitorOutcomes.get(run.id),value=monitorTradeOutcome(run);
        const labels={pending:'Waiting to fill',open:'Position open',closed:'Trade closed',cancelled:'Cancelled',expired:'Expired',rejected:'Rejected',unknown:'Outcome unconfirmed',shared:'Shared position',no_order:'No order submitted'};
        const initial=run.result?( [10008,10009,10010].includes(run.result.retcode)?'Submitted · check trade outcome':'Broker rejected request'):'No confirmed trade result';
        area.append(text('strong',value?labels[value.state]||value.state:initial));
        if(value){const amount=value.state==='closed'?value.net:value.state==='open'?value.floating:null;area.append(text('p',value.message+(Number.isFinite(amount)?` ${amount>=0?'+':''}${amount.toFixed(2)} ${value.currency}${value.state==='open'?' floating':''}${Number.isFinite(value.r_multiple)?' · '+(value.r_multiple>=0?'+':'')+value.r_multiple.toFixed(2)+'R':''}`:'')));area.append(text('small',`Checked ${new Date(value.checked_at*1000).toLocaleTimeString()} · refresh for current status`));}
        if(cached?.error)area.append(text('p','Check unavailable: '+cached.error));
        const check=text('button',cached?.busy?'Checking MT5…':value?'Refresh trade outcome':'Check trade outcome');check.type='button';check.disabled=!!cached?.busy||run.scope!==scope;
        check.onclick=async()=>{monitorOutcomes.set(run.id,{...cached,busy:true});outcomeRevision++;renderMonitorList();try{const result=await call('terminal/conditions/outcome',{id:run.id});monitorOutcomes.set(run.id,{value:result.outcome});}catch(error){monitorOutcomes.set(run.id,{value:cached?.value,error:error.message});}finally{outcomeRevision++;renderMonitorList();}};
        area.append(check);card.append(area);
      }

      if(run.phase==='running'){
        const details=document.createElement('details');details.className='terminal-monitor-estimate';details.dataset.estimateId=run.id;details.open=monitorEstimateOpen.has(run.id);
        details.append(text('summary','If triggered now'),text('div','','terminal-monitor-estimate-body'));
        details.addEventListener('toggle',()=>{if(!details.isConnected)return;if(details.open){monitorEstimateOpen.add(run.id);if(!monitorEstimates.has(run.id))loadMonitorEstimate(run.id);}else monitorEstimateOpen.delete(run.id);});
        card.append(details);fillMonitorEstimate(details,run);
      }
      const detail=document.createElement('details');detail.className='terminal-monitor-row-details';detail.open=monitorDetailsOpen.has(run.id);detail.append(text('summary','Details · cancellation & estimate'));
      for(const node of [...card.children])if(node.matches('.terminal-monitor-cancel,.terminal-monitor-meta,.terminal-monitor-recovery,.terminal-monitor-estimate'))detail.append(node);
      detail.addEventListener('toggle',()=>{if(!detail.isConnected)return;if(detail.open)monitorDetailsOpen.add(run.id);else monitorDetailsOpen.delete(run.id);saveMonitorView();});card.append(detail);
      return card;
    });
    const symbolGroups=items=>{
      const groups=new Map();
      for(const card of items){const symbol=card.dataset.symbol;if(!groups.has(symbol))groups.set(symbol,[]);groups.get(symbol).push(card);}
      return [...groups].map(([symbol,rows])=>{const group=text('section','','terminal-monitor-symbol-group');group.dataset.monitorSymbol=symbol;group.setAttribute('aria-label',symbol+' setups');group.append(text('h5',`${symbol} · ${rows.length} setup${rows.length===1?'':'s'}`),...rows);return group;});
    };
    const tools=el('history-tools');tools.hidden=!['all','history'].includes(monitorFilter);
    const symbols=[...new Set(historyCards.map(card=>card.dataset.symbol))].sort(),symbolKey=JSON.stringify(symbols);
    if(el('history-symbol').dataset.key!==symbolKey){el('history-symbol').dataset.key=symbolKey;el('history-symbol').replaceChildren(new Option('All symbols',''),...symbols.map(symbol=>new Option(symbol,symbol)));if(historyFilters.symbol&&!symbols.includes(historyFilters.symbol))el('history-symbol').append(new Option(historyFilters.symbol,historyFilters.symbol));el('history-symbol').value=historyFilters.symbol;}
    const query=historyFilters.search.trim().toLowerCase(),cutoff=Number(historyFilters.period)>0?Date.now()-Number(historyFilters.period)*86400000:0;
    const matchingHistory=historyCards.filter(card=>{const run=serverMonitors.find(item=>item.id===card.dataset.monitorId),accepted=[10008,10009,10010].includes(run.result?.retcode);return (!historyFilters.symbol||run.symbol===historyFilters.symbol)&&(!historyFilters.status||(historyFilters.status==='submitted'?accepted:historyFilters.status==='no_order'?!run.result&&!run.sent:run.phase===historyFilters.status))&&(!cutoff||run.started>=cutoff)&&(!query||[run.symbol,run.name,monitorDisplayName(run),run.result?.order,run.result?.deal,run.message].join(' ').toLowerCase().includes(query));}).sort((a,b)=>Number(b.dataset.started)-Number(a.dataset.started));
    const pages=Math.max(1,Math.ceil(matchingHistory.length/10));historyPage=Math.min(historyPage,pages-1);
    el('history-results').textContent=`${matchingHistory.length} of ${historyCards.length} history setups · Page ${historyPage+1} of ${pages} · newest started first`;
    el('history-prev').disabled=historyPage===0;el('history-next').disabled=historyPage>=pages-1;
    const historySlice=matchingHistory.slice(historyPage*10,historyPage*10+10);
    for(const card of historySlice){const stamp=text('span','Started '+new Date(Number(card.dataset.started)).toLocaleString(),'terminal-monitor-history-date');card.append(stamp);}
    const sections=[];
    if(liveCards.length&&['all','active'].includes(monitorFilter))sections.push(text('h4',`Monitoring now · ${liveCards.length}`),...symbolGroups(liveCards));
    if(pendingCards.length&&['all','active'].includes(monitorFilter))sections.push(text('h4',`Pending orders · ${pendingCards.length}`),...symbolGroups(pendingCards));
    if(attentionCards.length&&['all','attention'].includes(monitorFilter))sections.push(text('h4',`Needs attention · ${attentionCards.length}`),...symbolGroups(attentionCards));
    if(historyCards.length&&['all','history'].includes(monitorFilter)){const history=document.createElement('details');history.className='terminal-monitor-history';history.open=historyOpen||monitorFilter==='history'||!!query||!!historyFilters.symbol||!!historyFilters.status||historyFilters.period!=='0';history.append(text('summary',`History · ${matchingHistory.length} matching / ${historyCards.length} total`),...symbolGroups(historySlice));if(!matchingHistory.length)history.append(text('p','No history matches these filters. Try Clear filters.','terminal-muted'));sections.push(history);}
    if(!sections.length&&cards.length)sections.push(text('p','No setups in this view.','terminal-muted'));
    if(!cards.length)sections.push(text('p','No server setups yet. Configure a draft and click Start.','terminal-muted'));
    else if(!liveCards.length&&!pendingCards.length&&['all','active'].includes(monitorFilter))sections.unshift(text('p','Nothing is actively monitoring.','terminal-monitor-empty'));
    el('monitor-list').replaceChildren(...sections);updateMonitorEstimateAges();
  }

  function clearChartReviewLines(){if(main)for(const line of chartReviewLines)main.removePriceLine(line);chartReviewLines=[];chartReviewLineKey='';}
  function closeChartReview(){chartReviewId='';chartReviewFit=false;clearChartReviewLines();applyAnalysisScale();el('chart-review').hidden=true;}
  async function reviewSetupOnChart(id){
    if(chartReviewOpening||conditionBusy||submitting||reviewing||closing)return;
    const run=serverMonitors.find(run=>run.id===id);if(!run||run.scope!==scope)return;
    chartReviewOpening=true;
    try{
      if(el('symbol').value!==run.symbol){el('symbol').value=run.symbol;selectionChanged();const until=Date.now()+10000;while(!market&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,100));}
      if(!market||run.scope!==scope||el('symbol').value!==run.symbol)throw Error('Chart unavailable or account changed. Try again.');
      closeChartReview();chartReviewId=id;chartReviewFit=false;hideMonitorWorkspace();renderChartReview();
      if(run.phase==='running')await loadMonitorEstimate(id);
    }catch(error){status('Chart review: '+error.message);}
    finally{chartReviewOpening=false;}
  }
  function renderChartReview(){
    if(replayMode){clearChartReviewLines();return;}
    if(!chartReviewId)return;
    const run=serverMonitors.find(run=>run.id===chartReviewId);
    if(!run||run.scope!==scope||run.symbol!==el('symbol').value){closeChartReview();return;}
    const panel=el('chart-review');panel.hidden=!market;if(!market){clearChartReviewLines();return;}
    el('chart-review-title').textContent=monitorDisplayName(run)+' · '+run.phase;
    const step=run.rows[run.applied.index],levels=[];
    const add=(name,price,color)=>{if(Number.isFinite(Number(price))&&Number(price)>0)levels.push({name,price:Number(price),color});};
    if(step){if(C.structure(step.rule))add((run.phase==='running'?'Tracking trigger · may move · ':'Last trigger · ')+step.timeframe,run.structureState?.level,'#b5a3ff');else if(C.zone(step.rule)){add('Zone low',step.low,'#b5a3ff');add('Zone high',step.high,'#b5a3ff');}else add('Trigger',step.level,'#b5a3ff');}
    if(run.retest_confirmation)add('Confirmed retest level',run.retest_confirmation.level,'#b5a3ff');
    if(run.invalidation?.enabled)add(run.phase==='saved'?'Previous cancellation':'Frozen cancellation',run.invalidation.level,'#ff8795');
    const cached=monitorEstimates.get(run.id),estimate=cached?.value,age=cached?Math.max(0,(Date.now()-cached.received)/1000):Infinity;
    const current=!monitorHealthError&&Date.now()-monitorHealthReceived<=10000&&run.phase==='running'&&cached?.index===run.applied.index&&cached?.phase===run.phase&&age<=15;
    let note='Read-only applied setup. Estimates are recalculated at execution; no order is placed by this view.';
    const outcome=monitorTradeOutcome(run),broker=(market.orders||[]).find(order=>run.result?.order&&String(order.ticket)===String(run.result.order))||(outcome?.state==='open'?(market.positions||[]).find(position=>String(position.ticket)===String(outcome.position)):null);
    if(broker){add('Broker entry',broker.price??broker.price_open,'#e4bd70');add('Broker SL',broker.sl,'#ff8795');add('Broker TP',broker.tp,'#70e4c2');note='Read-only broker snapshot for this setup. Refresh its trade outcome to confirm current linkage. No order changed.';}
    else if(run.phase==='review'&&run.review?.request){const request=run.review.request;for(const [name,key,color] of [['Prepared entry','price','#e4bd70'],['Prepared SL','sl','#ff8795'],['Prepared TP','tp','#70e4c2']])add(name,request[key],color);note+=' Prepared review expires; inspect Order before confirming.';}
    else if(current&&estimate){for(const [name,key,color] of [['Estimated entry','entry','#e4bd70'],['Estimated SL','sl','#ff8795'],['Estimated TP','tp','#70e4c2']])add(name,estimate[key],color);note+=' '+(estimate.reason||'')+(Number.isFinite(estimate.rr)?` RR 1:${estimate.rr.toFixed(2)}.`:'')+' As of '+new Date(cached.received).toLocaleTimeString()+'.';}
    else note+=' '+(run.phase==='running'?(age>15&&cached?'Estimate is old; refresh to show projected prices.':'Refresh for an entry estimate.'): 'No active entry estimate in this state.');
    if(current&&estimate?.status==='unavailable')note+=' Future entry levels may not be known yet.';
    el('chart-review-waiting').textContent=run.phase==='running'?(run.retest_confirmation?.message||C.waitingDescription(step,run.structureState,{digits:market?.digits})):run.message;
    const levelKey=JSON.stringify(levels),node=el('chart-review-levels');
    if(node.dataset.key!==levelKey){node.dataset.key=levelKey;node.replaceChildren(...levels.map(level=>{const item=text('span',`${level.name}: ${level.price.toFixed(market?.digits??5)}`);item.dataset.reviewLevel=level.name;item.style.color=level.color;return item;}));}
    el('chart-review-note').textContent=note;
    el('chart-review-refresh').disabled=run.phase!=='running'||!!monitorEstimateBusy;
    el('chart-review-fit').disabled=!levels.length;
    if(main&&market&&chartReviewLineKey!==levelKey){clearChartReviewLines();chartReviewLineKey=levelKey;for(const level of levels)chartReviewLines.push(main.createPriceLine({price:level.price,title:'Review · '+level.name,color:level.color,lineStyle:L.LineStyle.Dotted,lineWidth:2,axisLabelVisible:true}));}
    applyAnalysisScale();
  }
  el('chart-review-close').onclick=closeChartReview;
  el('chart-review-refresh').onclick=()=>loadMonitorEstimate(chartReviewId);
  el('chart-review-fit').onclick=()=>{chartReviewFit=true;renderChartReview();main?.priceScale().applyOptions({autoScale:true});};
  el('chart-review-edit').onclick=async()=>{const id=chartReviewId;closeChartReview();await openMonitoredSetup(id);};
  setInterval(()=>{if(chartReviewId)renderChartReview();},2000);
  async function openMonitoredSetup(id,showBuilder=true){
    let run=serverMonitors.find(r=>r.id===id);if(!run||run.scope!==scope||conditionBusy||submitting||reviewing||closing)return;
    if(showBuilder&&sidebarTab!=='setups')selectSidebarTab('setups');
    hideMonitorWorkspace();conditionBusy=true;updateTicket();
    try{
      if(el('symbol').value!==run.symbol){el('symbol').value=run.symbol;selectionChanged();const until=Date.now()+10000;while(!market&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,100));if(!market)throw Error('Chart is still loading. Try opening the setup again.');}
      if(run.scope!==scope||el('symbol').value!==run.symbol)throw Error('Account or symbol changed while opening the setup. Try again.');
      run=serverMonitors.find(r=>r.id===id);if(!run)throw Error('Setup no longer exists.');
      invalidate();selectedMonitorId=id;serverMonitor=null;serverStateKey='';serverDetachedId='';serverReviewShown='';conditionFinished='';conditionApplied=null;
      const settings=run.settings,ticket=settings.ticket;conditionHistorySuspended=true;el('condition-list').replaceChildren();
      for(const row of run.rows)conditionRow(row);
      draftTemplateSource=settings.template||null;el('executor').value=settings.executor==='EA'?'EA':'PYTHON';renderEAControls();setAutoPlan(settings.autoPlan);setEntryQuality(settings.entryQuality);setInvalidation(settings.invalidation);setMonitorSettings({name:run.name,group:run.group,group_policy:run.group_policy});
      el('condition-sizing').value=restoreSizing(settings.sizing);syncCustomSizing();
      for(const name of ['timeout','gap','action'])el('condition-'+name).value=settings[name];syncConditionStartLabel();
      for(const name of ['side','order-kind','order-price','volume','sl','tp'])el(name).value=ticket[name]??'';
      conditionHistorySuspended=false;resetConditionUndo();saveConditions();updateOrderHint();syncDraftLines();selectSetupTab('conditions');
      receiveServerConditions({run,runs:serverMonitors});
      if(showBuilder)openSetupBuilder(run.phase==='review'?'review':'conditions');
      return true;
    }catch(error){conditionHistorySuspended=false;conditionMessage(error.message);}
    finally{conditionBusy=false;updateTicket();}
  }
  async function duplicateMonitoredSetup(id){
    const original=serverMonitors.find(run=>run.id===id);if(!original||conditionBusy||submitting||reviewing||closing)return;
    if(!await openMonitoredSetup(id,false)||selectedMonitorId!==id)return;
    invalidate();selectedMonitorId='';serverMonitor=null;serverStateKey='';serverDetachedId='';serverReviewShown='';conditionFinished='';conditionApplied=null;
    setMonitorSettings({name:monitorDisplayName(original)+' (copy)',group:'',group_policy:'ALL'});
    el('condition-action').value='ALERT';syncConditionStartLabel();saveConditions();renderMonitorList();
    conditionMessage('Duplicated as an alerts-only draft. Original monitoring continues. Review settings and explicitly Start to arm this copy.');
    openSetupBuilder('conditions');
  }
  function createIndependentSetupDraft(){
    if(conditionBusy||submitting||reviewing||closing)return;
    hideMonitorWorkspace();
    invalidate();selectedMonitorId='';serverMonitor=null;serverStateKey='';serverDetachedId='';serverReviewShown='';clearSetupDraft();renderMonitorList();
    conditionMessage('Independent draft. Existing monitors continue. Configure this setup, then Start.');
    openSetupBuilder('conditions');
  }
  el('monitor-add').onclick=()=>createIndependentSetupDraft();
  el('monitor-stop-all').onclick=async()=>{try{receiveServerConditions(await call('terminal/conditions/stop',{all:true,reason:'Stopped: Stop all requested. Broker orders remain unchanged.'}));}catch(error){conditionMessage('Stop all not confirmed: '+error.message);}};
  for(const name of ['name','group','policy'])el('monitor-'+name).addEventListener(name==='policy'?'change':'input',()=>{saveConditions();});

  function readInvalidation(){
    const value={enabled:el('invalidation-enabled').checked,visible:el('invalidation-visible').checked};
    for(const name of ['source','direction','level','timeframe','sensitivity','buffer']){const raw=el('invalidation-'+name).value;value[name]=['level','sensitivity','buffer'].includes(name)?raw.trim()===''?NaN:Number(raw):raw;}
    return value;
  }
  function setInvalidation(value={}){
    const guard={enabled:false,source:'SWING',direction:'BELOW',level:0,timeframe:'M5',sensitivity:2,buffer:10,visible:true,...value};
    for(const name of ['enabled','visible'])el('invalidation-'+name).checked=guard[name]===true;
    for(const name of ['source','direction','level','timeframe','sensitivity','buffer'])el('invalidation-'+name).value=guard[name];
    renderInvalidationControls();renderEntryQualityControls();
  }
  function invalidationErrors(guard){
    if(!guard.enabled)return [];const errors=[];
    if(guard.source==='LEVEL'){if(!Number.isFinite(guard.level)||guard.level<=0)errors.push('Enter a positive manual cancellation price.');if(!['BELOW','ABOVE'].includes(guard.direction))errors.push('Choose the cancellation direction.');}
    else if(guard.source==='SWING'){if(!C.frames.includes(guard.timeframe)||!Number.isInteger(guard.sensitivity)||guard.sensitivity<1||guard.sensitivity>10)errors.push('Choose a swing timeframe and 1–10 candles each side.');if(!Number.isInteger(guard.buffer)||guard.buffer<0||guard.buffer>1000000)errors.push('Invalidation buffer must be 0–1,000,000 broker ticks.');}
    else errors.push('Choose manual price or confirmed swing invalidation.');
    return errors;
  }
  function invalidationDescription(guard){
    if(!guard?.enabled)return 'Off';
    return guard.source==='LEVEL'?`Bid is ${guard.direction==='BELOW'?'at/below':'at/above'} ${comparisonPrice(guard.level)}`:`Bid breaches the starting ${guard.timeframe} confirmed swing (${guard.sensitivity} candles each side, ${guard.buffer} ticks outward), below a BUY swing low or above a SELL swing high`;
  }
  function invalidationPreview(){
    const guard=readInvalidation();if(!guard.enabled||invalidationErrors(guard).length)return guard;
    const result={...guard,direction:guard.source==='SWING'?(el('side').value==='BUY'?'BELOW':'ABOVE'):guard.direction};
    if(guard.source==='SWING'){
      const history=structureHistories.get(structureKey(guard.timeframe));result.level=null;
      if(!history)return result;
      if(history.error)return {...result,error:history.error};
      if(!history.analyses.has(guard.sensitivity)){const model=new C.Structure(guard.sensitivity);for(const bar of history.candles)model.push(bar);history.analyses.set(guard.sensitivity,model);}
      const model=history.analyses.get(guard.sensitivity),swing=(result.direction==='BELOW'?model.lows:model.highs).at(-1);
      if(!swing||swing.broken)return {...result,error:'A usable confirmed invalidation swing is unavailable. Choose another timeframe or a manual level.'};
      const tick=market?.tick_size;if(!(tick>0))return {...result,error:'Broker tick size unavailable for invalidation.'};
      const raw=swing.price+(result.direction==='BELOW'?-1:1)*guard.buffer*tick;
      result.level=Number(((result.direction==='BELOW'?Math.floor(raw/tick+1e-8):Math.ceil(raw/tick-1e-8))*tick).toFixed(10));
    }
    if(!(result.level>0))result.error='Cancellation price must be positive.';
    else if(market&&(result.direction==='BELOW'?market.bid<=result.level:market.bid>=result.level))result.error='Setup is already invalid at the current Bid. Adjust the cancellation level.';
    return result;
  }
  function renderInvalidationControls(){
    const guard=readInvalidation(),swing=guard.source==='SWING';
    for(const name of ['source','direction','level','timeframe','sensitivity','buffer']){const input=el('invalidation-'+name);input.disabled=!guard.enabled||(swing?['direction','level'].includes(name):['timeframe','sensitivity','buffer'].includes(name));if(name!=='source')input.parentElement.hidden=swing?['direction','level'].includes(name):['timeframe','sensitivity','buffer'].includes(name);}
    const current=serverMonitor?.scope===scope&&serverMonitor.symbol===el('symbol').value?serverMonitor.invalidation:null;
    const applied=current?.enabled&&['running','review'].includes(serverMonitor.phase)?` Applied guard: Bid ${current.direction==='BELOW'?'≤':'≥'} ${comparisonPrice(current.level)}, frozen at Start.`:'';
    const message=(guard.enabled?invalidationErrors(guard).join(' ')||'Draft guard enabled. Swing levels are frozen when you Start; this does not move the order SL.':'Draft guard is off.')+applied;
    if(el('invalidation-status').textContent!==message)el('invalidation-status').textContent=message;
  }
  for(const name of ['enabled','source','direction','level','timeframe','sensitivity','buffer','visible']){
    const input=el('invalidation-'+name);input.addEventListener(input.type==='number'?'input':'change',()=>{renderInvalidationControls();invalidate();saveConditions();loadStructureDrafts();});
  }
  renderInvalidationControls();

  const builderMoves=[],builderPanels={};let builderStep='conditions',builderFocus=null;
  const quickEditor=el('quick-editor');quickEditor.open=true;
  quickEditor.addEventListener('toggle',()=>{if(quickEditor.open&&!el('setup-builder').open&&builderMoves.length)restoreQuickEditor();try{localStorage.setItem('tradetrace.quickEditorOpen',String(quickEditor.open));}catch(_){}sizePanels();});
  function builderMove(node,parent){if(!node)return;const marker=document.createComment('setup-builder-return');node.before(marker);builderMoves.push({node,marker});parent.append(node);}
  function selectSidebarTab(name,focus=false){
    if(sidebarTab==='order')normalOrderSizing=el('condition-sizing').value;
    sidebarTab=name;
    for(const tab of ['order','setups']){const selected=tab===name,button=el('sidebar-tab-'+tab);button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;el('sidebar-'+tab).hidden=!selected;if(selected&&focus)button.focus();}
    if(name==='order'){quickEditor.open=true;if(builderMoves.length&&!el('setup-builder').open)restoreQuickEditor();selectSetupTab('order');if(normalOrderSizing!==null)el('condition-sizing').value=restoreSizing(normalOrderSizing);}
    el('setup-sidebar').scrollTop=0;
    renderAutoPlanControls();updateOrderHint();invalidate();syncDraftLines();sizePanels();
  }
  for(const name of ['order','setups']){
    const button=el('sidebar-tab-'+name);button.onclick=()=>selectSidebarTab(name);
    button.onkeydown=event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();selectSidebarTab(event.key==='Home'?'order':event.key==='End'?'setups':name==='order'?'setups':'order',true);}};
  }
  function openSetupBuilder(step='conditions'){
    if(sidebarTab!=='setups')selectSidebarTab('setups');
    const dialog=el('setup-builder');if(dialog.open){setBuilderStep(step);return;}
    builderFocus=document.activeElement;refreshExposure();
    if(builderMoves.length){
      el('conditions-panel').hidden=el('setup-order-panel').hidden=false;el('builder-templates').open=conditionRows().length===0;el('builder-manual-review').open=!el('submit').hidden||!!editingOrder||!!editingPosition;
      dialog.classList.remove('builder-advanced');el('builder-mode').textContent='Show advanced';el('builder-mode').setAttribute('aria-pressed','false');
      setBuilderStep(step,true);dialog.showModal();return;
    }
    const form=el('ticket');el('builder-form-host').append(form);
    for(const name of ['conditions','entry','review']){const panel=document.createElement('section');panel.id='terminal-builder-panel-'+name;panel.setAttribute('aria-labelledby','terminal-builder-step-'+name);panel.setAttribute('role','region');builderPanels[name]=panel;form.append(panel);}
    builderMove(el('conditions-panel'),builderPanels.conditions);builderMove(el('setup-order-panel'),builderPanels.entry);
    const templates=document.createElement('details');templates.id='terminal-builder-templates';templates.className='builder-temporary';templates.innerHTML='<summary>Choose a starter or saved template</summary>';templates.open=conditionRows().length===0;el('conditions-panel').prepend(templates);builderMove(el('condition-starters'),templates);builderMove(el('condition-templates'),templates);el('conditions-panel').querySelector(':scope>p.terminal-muted')?.classList.add('builder-advanced');
    builderMove(form.querySelector('.terminal-setup-risk'),builderPanels.entry);
    builderMove(el('ea-controls'),builderPanels.entry);builderPanels.entry.prepend(el('ea-controls'));builderMove(el('condition-action').parentElement,builderPanels.entry);
    builderMove(el('auto-plan-enabled').parentElement,builderPanels.entry);builderMove(el('auto-plan'),builderPanels.entry);
    const planFields=document.createElement('div');planFields.className='terminal-builder-plan-fields builder-temporary';el('auto-plan').insertBefore(planFields,el('auto-plan').querySelector('label'));for(const label of [...el('auto-plan').querySelectorAll(':scope>label')])builderMove(label,planFields);
    for(const name of ['invalidation-enabled','quality-enabled']){const label=el(name).parentElement;label.classList.add('builder-advanced');builderMove(label,builderPanels.entry);}
    for(const name of ['invalidation-settings','quality-settings']){el(name).classList.add('builder-advanced');builderMove(el(name),builderPanels.entry);}
    const timing=el('condition-timeout').closest('details');timing.classList.add('builder-advanced');builderMove(timing,builderPanels.entry);
    el('monitor-group-settings').classList.add('builder-advanced');
    for(const name of ['condition-preview','setup-readiness'])builderMove(el(name),builderPanels.review);
    el('condition-preview').open=el('setup-readiness').open=true;
    for(const name of ['condition-comparison','condition-event-log','setup-last-result']){el(name).classList.add('builder-advanced');builderMove(el(name),builderPanels.review);}
    builderMove(form.querySelector('.terminal-setup-account'),builderPanels.review);
    const manual=document.createElement('details');manual.id='terminal-builder-manual-review';manual.className='terminal-builder-manual-review';manual.innerHTML='<summary>Manual ticket review / prepared order</summary>';builderPanels.review.append(manual);
    for(const name of ['preview','order-summary','submit'])builderMove(el(name),manual);
    manual.open=!el('submit').hidden||!!editingOrder||!!editingPosition;
    builderMove(form.querySelector('.terminal-setup-run-actions'),builderPanels.review);
    for(const label of el('setup-order-panel').children)if(!label.classList.contains('terminal-side-cards')&&label.tagName!=='SELECT'&&label.id!=='terminal-ticket-editing'&&label.id!=='terminal-ticket-edit-cancel')label.classList.add('builder-manual-fields');
    el('conditions-panel').hidden=el('setup-order-panel').hidden=false;
    dialog.classList.remove('builder-advanced');el('builder-mode').textContent='Show advanced';el('builder-mode').setAttribute('aria-pressed','false');
    setBuilderStep(step,true);dialog.showModal();
  }
  function restoreQuickEditor(){
    if(!builderMoves.length)return;
    const tab=el('setup-tab-order').getAttribute('aria-selected')==='true'?'order':'conditions';
    for(const {node,marker} of builderMoves.reverse()){marker.replaceWith(node);}builderMoves.length=0;
    el('ticket').querySelectorAll('.builder-temporary').forEach(node=>node.remove());
    for(const panel of Object.values(builderPanels))panel.remove();el('quick-editor-host').append(el('ticket'));
    selectSetupTab(tab);
  }
  function closeSetupBuilder(chart=false){
    const dialog=el('setup-builder');if(!dialog.open)return;
    dialog.close();selectSetupTab(builderStep==='conditions'?'conditions':'order');
    // Keep the prepared layout when the classic editor is collapsed. Reopening
    // then only switches the visible step instead of moving dozens of controls.
    if(quickEditor.open)restoreQuickEditor();renderBuilderSummary();
    if(chart){if(el('monitor-workspace').classList.contains('is-expanded')){hideMonitorWorkspace();}el('chart').scrollIntoView({block:'center'});el('chart').focus({preventScroll:true});}else if(builderFocus?.isConnected)builderFocus.focus({preventScroll:true});
  }
  function setBuilderStep(step,preparing=false){
    if(!el('setup-builder').open&&!preparing)return;builderStep=step;
    for(const name of ['conditions','entry','review']){builderPanels[name].hidden=name!==step;const button=el('builder-step-'+name);if(name===step)button.setAttribute('aria-current','step');else button.removeAttribute('aria-current');}
    el('builder-form-host').scrollTop=0;el('builder-back').disabled=step==='conditions';el('builder-next').hidden=step==='review';
    el('builder-next').textContent=step==='conditions'?'Next: Entry & risk →':'Next: Review →';
    el('builder-step-hint').textContent=step==='conditions'?'Choose a template or build your conditions.':step==='entry'?'Choose side, execution mode and risk.':'Review all settings. Only Start arms this setup.';
    renderBuilderSummary(preparing);
  }
  function renderBuilderSummary(preparing=false){
    const recovery=el('condition-recovery'),interrupted=serverMonitor?.id!==serverDetachedId&&serverMonitor?.phase==='stopped'&&serverMonitor?.interruption?.enabled&&serverMonitor.scope===scope&&serverMonitor.symbol===el('symbol').value;
    const saved=serverMonitor?.id!==serverDetachedId&&serverMonitor?.phase==='saved'&&serverMonitor.scope===scope&&serverMonitor.symbol===el('symbol').value;
    let savedText='';if(saved){const previous=serverMonitor.invalidation,proposed=invalidationPreview();savedText='Saved after server restart. Automatic entry is disarmed. Review, then explicitly Start; all steps begin again.';if(serverMonitor.saved?.uncertain)savedText+=' Previous submission outcome may be uncertain—check MT5 positions and pending orders before re-arming.';if(previous?.enabled)savedText+=' Previous frozen cancellation: '+comparisonPrice(previous.level)+'.';if(proposed.enabled)savedText+=' Proposed draft cancellation: '+(proposed.error|| (proposed.level?comparisonPrice(proposed.level):'waiting for current broker swing history'))+'. Recalculated at Start.';}
    const recoveryText=saved?savedText:interrupted?recoveryDescription(serverMonitor):'';if(recovery.textContent!==recoveryText)recovery.textContent=recoveryText;recovery.hidden=!interrupted&&!saved;
    const sidebar=el('builder-draft-summary');if(!sidebar)return;
    const rows=conditionRows(),plan=readAutoPlan(),side=el('side').value,name=readMonitorSettings().name||'Unnamed draft';
    const setText=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
    setText(el('draft-story'),shortDraftStory());setText(el('draft-template'),draftTemplateSource?`Based on ${draftTemplateSource.name} · v${draftTemplateSource.version}. Draft edits may differ.`:'Custom draft · no template source.');
    setText(sidebar,`${name} · ${rows.length} condition${rows.length===1?'':'s'} · ${side} · ${plan.enabled?plan.risk+'% risk':'ticket lots'}`);
    const dialog=el('setup-builder');if(!dialog.open&&!preparing)return;
    renderExposure();
    dialog.classList.toggle('builder-use-auto',plan.enabled);if(plan.enabled&&!dialog.classList.contains('builder-advanced')&&!el('auto-plan').open)el('auto-plan').open=true;
    setText(el('builder-context'),`${el('symbol').value||'Select a market'} · ${market?(market.demo?'Demo':'LIVE')+' account '+market.account:'Connect MT5'} · ${name}`);
    setText(el('builder-story'),shortDraftStory());
    const facts=[['Execution owner',el('executor').value==='EA'?'MT5 companion EA':'TradeTrace server (Python)'],['Execution',{ALERT:'Alerts only',REVIEW:'Prepare order for review',AUTO:'One automatic entry attempt'}[el('condition-action').value]],['Entry',plan.enabled?(plan.entry==='RETEST'?'Limit retest · expires in '+plan.expiry+' minutes':plan.entry==='CONFIRM'?'Retest + rejection close → market':'Market after confirmation'):side+' '+(el('order-kind').value==='MARKET'?'market':'pending at '+el('order-price').value)],['Risk & target',plan.enabled?`${plan.risk}% equity · ${plan.rr}R target · ${plan.timeframe} swing stop (${plan.sensitivity} candles, ${plan.buffer} ticks)${plan.stop_basis==='SIGNAL'?' · beyond signal candle':''}${plan.hold_breakout&&plan.entry!=='RETEST'?' · breakout must hold':''}`:`${el('volume').value||'—'} lots · SL ${el('sl').value||'not set'} · TP ${el('tp').value||'not set'}`],['Cancellation',invalidationDescription(readInvalidation())],['Entry quality',qualityDescription(readEntryQuality())],['Linked setups',readMonitorSettings().group?readMonitorSettings().group+' · '+(readMonitorSettings().group_policy==='FIRST_ENTRY'?'first entry stops others':'all may enter'):'Independent'],['Timing',`Timeout ${el('condition-timeout').value||0} min · quote-gap reset ${el('condition-gap').value||0} sec`]];
    const factsNode=el('builder-facts'),factsKey=JSON.stringify(facts);if(factsNode.dataset.key!==factsKey){factsNode.dataset.key=factsKey;factsNode.replaceChildren(...facts.flatMap(([label,value])=>[text('dt',label),text('dd',value)]));}
  }
  let accountExposure=null,exposureBusy=false;
  function renderExposure(){
    const node=el('builder-exposure');if(!accountExposure)return;
    if(accountExposure.error){el('exposure-summary').textContent='Combined risk unavailable · expand for details';node.textContent='Exposure unavailable: '+accountExposure.error;return;}
    const e=accountExposure,plan=readAutoPlan(),action=el('condition-action').value;
    if(e.account!==market?.account||e.server!==market?.server){el('exposure-summary').textContent='Combined risk · refresh for current account';node.textContent='Refresh exposure for the current account.';return;}
    const planned=action==='ALERT'?0:plan.enabled?e.equity*plan.risk/100:equitySizingPercent()>0?e.equity*equitySizingPercent()/100:ticketEstimate?.key===ticketEstimateKey&&Number.isFinite(ticketEstimate?.sl)?Math.max(0,-ticketEstimate.sl):null;
    const total=Number.isFinite(planned)?e.risk+planned:null;
    const positionRisk=e.items.filter(item=>item.kind==='position').reduce((sum,item)=>sum+item.risk,0),pendingRisk=e.items.filter(item=>item.kind==='pending').reduce((sum,item)=>sum+item.risk,0);
    let waitingPercent=0,waitingUnknown=0;
    for(const run of serverMonitors){if(run.id===selectedMonitorId||run.scope!==scope||!['running','paused','resuming','review','finishing'].includes(run.phase)||run.action==='ALERT'||run.result)continue;const settings=run.settings;if(settings.autoPlan?.enabled)waitingPercent+=settings.autoPlan.risk;else if(equitySizingPercent(settings.sizing)>0)waitingPercent+=equitySizingPercent(settings.sizing);else waitingUnknown++;}
    const waitingText=waitingPercent||waitingUnknown?` Other armed setups: ${waitingPercent.toFixed(2)}% planned equity risk${waitingUnknown?' + '+waitingUnknown+' unestimated fixed-lot setups':''}. ${total!==null?'If they also enter: '+(total+e.equity*waitingPercent/100).toFixed(2)+' '+e.currency+' known risk. ':''}Linked alternatives are counted conservatively. `:'';
    el('exposure-summary').textContent=`Combined risk: ${e.risk_percent?.toFixed(2)??'—'}% existing${total!==null&&e.equity>0?' → '+(total/e.equity*100).toFixed(2)+'% with draft':''}${waitingPercent?' · '+waitingPercent.toFixed(2)+'% other armed':''}${e.unknown.length||waitingUnknown?' · incomplete estimate':''} · details`;

    node.textContent=`Positions ${positionRisk.toFixed(2)} + pending ${pendingRisk.toFixed(2)} = ${e.risk.toFixed(2)} ${e.currency} (${e.risk_percent?.toFixed(2)??'—'}% equity). ${total!==null?'With this draft: '+total.toFixed(2)+' '+e.currency+' ('+(e.equity>0?(total/e.equity*100).toFixed(2):'—')+'%).':'Draft risk not yet available.'} ${e.unknown.length?e.unknown.length+' items have missing SL or unavailable risk; total is incomplete. ':''}${waitingText}Gross estimate, not a loss guarantee.${Date.now()/1000-e.checked_at>30?' Exposure is stale; refresh before Start.':''} Checked ${new Date(e.checked_at*1000).toLocaleTimeString()}.`;
  }
  async function refreshExposure(){if(exposureBusy)return;exposureBusy=true;el('builder-exposure').textContent='Checking account positions and pending orders…';try{accountExposure=await call('terminal/exposure');}catch(error){accountExposure={error:error.message};}finally{exposureBusy=false;renderExposure();}}
  el('exposure-refresh').onclick=refreshExposure;
  el('builder-use-chart').onclick=()=>{
    const frame=el('timeframe').value,symbol=el('symbol').value;
    if(!C.frames.includes(frame)){el('builder-readiness').textContent=`Choose a supported chart timeframe first: ${C.frames.join(', ')}.`;return;}
    if(conditionBusy||submitting||reviewing||closing)return;
    for(const row of el('condition-list').querySelectorAll('.terminal-condition-row')){const input=row.querySelector('[data-field=timeframe]');if(input){input.value=frame;input.dispatchEvent(new Event('change',{bubbles:true}));}}
    for(const id of ['condition-starter-frame','auto-plan-timeframe','invalidation-timeframe']){const input=el(id);if(input){input.value=frame;input.dispatchEvent(new Event('change',{bubbles:true}));}}
    saveConditions();renderBuilderSummary();renderSetupReadiness();
    el('builder-use-chart').textContent=`Applied ${symbol} · ${frame}`;
  };
  el('builder-open').onclick=()=>openSetupBuilder('conditions');
  for(const name of ['conditions','entry','review'])el('builder-step-'+name).onclick=()=>setBuilderStep(name);
  el('builder-close').onclick=()=>closeSetupBuilder();el('builder-chart').onclick=()=>closeSetupBuilder(true);
  el('builder-back').onclick=()=>setBuilderStep(builderStep==='review'?'entry':'conditions');el('builder-next').onclick=()=>setBuilderStep(builderStep==='conditions'?'entry':'review');
  const advanced=()=>{const enabled=el('setup-builder').classList.toggle('builder-advanced');el('builder-mode').textContent=enabled?'Simple view':'Show advanced';el('builder-mode').setAttribute('aria-pressed',String(enabled));renderBuilderSummary();};
  el('builder-mode').onclick=advanced;el('builder-advanced-shortcut').onclick=()=>{if(!el('setup-builder').classList.contains('builder-advanced'))advanced();setBuilderStep('entry');};
  el('setup-builder').addEventListener('cancel',event=>{event.preventDefault();closeSetupBuilder();});
  el('ticket').addEventListener('keydown',event=>{if(el('setup-builder').open&&event.key==='Enter'&&event.target.tagName==='INPUT')event.preventDefault();});
  new MutationObserver(()=>{if(el('pane').hidden&&el('setup-builder').open)closeSetupBuilder();}).observe(el('pane'),{attributes:true,attributeFilter:['hidden']});
  renderBuilderSummary();

  selectSetupTab('order');

  function liveHistoryEntry(){
    const key=JSON.stringify([scope,el('symbol').value,el('timeframe').value]);
    if(!liveHistoryCache.has(key))liveHistoryCache.set(key,{bars:[],end:null,retryAt:0,searchBefore:null,emptyPages:0});
    return liveHistoryCache.get(key);
  }
  function resetLiveEarlier(){clearTimeout(liveEarlierTimer);liveEarlierRequest++;liveEarlierBusy=false;}
  function queueLiveEarlier(){
    clearTimeout(liveEarlierTimer);
    if(!replayMode&&running&&!document.hidden&&!el('pane').hidden)liveEarlierTimer=setTimeout(loadLiveEarlier,180);
  }
  async function loadLiveEarlier(){
    const range=chart?.timeScale().getVisibleLogicalRange();
    if(replayMode||!running||!market||liveEarlierBusy||!bars.length||!range||range.from>=30||drawingDrag||orderDrag||conditionDrag)return;
    const history=liveHistoryEntry(),edge=bars[0].time,before=history.searchBefore||edge;
    if(history.end===edge||Date.now()<history.retryAt)return;
    const version=revision,request=++liveEarlierRequest,symbol=el('symbol').value,timeframe=el('timeframe').value,account=scope;
    const current=()=>!replayMode&&version===revision&&request===liveEarlierRequest&&scope===account&&symbol===el('symbol').value&&timeframe===el('timeframe').value;
    liveEarlierBusy=true;
    try{
      status('Loading earlier broker candles…');
      const result=await call('terminal/earlier',{symbol,timeframe,before});if(!current())return;
      if(JSON.stringify([result.server,result.account])!==scope)throw Error('Account changed. Reconnect MT5.');
      const older=(result.candles||[]).filter(bar=>Number.isFinite(bar.time)&&bar.time<before);
      if(!older.length){
        if(result.exhausted===false&&Number.isInteger(result.next_before)&&result.next_before>0&&result.next_before<before){
          history.searchBefore=result.next_before;history.emptyPages++;
          if(history.emptyPages>=12){history.emptyPages=0;history.retryAt=Date.now()+5000;status('No ticks nearby. Pan again to continue searching older tick history.');}
          else status('No ticks in this window · searching earlier history…');
        }else{history.end=edge;status('No earlier broker history available in MT5.');}
        return;
      }
      history.searchBefore=null;history.emptyPages=0;
      const visible=chart.timeScale().getVisibleLogicalRange(),price=main.priceScale().getVisibleRange(),anchor=bars[0].time;
      history.bars=mergeReplayBars(older,history.bars,bars);bars=history.bars;
      chart.clearCrosshairPosition();for(const series of Object.values(overlays))series.setData([]);
      renderMarket();
      const shift=bars.findIndex(bar=>bar.time===anchor);
      if(visible&&shift>=0)chart.timeScale().setVisibleLogicalRange({from:visible.from+shift,to:visible.to+shift});
      if(price)main.priceScale().setVisibleRange(price);
      status('Loaded '+older.length+' earlier live-chart candles.');
    }catch(error){if(current()){history.retryAt=Date.now()+5000;status('Earlier history unavailable: '+error.message+' Pan again to retry.');}}
    finally{if(request===liveEarlierRequest){liveEarlierBusy=false;queueLiveEarlier();}}
  }

  // Replay owns its history, drawings and request generation; live polling stays separate.
  const replayLocalTime=seconds=>{const d=new Date(seconds*1000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
  const replayStamp=seconds=>new Date(seconds*1000).toISOString().replace('T',' ').slice(0,19)+' UTC';
  function replayBarEnd(bar,frame){
    const [,unit,count]=intervalParts(frame),date=new Date(bar.time*1000);
    if(unit==='MN'){date.setUTCMonth(date.getUTCMonth()+Number(count));return date.getTime()/1000;}
    return bar.time+Number(count)*intervalUnits[unit][3];
  }
  function pauseReplay(){clearInterval(replayTimer);replayTimer=null;el('replay-play').textContent='Play';}
  function resetReplayEarlier(){
    clearTimeout(replayEarlierTimer);replayEarlierRequest++;replayEarlierBusy=false;replayEarlierEnd='';replayEarlierRetryAt=0;
  }
  function mergeReplayBars(...lists){return [...new Map(lists.flat().map(bar=>[bar.time,bar])).values()].sort((a,b)=>a.time-b.time);}
  function queueReplayEarlier(){
    clearTimeout(replayEarlierTimer);
    if(replayMode&&!replayBusy&&!document.hidden&&!el('pane').hidden)replayEarlierTimer=setTimeout(loadReplayEarlier,180);
  }
  async function loadReplayEarlier(force=false){
    const range=chart?.timeScale().getVisibleLogicalRange();
    if(!replayMode||replayBusy||replayEarlierBusy||!bars.length||!range||(!force&&range.from>=30)||Date.now()<replayEarlierRetryAt||drawingDrag||orderDrag)return;
    const symbol=el('symbol').value,timeframe=el('timeframe').value,before=bars[0].time,generation=replayRequest;
    const cursor=JSON.stringify([generation,symbol,timeframe,before]);if(cursor===replayEarlierEnd)return;
    const request=++replayEarlierRequest;replayEarlierBusy=true;renderReplayControls();
    const current=()=>replayMode&&generation===replayRequest&&request===replayEarlierRequest&&symbol===el('symbol').value&&timeframe===el('timeframe').value;
    try{
      const cached=replayBrowseBars.filter(bar=>bar.time<before).slice(-150);
      if(!cached.length)status('Loading earlier broker candles…');
      const result=cached.length?{candles:cached}:await call('practice/earlier',{symbol,timeframe,before});
      if(!current())return;
      const older=(result.candles||[]).filter(bar=>Number.isFinite(bar.time)&&bar.time<before);
      if(!older.length){replayEarlierEnd=cursor;status('No earlier broker history available in MT5.');return;}
      // Capture the view when the reply arrives, so panning during the request is preserved.
      const visible=chart.timeScale().getVisibleLogicalRange(),price=main.priceScale().getVisibleRange(),anchor=bars[0].time;
      replayBrowseBars=mergeReplayBars(older,replayBrowseBars);
      if(replaySession){
        const context=replaySession.data.context;
        replaySession.data.context=mergeReplayBars(older.filter(bar=>bar.time<context[0].time),context);
        const added=replaySession.data.context.length-context.length;
        if(replayPickerView&&added){
          if(replayPickerView.range)replayPickerView.range={from:replayPickerView.range.from+added,to:replayPickerView.range.to+added};
          replayPickerView.count+=added;
        }
      }
      chart.clearCrosshairPosition();for(const series of Object.values(overlays))series.setData([]);
      if(replayPicking){bars=mergeReplayBars(older,bars);renderMarket();}else renderReplayChart();
      const shift=bars.findIndex(bar=>bar.time===anchor);
      if(visible&&shift>=0)chart.timeScale().setVisibleLogicalRange({from:visible.from+shift,to:visible.to+shift});
      if(price)main.priceScale().setVisibleRange(price);
      status('Loaded '+older.length+' earlier candles · replay position unchanged.');
    }catch(error){if(current()){replayEarlierRetryAt=Date.now()+5000;status('Earlier history unavailable: '+error.message+' Pan again to retry.');}}
    finally{if(request===replayEarlierRequest){replayEarlierBusy=false;renderReplayControls();queueReplayEarlier();}}
  }
  function discardReplay(preserveDrawings=false){
    if(!preserveDrawings){
      for(const key of Object.keys(state.drawings))if(key.includes('"replay"'))delete state.drawings[key];
      for(const key of Object.keys(state.views))if(key.includes('"replay"'))delete state.views[key];
      for(const key of drawingHistory.keys())if(key.includes('"replay"'))drawingHistory.delete(key);
      replayEpoch++;
    }
    replaySession=null;selectDrawing(-1);
  }
  function confirmReplayReset(){
    pauseReplay();
    return !replaySession||!(replaySession.trades.length||replaySession.position||replaySession.pending)||
      confirm('Start a new replay and discard this session’s practice trades?');
  }
  function restoreReplaySelection(){
    if(!replaySelection)return;
    el('symbol').value=replaySelection.symbol;el('timeframe').value=replaySelection.timeframe;
    el('replay-start').value=replaySelection.input;renderIntervals();
  }
  function endReplayPicker(){
    replayPicking=false;replayPickerPointer=null;replayPickerView=null;
    el('pane').classList.remove('is-selecting-replay');
    el('replay-picker').hidden=true;el('replay-picker').removeAttribute('data-time');
    el('replay-origin').hidden=true;el('replay-origin').removeAttribute('data-time');
  }
  function updateReplayOrigin(){
    const marker=el('replay-origin'),time=replaySession?.data.candles[0]?.time;
    if(!replayPicking||time==null||!chart){marker.hidden=true;return;}
    const index=bars.findIndex(bar=>bar.time===time),size=chart.paneSize(0);
    const x=index<0?null:chart.timeScale().logicalToCoordinate(index);
    if(x===null){marker.hidden=true;return;}
    const left=Math.max(1,Math.min(size.width-1,x)),label=el('replay-origin-label');
    marker.hidden=false;marker.dataset.time=String(time);marker.dataset.offscreen=String(x<0||x>size.width);
    marker.style.left=left+'px';marker.style.height=size.height+'px';
    label.textContent=(x<0?'← Current start':x>size.width?'Current start →':'Current start')+' · '+replayStamp(time);
    label.style.left=Math.max(8-left,Math.min(8,size.width-left-label.getBoundingClientRect().width-8))+'px';
  }
  function beginReplayPicker(){
    replayNavigation++;
    if(!replayMode||replayBusy||!market||!bars.length)return;
    pauseReplay();setTool('cursor');replayPickerNotice=el('replay-notice').textContent;
    replayPickerView=replaySession?{range:chart.timeScale().getVisibleLogicalRange(),price:main.priceScale().getVisibleRange(),anchor:bars.at(-1).time,count:bars.length}:null;
    replayPicking=true;replayPickerPointer=null;
    if(replaySession){
      // Keep the live/history candles available for choosing a new start, without
      // advancing or replacing the current practice session until confirmation.
      const all=new Map([...replayBrowseBars,...bars].map(bar=>[bar.time,bar]));
      bars=[...all.values()].filter(bar=>replayBarEnd(bar,el('timeframe').value)<=Date.now()/1000).sort((a,b)=>a.time-b.time);
      chart.clearCrosshairPosition();for(const series of Object.values(overlays))series.setData([]);
      renderMarket();
      const view=replayPickerView,index=bars.findIndex(bar=>bar.time===view.anchor);
      if(view.range&&index>=0){const shift=index-(view.count-1);chart.timeScale().setVisibleLogicalRange({from:view.range.from+shift,to:view.range.to+shift});}
      if(view.price)main.priceScale().setVisibleRange(view.price);
    }
    el('pane').classList.add('is-selecting-replay');
    el('feed').textContent='Replay · select start';
    el('feed').classList.remove('online');
    el('chart-title').textContent=el('symbol').value+' · '+intervalLabel(el('timeframe').value)+' · Select replay start';
    el('quote-time').textContent='Choose a candle · UTC';
    status('Select a candle to start replay. Drag to pan, or use the date picker to jump to another session.');
    el('bid').textContent='';el('ask').textContent='';
    el('replay-notice').textContent='Full loaded history is shown for selection. Click a candle to start there and hide later candles again. Drag to pan; Escape restores your previous replay.';
    el('tool-hint').textContent='Click a candle to start replay · drag to pan · Escape cancels';
    renderReplayControls();updateReplayOrigin();el('chart').focus({preventScroll:true});
  }
  function cancelReplayPicker(){
    const view=replayPickerView;
    endReplayPicker();
    if(!replaySession){leaveReplay();return;}
    el('feed').textContent='Replay · practice';el('replay-notice').textContent=replayPickerNotice;
    chart.clearCrosshairPosition();for(const series of Object.values(overlays))series.setData([]);
    setTool('cursor');renderReplayChart();
    if(view?.range)chart.timeScale().setVisibleLogicalRange(view.range);
    if(view?.price)main.priceScale().setVisibleRange(view.price);
    el('chart-title').textContent=el('symbol').value+' · '+intervalLabel(el('timeframe').value)+' · Replay';
  }
  function replayBarAtPointer(event){
    if(!replayPicking||!chart||!bars.length)return null;
    const p=pointerPoint(event),size=chart.paneSize(0);
    if(p.x<0||p.y<0||p.x>=size.width||p.y>=size.height)return null;
    const logical=chart.timeScale().coordinateToLogical(p.x);
    if(logical===null)return null;
    const index=Math.round(logical),bar=bars[index];
    if(!bar||replayBarEnd(bar,el('timeframe').value)>Date.now()/1000)return null;
    return {bar,index,size};
  }
  function previewReplayStart(event){
    const point=replayBarAtPointer(event),marker=el('replay-picker');
    marker.hidden=!point;if(!point){marker.removeAttribute('data-time');return;}
    const x=chart.timeScale().logicalToCoordinate(point.index);
    if(x===null){marker.hidden=true;return;}
    marker.style.left=x+'px';marker.style.height=point.size.height+'px';
    marker.dataset.time=String(point.bar.time);
    const label=el('replay-picker-label');label.textContent='Start here · '+replayStamp(point.bar.time);
    label.style.left=Math.max(8-x,Math.min(8,point.size.width-x-label.getBoundingClientRect().width-8))+'px';
  }
  function pickReplayStart(event){
    const down=replayPickerPointer;replayPickerPointer=null;
    if(event.button!==0||!down||down.dragged||down.id!==event.pointerId||Math.hypot(event.clientX-down.x,event.clientY-down.y)>6)return;
    const point=replayBarAtPointer(event);if(!point||!confirmReplayReset())return;
    const range=chart.timeScale().getVisibleLogicalRange();
    const viewport=range?{offset:point.index-range.from,span:range.to-range.from,price:main.priceScale().getVisibleRange()}:null;
    el('replay-start').value=replayLocalTime(point.bar.time);
    loadReplay(point.bar.time,viewport);
  }
  function changeReplaySelection(){
    if(!confirmReplayReset()){restoreReplaySelection();return;}
    const changedFrame=replaySelection&&el('timeframe').value!==replaySelection.timeframe&&el('symbol').value===replaySelection.symbol;
    if(changedFrame&&replayClock)el('replay-start').value=replayLocalTime(replayClock);
    loadReplay(changedFrame?replayClock:null,null,!!changedFrame);
  }
  function enterReplay(){
    if(replayMode)return;
    if(!running||!el('symbol').value){status('Connect MT5 and choose a symbol before starting replay.');return;}
    if(!market||!bars.length){status('Wait for chart candles to load before selecting a replay start.');return;}
    if(submitting||closing||reviewing||closeLoading){status('Finish the current broker review before switching to replay.');return;}
    const browseRange=visibleDrawingRange();
    replayLiveSelection={symbol:el('symbol').value,timeframe:el('timeframe').value};
    finishDrawingDrag(true);finishOrderDrag(true);closeChartReview();hideMonitorWorkspace();
    for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
    replayMode=true;renderEquity();revision++;ticketEstimateVersion++;planEstimateRevision++;
    clearTimeout(ticketEstimateTimer);clearTimeout(planEstimateTimer);ticketEstimate=null;planEstimate=null;
    el('pane').classList.add('is-replay');el('pane').classList.remove('mobile-ticket-open');
    // The replay sidebar needs the ticket column even when the live ticket was collapsed.
    el('pane').dataset.liveTicketCollapsed=String(el('pane').classList.contains('ticket-collapsed'));
    el('pane').classList.remove('ticket-collapsed');
    for(const name of ['replay-controls','replay-sidebar','replay-results'])el(name).hidden=false;
    el('practice').setAttribute('aria-pressed','true');
    el('replay-start').value=replayLocalTime(Date.now()/1000-86400);
    el('replay-zone').textContent=Intl.DateTimeFormat().resolvedOptions().timeZone;
    replaySelection=null;replayClock=null;
    market={...market,positions:[],orders:[],trading_allowed:false};
    bars=bars.filter(bar=>replayBarEnd(bar,el('timeframe').value)<=Date.now()/1000);
    replayBrowseBars=bars.slice();replayBrowseKey=JSON.stringify([el('symbol').value,el('timeframe').value]);
    selectDrawing(-1);renderWatchlist();renderMarket(browseRange);beginReplayPicker();
  }
  function leaveReplay(){
    if(!confirmReplayReset())return;
    resetReplayEarlier();
    endReplayPicker();
    pauseReplay();replayRequest++;replayBusy=false;discardReplay();replayMode=false;renderEquity();revision++;
    replayBrowseBars=[];replayBrowseKey='';
    el('pane').classList.remove('is-replay');el('pane').classList.toggle('ticket-collapsed',el('pane').dataset.liveTicketCollapsed==='true');
    for(const name of ['replay-controls','replay-sidebar','replay-results'])el(name).hidden=true;
    el('practice').setAttribute('aria-pressed','false');
    el('symbol').value=replayLiveSelection.symbol;el('timeframe').value=replayLiveSelection.timeframe;
    renderIntervals();replaySelection=null;clearMarket();setTool('cursor');persist();refresh();
  }
  async function loadReplay(clock=null,viewport=null,preserveDrawings=false){
    resetReplayEarlier();
    endReplayPicker();
    pauseReplay();const request=++replayRequest;revision++;
    const symbol=el('symbol').value,timeframe=el('timeframe').value,input=el('replay-start').value;
    const start=clock??Math.floor(new Date(input).getTime()/1000);
    replayClock=Number.isFinite(start)?start:null;
    const native=['M1','M2','M3','M4','M5','M6','M10','M12','M15','M20','M30','H1','H2','H3','H4','H6','H8','H12','D1','W1','MN1'];
    replaySelection={symbol,timeframe,input};discardReplay(preserveDrawings);clearMarket();setTool('cursor');replayBusy=true;
    el('feed').textContent='Replay · practice';el('feed').classList.remove('online');
    el('chart-title').textContent=symbol+' · '+intervalLabel(timeframe)+' · Replay';
    el('replay-notice').textContent='Loading historical candles…';el('replay-retry').hidden=true;renderReplayControls();
    try{
      if(!native.includes(timeframe))throw Error('Replay supports native MT5 intervals. Choose M1, M5, M15, H1 or another native interval.');
      if(!Number.isFinite(start)||start<=0||start>=Date.now()/1000)throw Error('Choose a valid start time in the past.');
      const data=await call('practice/history',{symbol,timeframe,start});
      if(!replayMode||request!==replayRequest)return;
      if(!data.context?.length||!data.candles?.length)throw Error('No historical candles available for this session.');
      const browseKey=JSON.stringify([symbol,timeframe]);
      if(replayBrowseKey!==browseKey)replayBrowseBars=[];
      replayBrowseKey=browseKey;
      replayBrowseBars=[...new Map([...replayBrowseBars,...data.context,...data.candles].map(bar=>[bar.time,bar])).values()].sort((a,b)=>a.time-b.time);
      replaySession=new PracticeSession(data);replayClock=replayStartClock=start;
      market={digits:data.digits,tick_size:10**-data.digits,volume_min:.01,volume_max:100,volume_step:.01,
        bid:replaySession.last.close,ask:replaySession.last.close,quote_time:replaySession.last.time,
        positions:[],orders:[],bars:[],trading_allowed:false};
      bars=data.context;replayBusy=false;
      el('replay-notice').textContent='Draw Long or Short on the chart. Drag SL / TP, then choose Practice entry.';
      el('feed').textContent='Replay · practice';renderReplayChart();
      if(viewport){
        // The selected candle is the next logical bar, still hidden. Keep its
        // screen position and bar spacing even though the history origin changed.
        const from=data.context.length-viewport.offset;
        chart.timeScale().setVisibleLogicalRange({from,to:from+viewport.span});
        if(viewport.price)main.priceScale().setVisibleRange(viewport.price);
      }
      status('Replay · simulated trades only · Indicators use revealed candles. Live server monitors continue independently.');
    }catch(error){if(replayMode&&request===replayRequest){el('replay-notice').textContent=error.message;el('chart-empty').replaceChildren(text('span','Replay unavailable'),text('small',error.message));el('replay-retry').hidden=false;}}
    finally{if(request===replayRequest){replayBusy=false;renderReplayControls();}}
  }
  function renderReplayChart(){
    if(!replaySession||!market)return;
    bars=replaySession.index<0?replaySession.data.context.slice(0,replaySession.data.context.length+replaySession.index):[...replaySession.data.context,...replaySession.data.candles.slice(0,replaySession.index)];
    market.bid=market.ask=replaySession.last.close;market.quote_time=replayClock;
    el('bid').textContent='REPLAY '+format(market.bid);el('ask').textContent='';
    el('quote-time').textContent='Replay clock · '+replayStamp(replayClock);
    el('ohlc').textContent='';el('indicator-values').textContent='';
    renderMarket();renderReplayControls();
  }
  function renderReplayControls(){
    if(!replayMode)return;
    const s=replaySession,ready=!!s&&!replayBusy&&!replayPicking&&!replayEarlierBusy,occupied=!!(s?.position||s?.pending),metrics=A.positionMetrics(currentDrawings()[selectedDrawing]);
    el('replay-select').textContent=replayPicking?'Cancel selection':'Select start';
    el('replay-select').disabled=replayBusy||!bars.length;
    el('replay-step').disabled=el('replay-play').disabled=!ready||!!s?.loadingNext||(s.finished&&s.data.exhausted!==false);
    const earlierEnd=JSON.stringify([replayRequest,el('symbol').value,el('timeframe').value,bars[0]?.time])===replayEarlierEnd;
    el('replay-previous').disabled=!ready||replayEarlierBusy||(!s.canPrevious&&earlierEnd);
    el('replay-bars').disabled=replayBusy||replayPicking;
    el('replay-restart').disabled=!ready;el('replay-long').disabled=el('replay-short').disabled=!ready;
    el('replay-enter').disabled=!ready||occupied||s.finished||!metrics;
    el('replay-enter').textContent=metrics?'Practice '+(metrics.side==='BUY'?'Long':'Short')+' entry →':'Select a Long / Short plan';
    el('replay-cancel').hidden=!s?.pending;el('replay-close').hidden=!s?.position;
    el('replay-cancel').disabled=el('replay-close').disabled=!ready;
    el('replay-position').textContent=replayPicking?'Click a candle to choose where replay starts.':!s?'Waiting for history.':s.position?`${s.position.side} · entry ${format(s.position.entry)}\nOpen result ${format((s.last.close-s.position.entry)*s.position.direction)} (price)`:
      s.pending?s.pending.side+' queued · fills at next candle open.':s.message||'Flat · draw a plan to practice.';
    el('replay-progress').textContent=s?s.index<0?`${-s.index} candles before start`:`${s.index} / ${s.data.candles.length} candles${s.loadingNext?' · Loading more…':s.finished&&s.data.exhausted!==false?' · End of available history':s.data.exhausted===false?' · More available':''}`:'';
    const tbody=el('replay-trades').tBodies[0];tbody.replaceChildren();
    for(const trade of s?.trades||[]){const row=document.createElement('tr');for(const value of [trade.side,format(trade.entry),format(trade.exit),format(trade.change),trade.r===null?'—':trade.r.toFixed(2),trade.reason])row.append(text('td',value));tbody.append(row);}
    const count=s?.trades.length||0;el('replay-empty').hidden=count>0;el('replay-trades').hidden=!count;
    el('replay-summary').textContent=count?`${count} closed · ${s.trades.filter(t=>t.change>0).length} wins`:'';
  }
  async function loadReplayNext(session,generation){
    session.loadingNext=true;renderReplayControls();
    try{
      for(let page=0;page<8;page++){
        const after=session.data.next??session.data.candles.at(-1).time;
        const data=await call('practice/next',{symbol:session.data.symbol,timeframe:session.data.timeframe,after});
        if(!replayMode||replayPicking||replaySession!==session||replayRequest!==generation)return false;
        const last=session.data.candles.at(-1).time;
        const candles=[...new Map((data.candles||[]).filter(bar=>bar.time>last).map(bar=>[bar.time,bar])).values()].sort((a,b)=>a.time-b.time);
        session.data.candles.push(...candles);session.data.exhausted=data.exhausted===true;
        session.data.next=data.next??session.data.candles.at(-1).time;
        if(candles.length||session.data.exhausted)return candles.length>0;
        if(session.data.next<=after)throw Error('History did not advance. Try Next again.');
      }
      status('No candles in this history range. Click Next to continue searching.');return false;
    }catch(error){if(replaySession===session&&replayRequest===generation){pauseReplay();status('More replay history unavailable: '+error.message);}return false;}
    finally{session.loadingNext=false;if(replaySession===session)renderReplayControls();}
  }
  async function stepReplay(count=1,backward=false){
    if(!replayMode||replayPicking||replayBusy||!replaySession||replaySession.loadingNext||(!backward&&replaySession.finished&&replaySession.data.exhausted!==false)||drawingDrag)return;
    if(replayEarlierBusy)return;
    const session=replaySession,generation=replayRequest,navigation=++replayNavigation;
    let anchor=bars[0]?.time,range=chart.timeScale().getVisibleLogicalRange(),price=main.priceScale().getVisibleRange();
    for(let i=0;i<count;i++){
      if(backward){
        if(!session.canPrevious){
          await loadReplayEarlier(true);
          if(replaySession!==session||generation!==replayRequest||navigation!==replayNavigation||!replayMode||replayPicking)return;
          anchor=bars[0]?.time;range=chart.timeScale().getVisibleLogicalRange();price=main.priceScale().getVisibleRange();
        }
        if(!session.canPrevious)break;
        session.previous();
      }
      else{
        if(session.finished&&session.data.exhausted===false){
          const loaded=await loadReplayNext(session,generation);
          if(replaySession!==session||generation!==replayRequest||navigation!==replayNavigation||!replayMode||replayPicking)return;
          anchor=bars[0]?.time;range=chart.timeScale().getVisibleLogicalRange();price=main.priceScale().getVisibleRange();
          if(!loaded)break;
        }
        if(session.finished)break;session.step();
      }
    }
    replayClock=replaySession.index?replayBarEnd(replaySession.last,replaySession.data.timeframe):replayStartClock;
    renderReplayChart();
    if(range){const shift=Number.isFinite(anchor)?drawingLogical(anchor):0;chart.timeScale().setVisibleLogicalRange({from:range.from+shift,to:range.to+shift});}
    if(price)main.priceScale().setVisibleRange(price);
    if(replaySession.finished&&replaySession.data.exhausted!==false)pauseReplay();
  }
  el('replay-select').onclick=()=>replayPicking?cancelReplayPicker():beginReplayPicker();
  el('chart').addEventListener('pointerleave',()=>{if(replayPicking)el('replay-picker').hidden=true;});
  el('chart').addEventListener('pointercancel',()=>{replayPickerPointer=null;});
  el('pane').addEventListener('keydown',event=>{if(replayPicking&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();cancelReplayPicker();}},true);
  el('replay-start').onchange=()=>{if(confirmReplayReset())loadReplay();else restoreReplaySelection();};
  el('replay-restart').onclick=()=>{if(confirmReplayReset())loadReplay();};
  el('replay-retry').onclick=()=>loadReplay();
  function replayStepSize(){const count=Number(el('replay-bars').value);return Number.isInteger(count)&&count>=1&&count<=100?count:1;}
  el('replay-bars').value=Number.isInteger(saved.replayBarsPerClick)&&saved.replayBarsPerClick>=1&&saved.replayBarsPerClick<=100?saved.replayBarsPerClick:1;
  el('replay-bars').onchange=()=>{saved.replayBarsPerClick=replayStepSize();el('replay-bars').value=saved.replayBarsPerClick;persist();};
  el('replay-previous').onclick=()=>{pauseReplay();stepReplay(replayStepSize(),true);};
  el('replay-step').onclick=()=>{pauseReplay();stepReplay(replayStepSize());};
  el('replay-play').onclick=()=>{if(replayTimer){pauseReplay();return;}replayTimer=setInterval(stepReplay,Number(el('replay-speed').value));el('replay-play').textContent='Pause';};
  el('replay-speed').onchange=()=>{if(replayTimer){pauseReplay();el('replay-play').click();}};
  for(const side of ['long','short'])el('replay-'+side).onclick=()=>{pauseReplay();setTool(side+'-position');};
  el('replay-enter').onclick=()=>{
    pauseReplay();const metrics=A.positionMetrics(currentDrawings()[selectedDrawing]);if(!replayMode||replayPicking||replayBusy||!metrics||!replaySession)return;
    try{replaySession.queue(metrics.side==='BUY'?'Long':'Short',metrics.stop,metrics.target);el('replay-notice').textContent='Entry queued. Use Next candle or Play to reveal the fill.';}
    catch(error){el('replay-notice').textContent=error.message;}
    renderReplayChart();
  };
  el('replay-cancel').onclick=()=>{pauseReplay();if(!replayPicking&&replaySession){replaySession.pending=null;replaySession.message='Practice entry cancelled.';renderReplayChart();}};
  el('replay-close').onclick=()=>{pauseReplay();if(!replayPicking&&replaySession){replaySession.exit();renderReplayChart();}};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseReplay();});
  new MutationObserver(()=>{if(el('pane').hidden)pauseReplay();}).observe(el('pane'),{attributes:true,attributeFilter:['hidden']});

  buildChart();setTool('cursor');
  new MutationObserver(()=>{if(!el('pane').hidden){if(!running)connectWorkspace(true);else refresh();}}).observe(el('pane'),{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){pollServerConditions();refresh();}});
  setInterval(()=>{if(!document.hidden)pollServerConditions();},2000);
  setInterval(()=>{if(!document.hidden&&!el('pane').hidden)renderConditionWaiting();updateMonitorEstimateAges();},1000);
  pollServerConditions();
  window.addEventListener('DOMContentLoaded',()=>connectWorkspace(true));
  setInterval(()=>{if(!running&&!connecting&&!autoReconnectBlocked&&!document.hidden&&!el('pane').hidden&&Date.now()>=nextAutoConnect)connectWorkspace(true);else refresh();},2000);

  let backtestSnapshot=null,backtestJob=null,backtestTimer=null,backtestChart=null,backtestEquityChart=null,backtestBusy=false,backtestPolling=false,backtestResult=null,backtestAttemptPage=0;
  const backtestActive=()=>['loading','running'].includes(backtestJob?.state);
  function captureBacktest(){
    if(backtestActive()||backtestBusy)return;
    if(!market)throw Error('Connect MT5 and load the setup symbol first.');
    el('backtest-result').hidden=true;el('backtest-result').dataset.job='';
    backtestSnapshot={symbol:el('symbol').value,expected_account:market.account,expected_server:market.server,rows:structuredClone(conditionRows()),settings:structuredClone(conditionComparisonSettings())};
    el('backtest-snapshot').textContent=`${readMonitorSettings().name||'Unnamed draft'} · ${backtestSnapshot.symbol} · ${market.server} / ${market.account} · ${market.currency||'account currency'}. `+shortDraftStory();
    el('backtest-title').textContent='Backtest setup';renderBacktestMode();
    el('backtest-equity').value=market.equity||10000;el('backtest-execution').value=el('condition-action').value==='ALERT'?'conditions':'trade';
  }
  function backtestControls(){const busy=backtestBusy||backtestActive();for(const name of ['run','capture','start','end','equity','commission','slippage','execution','mode','equity-mode'])el('backtest-'+name).disabled=busy;el('backtest-cancel').disabled=!backtestActive();}
  function showBacktest(){
    try{if(!backtestSnapshot||backtestSnapshot.kind==='strategy')captureBacktest();if(el('setup-builder').open)closeSetupBuilder(true);el('backtest').showModal();if(backtestActive())pollBacktest();}catch(error){status(error.message);}
  }
  function renderBacktestMode(){const strategy=backtestSnapshot?.kind==='strategy';el('backtest-mode').closest('label').hidden=strategy;el('backtest-capture').hidden=strategy;if(strategy)el('backtest-mode').value='repeat';const repeated=el('backtest-mode').value==='repeat';el('backtest-equity-mode-label').hidden=!repeated;el('backtest-execution').options[0].textContent=repeated?'Simulate trades':'Simulate one trade';el('backtest-mode-description').textContent=strategy?'Uses the full server strategy: higher-timeframe trend filter, new signals, symbol exposure, cooldown and the selected attempt limit. Stops signal generation at that limit; existing trades continue through the test. Historical quote gaps skip stale samples; missing required candles stop generation. Imported external EX5 files are tested in MT5 Strategy Tester.':repeated?'One setup at a time. After closure/expiry, re-arm on a later historical tick. Alerts, cancellations and skips wait at least 2 seconds. Swings reset; manual levels stay fixed. Percentage-based sizing uses fixed equity or the closed balance; manual lots stay unchanged. Missing required data stops the run. Up to 500 attempts.':'One setup from the chosen historical start; no re-arming.';}
  el('backtest-mode').onchange=renderBacktestMode;renderBacktestMode();
  el('backtest-open').onclick=showBacktest;
  window.openStrategyBacktest=snapshot=>{
    if(backtestActive()||backtestBusy)throw Error('A backtest is already running. Finish or cancel it before capturing another strategy.');
    backtestSnapshot=structuredClone(snapshot);backtestSnapshot.kind='strategy';el('backtest-title').textContent='Backtest BOS/MS strategy';
    el('backtest-snapshot').textContent=`${snapshot.symbol} · ${snapshot.expected_server} / ${snapshot.expected_account} · ${snapshot.strategy_config.timeframe} ${snapshot.strategy_config.signal} · ${snapshot.strategy_config.direction==='TREND'?snapshot.strategy_config.trend_timeframe+' trend filter':snapshot.strategy_config.direction} · ${snapshot.strategy_config.entry} · ${snapshot.strategy_config.risk}% risk · ${snapshot.strategy_config.rr}R · limit ${snapshot.strategy_config.max_trades} attempts.`;
    el('backtest-result').hidden=true;el('backtest-result').dataset.job='';el('backtest-status').textContent='Strategy inputs captured. Choose a historical period; this cannot start live trading.';
    el('backtest-execution').value='trade';renderBacktestMode();backtestControls();el('backtest').showModal();
  };

  const backtestBuilderButton=text('button','Backtest draft');backtestBuilderButton.type='button';backtestBuilderButton.onclick=showBacktest;
  el('builder-mode').before(backtestBuilderButton);
  el('backtest-capture').onclick=()=>{try{captureBacktest();el('backtest-status').textContent='Current draft captured. Review dates and simulation settings before Run.';}catch(error){el('backtest-status').textContent=error.message;}};
  const localDate=value=>{const date=new Date(value);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);};
  el('backtest-end').value=localDate(Date.now()-60000);el('backtest-start').value=localDate(Date.now()-25*3600000);
  el('backtest-close').onclick=()=>el('backtest').close();
  el('backtest-run').onclick=async()=>{
    if(backtestBusy||backtestActive())return;backtestBusy=true;backtestAttemptPage=0;el('backtest-attempt-filter').value='all';backtestControls();el('backtest-result').hidden=true;el('backtest-status').textContent='Starting isolated historical simulation…';
    try{
      if(!backtestSnapshot)throw Error('Use current draft first.');
      const body={...structuredClone(backtestSnapshot),start:new Date(el('backtest-start').value).getTime()/1000,end:new Date(el('backtest-end').value).getTime()/1000,equity:Number(el('backtest-equity').value),commission:Number(el('backtest-commission').value),slippage:Number(el('backtest-slippage').value),simulate_trade:el('backtest-execution').value==='trade',repeat:el('backtest-mode').value==='repeat',equity_mode:el('backtest-mode').value==='repeat'?el('backtest-equity-mode').value:'fixed'};
      if(![body.start,body.end,body.equity,body.commission,body.slippage].every(Number.isFinite))throw Error('Enter valid dates, equity and costs.');
      if(body.equity<=0||body.commission<0||body.slippage<0||body.end<=body.start||body.end-body.start>7*86400||body.end>Date.now()/1000)throw Error('Choose a past period up to 7 days, positive equity and nonnegative costs.');
      if(body.kind!=='strategy')C.validate(body.rows);const response=await call('backtest/start',body);backtestJob=response.job;renderBacktestJob();scheduleBacktest();
    }catch(error){el('backtest-status').textContent='Backtest not started: '+error.message;}
    finally{backtestBusy=false;backtestControls();}
  };
  function scheduleBacktest(){clearTimeout(backtestTimer);if(backtestActive())backtestTimer=setTimeout(pollBacktest,1000);}
  async function pollBacktest(){
    if(backtestPolling||!backtestJob)return;backtestPolling=true;
    try{const response=await call('backtest/status',{id:backtestJob.id});backtestJob=response.job;renderBacktestJob();}
    catch(error){el('backtest-status').textContent='Backtest status unavailable: '+error.message+'. Checking again; no test is restarted automatically.';if(error.message.includes('no longer available'))backtestJob={...backtestJob,state:'error'};}
    finally{backtestPolling=false;backtestControls();scheduleBacktest();}
  }
  el('backtest-cancel').onclick=async()=>{if(!backtestJob)return;try{backtestJob=(await call('backtest/cancel',{id:backtestJob.id})).job;el('backtest-status').textContent='Cancellation requested; waiting for the current history read to return.';scheduleBacktest();}catch(error){el('backtest-status').textContent='Cancel not confirmed: '+error.message;}};
  function renderBacktestJob(){
    const job=backtestJob;if(!job)return;el('backtest-status').textContent=job.error||`${job.stage} · ${job.progress}%`;
    if(job.state==='done'&&job.result&&el('backtest-result').dataset.job!==job.id){el('backtest-result').dataset.job=job.id;renderBacktestResult(job.result);}
    backtestControls();
  }
  function renderBacktestResult(result){
    backtestResult=result;el('backtest-result').hidden=false;renderBacktestAttempts();const trade=result.trade,summary=el('backtest-summary');summary.replaceChildren();
    const label=({repeated_complete:result.kind==='strategy'?'Strategy test finished':'Repeated test finished',repeated_stopped:'Repeated test stopped early',running:'Conditions not completed',paused:'Paused by historical quote gap',conditions_passed:'All conditions passed',open:'Position still open at end',pending:'Pending order unfilled at end',closed:'Simulated trade closed',expired:'Pending order expired',invalidated:'Setup cancelled',skipped:'Entry skipped',stopped:'Setup stopped',finished:'Finished without a simulated fill'})[result.state]||result.state;
    summary.append(text('h3',label),text('p',`${result.kind==='strategy'?'BOS/MS strategy · ':result.repeat?'Inspected attempt: ':''}${result.completed_steps}/${result.total_steps} ${result.kind==='strategy'?'signal steps':'conditions'} passed · ${result.processed_ticks} ticks processed / ${result.loaded_ticks} loaded · ${result.currency}`),text('p',`Requested ${new Date(result.requested_start*1000).toLocaleString()} → ${new Date(result.requested_end*1000).toLocaleString()}. First quote ${new Date(result.effective_start*1000).toLocaleString()}; last supplied quote ${new Date(result.last_tick*1000).toLocaleString()}.`),text('p',`Maximum simulated drawdown ${result.max_drawdown.toFixed(2)} ${result.currency} (${result.max_drawdown_percent.toFixed(2)}%).`));
    if(result.repeat){const stats=result.summary;summary.append(text('strong',`Closed-trade net ${stats.net.toFixed(2)} ${result.currency} · ${stats.trades} closed trades · ${stats.wins} wins / ${stats.losses} losses / ${stats.flat} flat`),text('p',`Win rate ${stats.win_rate===null?'—':stats.win_rate.toFixed(1)+'%'} · average R ${stats.average_r===null?'—':stats.average_r.toFixed(2)+'R'} (${stats.r_count} trades) · profit factor ${stats.profit_factor===null?(stats.no_losses?'No losses':'—'):stats.profit_factor.toFixed(2)}`),text('p',`${stats.attempts} attempts · ${stats.expired} expired · ${stats.skipped} skipped/cancelled · ${stats.open} open · ${stats.pending} pending · ${stats.conditions_passed} ${result.kind==='strategy'?'signal alerts':'condition completions'}. Closed balance ${result.closed_balance.toFixed(2)} ${result.currency}. Sizing: ${result.equity_mode==='compound'?'closed balance compounding':'fixed starting equity'}. Open positions/unfilled orders are excluded from trade statistics.`));if(result.stop_reason)summary.append(text('p','Run stopped early: '+result.stop_reason,'terminal-recovery-notice'));const selected=result.attempts.find(attempt=>attempt.number===(result.selected_attempt||result.attempts.at(-1)?.number));if(selected)summary.append(text('h4',`Inspecting attempt #${selected.number} · ${selected.state} · sizing equity ${selected.sizing_equity.toFixed(2)} ${result.currency}`));}
    if(trade){summary.append(text('p',`${trade.side} ${trade.kind} · ${trade.volume} lots · entry ${trade.entry??trade.requested_entry} · SL ${trade.sl} · TP ${trade.tp}`));if(Number.isFinite(trade.net))summary.append(text('strong',`${result.repeat?'Inspected trade net':'Net'} ${trade.net.toFixed(2)} ${result.currency}${Number.isFinite(trade.r_multiple)?' · '+trade.r_multiple.toFixed(2)+'R':''} · ${trade.reason}`));else if(Number.isFinite(trade.floating_net))summary.append(text('p',`Unrealized net ${trade.floating_net.toFixed(2)} ${result.currency} · not a completed trade.`));}
    if(!trade)summary.append(text('p',result.message));
    el('backtest-warnings').replaceChildren(...result.warnings.map(value=>text('li',value)));
    backtestChart?.remove();backtestEquityChart?.remove();
    const options={autoSize:true,layout:{background:{type:L.ColorType.Solid,color:'#0d1420'},textColor:'#b4c5d8'},grid:{vertLines:{color:'#1a293b'},horzLines:{color:'#1a293b'}},timeScale:{timeVisible:true}};
    backtestChart=L.createChart(el('backtest-chart'),options);const series=backtestChart.addSeries(L.CandlestickSeries,{upColor:'#43c9a0',downColor:'#ef7385',borderVisible:false,wickUpColor:'#43c9a0',wickDownColor:'#ef7385',priceFormat:{type:'price',precision:result.digits??5,minMove:result.tick_size||.00001}});
    series.setData(result.chart_bars.map(row=>({time:row[0]/1000,open:row[1],high:row[2],low:row[3],close:row[4]})));
    const markers=[],times=new Set(result.chart_bars.map(row=>row[0]/1000));
    const marker=(at,name,color)=>{const time=Math.floor(at/300)*300;if(times.has(time))markers.push({time,position:'aboveBar',shape:'circle',color,text:name});};
    for(const event of result.observations){if(event.type==='passed')marker(event.observed_at/1000,'Step '+(event.index+1),'#b5a3ff');}
    const chartTrades=result.repeat?result.attempts.filter(attempt=>attempt.trade).map(attempt=>attempt.trade):trade?[trade]:[];for(const item of chartTrades){if(item.filled)marker(item.filled,'Entry','#e4bd70');if(item.closed)marker(item.closed,'Exit','#70e4c2');}
    if(trade){for(const [key,color] of [['entry','#e4bd70'],['sl','#ef7385'],['tp','#43c9a0']])if(trade[key]>0)series.createPriceLine({price:trade[key],color,title:'Simulated '+key.toUpperCase(),lineStyle:L.LineStyle.Dashed,axisLabelVisible:true});}
    if(result.invalidation?.enabled)series.createPriceLine({price:result.invalidation.level,color:'#ff8795',title:'Setup cancellation',lineStyle:L.LineStyle.Dashed});
    const bounds=[trade?.entry,trade?.sl,trade?.tp,result.invalidation?.level].filter(value=>Number.isFinite(value)&&value>0);if(bounds.length)series.applyOptions({autoscaleInfoProvider:base=>{const info=base();return info?{...info,priceRange:{minValue:Math.min(info.priceRange.minValue,...bounds),maxValue:Math.max(info.priceRange.maxValue,...bounds)}}:info;}});
    if(L.createSeriesMarkers)L.createSeriesMarkers(series,markers.sort((a,b)=>a.time-b.time));backtestChart.timeScale().fitContent();
    backtestEquityChart=L.createChart(el('backtest-equity-chart'),options);const equity=backtestEquityChart.addSeries(L.LineSeries,{color:'#70e4c2',lineWidth:2});equity.setData([...new Map(result.equity_curve.map(row=>[Math.floor(row[0]/1000),{time:Math.floor(row[0]/1000),value:row[1]}])).values()]);backtestEquityChart.timeScale().fitContent();
    const events=el('backtest-events');events.replaceChildren(text('h3',result.repeat?'Inspected attempt timeline':'Condition timeline'));
    for(const event of result.events){const row=text('p'),button=text('button',new Date(event.at).toLocaleString()+' · '+event.type);button.type='button';button.onclick=()=>{const time=event.at/1000;backtestChart.timeScale().setVisibleRange({from:time-3600,to:time+3600});};row.append(button,document.createTextNode(' '+event.message));events.append(row);}
  }

  function renderBacktestAttempts(){
    const result=backtestResult,host=el('backtest-attempts');host.hidden=!result?.repeat;if(!result?.repeat)return;
    const filter=el('backtest-attempt-filter').value,attempts=result.attempts.filter(attempt=>filter==='all'||filter==='closed'&&attempt.state==='closed'||filter==='skipped'&&['skipped','invalidated','start_rejected','stopped'].includes(attempt.state)||filter==='unfinished'&&['open','pending','running','paused','review'].includes(attempt.state)||filter==='alerts'&&attempt.state==='conditions_passed');
    const pages=Math.max(1,Math.ceil(attempts.length/50));backtestAttemptPage=Math.min(backtestAttemptPage,pages-1);el('backtest-attempt-count').textContent=`${attempts.length} of ${result.attempts.length} attempts · Page ${backtestAttemptPage+1} of ${pages}`;el('backtest-attempt-prev').disabled=backtestAttemptPage===0;el('backtest-attempt-next').disabled=backtestAttemptPage>=pages-1;
    const table=document.createElement('table'),head=document.createElement('thead'),titles=document.createElement('tr');for(const title of ['Attempt / start','State','Lots','Net P/L','R','Reason','Inspect'])titles.append(text('th',title));head.append(titles);table.append(head);const body=document.createElement('tbody');
    for(const attempt of attempts.slice(backtestAttemptPage*50,backtestAttemptPage*50+50)){const row=document.createElement('tr'),trade=attempt.trade;row.dataset.attempt=attempt.number;for(const value of ['#'+attempt.number+' · '+new Date(attempt.started*1000).toLocaleString(),attempt.state,trade?.volume??'—',trade?.state==='closed'?trade.net.toFixed(2)+' '+result.currency:'—',trade?.state==='closed'&&Number.isFinite(trade.r_multiple)?trade.r_multiple.toFixed(2):'—',trade?.reason||trade?.message||attempt.message])row.append(text('td',String(value)));const actions=document.createElement('td'),button=text('button','Inspect #'+attempt.number);button.type='button';button.onclick=()=>{renderBacktestResult({...result,selected_attempt:attempt.number,trade:attempt.trade,events:attempt.events,observations:attempt.observations,invalidation:attempt.invalidation,completed_steps:attempt.completed_steps,message:attempt.message});backtestChart.timeScale().setVisibleRange({from:attempt.started-1800,to:Math.max(attempt.started+900,attempt.ended+900)});el('backtest-chart').scrollIntoView({block:'nearest'});};actions.append(button);row.append(actions);body.append(row);}
    table.append(body);el('backtest-attempt-table').replaceChildren(table);
  }
  el('backtest-attempt-filter').onchange=()=>{backtestAttemptPage=0;renderBacktestAttempts();};el('backtest-attempt-prev').onclick=()=>{backtestAttemptPage=Math.max(0,backtestAttemptPage-1);renderBacktestAttempts();};el('backtest-attempt-next').onclick=()=>{backtestAttemptPage++;renderBacktestAttempts();};el('backtest-chart-fit').onclick=()=>backtestChart?.timeScale().fitContent();
})();

// Native disclosure menus preserve keyboard navigation and existing control handlers.
(()=>{const menus=[document.getElementById('terminal-tools-menu'),document.getElementById('terminal-chart-options'),document.getElementById('terminal-analysis-menu')].filter(Boolean);
const close=(menu,focus=false)=>{menu.open=false;if(focus)menu.querySelector('summary').focus();};
document.addEventListener('click',event=>{for(const menu of menus){if(!menu.open)continue;if(!menu.contains(event.target))close(menu);else if(menu.id==='terminal-tools-menu'&&event.target.closest('button'))close(menu);}});
document.addEventListener('keydown',event=>{if(event.key!=='Escape')return;for(const menu of menus)if(menu.open){close(menu,true);event.preventDefault();}});
menus.forEach(menu=>menu.addEventListener('toggle',()=>{if(menu.open)menus.filter(other=>other!==menu).forEach(other=>close(other));}));
})();
