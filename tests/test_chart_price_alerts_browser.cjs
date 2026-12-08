const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright');
async function run(){
 const root=path.resolve(__dirname,'..'),url='http://127.0.0.1:18947';let browser;
 const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['-B','tests/monitor_browser_server.py','--port','18947'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']});
 try{
  await new Promise((resolve,reject)=>{server.stdout.on('data',c=>{if(c.toString().includes(url))resolve();});server.on('error',reject);setTimeout(()=>reject(Error('Fixture timeout')),15000).unref();});
  browser=await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--disable-gpu']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/preview|submit|\/start$/.test(new URL(r.url()).pathname))writes.push(r.url());});
  await page.route('**/terminal.js',route=>{const source=fs.readFileSync(path.join(root,'static/terminal.js'),'utf8');return route.fulfill({contentType:'text/javascript',body:source.replace('    const line=(name,color','    window.__alertTest={chart,main,hits:()=>[...priceAlertHits],check:()=>checkAlerts(),alerts:()=>state.alerts,setQuotes:q=>{quotes=q;}};\n    const line=(name,color')});});
  await page.route('**/api/terminal/quotes',route=>route.fulfill({json:{account:'123',server:'Test-Demo',quotes:{EURUSD:{bid:1.103,ask:1.1031,time:0}}}}));
  await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
  await page.evaluate(()=>{for(const [field,value] of [['sl','1.1028'],['tp','1.1032']]){const input=document.querySelector('#terminal-'+field);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}});
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-ticket-grip="sl"], [data-ticket-grip="tp"]')].length===2&&[...document.querySelectorAll('[data-ticket-grip="sl"], [data-ticket-grip="tp"]')].every(n=>/\d+\.\d pips/.test(n.textContent)));
  assert.match(await page.locator('[data-ticket-grip="sl"]').textContent(), /3\.0 pips/);
  assert.match(await page.locator('[data-ticket-grip="tp"]').textContent(), /1\.0 pips/);
  for(const [field,initial] of [['sl',1.1028],['tp',1.1032]]){
   await page.locator(`[data-ticket-grip="${field}"]`).click();
   const key=field==='sl'?'ArrowDown':'ArrowUp',opposite=field==='sl'?'ArrowUp':'ArrowDown';
   await page.keyboard.press(key);
   assert.equal(Number(await page.locator('#terminal-'+field).inputValue()),Number((initial+(field==='sl'?-.0001:.0001)).toFixed(5)),'One arrow press moves the selected protection level by one pip');
   await page.keyboard.press(opposite);assert.equal(Number(await page.locator('#terminal-'+field).inputValue()),initial);
  }
  await page.locator('[data-ticket-grip="order-price"]').click();await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#terminal-order-kind').inputValue(),'PENDING');
  assert.equal(Number(await page.locator('#terminal-order-price').inputValue()),1.103);
  await page.locator('[data-ticket-remove="order-price"]').click();
  await page.locator('#terminal-sidebar-tab-order').waitFor({state:'visible',timeout:3000});
  assert.equal(await page.locator('#terminal-preview').isVisible(),true,'Normal order review is available directly');
  assert.equal(await page.locator('#terminal-condition-start').isVisible(),false,'Normal orders have no condition controls');
  assert.equal(await page.locator('#terminal-builder-open').isVisible(),false);
  await page.locator('#terminal-sidebar-tab-setups').click();assert.equal(await page.locator('#terminal-builder-open').isVisible(),true);assert.equal(await page.locator('#terminal-preview').isVisible(),false);
  await page.locator('#terminal-builder-open').click();await page.locator('#terminal-setup-builder').waitFor({state:'visible'});
  await page.evaluate(()=>{const input=document.querySelector('#terminal-auto-plan-enabled');input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.locator('#terminal-setup-builder').press('Escape');
  await page.locator('#terminal-sidebar-tab-order').click();assert.equal(await page.locator('#terminal-preview').isVisible(),true);assert.equal(await page.locator('#terminal-condition-start').isVisible(),false);
  assert.equal(await page.locator('#terminal-condition-sizing').isEnabled(),true,'Setup automatic plan cannot disable normal order sizing');
  await page.locator('#terminal-condition-sizing').selectOption('AUTO_05');assert.equal(await page.locator('#terminal-condition-sizing').inputValue(),'AUTO_05');
  await page.locator('#terminal-condition-sizing').selectOption('AUTO_25',{timeout:3000});assert.equal(await page.locator('#terminal-volume').isDisabled(),true,'Percentage sizing calculates lots');
  await page.locator('#terminal-condition-sizing').selectOption({label:'Manual lots'});assert.equal(await page.locator('#terminal-volume').isEnabled(),true,'Manual sizing lets you enter lots');
  await page.locator('[data-ticket-mode="MARKET"]').click();await page.locator('#terminal-volume').fill('0.01');await page.locator('#terminal-sl').fill('1.1028');await page.locator('#terminal-tp').fill('1.1032');
  await page.locator('#terminal-preview').click();await page.locator('#terminal-submit').waitFor({state:'visible'});
  assert.equal(writes.some(url=>/submit|\/start$/.test(new URL(url).pathname)),false,'Normal review does not start conditions or send an order');
  await page.screenshot({path:path.join(root,'work/simple-normal-order.png')});
  await page.locator('#terminal-sidebar-tab-setups').click();await page.screenshot({path:path.join(root,'work/separate-setups-tab.png')});await page.locator('#terminal-sidebar-tab-order').click();
  writes.length=0;await page.locator('[data-ticket-remove="order-price"]').click();
  const chart=page.locator('#terminal-chart'),read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tradetrace.terminal.v2')).workspaces['["Test-Demo","123"]'].alerts);
  const settled=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const viewport=()=>page.evaluate(()=>({range:window.__alertTest.chart.timeScale().getVisibleLogicalRange(),price:window.__alertTest.main.priceScale().getVisibleRange()}));
  const point=async id=>page.evaluate(id=>{const {main,hits}=window.__alertTest,box=document.querySelector('#terminal-chart').getBoundingClientRect(),alert=JSON.parse(localStorage.getItem('tradetrace.terminal.v2')).workspaces['["Test-Demo","123"]'].alerts.find(a=>a.id===id);return {x:box.x+250,y:box.y+main.priceToCoordinate(alert.price),box:box.toJSON(),hit:hits().find(([key])=>key===id)?.[1]};},id);
  const create=async y=>{await chart.scrollIntoViewIfNeeded();const box=await chart.boundingBox();await page.mouse.click(box.x+250,box.y+y,{button:'right'});await page.getByRole('menuitem',{name:/^Add alert at /}).click();await settled();return (await read()).at(-1);};
  const before=await viewport(),first=await create(80);assert.equal(first.direction,first.price>=1.103?'above':'below');assert.equal(first.symbol,'EURUSD');assert.equal(first.fired,null);assert.equal((await read()).length,1);
  assert.deepEqual(await viewport(),before,'Adding an alert preserves chart viewport');
  let p=await point(first.id);assert.ok(p.hit,'Alert has a visible chart label');
  await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x,p.y+40,{steps:6});await page.mouse.up();await settled();const moved=(await read())[0];assert.notEqual(moved.price,first.price);assert.equal(moved.direction,moved.price>=1.103?'above':'below');
  p=await point(first.id);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x,p.y-20,{steps:4});await page.evaluate(()=>{const t=window.__alertTest,preview=t.alerts()[0];t.setQuotes({EURUSD:{bid:preview.price,time:Date.now()/1000}});t.check();});assert.equal(await page.evaluate(()=>window.__alertTest.alerts()[0].fired),null,'Fresh quotes cannot trigger an unfinished drag');assert.equal((await read())[0].price,moved.price,'An unfinished drag is not persisted by quote checks');await page.evaluate(()=>window.__alertTest.setQuotes({EURUSD:{bid:1.103,time:0}}));await page.keyboard.press('Escape');await page.mouse.up();assert.equal((await read())[0].price,moved.price,'Escape restores an alert edit');
  p=await point(first.id);await page.mouse.click(p.x,p.y,{button:'right'});await page.getByRole('menuitem',{name:'Cancel alert',exact:true}).click();assert.equal((await read()).length,0);
  const second=await create(110);p=await point(second.id);await page.mouse.click(p.box.x+p.hit.cancelX+12,p.box.y+p.hit.y+11);assert.equal((await read()).length,0,'Chart × cancels the alert');
  const third=await create(140);await page.locator(`[data-price-alert="${third.id}"] button`).click();assert.equal((await read()).length,0,'Sidebar cancel still works');
  await create(120);await page.screenshot({path:path.join(root,'work/chart-price-alerts.png')});
  await page.locator('#terminal-practice').click();await settled();assert.deepEqual(await page.evaluate(()=>window.__alertTest.hits()),[],'Live alert lines are hidden in replay');
  assert.deepEqual(writes,[],'Chart alerts never submit orders or start automation');assert.deepEqual(errors,[]);
  console.log('Chart price alerts passed: right-click creation, inferred trigger, visible labels, drag/Escape, context/×/sidebar cancellation, stable viewport and replay isolation.');
 }finally{await browser?.close();if(server.exitCode===null&&server.signalCode===null){const stopped=once(server,'exit');server.kill();await stopped;}}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
