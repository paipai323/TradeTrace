const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18911,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));

 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 const token=await page.locator('meta[name=replay-token]').getAttribute('content');


 const read=()=>page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('tradetrace.terminal.v2'));return Object.values(saved.workspaces).flatMap(w=>Object.values(w.drawings).flat());});
 await page.locator('[data-drawing=horizontal]').click();await page.locator('#terminal-drawing-style').selectOption('DOTTED');await page.locator('#terminal-chart').click({position:{x:250,y:110}});await page.locator('#terminal-chart').click({position:{x:520,y:230}});
 await page.locator('#terminal-line-text').click();await page.locator('#terminal-line-text-input').fill('Support · wait for retest');await page.locator('#terminal-line-text-save').click();assert.equal((await read())[0].text,'Support · wait for retest');
 await page.locator('#terminal-undo').click();assert.equal((await read())[0].text,undefined);await page.locator('#terminal-redo').click();assert.equal((await read())[0].text,'Support · wait for retest');
 await page.locator('#terminal-chart').focus();await page.keyboard.press('Shift+F10');
 // Undo/Redo clears selection; select the line again by its initial price area first.
 if(!await page.locator('#terminal-drawing-menu').isVisible()){await page.locator('#terminal-chart').click({position:{x:300,y:110}});await page.keyboard.press('Shift+F10');}
 await page.locator('[data-drawing-action=text]').click();await page.locator('#terminal-line-text-input').fill('Cancelled text');await page.locator('#terminal-line-text-cancel').click();assert.equal((await read())[0].text,'Support · wait for retest');
 await page.locator('#terminal-line-text').click();await page.locator('#terminal-line-text-input').fill('');await page.locator('#terminal-line-text-save').click();assert.equal((await read())[0].text,undefined);await page.locator('#terminal-undo').click();assert.equal((await read())[0].text,'Support · wait for retest');
 await page.locator('#terminal-chart').screenshot({path:path.join(root,'work/line-text-label.png')});
 await page.reload();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('EURUSD'));assert.equal((await read())[0].text,'Support · wait for retest');
 const response=await context.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{}}),feed=await response.json();assert.equal(feed.sent,0);assert.equal(feed.previews,0);assert.deepEqual(errors,[]);
 console.log('Line text browser passed: label on dotted segment, context action, Cancel, remove, Undo/Redo and persistence; no orders.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
