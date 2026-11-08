const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18909,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));

 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 const token=await page.locator('meta[name=replay-token]').getAttribute('content');

 const read=()=>page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('tradetrace.terminal.v2'));return Object.values(saved.workspaces).flatMap(w=>Object.values(w.drawings).flat());});
 await page.locator('[data-drawing=level]').click();await page.locator('#terminal-chart').click({position:{x:250,y:120}});assert.equal((await read())[0].style,undefined);
 await page.locator('#terminal-drawing-style').selectOption('DOTTED');assert.equal((await read())[0].style,'DOTTED');await page.locator('#terminal-undo').click();assert.equal((await read())[0].style,undefined);await page.locator('#terminal-redo').click();assert.equal((await read())[0].style,'DOTTED');
 await page.locator('#terminal-chart').click({position:{x:250,y:120}});await page.locator('#terminal-lock-drawing').click();assert.equal(await page.locator('#terminal-drawing-style').isDisabled(),true);await page.locator('#terminal-lock-drawing').click();assert.equal(await page.locator('#terminal-drawing-style').isDisabled(),false);
 await page.locator('[data-drawing=trend]').click();await page.locator('#terminal-drawing-style').selectOption('DOTTED');await page.locator('#terminal-chart').click({position:{x:310,y:170}});await page.locator('#terminal-chart').click({position:{x:530,y:220}});assert.equal((await read())[1].style,'DOTTED');
 await page.locator('#terminal-drawing-style').selectOption('SOLID');assert.equal((await read())[1].style,'SOLID');await page.locator('#terminal-undo').click();assert.equal((await read())[1].style,'DOTTED');
 await page.locator('#terminal-chart').screenshot({path:path.join(root,'work/dotted-line-styles.png')});
 await page.reload();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('EURUSD'));assert.equal((await read())[0].style,'DOTTED');assert.equal((await read())[1].style,'DOTTED');
 await page.setViewportSize({width:390,height:844});await page.locator('#terminal-drawing-style').scrollIntoViewIfNeeded();assert.equal(await page.locator('#terminal-drawing-style').isVisible(),true);
 const response=await context.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{}}),feed=await response.json();assert.equal(feed.sent,0);assert.equal(feed.previews,0);assert.deepEqual(errors,[]);
 console.log('Drawing style browser passed: dotted levels/trends, selected style edit, default for new lines, Undo/Redo, locks, reload and mobile; no orders.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
