const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18969,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await context.addInitScript(()=>{
  localStorage.setItem('tradetrace.last-view','terminal');
  localStorage.setItem('tradetrace.terminal.v2',JSON.stringify({sharedDrawings:{'["shared","EURUSD"]':[{type:'level',a:{time:1790000000,price:1.1},color:'#ff0000',text:'Support'}],'["demo","EURUSD","replay",1]':[{type:'level',a:{time:1790000000,price:1.2},text:'Practice only'}]}}));
 });
 const synced=()=>page.waitForResponse(r=>r.url().endsWith('/api/no-wick-alerts/drawings')&&r.request().method()==='POST');
 let response=synced();await page.goto(url);await page.locator('#nav-terminal').click();response=await response;
 assert.equal(response.status(),200);assert.equal((await response.json()).saved,true);
 let payload=response.request().postDataJSON();assert.deepEqual(Object.keys(payload.drawings),['EURUSD']);assert.equal(payload.drawings.EURUSD[0].text,'Support');assert.equal(payload.drawings.EURUSD[0].color,'#ff0000');
 await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 response=synced();await page.locator('#terminal-clear').click();response=await response;payload=response.request().postDataJSON();assert.equal(payload.drawings.EURUSD.length,0);assert.equal((await response.json()).count,0);
 response=synced();await page.locator('[data-drawing="level"]').click();await page.locator('#terminal-chart').click({position:{x:300,y:150}});response=await response;assert.equal(response.request().postDataJSON().drawings.EURUSD.length,1);assert.equal((await response.json()).count,1);
 assert.deepEqual(errors,[]);console.log('Notification drawings browser passed: existing drawings, colors, replay exclusion, clear and new drawing sync; fake broker only.');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();server.kill();});
