const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18905,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));

 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 const token=await page.locator('meta[name=replay-token]').getAttribute('content');
 const readDrawings=()=>page.evaluate(()=>{const storage=JSON.parse(localStorage.getItem('tradetrace.terminal.v2'));return Object.values(storage.workspaces).flatMap(w=>Object.values(w.drawings).flat());});
 const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const openProperties=async()=>{await page.locator('#terminal-chart').focus();await page.keyboard.press('Shift+F10');await page.getByRole('menuitem',{name:'Properties',exact:true}).click();};
 for(const type of ['long-position','short-position']){
  const before=await page.locator('#terminal-chart').boundingBox();
  await page.locator(`[data-drawing="${type}"]`).click();await page.locator('#terminal-chart').click({position:{x:320,y:150}});await settle();
  assert.equal(await page.locator('#terminal-position-plan').isVisible(),false,'Selection does not open properties');
  const selected=await page.locator('#terminal-chart').boundingBox();assert.ok(Math.abs(before.height-selected.height)<1&&Math.abs(before.y-selected.y)<1,'Selection keeps chart geometry');
  await openProperties();assert.equal(await page.locator('#terminal-position-plan').evaluate(n=>n.open),true);
  const opened=await page.locator('#terminal-chart').boundingBox();assert.ok(Math.abs(selected.height-opened.height)<1,'Properties do not resize chart');
  await page.locator('#terminal-plan-volume').fill('0.02');await page.locator('#terminal-plan-form button[type=submit]').click();assert.equal((await readDrawings()).at(-1).volume,.02);
  await page.locator('#terminal-position-plan').screenshot({path:path.join(root,'work/properties-'+type+'.png')});
  const count=(await readDrawings()).length,plan=(await readDrawings()).at(-1);await page.locator('#terminal-plan-ticket').click();
  assert.equal(await page.locator('#terminal-order-kind').inputValue(),'PENDING','Copy uses the planned entry as a pending order');
  assert.equal(Number(await page.locator('#terminal-order-price').inputValue()),plan.a.price);
  assert.equal(Number(await page.locator('#terminal-sl').inputValue()),plan.c.price);assert.equal(Number(await page.locator('#terminal-tp').inputValue()),plan.b.price);
  assert.equal(await page.locator('#terminal-position-plan').isVisible(),false);assert.equal((await readDrawings()).length,count);
  await page.locator('[data-ticket-remove="order-price"]').click();
 }
 assert.ok((await page.locator('.terminal-chart-heading').boundingBox()).height<=48,'Desktop chart metadata stays compact');
 await page.screenshot({path:path.join(root,'work/compact-header-desktop.png')});
 await page.setViewportSize({width:390,height:844});await page.locator('[data-drawing="long-position"]').scrollIntoViewIfNeeded();await page.locator('[data-drawing="long-position"]').click();await page.locator('#terminal-chart').click({position:{x:160,y:40}});await settle();
 assert.equal(await page.locator('#terminal-position-plan').isVisible(),false);await openProperties();assert.ok(await page.locator('#terminal-plan-form').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
 await page.keyboard.press('Escape');assert.equal(await page.locator('#terminal-position-plan').isVisible(),false);
 const response=await context.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{}}),feed=await response.json();assert.equal(feed.sent,0);assert.equal(feed.previews,0);assert.deepEqual(errors,[]);
 console.log('Properties browser passed: selection preserves chart, explicit properties dialog, numeric edits, Close/Escape, mobile; no orders.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
