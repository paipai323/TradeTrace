const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18906,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));


 await context.route('**/terminal.js',async route=>{const response=await route.fetch(),source=await response.text();await route.fulfill({response,body:source.replace('    const line=(name,color',"    window.__drawingTest={chart,main,get bars(){return bars;}};\n    const line=(name,color")});});
 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 const token=await page.locator('meta[name=replay-token]').getAttribute('content');
 const read=()=>page.evaluate(()=>{const storage=JSON.parse(localStorage.getItem('tradetrace.terminal.v2'));return Object.values(storage.workspaces).flatMap(w=>Object.values(w.drawings).flat());});
 const anchor=async(index=0)=>{const item=(await read())[index];return page.evaluate(item=>{const {chart,main,bars}=window.__drawingTest,box=document.getElementById('terminal-chart').getBoundingClientRect();return {x:box.x+chart.timeScale().logicalToCoordinate(window.TerminalAnalysis.timeToLogical(bars,item.a.time,300)),y:box.y+main.priceToCoordinate(item.a.price)};},item);};
 const drag=async()=>{const point=await anchor();await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x,point.y+12,{steps:4});await page.mouse.up();};
 await page.locator('[data-drawing="long-position"]').click();await page.locator('#terminal-chart').click({position:{x:320,y:150}});await page.locator('#terminal-position-plan').waitFor();
 await page.locator('#terminal-plan-details > summary').click();await page.locator('#terminal-plan-volume').fill('0.02');await page.locator('#terminal-plan-form button[type=submit]').click();assert.equal((await read())[0].volume,.02);
 await page.locator('#terminal-undo').click();assert.equal((await read())[0].volume,.01);await page.locator('#terminal-redo').click();assert.equal((await read())[0].volume,.02);
 // Reselect via chart; locked objects remain selectable while the chart can pan.
 let point=await anchor();await page.mouse.click(point.x,point.y);await page.locator('#terminal-lock-drawing').click();assert.equal((await read())[0].locked,true);assert.equal(await page.locator('#terminal-plan-entry').isDisabled(),true);
 const locked=await read();await drag();assert.deepEqual(await read(),locked,'locked anchors cannot move');await page.locator('#terminal-delete-drawing').isDisabled().then(value=>assert.equal(value,true));
 await page.locator('#terminal-lock-drawing').click();const beforeDrag=await read();await drag();assert.notDeepEqual(await read(),beforeDrag);await page.locator('#terminal-undo').click();assert.deepEqual(await read(),beforeDrag,'one undo restores one completed drag');await page.locator('#terminal-redo').click();assert.notDeepEqual(await read(),beforeDrag);
 point=await anchor();await page.mouse.click(point.x,point.y,{button:'right'});await page.locator('[data-drawing-action=duplicate]').click();assert.equal((await read()).length,2);assert.equal((await read())[1].locked,false);
 await page.locator('#terminal-chart').focus();await page.keyboard.press('Shift+F10');await page.locator('[data-drawing-action=lock]').click();assert.equal((await read())[1].locked,true);
 await page.locator('#terminal-clear').click();assert.equal((await read()).length,1);assert.equal((await read())[0].locked,true);await page.locator('#terminal-undo').click();assert.equal((await read()).length,2);
 await page.locator('#terminal-chart').focus();await page.keyboard.press('Control+z');assert.equal((await read())[1].locked,false);await page.keyboard.press('Control+y');assert.equal((await read())[1].locked,true);
 await page.locator('#terminal-analysis-menu > summary').click();await page.locator('[data-analysis-preset=structure]').click();
 await page.locator('#terminal-interval-favorites [data-interval=H1]').click();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('1h'));
 await page.locator('#terminal-analysis-menu > summary').click();await page.locator('[data-analysis-preset=levels]').click();
 await page.locator('#terminal-interval-favorites [data-interval=M5]').click();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('5m'));assert.equal(await page.locator('#terminal-analysis-enabled').isChecked(),true);assert.equal(await page.locator('#terminal-analysis-key-levels').isChecked(),false);
 await page.reload();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('5m'));assert.equal(await page.locator('#terminal-analysis-enabled').isChecked(),true);assert.equal((await read())[1].locked,true,'locks survive reload');
 await page.locator('#terminal-interval-favorites [data-interval=H1]').click();await page.waitForFunction(()=>document.getElementById('terminal-chart-title').textContent.includes('1h'));assert.equal(await page.locator('#terminal-analysis-key-levels').isChecked(),true);assert.equal(await page.locator('#terminal-analysis-enabled').isChecked(),false);
 const response=await context.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{}}),feed=await response.json();assert.equal(feed.sent,0);assert.equal(feed.previews,0);assert.deepEqual(errors,[]);
 console.log('Drawing convenience browser passed: numeric/drag Undo+Redo, locks/panning, duplicate/context menu, keyboard, protected Clear, persistence and timeframe analysis preferences; no orders.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
