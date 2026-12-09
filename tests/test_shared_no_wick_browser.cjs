const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18973,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));

 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
 const token=await page.locator('meta[name=replay-token]').getAttribute('content');const call=async(action,data={})=>{const r=await page.request.post(url+'/api/'+action,{headers:{'X-Replay-Token':token},data});assert.equal(r.status(),200);return r.json();};
 const config={shared:{timeframes:['M15'],direction:'BOTH'},symbols:[{symbol:'EURUSD',mode:'shared'},{symbol:'GBPUSD',mode:'custom',settings:{timeframes:['H1'],direction:'BEAR'}}],channels:{desktop:true,sound:false}};
 await call('no-wick-alerts/save',{expected_account:'123',expected_server:'Test-Demo',expected_terminal_data_path:'C:/MT5/data',config});
 await page.locator('#terminal-tools-menu > summary').click();await page.locator('#terminal-no-wick-alerts-tools').click();await page.waitForFunction(()=>document.querySelectorAll('#no-wick-alerts-symbols .nw-symbol').length===2);
 await call('test/feed',{account:'456',alert_symbols:['EURUSDc']});await page.waitForFunction(()=>document.querySelector('#no-wick-alerts-connection').textContent.includes('456'));
 assert.equal(await page.locator('#no-wick-alerts-symbols .nw-symbol').count(),2);assert.match(await page.locator('[data-nw-symbol=EURUSD]').textContent(),/Uses EURUSDc/);assert.match(await page.locator('[data-nw-symbol=GBPUSD]').textContent(),/Unavailable.*kept/);
 await page.locator('#no-wick-alerts-start').click();await page.waitForFunction(()=>document.querySelector('#no-wick-alerts-active').textContent.includes('running'));
 let state=await call('no-wick-alerts/status');assert.deepEqual(state.config.symbols,config.symbols);assert.deepEqual(state.state.pairs.map(p=>p.symbol),['EURUSDc']);
 await page.locator('[data-nw-symbol=EURUSD] [data-nw-mode]').selectOption('custom');
 await page.locator('#no-wick-alerts-sound').check();
 await call('test/feed',{account:'789',alert_symbols:['EURUSD','GBPUSD']});await page.waitForFunction(()=>document.querySelector('#no-wick-alerts-connection').textContent.includes('789'));
 assert.equal(await page.locator('#no-wick-alerts-symbols .nw-symbol').count(),2);assert.equal(await page.locator('[data-nw-symbol=GBPUSD] [data-nw-mode]').inputValue(),'custom');assert.equal(await page.locator('[data-nw-symbol=EURUSD] [data-nw-mode]').inputValue(),'custom','Unsaved shared edits survive switching accounts');
 assert.equal(await page.locator('#no-wick-alerts-sound').isChecked(),true,'Unsaved notification channel choices survive switching accounts');
 assert.deepEqual(errors,[]);console.log('Shared No Wick list browser passed: account switches preserve selections/custom settings, cent aliases resolve, unavailable symbols stay saved; fake broker only.');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();server.kill();});
