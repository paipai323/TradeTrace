const test = require('node:test');
const assert = require('node:assert/strict');
const Session = require('../static/practice-session.js');
test('rewind restores queued entries, open positions and closed trade history',()=>{
  const s=session([candle(2,100,103,99,102),candle(3,102,111,100,110)]);
  s.queue('Long',98,110);s.step();s.step();assert.equal(s.trades.length,1);
  s.previous();assert.equal(s.index,1);assert.equal(s.trades.length,0);assert.equal(s.position.entry,100);
  s.previous();assert.equal(s.index,0);assert.equal(s.position,null);assert.equal(s.pending.side,'Long');
  s.previous();assert.equal(s.index,0);
  s.step();s.exit();assert.equal(s.trades.length,1);s.previous();assert.equal(s.trades.length,0);
  s.step();s.step();assert.equal(s.trades.length,1);assert.equal(s.trades[0].reason,'Target');
});
const candle = (time, open, high, low, close) => ({time, open, high, low, close});
test('rewinds immediately into context and can trade before the selected start',()=>{
  const s=new Session({context:[candle(1,100,101,99,100),candle(2,100,103,99,102),candle(3,102,105,101,104)],candles:[candle(4,104,106,103,105)]});
  assert.equal(s.canPrevious,true);s.queue('Long',98,110);s.previous();
  assert.equal(s.index,-1);assert.equal(s.last.time,2);assert.equal(s.pending,null,'Later queued actions do not move into earlier history');
  s.queue('Long',98,110);s.step();assert.equal(s.index,0);assert.equal(s.position.entered,3);
  s.previous();assert.equal(s.index,-1);assert.equal(s.pending.side,'Long');assert.equal(s.position,null);
  s.previous();assert.equal(s.last.time,1);assert.equal(s.canPrevious,false);s.previous();assert.equal(s.index,-2);
  s.data.context.unshift(candle(0,99,101,98,100));assert.equal(s.canPrevious,true);assert.equal(s.last.time,1);
  s.previous();assert.equal(s.last.time,0);s.step();s.step();s.step();assert.equal(s.index,0);assert.equal(s.last.time,3);
});
function session(bars) {
  return new Session({context:[candle(1,100,101,99,100)], candles:bars});
}

test('advance reveals exactly one candle and fills at the next open', () => {
  const s = session([candle(2,101,104,99,103),candle(3,103,105,100,104)]);
  s.queue('Long',98,110);
  assert.equal(s.last.time,1);
  assert.equal(s.position,null);
  s.step();
  assert.equal(s.last.time,2);
  assert.equal(s.position.entry,101);
  s.exit();
  assert.equal(s.trades[0].change,2);
  assert.equal(s.trades[0].r,2/3);
  s.step();
  s.step();
  assert.equal(s.index,2);
  assert.throws(() => s.queue('Long',null,null));
});

test('ambiguous short candle uses stop before target', () => {
  const s = session([candle(2,100,105,95,98)]);
  s.queue('Short',104,96);
  s.step();
  assert.equal(s.trades[0].reason,'Stop');
  assert.equal(s.trades[0].r,-1);
});

test('gap through stop exits existing position at opening price', () => {
  const s = session([candle(2,100,103,99,102),candle(3,90,94,87,92)]);
  s.queue('Long',98,null);
  s.step();
  s.step();
  assert.equal(s.trades[0].exit,90);
  assert.equal(s.trades[0].reason,'Stop at open');
});

test('gap invalidating planned levels cancels queued entry', () => {
  const s = session([candle(2,110,112,100,104)]);
  s.queue('Long',98,105);
  s.step();
  assert.equal(s.position,null);
  assert.equal(s.pending,null);
  assert.equal(s.trades.length,0);
});

test('invalid protection and duplicate orders are rejected', () => {
  const s = session([candle(2,101,104,99,103)]);
  assert.throws(() => s.queue('Short',98,null));
  assert.throws(() => s.queue('Long',null,NaN));
  s.queue('Short',null,null);
  assert.throws(() => s.queue('Long',null,null));
  s.step();
  s.exit();
  assert.equal(s.trades[0].change,-2);
  assert.equal(s.trades[0].r,null);
});
