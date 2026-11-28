const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright');
async function run(){
  const root=path.resolve(__dirname,'..'),port=18978,url='http://127.0.0.1:'+port;
  const server=spawn(process.env.TRADETRACE_TEST_PYTHON||'python',['-B','tests/monitor_browser_server.py','--port',String(port)],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']});let browser;
  try{
    await new Promise((resolve,reject)=>{server.stdout.on('data',c=>{if(c.toString().includes(url))resolve();});server.on('error',reject);setTimeout(()=>reject(Error('Fixture timeout')),15000).unref();});
    const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    browser=await chromium.launch({headless:true,executablePath:fs.existsSync(edge)?edge:undefined,args:['--disable-gpu','--disable-crashpad-for-testing']});
    const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],pages=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/terminal.js',route=>route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(root,'static/terminal.js'),'utf8').replace('    const line=(name,color','    window.__liveHistoryTest={chart,main};\n    const line=(name,color')}));
    let mode='page',hold=true,release,signal;
    const expectedPage=()=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Live chart did not request older candles')),5000);signal=()=>{clearTimeout(timer);signal=null;resolve();};});
    await page.route('**/api/terminal/earlier',async route=>{
      const body=route.request().postDataJSON();pages.push(body);
      if(hold){hold=false;await new Promise(resolve=>{release=resolve;signal?.();});}else signal?.();
      if(mode==='gap'){mode='page';await route.fulfill({json:{...body,account:'123',server:'Test-Demo',exhausted:false,next_before:body.before-1200,candles:[]}});return;}
      const count=mode==='page'?150:0,step=body.timeframe==='M15'?900:300;
      await route.fulfill({json:{...body,account:'123',server:'Test-Demo',exhausted:!count,candles:Array.from({length:count},(_,i)=>({time:body.before-(count-i)*step,open:1.1,high:1.1003,low:1.0997,close:1.1001,volume:100}))}});
    });
    const view=()=>page.evaluate(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const {chart,main}=window.__liveHistoryTest;return{range:chart.timeScale().getVisibleLogicalRange(),price:main.priceScale().getVisibleRange()};});
    await page.goto(url);await page.locator('#nav-terminal').click();
    await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('EURUSD')&&window.__liveHistoryTest.main.data().length===300);
    const oldFirst=await page.evaluate(()=>window.__liveHistoryTest.main.data()[0].time);
    const first=expectedPage();await page.evaluate(()=>window.__liveHistoryTest.chart.timeScale().setVisibleLogicalRange({from:-20,to:60}));await first;
    // Preserve the user's latest view, including changes made during the request.
    await page.evaluate(()=>{const {chart,main}=window.__liveHistoryTest;chart.timeScale().setVisibleLogicalRange({from:5,to:85});main.priceScale().setVisibleRange({from:1.09,to:1.12});});
    const before=await view(),anchor=await page.evaluate(()=>{const {chart,main}=window.__liveHistoryTest;return{time:main.data()[20].time,x:chart.timeScale().logicalToCoordinate(20)};});
    release();await page.waitForFunction(()=>window.__liveHistoryTest.main.data().length>=450);const after=await view();
    assert.equal(await page.evaluate(()=>window.__liveHistoryTest.main.data()[0].time),oldFirst-150*300);
    const anchorX=()=>page.evaluate(time=>{const {chart,main}=window.__liveHistoryTest;return chart.timeScale().logicalToCoordinate(main.data().findIndex(b=>b.time===time));},anchor.time);
    assert.ok(Math.abs(await anchorX()-anchor.x)<1,'Older live candles preserve screen position');
    assert.equal(after.range.to-after.range.from,before.range.to-before.range.from);assert.deepEqual(after.price,before.price);
    await page.waitForTimeout(2300);
    assert.ok(await page.evaluate(()=>window.__liveHistoryTest.main.data().length)>=450,'Live refresh retains older candles');
    assert.ok(Math.abs(await anchorX()-anchor.x)<1,'Quote refresh preserves the historical viewport');
    mode='gap';const gap=expectedPage();await page.evaluate(()=>window.__liveHistoryTest.chart.timeScale().setVisibleLogicalRange({from:-20,to:60}));await gap;
    await page.waitForFunction(()=>window.__liveHistoryTest.main.data().length>=600);
    assert.ok(pages.at(-1).before<pages.at(-2).before,'An empty tick window continues to an earlier window instead of recording EOF');
    mode='empty';const end=expectedPage();await page.evaluate(()=>window.__liveHistoryTest.chart.timeScale().setVisibleLogicalRange({from:-20,to:60}));await end;
    await page.waitForTimeout(250);const ended=pages.length;
    await page.evaluate(()=>window.__liveHistoryTest.chart.timeScale().setVisibleLogicalRange({from:-21,to:59}));await page.waitForTimeout(350);assert.equal(pages.length,ended,'No repeated requests after archive end');
    // Ignore a page from the previous symbol after a user switches markets.
    await page.locator('#terminal-symbol').selectOption('GBPUSD');await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('GBPUSD'));
    hold=true;mode='page';const stale=expectedPage();await page.evaluate(()=>window.__liveHistoryTest.chart.timeScale().setVisibleLogicalRange({from:-20,to:60}));await stale;
    await page.locator('#terminal-timeframe').selectOption('M15',{force:true});await page.waitForFunction(()=>document.querySelector('#terminal-chart-title').textContent.includes('15m')&&window.__liveHistoryTest.main.data().length===300);
    const freshFirst=await page.evaluate(()=>window.__liveHistoryTest.main.data()[0].time);release();await page.waitForTimeout(300);
    assert.equal(await page.evaluate(()=>window.__liveHistoryTest.main.data()[0].time),freshFirst,'Late pages cannot contaminate a new interval');
    assert.equal(await page.evaluate(()=>window.__liveHistoryTest.main.data().length),300);
    assert.deepEqual(errors,[]);
    console.log('Live history passed: automatic older pages, stable viewport, retained quote refresh, EOF suppression and stale interval response.');
  }finally{if(browser)await browser.close();if(server.exitCode===null&&server.signalCode===null){const stopped=once(server,'exit');server.kill();await stopped;}}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
