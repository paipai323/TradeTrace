const $ = id => document.getElementById(id);
let chartWindow=null;
let replayHistory=null, replayPlot=null, replayDrawings=[], symbolDrawings=[];
let drawingStart=null, drawingEnd=null, selectedReplayDrawing=-1;
let replayPriceRange=null, replayTool='cursor', replayAnchor=null, replayDrawingColor='#e4bd70';
let data=null, index=0, clock=0, playing=false, last=0, currency='', busy=false, connected=false, generation=0;
const fmt=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:6});
const outcome = net => net > 0 ? {label:'WIN', style:'gain'} : net < 0 ? {label:'LOSS', style:'loss'} : {label:'BREAK EVEN', style:'neutral'};
const money = (net, code=currency) => (net > 0 ? '+' : net < 0 ? '−' : '') + Math.abs(net).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) + (code ? ' ' + code : '');
const stamp=ms=>new Date(ms).toISOString().replace('T',' ').slice(0,23)+' UTC';
const status=s=>$('status').textContent=s;
const today=new Date(); $('end').value=today.toISOString().slice(0,10); $('start').value=new Date(today-30*864e5).toISOString().slice(0,10);
async function api(route,body){const r=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Replay-Token':document.querySelector('meta[name=replay-token]').content},body:JSON.stringify(body)});const d=await r.json();if(!r.ok){const error=Error(d.error);error.stage=d.stage;throw error;};return d;}
function pause(){playing=false;$('play').textContent='Play';}
async function task(fn){if(busy)return;busy=true;pause();for(const id of ['connect','load','demo','verify','reload-context','forget-key','journal-replay','journal-capture-exit','candle-timeframe','context-minutes','after-minutes'])$(id).disabled=true;try{await fn();}catch(e){status(e.message);if(e.stage)check(e.stage,'failed');}finally{busy=false;$('after-minutes').disabled=false;$('candle-timeframe').disabled=false;$('context-minutes').disabled=false;$('connect').disabled=false;$('demo').disabled=false;$('forget-key').disabled=!keySaved;$('load').disabled=!connected;$('reload-context').disabled=!data||data.trade.id==='SAMPLE'||!connected;$('verify').disabled=!data||data.trade.id==='SAMPLE'||!connected;if(typeof updateReplayActions==='function')updateReplayActions();}}
$('connect').onclick=()=>task(connectSession);
$('load').onclick=()=>task(loadHistory);
async function loadHistory(){check('history','checking');check('ticks','waiting');status('Reading closed positions…');data=null;generation++;render();$('trades').replaceChildren();const d=await api('history',{start:$('start').value,end:$('end').value});check('history','passed');$('count').textContent=`${d.trades.length} supported closed positions. ${d.skipped} other/open or complex positions excluded across queried history.`;for(const t of d.trades){const b=document.createElement('button');const result=outcome(t.net);b.className='trade result-'+result.style;const title=document.createElement('strong');title.textContent=`${t.symbol} · ${t.side}`;const sub=document.createElement('small');sub.textContent=`${stamp(t.end).slice(0,19)} UTC · ${t.volume} lots`;const pnl=document.createElement('span');pnl.className='trade-pnl '+result.style;pnl.textContent=result.label+' · '+money(t.net);const exitReason=document.createElement('small');exitReason.className='trade-exit';exitReason.textContent='Exit: '+t.reason;b.append(title,sub,pnl,exitReason);b.onclick=()=>task(async()=>{const g=++generation;check('ticks','checking');status('Loading historical ticks. Longer positions can take a moment…');const replay=await api('replay',{id:t.id,context_minutes:historyRequest(),candle_timeframe:$('candle-timeframe').value,after_minutes:Number($('after-minutes').value)});if(g!==generation)return;document.querySelectorAll('.trade').forEach(x=>x.classList.remove('active'));b.classList.add('active');setData(replay);check('ticks','passed');status(`Loaded ${replay.points.length.toLocaleString()} historical ticks.`);});$('trades').append(b);}status(d.trades.length?'Select a position to replay.':'No supported positions in these exit dates. Try a wider range.');if(typeof refreshJournal==='function')await refreshJournal();}

function tickReplayEnd(){return data.replay_end??data.trade.end;}
function replayEnd(){return replayHistory?.laterEnd??tickReplayEnd();}
function setData(d){pause();window.replayDataAccount=window.journalConnectedAccount;$('verify-records').replaceChildren();$('verify-note').textContent='Compare the executions below with the MT5 History tab.';data=d;initializeReplayChart();$('after-minutes').value=String(d.after_minutes??60);$('candle-timeframe').value=d.candle_timeframe||'M1';$('candle-description').textContent='Completed '+(d.candle_timeframe||'M1')+' candles'+(d.context_mode==='auto'?' · automatic history':'')+' · replay candles build tick by tick';index=0;clock=Math.max(d.trade.start,d.points[0][0]);$('timeline').max=replayEnd()-d.trade.start;$('timeline').value=clock-d.trade.start;render();if(typeof updateReplayActions==='function')updateReplayActions();}
function render(){for(const id of ['play','step','reset','timeline'])$(id).disabled=!data;$('verify').disabled=!data||data.trade.id==='SAMPLE'||!connected;$('reload-context').disabled=!data||data.trade.id==='SAMPLE'||!connected;$('empty').style.display=data?'none':'grid';if(!data){replayDrawingControls();$('title').textContent='Select a position to begin';$('result').textContent='—';$('result').className='result-badge neutral';$('net').className='';$('reason').textContent='—';$('replay-phase').textContent='';$('quote-time').textContent='';$('first-quote').hidden=true;$('sl-level').textContent='—';$('tp-level').textContent='—';for(const id of ['entry','price','movement','net'])$(id).textContent='—';draw();return;}const t=data.trade,p=data.points[index];$('source').textContent=data.source;$('title').textContent=`${t.symbol} / ${t.side}`;$('details').textContent=`Position #${t.id} · ${t.volume} lots · ${stamp(t.start)}`;$('entry').textContent=fmt(t.entry);$('sl-source').textContent='Stop loss · '+(t.sl_source||'recorded reference');$('tp-source').textContent='Take profit · '+(t.tp_source||'recorded reference');$('sl-level').textContent=t.sl?fmt(t.sl):(t.reason_code===4?'Triggered · price unavailable':'Not recorded');$('tp-level').textContent=t.tp?fmt(t.tp):(t.reason_code===5?'Triggered · price unavailable':'Not recorded');const price=p?p[t.side==='BUY'?1:2]:null;$('price').textContent=price===null?'No tick at this time':fmt(price);$('first-quote').hidden=price!==null;$('quote-time').textContent=p?(t.side==='BUY'?'Bid · ':'Ask · ')+stamp(p[0]):'First available quote: '+stamp(data.points[0][0]);const movement=price===null?null:(price-t.entry)*(t.side==='BUY'?1:-1);$('movement').textContent=price===null?'—':(movement>=0?'+':'')+fmt(movement);$('movement').className=movement===null?'neutral':movement>=0?'gain':'loss';$('replay-phase').textContent=clock>t.end?'After exit · position closed':clock===t.end?'Recorded exit':'During trade';const result=outcome(t.net);$('net').textContent=money(t.net,t.currency||currency);$('net').className=result.style;$('result').textContent=result.label;$('result').className='result-badge '+result.style;$('reason').textContent='Exit: '+t.reason;$('reason').title='Recorded MT5 exit reason';$('time').textContent=stamp(clock);$('timeline').value=clock-t.start;$('warning').textContent=data.warnings.join(' ');draw();}
function seek(ms){clock=Math.max(data.trade.start,Math.min(replayEnd(),ms));let lo=0,hi=data.points.length;while(lo<hi){const mid=(lo+hi)>>1;if(data.points[mid][0]<=clock)lo=mid+1;else hi=mid;}index=lo-1;render();}
$('timeline').oninput=()=>{pause();seek(data.trade.start+Number($('timeline').value));};$('reset').onclick=()=>{pause();seek(Math.max(data.trade.start,data.points[0][0]));};$('first-quote').onclick=()=>{pause();seek(data.points[0][0]);};$('step').onclick=()=>{pause();if(index+1<data.points.length)seek(data.points[index+1][0]);else{const next=replayHistory?.later.find(bar=>bar[0]+data.candle_ms>clock);seek(next?next[0]+data.candle_ms:replayEnd());}};$('play').onclick=()=>{if(playing){pause();return;}if(clock>=replayEnd())seek(Math.max(data.trade.start,data.points[0][0]));playing=true;last=performance.now();$('play').textContent='Pause';};
function frame(now){if(playing&&data){seek(clock+(now-last)*Number($('speed').value));if(clock>=replayEnd())pause();}last=now;requestAnimationFrame(frame);}requestAnimationFrame(frame);
function draw(options={}){const c=options.canvas||$('chart'),r=options.canvas?{width:options.width||1400,height:options.height||520}:c.getBoundingClientRect(),dpr=options.canvas?1:devicePixelRatio||1;const frameClock=options.time??clock,frameIndex=options.index??index;c.width=r.width*dpr;c.height=r.height*dpr;const ctx=c.getContext('2d');ctx.scale(dpr,dpr);const w=r.width,h=r.height,left=12,right=w-85,top=20,bottom=h-50;ctx.fillStyle='#0e1725';ctx.fillRect(0,0,w,h);ctx.font='10px Segoe UI';if(!data){replayPlot=null;return;}const t=data.trade,period=data.candle_ms||60000,allContext=data.context||[],fullStart=allContext.length?data.context_start:t.start,view=options.canvas?null:chartWindow,chartStart=view?view.start:fullStart,chartEnd=view?view.end:(options.end??replayEnd()),context=allContext.filter(bar=>bar[0]+period>=chartStart&&bar[0]<=chartEnd),later=(replayHistory?.later||[]).filter(bar=>bar[0]+period<=frameClock&&bar[0]+period>=chartStart&&bar[0]<=chartEnd),allVisible=data.points.slice(0,frameIndex+1).filter(p=>p[0]<=frameClock);let first=allVisible.findIndex(point=>point[0]>=chartStart);if(first<0)first=allVisible.length;const after=allVisible.findIndex(point=>point[0]>chartEnd);const visible=allVisible.slice(Math.max(0,first-1),after<0?allVisible.length:after+1);let min=Math.min(t.entry,...[t.sl,t.tp].filter(Boolean)),max=Math.max(t.entry,...[t.sl,t.tp].filter(Boolean));for(const bar of [...context,...later]){min=Math.min(min,bar[3]);max=Math.max(max,bar[2]);}for(const p of visible){min=Math.min(min,p[1],p[2]);max=Math.max(max,p[1],p[2]);}if(frameClock>=t.end){min=Math.min(min,t.exit);max=Math.max(max,t.exit);}for(const item of replayDrawings){
  if(!Number.isFinite(item?.a?.price))continue;
  const points=[item.a,item.b,item.c].filter(point=>Number.isFinite(point?.price)&&Number.isFinite(point?.time));
  if(item.type!=='level'&&(!points.length||Math.min(...points.map(point=>point.time*1000))>chartEnd||Math.max(...points.map(point=>point.time*1000))<chartStart))continue;
  for(const point of points){min=Math.min(min,point.price);max=Math.max(max,point.price);}
}const pad=(max-min)*.14||Math.abs(min)*.0001||.01;min-=pad;max+=pad;if(!options.canvas&&replayPriceRange)({min,max}=replayPriceRange);const x=ms=>left+(ms-chartStart)/(chartEnd-chartStart||1)*(right-left),y=v=>bottom-(v-min)/(max-min)*(bottom-top);if(!options.canvas)replayPlot={left,right,top,bottom,start:chartStart,end:chartEnd,min,max,x,y};
ctx.strokeStyle='#243047';ctx.fillStyle='#788ca8';for(let i=0;i<=4;i++){const v=min+(max-min)*i/4;ctx.beginPath();ctx.moveTo(left,y(v));ctx.lineTo(right,y(v));ctx.stroke();ctx.fillText(fmt(v),right+9,y(v)+3);}ctx.save();ctx.beginPath();ctx.rect(left,top,Math.max(0,right-left),Math.max(0,bottom-top));ctx.clip();for(const [v,color,label] of [[t.entry,'#b5a6e0','ENTRY'],[t.sl,'#f18d9b','SL'],[t.tp,'#70e4c2','TP']]){if(!v)continue;ctx.strokeStyle=color;ctx.setLineDash([4,5]);ctx.beginPath();ctx.moveTo(left,y(v));ctx.lineTo(right,y(v));ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=color;ctx.fillText(label+' '+fmt(v),left+4,y(v)-5);}
const candleWidth=Math.max(1,(x(chartStart+period)-left)*.65);
if(context.length){ctx.fillStyle='rgba(129,165,251,0.045)';ctx.fillRect(left,top,x(t.start)-left,bottom-top);drawClosedReplayBars(context);ctx.strokeStyle='#b5a6e0';ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(x(t.start),top);ctx.lineTo(x(t.start),bottom);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#9fafc9';ctx.fillText('BEFORE ENTRY · '+(data.candle_timeframe||'M1'),left+4,12);ctx.fillText('ENTRY',Math.min(right-35,x(t.start)+4),top+9);}
function drawReplayNoWick(bar,cx){
  const [,open,high,low,close]=bar;
  const direction=window.TerminalAnalysis.noWickDirection({open,high,low,close});
  if(!direction)return;
  const bullish=direction==='BULL',offset=bullish?1:-1;
  const tip=y(bullish?low:high)+offset*4;
  ctx.fillStyle=bullish?'#70e4c2':'#ef8798';
  ctx.beginPath();
  ctx.moveTo(cx,tip);
  ctx.lineTo(cx-5,tip+offset*6);
  ctx.lineTo(cx-1.5,tip+offset*6);
  ctx.lineTo(cx-1.5,tip+offset*11);
  ctx.lineTo(cx+1.5,tip+offset*11);
  ctx.lineTo(cx+1.5,tip+offset*6);
  ctx.lineTo(cx+5,tip+offset*6);
  ctx.closePath();
  ctx.fill();
}
function drawClosedReplayBars(bars){
  for(const bar of bars){
    const cx=x(bar[0]+period/2),cw=candleWidth;
    ctx.strokeStyle=ctx.fillStyle=bar[4]>=bar[1]?'#70e4c2':'#f18d9b';
    ctx.beginPath();ctx.moveTo(cx,y(bar[2]));ctx.lineTo(cx,y(bar[3]));ctx.stroke();
    ctx.fillRect(cx-cw/2,Math.min(y(bar[1]),y(bar[4])),cw,Math.max(1,Math.abs(y(bar[1])-y(bar[4]))));
    drawReplayNoWick(bar,cx);
  }
}
drawClosedReplayBars(later);
// Build replay candles only from ticks revealed at this replay frame.
const replayBars=buildReplayCandles(allVisible,allVisible.length-1,data.candle_ms||60000);
for(const bar of replayBars){
  const start=Math.max(bar[0],t.start),end=Math.min(bar[0]+(data.candle_ms||60000),frameClock);
  if(end<chartStart||start>chartEnd)continue;
  const cx=x(start+(Math.max(1,end-start))/2),cw=candleWidth;
  ctx.strokeStyle=ctx.fillStyle=bar[4]>=bar[1]?'#70e4c2':'#f18d9b';ctx.lineWidth=1.2;
  ctx.beginPath();ctx.moveTo(cx,y(bar[2]));ctx.lineTo(cx,y(bar[3]));ctx.stroke();
  ctx.fillRect(cx-cw/2,Math.min(y(bar[1]),y(bar[4])),cw,Math.max(1.5,Math.abs(y(bar[1])-y(bar[4]))));
  if(bar[0]>=t.start&&bar[0]+period<=Math.min(frameClock,tickReplayEnd()))drawReplayNoWick(bar,cx);
}
if(allVisible.length&&frameClock<=tickReplayEnd()){const lastTick=allVisible[allVisible.length-1],quote=lastTick[t.side==='BUY'?1:2];ctx.fillStyle='#81a5fb';ctx.beginPath();ctx.arc(x(lastTick[0]),y(quote),2.5,0,Math.PI*2);ctx.fill();}
ctx.fillStyle='#b5a6e0';ctx.beginPath();ctx.arc(x(t.start),y(t.entry),4,0,Math.PI*2);ctx.fill();if(frameClock>=t.end){ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(x(t.end),y(t.exit),5,0,Math.PI*2);ctx.fill();ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(x(t.end),top);ctx.lineTo(x(t.end),bottom);ctx.strokeStyle='#94a5bd';ctx.stroke();ctx.setLineDash([]);ctx.fillText('EXIT',x(t.end)+5,top+12);ctx.fillText('FILL',Math.max(left,x(t.end)-30),y(t.exit)-12);}
paintReplayDrawings(ctx,{left,right,top,bottom,x,y},!options.canvas);
ctx.restore();drawTimeAxis(ctx,{left,right,top,bottom,start:chartStart,end:chartEnd,x});}
new ResizeObserver(draw).observe($('chart'));
$('demo').onclick=()=>{if(busy)return;if(typeof showJournalView==='function')showJournalView('replay');generation++;document.querySelectorAll('.trade').forEach(x=>x.classList.remove('active'));const start=Date.UTC(2026,9,1,8),points=[];for(let i=0;i<=87000;i++){const bid=1.1+i*.000002+Math.sin(i/27)*.00012;points.push([start+i*1000,bid,bid+.00008]);}const context=[];for(let i=60;i>0;i--){const open=1.1+Math.sin(i/8)*.0002,close=1.1+Math.sin((i-1)/8)*.0002;context.push([start-i*60000,open,Math.max(open,close)+.00005,Math.min(open,close)-.00005,close]);}const exit=points[600][1];setData({source:'SYNTHETIC SAMPLE • NOT YOUR ACCOUNT',trade:{id:'SAMPLE',symbol:'EURUSD',side:'BUY',volume:.1,start,end:start+600000,entry:1.10008,exit,sl:1.0995,tp:exit,net:Math.round((exit-1.10008)*10000*100)/100,currency:'USD',reason:'Take profit (sample)'},samplePoints:points,points:points.filter(p=>p[0]<=start+4200000),after_minutes:60,replay_end:start+4200000,context,context_start:start-3600000,warnings:['Synthetic demonstration only. Live replay uses your broker’s historical bid/ask ticks.']});status('Sample loaded. Press Play, change speed, or drag the timeline.');};

async function reloadReplayCandles(){
  if(!data)return;
  const savedClock=clock,savedWindow=chartWindow;
  check('ticks','checking');status('Loading candle history…');
  let replay;
  if(data.trade.id==='SAMPLE'){
    const ms={M1:60000,M5:300000,M15:900000,M30:1800000,H1:3600000,H4:14400000}[$('candle-timeframe').value];
    const groups=new Map();
    for(const bar of data.sampleM1||data.context){const time=Math.floor(bar[0]/ms)*ms;if(time<data.context_start||time+ms>data.trade.start)continue;const group=groups.get(time);if(group){group[2]=Math.max(group[2],bar[2]);group[3]=Math.min(group[3],bar[3]);group[4]=bar[4];}else groups.set(time,[time,...bar.slice(1)]);}
    const after=Number($('after-minutes').value),end=data.trade.end+after*60000;
    replay={...data,after_minutes:after,replay_end:end,points:(data.samplePoints||data.points).filter(p=>p[0]<=end),sampleM1:data.sampleM1||data.context,candle_timeframe:$('candle-timeframe').value,candle_ms:ms,context:[...groups.values()]};
  }else replay=await api('replay',{id:data.trade.id,context_minutes:historyRequest(),candle_timeframe:$('candle-timeframe').value,after_minutes:Number($('after-minutes').value)});
  setData(replay);seek(savedClock);if(savedWindow)setChartWindow(savedWindow.start,savedWindow.end);
  check('ticks','passed');status('Candle timeframe updated. Your replay time is preserved.');
}
$('after-minutes').onchange=()=>task(reloadReplayCandles);
$('jump-exit').onclick=()=>{if(data){pause();seek(data.trade.end);}};
$('reload-context').onclick=()=>task(reloadReplayCandles);
$('candle-timeframe').onchange=()=>task(async()=>{try{await reloadReplayCandles();}finally{if(data)$('candle-timeframe').value=data.candle_timeframe||'M1';}});

function drawTimeAxis(ctx, axis) {
  const {left,right,top,bottom,start,end,x}=axis;
  const span=Math.max(1,end-start);
  const count=Math.max(2,Math.min(9,Math.floor((right-left)/100)));
  const intervals=[1000,5000,15000,30000,60000,300000,900000,1800000,3600000,10800000,21600000,43200000,86400000,172800000,604800000];
  const interval=intervals.find(step=>step>=span/count)||604800000;
  const showDate=span>=86400000||new Date(start).toISOString().slice(0,10)!==new Date(end).toISOString().slice(0,10);
  const ticks=[];
  for(let ms=Math.ceil(start/interval)*interval;ms<=end;ms+=interval)ticks.push(ms);
  if(ticks.length<2){ticks.length=0;ticks.push(start,end);}
  let previousRight=-Infinity;
  ctx.font='10px Segoe UI';
  for(const ms of ticks){
    const iso=new Date(ms).toISOString();
    const time=iso.slice(11,interval<60000?19:16);
    const date=iso.slice(5,10);
    const width=Math.max(ctx.measureText(time).width,showDate?ctx.measureText(date).width:0);
    const px=x(ms),labelX=Math.max(left,Math.min(right-width,px-width/2));
    if(labelX<previousRight+12)continue;
    ctx.strokeStyle='#1c2a3d';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();
    ctx.strokeStyle='#526680';ctx.beginPath();ctx.moveTo(px,bottom);ctx.lineTo(px,bottom+5);ctx.stroke();
    ctx.fillStyle='#9bafc9';ctx.fillText(time,labelX,bottom+19);
    if(showDate){ctx.fillStyle='#7186a2';ctx.fillText(date,labelX,bottom+33);}
    previousRight=labelX+width;
  }
  ctx.fillStyle='#7186a2';ctx.fillText('UTC',right+12,bottom+19);
}

function chartBounds(){return {start:data.context?.length?data.context_start:data.trade.start,end:Math.max(replayEnd(),data.trade.start+1)};}
function setChartWindow(start,end,extend=false){
  if(!data)return;
  const full=chartBounds(),requested={start,end};
  if(extend){
    const direction=start<full.start?'earlier':end>full.end?'later':null;
    if(direction)loadReplayHistory(direction,requested);
    else if(replayHistory)replayHistory.target=null;
  }
  else if(replayHistory)replayHistory.target=null;
  const span=Math.min(full.end-full.start,Math.max(Math.min(1000,full.end-full.start),end-start));
  start=Math.max(full.start,Math.min(full.end-span,start));chartWindow={start,end:start+span};draw();
}
function zoomChart(factor,anchor=.5){
  if(!data)return;const view=chartWindow||chartBounds(),span=(view.end-view.start)*factor,point=view.start+(view.end-view.start)*anchor;
  setChartWindow(point-span*anchor,point+span*(1-anchor));
}
function panChart(fraction){if(!data)return;const view=chartWindow||chartBounds(),delta=(view.end-view.start)*fraction;setChartWindow(view.start+delta,view.end+delta,true);}
$('chart-zoom-in').onclick=()=>zoomChart(.65);$('chart-zoom-out').onclick=()=>zoomChart(1.5);
$('chart-fit-all').onclick=()=>{chartWindow=null;if(replayHistory)replayHistory.target=null;draw();};
$('chart-fit-trade').onclick=()=>{if(!data)return;const padding=10*(data.candle_ms||60000);setChartWindow(data.trade.start-padding,data.trade.end+padding);};
$('chart-pan-left').onclick=()=>panChart(-.3);$('chart-pan-right').onclick=()=>panChart(.3);
$('chart').addEventListener('wheel',event=>{
  if(!data)return;event.preventDefault();const rect=$('chart').getBoundingClientRect();const anchor=Math.max(0,Math.min(1,(event.clientX-rect.left-12)/Math.max(1,rect.width-97)));zoomChart(event.deltaY<0?.8:1.25,anchor);
},{passive:false});
let chartDrag=null;
function replayAxis(event){
  if(!replayPlot)return null;
  const rect=$('chart').getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;
  const {left,right,top,bottom}=replayPlot;
  if(x>=right&&y>=top&&y<bottom)return 'price';
  if(y>=bottom&&x>=left&&x<right)return 'time';
  return null;
}
$('chart').addEventListener('pointerdown',event=>{
  if(!data||!replayPlot||event.button!==0)return;
  const axis=replayAxis(event);
  if(!axis&&beginReplayDrawing(event))return;
  chartDrag={...replayPlot,pointer:event.pointerId,clientX:event.clientX,clientY:event.clientY,axis};
  $('chart').setPointerCapture(event.pointerId);
  if(!axis)$('chart').classList.add('dragging');
});
$('chart').addEventListener('pointermove',event=>{
  const chart=$('chart');
  if(moveReplayDrawing(event))return;
  if(!chartDrag){
    const axis=replayAxis(event);
    chart.dataset.scaleAxis=axis||'';
    if(replayAnchor){drawingEnd=replayDrawingPoint(event)?.anchor;draw();}
    return;
  }
  if(chartDrag.pointer!==event.pointerId)return;
  const {start,end,min,max,right,left,bottom,top,clientX,clientY,axis}=chartDrag;
  if(axis==='price'){
    const center=(min+max)/2,span=max-min;
    const scale=Math.exp(Math.max(-6,Math.min(6,(event.clientY-clientY)/Math.max(1,bottom-top)*3)));
    const half=Math.min(Math.abs(center)*2+span,Math.max(Math.abs(center)*1e-9,span*scale/2));
    replayPriceRange={min:center-half,max:center+half};
    draw();
  }else if(axis==='time'){
    const span=(end-start)*Math.exp(Math.max(-6,Math.min(6,(clientX-event.clientX)/Math.max(1,right-left)*3)));
    setChartWindow(end-span,end,true);
  }else{
    const delta=(clientX-event.clientX)/Math.max(1,right-left)*(end-start);
    setChartWindow(start+delta,end+delta,true);
  }
});
$('chart').addEventListener('dblclick',event=>{
  const axis=replayAxis(event);
  if(axis==='price'){replayPriceRange=null;draw();}
  if(axis==='time')$('chart-fit-trade').click();
});
for(const event of ['pointerup','pointercancel','lostpointercapture'])$('chart').addEventListener(event,e=>{
  if(chartDrag?.pointer===e.pointerId){chartDrag=null;$('chart').classList.remove('dragging');}
  if(drawingStart?.pointer!==e.pointerId)return;
  if(event==='pointerup')finishReplayDrawing(e);
  else cancelReplayDrawing();
});
$('chart').addEventListener('keydown',event=>{if(event.key==='Escape'){cancelReplayDrawing();setReplayTool('cursor');return;}if(event.key==='Delete'&&selectedReplayDrawing>=0){event.preventDefault();removeReplayDrawing();return;}const action={ArrowLeft:()=>panChart(-.2),ArrowRight:()=>panChart(.2),'+':()=>zoomChart(.65),'=':()=>zoomChart(.65),'-':()=>zoomChart(1.5),Home:()=>{if(replayHistory)replayHistory.target=null;chartWindow=null;draw();}}[event.key];if(action){event.preventDefault();action();}});

function initializeReplayChart(){
  replayPriceRange=null;
  replayAnchor=null;
  const period=data.candle_ms||60000, account=window.replayDataAccount;
  const canExtend=data.trade.id!=='SAMPLE'&&account?.account&&account?.server;
  replayHistory={
    earlier:canExtend?(data.context?.[0]?.[0]??data.trade.start):null,
    laterCursor:canExtend?Math.max(data.trade.end,Math.floor(data.points.at(-1)[0]/period)*period+period):null,
    later:[], laterEnd:tickReplayEnd(), pending:new Set(), target:null, retry:{}
  };
  const bounds=chartBounds(), padding=10*period;
  chartWindow={start:Math.max(bounds.start,data.trade.start-padding),end:Math.min(bounds.end,data.trade.end+padding)};
  $('replay-history-status').textContent='';
  drawingStart=null;drawingEnd=null;selectedReplayDrawing=-1;
  replayTool='cursor';
  $('replay-text-dialog').close();
  $('replay-drawing-status').textContent='';
  $('chart').classList.remove('drawing');
  replayDrawings=readReplayStorage(replayDrawingKey(),[]);
  if(!Array.isArray(replayDrawings))replayDrawings=[];
  refreshReplaySymbolDrawings();
  replayDrawingControls();
}

async function loadReplayHistory(direction,requested){
  const state=replayHistory, source=window.replayDataAccount, position=data;
  if(!state||position.trade.id==='SAMPLE')return;
  const key=direction==='earlier'?'earlier':'laterCursor';
  state.target={direction,...requested};
  if(state.pending.has(direction)||state[key]===null||Date.now()<(state.retry[direction]||0))return;
  const current=()=>data===position&&replayHistory===state&&
    window.journalConnectedAccount?.account===source?.account&&window.journalConnectedAccount?.server===source?.server;
  if(!current())return;
  state.pending.add(direction);
  const notice=$('replay-history-status');
  notice.textContent='Loading '+direction+' candles…';
  try{
    let page;
    do{
      page=await api('replay/history',{
        id:position.trade.id, account:source.account, server:source.server,
        timeframe:position.candle_timeframe, direction, boundary:state[key]
      });
      if(!current())return;
      state[key]=page.next;
    }while(!page.bars.length&&state[key]!==null&&state.target?.direction===direction);
    if(!page.bars.length){
      notice.textContent=state[key]===null?'No more '+direction+' candles available.':'';
      return;
    }
    if(direction==='earlier'){
      position.context=[...page.bars,...position.context];
      position.context_start=position.context[0][0];
    }else{
      state.later.push(...page.bars);
      state.laterEnd=page.bars.at(-1)[0]+position.candle_ms;
      $('timeline').max=replayEnd()-position.trade.start;
    }
    const target=state.target;
    if(target?.direction===direction)setChartWindow(target.start,target.end);
    else draw();
    notice.textContent='';
  }catch(error){
    if(current()){
      state.retry[direction]=Date.now()+1500;
      notice.textContent=error.message;
    }
  }finally{
    state.pending.delete(direction);
  }
}

function replayDrawingKey(){
  if(!data||data.trade.id==='SAMPLE')return null;
  const account=window.replayDataAccount;
  if(!account?.server||!account.account)return null;
  return 'tradetrace.replay.drawings.'+JSON.stringify([account.server,account.account,data.trade.id,data.trade.start]);
}

function readReplayStorage(key,fallback){
  if(!key)return fallback;
  try{return JSON.parse(localStorage.getItem(key))??fallback;}catch(_){return fallback;}
}

function saveReplayDrawings(){
  const key=replayDrawingKey();
  if(key){
    try{localStorage.setItem(key,JSON.stringify(replayDrawings));}
    catch(_){$('replay-drawing-status').textContent='Browser storage is unavailable. Drawings are only saved for this view.';}
  }
  replayDrawingControls();
  draw();
}

function replayDrawingControls(){
  const selected=data&&replayDrawings[selectedReplayDrawing];
  const color=selected?.color||replayDrawingColor;
  for(const button of document.querySelectorAll('[data-replay-tool]')){
    button.disabled=!data;
    const active=button.dataset.replayTool===replayTool;
    button.classList.toggle('selected',active);
    button.setAttribute('aria-pressed',String(active));
  }
  for(const button of $('replay-drawing-swatches').children){
    button.disabled=!data;
    button.setAttribute('aria-pressed',String(button.dataset.color===color));
  }
  $('replay-drawing-color').value=color;
  $('replay-drawing-color').disabled=!data;
  $('replay-symbol-drawings').disabled=!data;
  $('replay-edit-text').disabled=!selected;
  $('replay-delete-drawing').disabled=!data||!selected;
}

function setReplayTool(tool){
  replayTool=tool;
  replayAnchor=null;
  drawingEnd=null;
  $('chart').classList.toggle('drawing',tool!=='cursor');
  if(tool!=='cursor')selectedReplayDrawing=-1;
  replayDrawingControls();
  draw();
}

function replayDrawingPoint(event){
  if(!replayPlot)return null;
  const rect=$('chart').getBoundingClientRect();
  const {left,right,top,bottom,start,end,min,max}=replayPlot;
  const x=event.clientX-rect.left,y=event.clientY-rect.top;
  const px=Math.max(left,Math.min(x,right)),py=Math.max(top,Math.min(y,bottom));
  return {x,y,inside:x===px&&y===py,anchor:{
    time:(start+(px-left)/(right-left)*(end-start))/1000,
    price:max-(py-top)/(bottom-top)*(max-min)
  }};
}

function beginReplayDrawing(event){
  const chart=$('chart'),point=replayDrawingPoint(event),tool=replayTool;
  if(!point?.inside)return tool!=='cursor';
  if(tool==='cursor'){
    const pixel=a=>a&&({x:replayPlot.x(a.time*1000),y:replayPlot.y(a.price)});
    selectedReplayDrawing=replayDrawings.findLastIndex(item=>
      window.TerminalAnalysis.hitDrawing(item.type,pixel(item.a),pixel(item.b),point));
    replayDrawingControls();
    draw();
    return selectedReplayDrawing>=0;
  }
  pause();
  chart.focus();
  if(tool==='level'){addReplayDrawing(tool,point.anchor);return true;}
  if(tool!=='rectangle'){
    if(replayAnchor){
      if(tool!=='horizontal'||replayAnchor.time!==point.anchor.time)addReplayDrawing(tool,replayAnchor,point.anchor);
    }else{
      replayAnchor=drawingEnd=point.anchor;
      draw();
    }
    return true;
  }
  drawingStart={pointer:event.pointerId,anchor:point.anchor,x:point.x,y:point.y,tool};
  drawingEnd=point.anchor;
  chart.setPointerCapture(event.pointerId);
  draw();
  return true;
}

function moveReplayDrawing(event){
  if(drawingStart?.pointer!==event.pointerId)return false;
  drawingEnd=replayDrawingPoint(event)?.anchor;
  draw();
  return true;
}

function finishReplayDrawing(event){
  const point=replayDrawingPoint(event),start=drawingStart;
  cancelReplayDrawing();
  if(!point||Math.abs(point.x-start.x)<2||Math.abs(point.y-start.y)<2)return;
  addReplayDrawing('rectangle',start.anchor,point.anchor);
}

function addReplayDrawing(type,a,b){
  const horizontal=type==='horizontal';
  const item={type:horizontal?'trend':type,a,color:replayDrawingColor};
  if(b)item.b=horizontal?{time:b.time,price:a.price}:b;
  replayDrawings.push(item);
  selectedReplayDrawing=replayDrawings.length-1;
  setReplayTool('cursor');
  saveReplayDrawings();
}

function cancelReplayDrawing(){
  drawingStart=null;
  drawingEnd=null;
  replayAnchor=null;
  draw();
}

function removeReplayDrawing(){
  if(selectedReplayDrawing<0)return;
  replayDrawings.splice(selectedReplayDrawing,1);
  selectedReplayDrawing=-1;
  saveReplayDrawings();
}

function applyReplayDrawingColor(color){
  const selected=replayDrawings[selectedReplayDrawing];
  if(selected){selected.color=color;saveReplayDrawings();}
  else{replayDrawingColor=color;replayDrawingControls();draw();}
}
for(const [name,color] of [['Gold','#e4bd70'],['Green','#43c9a0'],['Blue','#78a7ff'],['Red','#ef7385'],['Purple','#b596ed'],['White','#dce8f5']]){
  const button=document.createElement('button');
  button.type='button';
  button.dataset.color=color;
  button.title=name;
  button.setAttribute('aria-label',name+' drawing color');
  button.style.setProperty('--drawing-swatch',color);
  button.disabled=true;
  button.onclick=()=>applyReplayDrawingColor(color);
  $('replay-drawing-swatches').append(button);
}
for(const button of document.querySelectorAll('[data-replay-tool]')){
  button.disabled=true;
  button.onclick=()=>{cancelReplayDrawing();setReplayTool(button.dataset.replayTool);};
}
$('replay-symbol-drawings').onchange=()=>draw();
$('replay-delete-drawing').onclick=removeReplayDrawing;
$('replay-edit-text').onclick=()=>{
  const selected=replayDrawings[selectedReplayDrawing];
  if(!selected)return;
  $('replay-drawing-text').value=selected.text||'';
  $('replay-text-dialog').showModal();
};
$('replay-cancel-text').onclick=()=>$('replay-text-dialog').close();
$('replay-text-form').onsubmit=event=>{
  event.preventDefault();
  const selected=replayDrawings[selectedReplayDrawing];
  if(selected){selected.text=$('replay-drawing-text').value.trim();saveReplayDrawings();}
  $('replay-text-dialog').close();
};
$('replay-drawing-color').oninput=event=>applyReplayDrawingColor(event.target.value);
function refreshReplaySymbolDrawings(){
  if(!data)return;
  const saved=readReplayStorage('tradetrace.terminal.v2',{});
  const A=window.TerminalAnalysis,W=window.TerminalWatchlist;
  const shared=A.shareDrawingSymbols(A.shareDrawingAccounts(saved?.workspaces,saved?.sharedDrawings),W.symbolKey);
  const items=shared[JSON.stringify(['shared',W.symbolKey(data.trade.symbol)])];
  symbolDrawings=Array.isArray(items)?items:[];
}
window.addEventListener('storage',event=>{
  if(event.key==='tradetrace.terminal.v2'){refreshReplaySymbolDrawings();draw();}
});

function paintReplayDrawings(ctx,plot,interactive){
  const {left,right,top,bottom,x,y}=plot;
  const anchor=p=>Number.isFinite(p?.time)&&Number.isFinite(p?.price)?{x:x(p.time*1000),y:y(p.price)}:null;
  const line=(x1,y1,x2,y2)=>{ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();};
  function paint(item,selected){
    const a=anchor(item?.a),b=anchor(item?.b),c=anchor(item?.c);
    if(!a)return;
    ctx.save();
    const color=/^#[0-9a-f]{6}$/i.test(item.color)?item.color:'#e4bd70';
    ctx.strokeStyle=ctx.fillStyle=color;
    ctx.lineWidth=selected?2.5:1.3;
    const style=window.TerminalAnalysis.drawingLineStyle(item);
    ctx.setLineDash(style.dash);
    ctx.lineCap=style.cap;
    if(item.type==='level')line(left,a.y,right,a.y);
    else if(!b){ctx.restore();return;}
    else if(item.type==='rectangle'){
      const box=[Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(a.x-b.x),Math.abs(a.y-b.y)];
      ctx.fillStyle=color+'26';ctx.fillRect(...box);ctx.strokeRect(...box);
    }else if(item.type==='fib'){
      for(const ratio of [0,.236,.382,.5,.618,.786,1]){
        const price=a.y+(b.y-a.y)*ratio;
        line(a.x,price,b.x,price);
      }
    }else if(['long-position','short-position'].includes(item.type)&&c){
      const leftEdge=Math.min(a.x,b.x),width=Math.abs(b.x-a.x);
      ctx.fillStyle='#28b89b33';ctx.fillRect(leftEdge,Math.min(a.y,b.y),width,Math.abs(a.y-b.y));
      ctx.fillStyle='#e84f6833';ctx.fillRect(leftEdge,Math.min(a.y,c.y),width,Math.abs(a.y-c.y));
      for(const point of [a,b,c])line(a.x,point.y,b.x,point.y);
    }else if(item.type==='trend'||item.type==='horizontal')line(a.x,a.y,b.x,b.y);
    if(typeof item.text==='string'&&item.text && (item.type==='level'||(b&&Math.min(a.x,b.x)<=right&&Math.max(a.x,b.x)>=left)) && a.y>=top&&a.y<=bottom){
      ctx.fillStyle=color;
      ctx.fillText(item.text,Math.max(left+4,Math.min(right-20,item.type==='level'?left+4:Math.min(a.x,b.x))),a.y-5,right-left-8);
    }
    ctx.restore();
  }
  if($('replay-symbol-drawings').checked)for(const item of symbolDrawings)paint(item,false);
  replayDrawings.forEach((item,index)=>paint(item,interactive&&index===selectedReplayDrawing));
  if(interactive&&drawingStart)paint({type:drawingStart.tool,a:drawingStart.anchor,b:drawingEnd,color:$('replay-drawing-color').value},true);
  if(interactive&&replayAnchor&&drawingEnd){
    const horizontal=replayTool==='horizontal';
    paint({type:horizontal?'trend':replayTool,a:replayAnchor,b:horizontal?{time:drawingEnd.time,price:replayAnchor.price}:drawingEnd,color:replayDrawingColor},true);
  }
}

function historyRequest(){return $('context-minutes').value==='auto'?'auto':Number($('context-minutes').value);}

function buildReplayCandles(points,through,period){
  const bars=[];let bar=null;
  for(let i=0;i<=Math.min(through,points.length-1);i++){
    const [time,bid]=points[i],bucket=Math.floor(time/period)*period;
    if(!bar||bar[0]!==bucket){bar=[bucket,bid,bid,bid,bid];bars.push(bar);}
    else{bar[2]=Math.max(bar[2],bid);bar[3]=Math.min(bar[3],bid);bar[4]=bid;}
  }
  return bars;
}
