const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18910,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));

 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 const token=await page.locator('meta[name=replay-token]').getAttribute('content');


 const read=()=>page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('tradetrace.terminal.v2'));return Object.values(saved.workspaces).flatMap(w=>Object.values(w.drawings).flat());});
 await page.evaluate(()=>{const original=window.TerminalAnalysis.snapCandle;window.TerminalAnalysis.snapCandle=(...args)=>{window.__snapArgs=args;return original(...args);};});await page.locator('#terminal-snap').click();
 await page.locator('[data-drawing=horizontal]').click();await page.locator('#terminal-drawing-style').selectOption('DOTTED');await page.locator('#terminal-chart').click({position:{x:250,y:110}});await page.locator('#terminal-chart').click({position:{x:500,y:230}});
 let item=(await read())[0];assert.equal(item.horizontal,true);assert.equal(item.a.price,item.b.price);assert.notEqual(item.a.time,item.b.time);assert.equal(item.style,'DOTTED');
 const end=await page.evaluate(item=>{const [bars,,,,xForIndex,yForPrice]=window.__snapArgs,box=document.getElementById('terminal-chart').getBoundingClientRect();return {x:box.x+xForIndex(window.TerminalAnalysis.timeToLogical(bars,item.b.time,300)),y:box.y+yForPrice(item.b.price)};},item);
 await page.mouse.move(end.x,end.y);await page.mouse.down();await page.mouse.move(end.x+40,end.y+20,{steps:4});await page.mouse.up();const moved=(await read())[0];assert.equal(moved.a.price,moved.b.price,'endpoint drag remains horizontal');assert.notEqual(moved.b.time,item.b.time);
 await page.locator('#terminal-undo').click();assert.deepEqual((await read())[0],item);await page.locator('#terminal-redo').click();assert.deepEqual((await read())[0],moved);
 await page.locator('#terminal-chart').screenshot({path:path.join(root,'work/horizontal-dotted-segment.png')});await page.reload();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('EURUSD'));item=(await read())[0];assert.equal(item.horizontal,true);assert.equal(item.a.price,item.b.price);assert.equal(item.style,'DOTTED');
 const response=await context.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{}}),feed=await response.json();assert.equal(feed.sent,0);assert.equal(feed.previews,0);assert.deepEqual(errors,[]);
 console.log('Horizontal segment browser passed: bounded two-point drawing, dotted style, constrained endpoint drag, Undo/Redo and persistence; no orders.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
