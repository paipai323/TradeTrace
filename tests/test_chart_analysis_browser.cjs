const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),playwright=require('playwright');
const root=path.resolve(__dirname,'..'),port=18904,url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.TRADETRACE_TEST_PYTHON,['tests/monitor_browser_server.py','--port',String(port)],{cwd:root,env:{...process.env,TRADETRACE_TEST_EXTERNAL:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let browser;
(async()=>{
 await new Promise((resolve,reject)=>{server.stdout.on('data',s=>{if(s.toString().includes('http://'))resolve();});server.stderr.on('data',s=>process.stderr.write(s));server.on('error',reject);setTimeout(()=>reject(Error('Fixture startup timeout')),15000).unref();});
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
 browser=await playwright.chromium.launch({headless:true,executablePath,args:['--disable-gpu']});const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 // Observe chart coordinates through test-only instrumentation of the served script.
 await context.route('**/terminal.js',async route=>{const response=await route.fetch();const source=await response.text();await route.fulfill({response,body:source.replace('    const line=(name,color',"    window.__analysisTestChart={chart,main};\n    const line=(name,color")});});
 await context.route('**/api/terminal/market',async route=>{const response=await route.fetch(),body=route.request().postDataJSON();if(['D1','W1'].includes(body.timeframe)){const data=await response.json();data.bars[data.bars.length-2][2]=1.3;await route.fulfill({response,json:data});}else await route.fulfill({response});});
 await context.addInitScript(()=>localStorage.setItem('tradetrace.last-view','terminal'));await page.goto(url);await page.locator('#nav-terminal').click();await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));

 const token=await page.locator('meta[name=replay-token]').getAttribute('content');
 const post=async(body)=>{const response=await context.request.post(url+'/api/test/feed',{headers:{'X-Replay-Token':token},data:body});assert.equal(response.status(),200);return response.json();};
 const end=Math.floor(Date.now()/300000)*300000;
 const bars=Array.from({length:300},(_,i)=>{const close=1.1+i*.00002+Math.sin(i*.55)*.001;return [end-(299-i)*300000,close-.00001,close+.00004,close-.00005,close,100];});
 await post({bars});await page.waitForTimeout(2200);
 await page.locator('#terminal-analysis-menu > summary').click();await page.locator('#terminal-analysis-enabled').check();
 await page.waitForFunction(()=>document.querySelector('#terminal-analysis-context').textContent.includes('299 completed candles'));
 await page.locator('#terminal-analysis-menu > summary').click();
 assert.ok(await page.locator('#terminal-analysis-events button').count()>0);
 const contextText=await page.locator('#terminal-analysis-context').textContent();assert.ok(contextText.includes('H4:'));
 const previous=await page.locator('#terminal-analysis-events').textContent(),originalLast=[...bars[299]];
 bars[299]=[end,2,10,.1,2,100];await post({bars});await page.waitForTimeout(2300);
 assert.equal(await page.locator('#terminal-analysis-events').textContent(),previous,'forming candle cannot change confirmed events');
 bars[299]=originalLast;await post({bars});await page.waitForTimeout(2300);
 await page.locator('#terminal-analysis-levels button').first().click();assert.equal(await page.locator('#terminal-analysis-details-body').isVisible(),false);assert.ok((await page.locator('#terminal-analysis-panel').boundingBox()).height<85,'analysis starts compact');await page.locator('#terminal-analysis-details-toggle').click();await page.locator('#terminal-analysis-condition').click();
 await page.locator('#terminal-setup-builder').waitFor({state:'visible'});assert.equal(await page.locator('#terminal-condition-list .terminal-condition-row').count(),1);
 await page.locator('#terminal-builder-close').click();await page.locator('#terminal-analysis-details-toggle').click();assert.equal(await page.locator('#terminal-analysis-details-body').isVisible(),false);
 const range=async()=>page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('tradetrace.terminal.v2'));const workspace=Object.values(saved.workspaces||{}).find(x=>Object.keys(x.views||{}).length);return Object.values(workspace.views)[0];});
 await page.locator('#terminal-fit').click();await page.waitForTimeout(600);const all=await range();
 await page.locator('#terminal-latest').click();await page.waitForTimeout(600);const latest=await range();assert.ok(latest.to-latest.from<all.to-all.from,'Latest must restore readable recent candles');
 await page.waitForTimeout(2200);const stable=await range();assert.ok(Math.abs((latest.to-latest.from)-(stable.to-stable.from))<1,'quote updates preserve view');
 await page.locator('#terminal-pane').screenshot({path:path.join(root,'work/chart-analysis-desktop.png')});
 await page.reload();await page.waitForFunction(()=>!document.querySelector('#terminal-analysis-panel').hidden);assert.equal(await page.locator('#terminal-analysis-enabled').isChecked(),true);
 await page.setViewportSize({width:390,height:844});await page.locator('#terminal-analysis-menu > summary').click();await page.locator('#terminal-analysis-enabled').uncheck();await page.locator('#terminal-analysis-key-levels').check();await page.keyboard.press('Escape');
 await page.waitForFunction(()=>document.querySelectorAll('.terminal-key-level-value').length===4);
 assert.equal(await page.locator('#terminal-analysis-summary').textContent(),'Previous broker day / week levels');assert.equal(await page.locator('#terminal-analysis-enabled').isChecked(),false);
 assert.equal(await page.locator('#terminal-analysis-levels button:not(.terminal-key-level-value)').count(),0);assert.equal(await page.locator('#terminal-analysis-condition').isVisible(),false);
 await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.terminal-key-level-value').length===4);assert.equal(await page.locator('#terminal-analysis-enabled').isChecked(),false);

 assert.ok((await page.locator('#terminal-analysis-panel').boundingBox()).height<140,'mobile analysis stays compact');assert.ok(await page.locator('#terminal-analysis-panel').evaluate(e=>e.scrollWidth<=e.clientWidth+1));await page.locator('#terminal-analysis-panel').screenshot({path:path.join(root,'work/chart-analysis-mobile.png')});
 const beforeLocate=await range();
 assert.ok(await page.evaluate(()=>{const {chart,main}=window.__analysisTestChart,y=main.priceToCoordinate(1.3);return y<0||y>chart.paneSize(0).height;}),'fixture level starts off-screen');
 await page.locator('.terminal-key-level-value').first().click();
 await page.waitForFunction(()=>{const {chart,main}=window.__analysisTestChart,y=main.priceToCoordinate(1.3);return y>=0&&y<=chart.paneSize(0).height;});

 assert.equal(await page.locator('.terminal-key-level-value').first().getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#terminal-analysis-reset-view').isVisible(),true);
 const afterLocate=await range();assert.deepEqual(afterLocate,beforeLocate,'locating a price must preserve time zoom');
 await page.locator('#terminal-analysis-reset-view').click();await page.waitForFunction(()=>window.__analysisTestChart.main.priceToCoordinate(1.3)<0);assert.equal(await page.locator('#terminal-analysis-reset-view').isVisible(),false);
 for(const preset of ['clean','structure','levels']){
  await page.locator('#terminal-analysis-menu > summary').click();await page.locator(`[data-analysis-preset="${preset}"]`).click();
  assert.equal(await page.locator('#terminal-analysis-enabled').isChecked(),preset==='structure');assert.equal(await page.locator('#terminal-analysis-key-levels').isChecked(),preset==='levels');
  assert.equal(await page.locator('#terminal-analysis-panel').isVisible(),preset!=='clean');
  if(preset==='clean'){await page.evaluate(()=>window.__analysisTestChart.main.priceScale().applyOptions({autoScale:false}));await page.waitForTimeout(2200);assert.equal(await page.evaluate(()=>window.__analysisTestChart.main.priceScale().options().autoScale),false,'clean chart polling must preserve manual price scaling');}
 }
 await page.locator('.terminal-key-level-value').first().click();await page.locator('#terminal-analysis-panel').screenshot({path:path.join(root,'work/chart-analysis-locate-mobile.png')});
 await page.locator('#terminal-analysis-hide').click();assert.equal(await page.locator('#terminal-analysis-panel').isVisible(),false);
 const feed=await post({});assert.equal(feed.sent,0);assert.equal(feed.previews,0);assert.deepEqual(errors,[]);
 console.log('Chart analysis browser passed: shared structure overlay, unfinished candle exclusion, draft-only shortcut, recent view, stable zoom, preferences, off-screen level location/reset, presets, mobile; no orders or previews.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
