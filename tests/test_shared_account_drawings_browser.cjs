const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright');
async function run(){
 const root=path.resolve(__dirname,'..'),url='http://127.0.0.1:18983';let browser;
 const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['-B','tests/monitor_browser_server.py','--port','18983'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']});
 try{
  await new Promise((resolve,reject)=>{server.stdout.on('data',c=>{if(c.toString().includes(url))resolve();});server.on('error',reject);setTimeout(()=>reject(Error('Fixture timeout')),15000).unref();});
  browser=await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--disable-gpu']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],writes=[];let account='123';page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/preview|submit|\/start$/.test(new URL(r.url()).pathname))writes.push(r.url());});
  await page.addInitScript(()=>{
   const key='tradetrace.terminal.v2';if(localStorage.getItem(key))return;
   const a=JSON.stringify(['Test-Demo','123']),b=JSON.stringify(['Test-Demo','456']),first={type:'level',a:{time:1700000000,price:1.102},text:'First account'},second={type:'level',a:{time:1700000000,price:1.1025},text:'Second account'};
   localStorage.setItem(key,JSON.stringify({workspaces:{[a]:{watch:['EURUSD'],watchGroups:[{id:'fx',name:'Forex'}],watchGroupBySymbol:{EURUSD:'fx'},watchFlags:{EURUSD:'red'},drawings:{[JSON.stringify([a,'EURUSD','M5'])]:[first]},views:{},alerts:[]},[b]:{watch:['GBPUSD','UNKNOWNc'],watchGroups:[{id:'fx',name:'Other'}],watchGroupBySymbol:{GBPUSD:'fx',UNKNOWNc:'fx'},watchFlags:{UNKNOWNc:'green'},drawings:{[JSON.stringify([b,'EURUSD'])]:[first,second]},views:{},alerts:[]}}}));
  });
  await page.route('**/terminal.js',route=>route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(root,'static/terminal.js'),'utf8').replace('    const line=(name,color','    window.__accountDrawings=currentDrawings;\n    const line=(name,color')}));
  await page.route('**/api/terminal/quotes',route=>route.fulfill({json:{account,server:'Test-Demo',quotes:{EURUSD:{bid:1.103,ask:1.1031,time:Date.now()/1000}}}}));
  const ready=()=>page.waitForFunction(value=>document.querySelector('#terminal-account').textContent.includes(value)&&document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'),account);
  await page.goto(url);await page.locator('#nav-terminal').click();await ready();
  const read=()=>page.evaluate(()=>window.__accountDrawings());
  const migrated=await read();assert.equal(migrated.length,2);assert.deepEqual(migrated.map(d=>d.text),['First account','Second account']);
  const watch=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tradetrace.terminal.v2')).sharedWatchlist);
  assert.deepEqual((await watch()).watch,['EURUSD','GBPUSD','UNKNOWNc']);assert.deepEqual((await watch()).watchGroups.map(g=>g.name),['Forex','Other']);
  assert.equal(await page.getByRole('button',{name:'Select UNKNOWNc',exact:true}).isDisabled(),true,'Symbols unavailable on this broker stay in the global list');
  const token=await page.locator('meta[name=replay-token]').getAttribute('content');
  const switchAccount=async value=>{account=value;const response=await page.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:{account}});assert.equal(response.status(),200);await page.locator('#terminal-start').click();await ready();};
  await switchAccount('456');assert.deepEqual(await read(),migrated);
  await page.getByRole('button',{name:'Actions for group Forex',exact:true}).click();await page.getByRole('menuitem',{name:'Rename group',exact:true}).click();await page.getByRole('textbox',{name:'Group name',exact:true}).fill('Main pairs');await page.getByRole('button',{name:'Save group',exact:true}).click();
  await page.locator('[data-drawing="level"]').click();await page.locator('#terminal-chart').click({position:{x:200,y:120}});const updated=await read();assert.equal(updated.length,3);
  await switchAccount('789');assert.deepEqual(await read(),updated,'Third account sees new drawings');
  assert.deepEqual((await watch()).watchGroups.map(g=>g.name),['Main pairs','Other']);assert.equal((await watch()).watchFlags.UNKNOWNc,'green');
  await switchAccount('123');assert.deepEqual(await read(),updated,'First account sees edits from the second account');
  await page.reload();await page.locator('#nav-terminal').click();await ready();assert.deepEqual(await read(),updated,'Shared drawings survive reload');
  assert.deepEqual((await watch()).watchGroups.map(g=>g.name),['Main pairs','Other'],'Global groups survive reload');
  await page.getByRole('button',{name:'Actions for UNKNOWNc',exact:true}).click();await page.getByRole('menuitem',{name:'Remove from watchlist',exact:true}).click();
  await page.locator('#terminal-clear').click();assert.deepEqual(await read(),[]);
  await switchAccount('456');assert.deepEqual(await read(),[],'Deleted drawings do not reappear from legacy account copies');
  assert.equal((await watch()).watch.includes('UNKNOWNc'),false,'Removed global symbols do not return from old account watchlists');
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);console.log('Shared drawings passed: legacy merge/deduplication, three accounts, edits, reload and deletion without resurrection. No broker orders.');
 }finally{await browser?.close();if(server.exitCode===null&&server.signalCode===null){const stopped=once(server,'exit');server.kill();await stopped;}}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
