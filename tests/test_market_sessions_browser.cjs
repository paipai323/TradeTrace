const assert=require('node:assert/strict'),path=require('node:path');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright');
async function run(){
  const root=path.resolve(__dirname,'..'),url='http://127.0.0.1:18983';
  const server=spawn(process.env.TRADETRACE_TEST_PYTHON||'python',['-B','tests/monitor_browser_server.py','--port','18983'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']});let browser;
  try{
    await new Promise((resolve,reject)=>{server.stdout.on('data',c=>{if(c.toString().includes(url))resolve();});server.on('error',reject);setTimeout(()=>reject(Error('Fixture timeout')),15000).unref();});
    browser=await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--disable-gpu','--disable-crashpad-for-testing']});
    const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      let sessions;
      Object.defineProperty(window,'TerminalSessions',{get:()=>sessions,set:value=>{
        const draw=value.draw;value.draw=(ctx,size,args)=>{window.sessionDraw={interval:args.interval,range:args.range,count:args.bars.length,selected:args.selected};return draw(ctx,size,args);};sessions=value;
      }});
      const fill=CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect=function(...args){if(['rgba(181, 150, 237, 0.07)','rgba(230, 202, 102, 0.07)','rgba(112, 205, 168, 0.07)','rgba(120, 167, 255, 0.07)'].includes(this.fillStyle))window.sessionFills=(window.sessionFills||0)+1;return fill.apply(this,args);};
    });
    // Fixed weekday data keeps this test independent of today's trading session.
    const start=Date.parse('2026-11-27T00:00Z'),bars=Array.from({length:288},(_,i)=>[start+i*300000,1.1+i*.00001,1.1003+i*.00001,1.0997+i*.00001,1.1001+i*.00001,100]);
    await page.route('**/api/terminal/market',async route=>{const response=await route.fetch(),body=await response.json();body.bars=bars;await route.fulfill({json:body});});
    await page.goto(url);await page.locator('#nav-terminal').click();
    await page.waitForFunction(()=>window.sessionDraw?.count===288&&window.sessionFills>0);
    await page.locator('#terminal-fit').click();
    await page.locator('#terminal-analysis-menu > summary').click();
    const toggle=page.locator('#terminal-sessions');assert.equal(await toggle.isChecked(),true);
    const before=await page.evaluate(()=>{window.originalCanvas=document.querySelector('#terminal-chart canvas');return window.sessionDraw.range;});
    await toggle.uncheck();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tradetrace.terminal.v2')).settings.indicators.sessions),false);
    await toggle.check();
    await page.waitForFunction(()=>window.sessionDraw?.count===288);
    assert.equal(await page.evaluate(()=>window.originalCanvas===document.querySelector('#terminal-chart canvas')),true,'Toggle keeps the chart instance');
    const after=await page.evaluate(()=>window.sessionDraw.range);assert.ok(Math.abs(before.from-after.from)<.01&&Math.abs(before.to-after.to)<.01,'Toggle preserves the viewport');
    await page.locator('#terminal-session-new-york').uncheck();
    await page.waitForFunction(()=>window.sessionDraw.selected.length===3&&!window.sessionDraw.selected.includes('New York'));
    assert.deepEqual(await page.evaluate(()=>window.sessionDraw.selected),['Sydney','Tokyo','London']);
    assert.equal(await page.evaluate(()=>window.originalCanvas===document.querySelector('#terminal-chart canvas')),true,'Session selection keeps the chart instance');
    const selectedRange=await page.evaluate(()=>window.sessionDraw.range);assert.ok(Math.abs(after.from-selectedRange.from)<.01&&Math.abs(after.to-selectedRange.to)<.01,'Session selection preserves the viewport');
    await page.locator('#terminal-analysis-menu > summary').click();
    await page.screenshot({path:path.join(root,'work/market-sessions.png')});
    await page.locator('#terminal-analysis-menu > summary').click();await toggle.uncheck();await page.reload();
    await page.locator('#nav-terminal').click();assert.equal(await toggle.isChecked(),false,'Choice survives reload');
    assert.equal(await page.locator('#terminal-session-new-york').isChecked(),false,'Individual session selection survives reload');
    assert.equal(await page.locator('#terminal-session-london').isChecked(),true,'Other sessions stay selected');
    assert.deepEqual(errors,[]);console.log('Market sessions browser passed: real canvas shading, session selection, viewport retained, layout persistence, no page errors.');
  }finally{if(browser)await browser.close();if(server.exitCode===null&&server.signalCode===null){const stopped=once(server,'exit');server.kill();await stopped;}}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
