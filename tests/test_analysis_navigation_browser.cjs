const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18908,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));

 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 const token=await page.locator('meta[name=replay-token]').getAttribute('content');

 const end=Math.floor(Date.now()/300000)*300000;const bars=Array.from({length:240},(_,i)=>{const close=1.1+i*.00002+Math.sin(i*.55)*.001;return [end-(239-i)*300000,close-.00001,close+.00004,close-.00005,close,100];});await context.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{bars}});

 await page.locator('#terminal-analysis-menu > summary').click();await page.locator('[data-analysis-preset=structure]').click();await page.waitForFunction(()=>document.querySelectorAll('#terminal-analysis-events button').length>0);
 await page.waitForFunction(()=>document.querySelectorAll('[data-analysis-frame]').length===3&&!document.getElementById('terminal-analysis-frames').textContent.includes('Loading'));
 const range=()=>page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('tradetrace.terminal.v2')),scope=JSON.stringify(['Test-Demo','123']),key=JSON.stringify([scope,document.getElementById('terminal-symbol').value,document.getElementById('terminal-timeframe').value]);return saved.workspaces[scope].views[key];});
 await page.locator('#terminal-latest').click();await page.waitForTimeout(450);const original=await range();
 await page.locator('#terminal-analysis-details-toggle').click();await page.locator('#terminal-analysis-events').locator('..').locator('summary').click();await page.locator('#terminal-analysis-events button').last().click();await page.waitForTimeout(450);assert.notDeepEqual(await range(),original);assert.equal(await page.locator('#terminal-analysis-back').isVisible(),true);
 await page.locator('#terminal-analysis-events button').first().click();await page.locator('#terminal-analysis-back').click();await page.waitForTimeout(450);const restored=await range();assert.ok(Math.abs(restored.from-original.from)<.01&&Math.abs(restored.to-original.to)<.01,'Back restores original time view across multiple event visits');
 await page.locator('#terminal-analysis-details-toggle').click();
 await page.locator('[data-analysis-frame=H1]').click();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('1h'));assert.equal(await page.locator('[data-analysis-frame=H1]').getAttribute('aria-pressed'),'true');
 await page.locator('#terminal-interval-favorites [data-interval=M5]').click();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('5m'));
 await page.evaluate(()=>{const original=window.TerminalAnalysis.snapCandle;window.TerminalAnalysis.snapCandle=(...args)=>{window.__snapArguments=args;return original(...args);};});
 await page.locator('#terminal-snap').click();assert.equal(await page.locator('#terminal-snap').getAttribute('aria-pressed'),'true');
 await page.locator('[data-drawing=level]').click();await page.locator('#terminal-chart').click({position:{x:300,y:100}});
 const point=await page.evaluate(()=>{const [bars,,,,xForIndex,yForPrice]=window.__snapArguments,box=document.getElementById('terminal-chart').getBoundingClientRect();for(let i=bars.length-15;i>=0;i--){const x=xForIndex(i),y=yForPrice(bars[i].high);if(x>40&&x<box.width-80&&y>30&&y<box.height-60)return {x,y,price:bars[i].high};}throw Error('No visible sample candle');});
 const read=()=>page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('tradetrace.terminal.v2'));return Object.values(saved.workspaces).flatMap(w=>Object.values(w.drawings).flat());});
 await page.locator('[data-drawing=level]').click();await page.locator('#terminal-chart').click({position:{x:point.x+2,y:point.y+2}});assert.equal((await read()).at(-1).a.price,point.price,'magnet places level exactly at candle high');
 const chartBox=await page.locator('#terminal-chart').boundingBox();await page.mouse.move(chartBox.x+point.x,chartBox.y+point.y);await page.mouse.down();await page.mouse.move(chartBox.x+point.x,chartBox.y+point.y+3,{steps:3});await page.mouse.up();assert.equal((await read()).at(-1).a.price,point.price,'dragged level handle snaps back to the same high');
 await page.locator('[data-drawing=level]').click();await page.keyboard.down('Alt');await page.locator('#terminal-chart').click({position:{x:point.x+2,y:point.y+3}});await page.keyboard.up('Alt');assert.notEqual((await read()).at(-1).a.price,point.price,'Alt bypasses magnet');
 await page.reload();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('5m'));assert.equal(await page.locator('#terminal-snap').getAttribute('aria-pressed'),'true');
 await page.waitForFunction(()=>!document.getElementById('terminal-analysis-frames').textContent.includes('Loading'));
 await page.setViewportSize({width:390,height:844});assert.ok(await page.locator('#terminal-analysis-panel').evaluate(e=>e.scrollWidth<=e.clientWidth+1));assert.ok((await page.locator('#terminal-analysis-panel').boundingBox()).height<150);await page.locator('#terminal-analysis-panel').screenshot({path:path.join(root,'work/analysis-navigation-mobile.png')});
 const response=await context.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{}}),feed=await response.json();assert.equal(feed.sent,0);assert.equal(feed.previews,0);assert.deepEqual(errors,[]);
 console.log('Analysis navigation browser passed: event jump/Back, multiple visits, timeframe badges, exact candle snap, Alt bypass, persistence and mobile; no orders.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
