const assert = require('node:assert/strict');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {chromium} = require('playwright');

async function run() {
  const root = path.resolve(__dirname, '..');
  const port = process.env.TRADETRACE_TEST_PORT || '18990';
  const url = 'http://127.0.0.1:' + port;
  const server = spawn(process.env.TRADETRACE_TEST_PYTHON || 'python', ['-B','tests/monitor_browser_server.py','--port',port],
    {cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']});
  let browser;
  try {
    await new Promise((resolve,reject)=>{
      server.stdout.on('data', chunk=>{ if(chunk.toString().includes(url))resolve(); });
      server.on('error',reject);
      server.on('exit',code=>reject(Error('Fixture exited '+code)));
      setTimeout(()=>reject(Error('Fixture timeout')),15000).unref();
    });
    browser=await chromium.launch({headless:true,executablePath:process.env.TRADETRACE_TEST_BROWSER||
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--disable-gpu','--disable-crashpad-for-testing']});
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    const errors=[],requests=[];
    page.on('pageerror',error=>{errors.push(error.message);console.error(error.message);});
    const start=Date.UTC(2026,9,1,8), period=60000, end=start+4*period;
    const trade={symbol:'EURUSDc',start,end,entry:1.1,exit:1.12,net:12,side:'BUY',volume:.1,reason:'Manual'};
    const bar=(time,high=1.105)=>[time,1.1,high,1.095,1.101];
    await page.addInitScript(({start})=>{
      localStorage.setItem('tradetrace.terminal.v2',JSON.stringify({sharedDrawings:{
        '["shared","EURUSD"]':[
          {type:'level',a:{time:start/1000,price:1.102},text:'Shared euro level'},
          {type:'level',a:{time:start/1000,price:1.055},text:'Distant support'}
        ]
      }}));
      const fill=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(label,...args){
        (window.replayLabels??=[]).push(label);
        return fill.call(this,label,...args);
      };
      const rect=CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect=function(x,y,width,height){
        if(this.canvas.id==='chart'&&['#70e4c2','#f18d9b'].includes(this.fillStyle))window.replayCandleWidth=width;
        return rect.call(this,x,y,width,height);
      };
      const fillPath=CanvasRenderingContext2D.prototype.fill;
      CanvasRenderingContext2D.prototype.fill=function(...args){
        if(this.canvas.id==='chart'&&['#70e4c2','#ef8798'].includes(this.fillStyle)){
          (window.replayArrows??=[]).push(this.fillStyle);
        }
        return fillPath.apply(this,args);
      };
    },{start});
    await page.route('**/api/history',route=>route.fulfill({json:{trades:[{...trade,id:'77'},{...trade,id:'78'}],skipped:0}}));
    await page.route('**/api/replay',route=>route.fulfill({json:{
      trade:{...trade,id:route.request().postDataJSON().id},warnings:[],source:'Test replay',
      points:[[start,1.1,1.1001],[start+10000,1.101,1.1011],[end,1.12,1.1201]],
      context:[[start-2*period,1.1,1.105,1.1,1.101],[start-period,1.102,1.102,1.095,1.1]],
      replay_end:end,context_start:start-2*period,after_minutes:0,candle_timeframe:'M1',candle_ms:period
    }}));
    await page.route('**/api/replay/history',route=>{
      const body=route.request().postDataJSON();
      requests.push(body);
      const bars=body.direction==='earlier'?Array.from({length:20},(_,i)=>bar(start-(22-i)*period)):
        Array.from({length:20},(_,i)=>bar(end+(i+1)*period,2));
      return route.fulfill({json:{bars,next:null}});
    });
    await page.goto(url);
    await page.locator('#nav-replay').click();
    await page.evaluate(()=>window.mt5Startup);
    assert.equal(await page.locator('#trades .trade').count(),2,await page.locator('#status').textContent());
    const openTrade=async index=>{
      await page.locator('#trades .trade').nth(index).click();
      await page.waitForFunction(id=>data?.trade.id===id,String(77+index));
    };
    await openTrade(0);
    const arrowsAt=ms=>page.evaluate(time=>{window.replayArrows=[];seek(time);return window.replayArrows;},ms);
    assert.deepEqual(await arrowsAt(start+10000),['#70e4c2','#ef8798'],'Only closed pre-entry No Wick candles get arrows');
    assert.deepEqual(await arrowsAt(start+period),['#70e4c2','#ef8798','#70e4c2'],'The replay No Wick arrow appears at its candle close');
    assert.deepEqual(await arrowsAt(start),['#70e4c2','#ef8798'],'Rewinding removes the future replay arrow');
    const priceScale=()=>page.evaluate(()=>({min:replayPlot.min,max:replayPlot.max}));
    const withSymbolDrawings=await priceScale();
    await page.locator('#replay-symbol-drawings').uncheck();
    assert.deepEqual(await priceScale(),withSymbolDrawings,'Symbol drawings do not change the candle price scale');
    await page.locator('#replay-symbol-drawings').check();
    await page.waitForFunction(()=>window.replayLabels?.includes('Shared euro level'));
    const chart=page.locator('#chart');
    await chart.scrollIntoViewIfNeeded();
    const box=await chart.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
    const move=async (fromX,fromY,toX,toY)=>{
      await page.mouse.move(fromX,fromY);
      await page.mouse.down();
      await page.mouse.move(toX,toY,{steps:5});
      await page.mouse.up();
    };
    const view=()=>page.evaluate(()=>({
      time:chartWindow.end-chartWindow.start,
      price:replayPlot.max-replayPlot.min
    }));
    const initialScale=await view();
    const priceX=box.x+box.width-35,timeY=box.y+box.height-25;
    await move(priceX,y,priceX,y-65);
    const expandedPrice=await view();
    assert.ok(expandedPrice.price<initialScale.price);
    assert.equal(expandedPrice.time,initialScale.time);
    await move(priceX,y,priceX,y+50);
    assert.ok((await view()).price>expandedPrice.price);
    await page.mouse.dblclick(priceX,y);
    assert.equal((await view()).price,initialScale.price);
    await move(x,timeY,x+140,timeY);
    const expandedTime=await view();
    assert.ok(expandedTime.time<initialScale.time);
    await move(x,timeY,x-75,timeY);
    assert.ok((await view()).time>expandedTime.time);
    await page.mouse.dblclick(x,timeY);
    assert.equal((await view()).time,initialScale.time);
    await page.evaluate(()=>{seek(data.trade.end);draw();});
    const relativeWidth=await page.evaluate(()=>window.replayCandleWidth/(replayPlot.x(clock+data.candle_ms)-replayPlot.x(clock)));
    assert.ok(relativeWidth>=.55&&relativeWidth<=.8,'Candle bodies occupy most of their slot after resetting the time axis');
    await page.evaluate(()=>{seek(data.trade.start);window.replayLabels=[];});
    const drag=async (dx,dy=0)=>{
      await move(x,y,x+dx,y+dy);
    };
    await drag(200);
    await page.waitForFunction(()=>chartWindow.start<data.trade.start-2*60000);
    assert.equal(requests[0].direction,'earlier');
    assert.equal(requests[0].account,'123');
    await page.locator('#chart-fit-trade').click();
    await chart.scrollIntoViewIfNeeded();
    await drag(-200);
    await page.waitForFunction(()=>replayHistory.later.length===20);
    assert.equal(requests[1].direction,'later');
    assert.equal(await page.evaluate(()=>clock),start);
    assert.ok(await page.evaluate(()=>replayPlot.max<1.5),'Future bar does not affect price scale before it is revealed');
    assert.ok(!await page.evaluate(()=>window.replayLabels.includes('EXIT')));
    await page.locator('#chart-fit-trade').click();
    const scrub=ms=>page.locator('#timeline').evaluate((input,value)=>{
      input.value=value;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    },ms-start);
    await scrub(end+2*period);
    assert.ok(await page.evaluate(()=>replayPlot.max>2),'Scrubbing reveals the completed later bar');
    assert.ok(await page.evaluate(()=>window.replayLabels.includes('EXIT')));
    await scrub(start);
    assert.ok(await page.evaluate(()=>replayPlot.max<1.5),'Scrubbing back hides later prices again');
    await page.locator('[data-replay-tool="rectangle"]').click();
    await page.getByRole('button',{name:'Purple drawing color'}).click();
    await chart.scrollIntoViewIfNeeded();
    await drag(180,40);
    assert.equal(await page.evaluate(()=>replayDrawings[0]?.color),'#b596ed');
    await page.locator('#replay-edit-text').click();
    await page.locator('#replay-drawing-text').fill('Trade review zone');
    await page.getByRole('button',{name:'Save text'}).click();
    await page.waitForFunction(()=>replayDrawings[0]?.text==='Trade review zone',null,{timeout:3000});
    assert.equal(await page.evaluate(()=>replayDrawings[0]?.text),'Trade review zone');
    await page.locator('[data-replay-tool="trend"]').click();
    await chart.scrollIntoViewIfNeeded();
    await page.mouse.click(x-100,y-30);
    assert.equal(await page.evaluate(()=>replayDrawings.length),1);
    await page.mouse.click(x+100,y+20);
    assert.equal(await page.evaluate(()=>replayDrawings[1]?.type),'trend');
    await openTrade(1);
    assert.equal(await page.evaluate(()=>replayDrawings.length),0);
    await openTrade(0);
    assert.equal(await page.evaluate(()=>replayDrawings[0]?.text),'Trade review zone');
    await page.reload();
    await page.locator('#nav-replay').click();
    await page.evaluate(()=>window.mt5Startup);
    await openTrade(0);
    assert.equal(await page.evaluate(()=>replayDrawings[0]?.text),'Trade review zone');
    await page.evaluate(()=>{window.journalConnectedAccount={account:'456',server:'Test-Demo'};setData(data);});
    assert.equal(await page.evaluate(()=>replayDrawings.length),0);
    assert.deepEqual(errors,[]);
    console.log('Closed-position replay paging, playback visibility, symbol aliases and trade drawing storage passed.');
  } finally {
    await browser?.close();
    if(server.exitCode===null&&server.signalCode===null){
      const exited=once(server,'exit');
      server.kill();
      await exited;
    }
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
