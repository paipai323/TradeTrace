const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18971,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));

 await context.route('**/terminal.js',async route=>{const source=fs.readFileSync(path.join(root,'static/terminal.js'),'utf8');await route.fulfill({contentType:'text/javascript',body:source.replace('    const line=(name,color',"    window.__ticketTest={chart,main,get drag(){return orderDrag;},get tool(){return tool;}};\n    const line=(name,color")});});
 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 await page.locator('#terminal-condition-sizing').selectOption('MANUAL');await page.locator('[data-ticket-side=SELL]').click();await page.locator('[data-ticket-mode=MARKET]').click();await page.locator('#terminal-sl').fill('1.10325');await page.locator('#terminal-tp').fill('1.10285');
 const token=await page.locator('meta[name=replay-token]').getAttribute('content');
 const positions=[{ticket:'42',symbol:'EURUSD',type:1,volume:.39,price_open:1.103,price_current:1.1031,sl:1.10415,tp:1.10186,profit:-3.65}];
 await page.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{positions}});await page.locator('[data-edit-position="42"]').click();
 // Existing SL/TP may be far outside the candle range. Their labels are
 // pinned to the edge, but dragging must start at their real prices.
 const range=await page.evaluate(()=>{const {chart,main}=window.__ticketTest;return {top:main.coordinateToPrice(0),bottom:main.coordinateToPrice(chart.paneSize(0).height)};});
 const span=range.top-range.bottom;
 await page.locator('#terminal-sl').fill((range.top+span*.5).toFixed(5));await page.locator('#terminal-tp').fill((range.bottom-span*.5).toFixed(5));
 for(const field of ['sl','tp']){
  const grip=await page.locator('[data-ticket-grip="'+field+'"]').boundingBox(),chartBox=await page.locator('#terminal-chart').boundingBox(),before=Number(await page.locator('#terminal-'+field).inputValue());
  const sx=grip.x+grip.width/2,sy=grip.y+grip.height/2;
  await page.mouse.move(sx,sy);await page.mouse.down();await page.mouse.move(sx+15,sy);
  assert.ok(Math.abs(Number(await page.locator('#terminal-'+field).inputValue())-before)<.000011,'off-screen '+field+' must not jump to a visible price');
  const dy=field==='sl'?-80:80;
  const expected=await page.evaluate(({before,start,end})=>before+window.__ticketTest.main.coordinateToPrice(end)-window.__ticketTest.main.coordinateToPrice(start),{before,start:sy-chartBox.y,end:sy-chartBox.y+dy});
  await page.mouse.move(sx+15,sy+dy,{steps:10});await page.mouse.up();
  assert.ok(Math.abs(Number(await page.locator('#terminal-'+field).inputValue())-expected)<.000011,'off-screen '+field+' continues beyond the pane edge without changing the viewport');
 }
 for(const side of ['SELL'])for(const tool of ['cursor'])for(const field of ['sl','tp']){
  await page.locator('#terminal-sl').fill(side==='SELL'?'1.10325':'1.10285');await page.locator('#terminal-tp').fill(side==='SELL'?'1.10285':'1.10335');
  await page.locator('[data-drawing='+tool+']').click();
  const grip=await page.locator('[data-ticket-grip="'+field+'"]').boundingBox();const rect=await page.locator('#terminal-chart').boundingBox();const before=Number(await page.locator('#terminal-'+field).inputValue());
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();
  const selected=await page.evaluate(()=>({field:window.__ticketTest.drag?.field,tool:window.__ticketTest.tool}));assert.equal(selected.field,field,'label must select the requested protection level');assert.equal(selected.tool,'cursor','ticket dragging takes priority over drawing tools');
  const up=side==='SELL'?field==='sl':field==='tp';
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2+(up?-100:100),{steps:15});await page.waitForTimeout(2400);await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2+(up?-180:180),{steps:15});await page.mouse.up();
  const after=Number(await page.locator('#terminal-'+field).inputValue());assert.ok(up?after>before:after<before,side+' '+field+' must continue moving outward after '+tool);assert.equal(await page.locator('#terminal-order-kind').inputValue(),'MARKET','protection drag preserves market order mode');
 }
 assert.deepEqual(errors,[]);console.log('Ticket protection drag browser passed; no orders sent.');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();server.kill();});
