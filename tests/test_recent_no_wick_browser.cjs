const assert=require('node:assert/strict'),path=require('node:path'),{spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright');
async function run(){
 const root=path.resolve(__dirname,'..'),url='http://127.0.0.1:18944';let browser;
 const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['-B','tests/monitor_browser_server.py','--port','18944'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']});
 try{
  await new Promise((resolve,reject)=>{server.stdout.on('data',c=>{if(c.toString().includes(url))resolve();});server.on('error',reject);setTimeout(()=>reject(Error('Fixture timeout')),15000).unref();});
  browser=await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--disable-gpu']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],actions=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem('tradetrace.terminal.v2',JSON.stringify({workspaces:{'["Test-Demo","123"]':{watch:['EURUSD','GBPUSD'],watchGroups:[{id:'fx',name:'Forex',collapsed:true}],watchGroupBySymbol:{EURUSD:'fx',GBPUSD:'fx'},drawings:{},views:{},alerts:[]}}})));
  const connection={connected:true,account:'123',server:'Test-Demo',terminal_data_path:'C:/MT5/data',message:'Connected'};let polls=0,otherAccount=false,newAlert=false;
  const now=Date.now(),event={...connection,type:'detected',symbol:'EURUSD',timeframe:'M15',direction:'BULL',at:now-120000,candle:now-900000,message:'EURUSD alert'};
  await page.route('**/api/no-wick-alerts/**',async route=>{
   const action=new URL(route.request().url()).pathname.split('/').at(-1);actions.push(action);
   if(action==='drawings'){await route.fulfill({json:{saved:true,count:0}});return;}polls++;
   await route.fulfill({json:{connection:{...connection,account:otherAccount?'999':'123'},state:{phase:'running',revision:'r1',queued:0,pairs:[],events:[...(newAlert?[{...event,timeframe:'H4',at:now}]:[]),event,{...event,symbol:'GBPUSD',timeframe:'H1',direction:'BEAR',at:now-60000},{...event,at:now-180000},{...event,account:'999'},{...event,type:'test_requested'},{...event,symbol:'EXPIRED',at:now-86400001}]},config:{shared:{timeframes:['M15'],direction:'BOTH'},symbols:[],channels:{desktop:true,sound:true,telegram:false}},symbols:['EURUSD','GBPUSD'],frames:['M15','H1']}});
  });
  await page.goto(url);await page.locator('#nav-terminal').click();
  const recent=page.locator('.terminal-recent-no-wick-row');await recent.first().waitFor();
  assert.equal(await page.locator('#no-wick-alerts-dialog').isVisible(),false,'Recent alerts load with settings closed');
  assert.equal(await recent.count(),2,'Tests, old/other-account events and duplicates are excluded');assert.equal(await recent.first().locator('strong').textContent(),'GBPUSD');
  assert.equal(await page.getByRole('button',{name:'Expand group Forex',exact:true}).count(),1,'Recent list works with collapsed groups');
  await page.getByRole('button',{name:'Expand group Forex',exact:true}).click();
  assert.match(await page.locator('[data-watch-alert="EURUSD"]').textContent(),/↑ M15/);
  await recent.first().click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('GBPUSD · 1h'));
  assert.equal(await page.locator('#terminal-symbol').inputValue(),'GBPUSD');assert.equal(await page.locator('#terminal-timeframe').inputValue(),'H1');
  await page.getByRole('button',{name:'Flag EURUSD: no flag',exact:true}).click();
  const item=page.getByRole('menuitem',{name:'Red flag',exact:true});await item.focus();const previousPolls=polls;
  await page.waitForTimeout(3300);assert.ok(polls>previousPolls);assert.equal(await item.evaluate(n=>n===document.activeElement),true,'Status polling preserves watchlist menu focus');await page.keyboard.press('Escape');
  await recent.first().focus();await page.evaluate(()=>{window.focusedRecent=document.activeElement;});newAlert=true;await page.waitForFunction(()=>document.querySelectorAll('.terminal-recent-no-wick-row').length===3);assert.equal(await page.evaluate(()=>window.focusedRecent===document.activeElement),true,'A new alert preserves focus on a retained recent item');
  await page.screenshot({path:path.join(root,'work/recent-no-wick-desktop.png')});
  otherAccount=true;await page.waitForTimeout(2600);assert.equal(await recent.count(),3,'Recent detections remain visible after switching accounts');assert.equal(await page.locator('[data-watch-alert="EURUSD"]').isVisible(),true);
  assert.match(await recent.first().textContent(),/Test-Demo \/ 123/,'Original detection account remains visible');
  otherAccount=false;await recent.first().waitFor();
  await page.locator('#terminal-practice').click();assert.equal(await page.locator('#terminal-recent-no-wick').isVisible(),false,'Live alerts are hidden in replay');assert.equal(await page.locator('[data-watch-alert="EURUSD"]').isVisible(),false);await page.locator('#terminal-practice').click();
  assert.ok(actions.every(action=>['status','drawings'].includes(action)),'Feature only reads status or saves local drawing copies; never starts monitoring or sends tests');assert.deepEqual(errors,[]);
  console.log('Recent No Wick passed: closed-dialog polling, recency/order/deduplication, list navigation, badges, collapsed groups, account isolation, focus and replay.');
 }finally{await browser?.close();if(server.exitCode===null&&server.signalCode===null){const stopped=once(server,'exit');server.kill();await stopped;}}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
