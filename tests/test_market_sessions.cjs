const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../static/terminal-sessions.js');
const stamp=s=>Date.parse(s)/1000;
const session=(date,name)=>S.windows(stamp(date+'T00:00Z'),stamp(date+'T23:59Z')).find(s=>s.name===name&&s.start>=stamp(date+'T00:00Z'));
test('winter session boundaries follow local business hours',()=>{
  const london=session('2026-11-27','London'),ny=session('2026-11-27','New York'),tokyo=session('2026-11-27','Tokyo');
  assert.equal(london.start,stamp('2026-11-27T08:00Z'));assert.equal(london.end,stamp('2026-11-27T17:00Z'));
  assert.equal(ny.start,stamp('2026-11-27T13:00Z'));assert.equal(tokyo.start,stamp('2026-11-27T00:00Z'));
});
test('US and UK DST shifts happen independently, Tokyo stays fixed',()=>{
  assert.equal(session('2026-03-09','New York').start,stamp('2026-03-09T12:00Z'));
  assert.equal(session('2026-03-09','London').start,stamp('2026-03-09T08:00Z'));
  assert.equal(session('2026-03-30','London').start,stamp('2026-03-30T07:00Z'));
  assert.equal(session('2026-07-01','Tokyo').start,stamp('2026-07-01T00:00Z'));
});
test('Sydney crosses UTC midnight and follows Australian DST',()=>{
  const winter=S.windows(stamp('2026-11-26T19:00Z'),stamp('2026-11-26T22:00Z')).find(s=>s.name==='Sydney');
  assert.equal(winter.start,stamp('2026-11-26T20:00Z'));assert.equal(winter.end,stamp('2026-11-27T05:00Z'));
  const summer=S.windows(stamp('2026-07-01T19:00Z'),stamp('2026-07-01T23:00Z')).find(s=>s.name==='Sydney');
  assert.equal(summer.start,stamp('2026-07-01T21:00Z'));
});
test('weekend local dates have no sessions; Monday Sydney starts on Sunday UTC',()=>{
  assert.equal(S.windows(stamp('2026-11-28T12:00Z'),stamp('2026-11-29T12:00Z')).length,0);
  assert.ok(S.windows(stamp('2026-11-29T20:00Z'),stamp('2026-11-29T21:00Z')).some(s=>s.name==='Sydney'));
});
test('time projection collapses missing market history rather than shading gaps',()=>{
  const bars=[{time:0},{time:300},{time:10000},{time:10300}];
  assert.equal(S.logical(bars,0,300),-.5);assert.equal(S.logical(bars,150,300),0);
  assert.equal(S.logical(bars,600,300),1.5);assert.equal(S.logical(bars,9000,300),1.5);
});
test('rendering clips shading to revealed candles and skips daily charts',()=>{
  const start=stamp('2026-11-27T13:00Z'),bars=Array.from({length:12},(_,i)=>({time:start+i*300})),fills=[];
  const ctx={save(){},restore(){},beginPath(){},rect(){},clip(){},measureText(){return {width:30};},fillText(){},fillRect(x,y,w,h){fills.push({x,w,h});}};
  const args={bars,interval:300,range:{from:0,to:100},coordinate:l=>(l+.5)*10};
  S.draw(ctx,{width:1000,height:400},args);assert.ok(fills.length>0);
  assert.ok(fills.every(f=>f.x>=0&&f.x+f.w<=120),'No shading past the last revealed candle');
  fills.length=0;S.draw(ctx,{width:1000,height:400},{...args,interval:86400});assert.equal(fills.length,0);
});
test('only selected sessions are painted, including an empty selection',()=>{
  const start=stamp('2026-11-27T13:00Z'),bars=Array.from({length:12},(_,i)=>({time:start+i*300})),labels=[],colors=[];
  const ctx={save(){},restore(){},beginPath(){},rect(){},clip(){},measureText(){return {width:30};},fillText(name){labels.push(name);},fillRect(){colors.push(this.fillStyle);}};
  const args={bars,interval:300,range:{from:0,to:12},coordinate:l=>(l+.5)*10,selected:['London']};
  S.draw(ctx,{width:1000,height:400},args);assert.deepEqual(labels,['London']);assert.deepEqual(colors,['#70cda812']);
  labels.length=0;colors.length=0;S.draw(ctx,{width:1000,height:400},{...args,selected:[]});assert.deepEqual(colors,[]);assert.deepEqual(labels,[]);
});
