const assert=require('node:assert/strict');
const A=require('../static/terminal-analysis.js');
assert.equal(typeof A.noWickMarkers,'function','No Wick signal calculation must be available');
const bars=[
 {time:1,open:10,high:13,low:10,close:12}, // bullish with no bottom wick
 {time:2,open:12,high:12,low:9,close:10}, // bearish with no top wick
 {time:3,open:10,high:12,low:9.999999,close:11}, // even a tiny real bottom wick excludes it
 {time:4,open:12,high:12.000001,low:10,close:11}, // tiny top wick excludes it
 {time:5,open:10,high:10,low:10,close:10}, // doji
 {time:6,open:10,high:12,low:10,close:12}, // full bullish body qualifies too
 {time:7,open:12,high:12,low:10,close:10}, // full bearish body
 {time:8,open:10,high:11,low:10,close:11} // forming candle: exclude
];
const markers=A.noWickMarkers(bars);
assert.deepEqual(markers.map(({time,shape,position})=>({time,shape,position})),[
 {time:1,shape:'arrowUp',position:'belowBar'},
 {time:2,shape:'arrowDown',position:'aboveBar'},
 {time:6,shape:'arrowUp',position:'belowBar'},
 {time:7,shape:'arrowDown',position:'aboveBar'}
]);
assert.deepEqual(A.noWickMarkers([]),[]);assert.deepEqual(A.noWickMarkers([bars[0]]),[]);
assert.deepEqual(A.noWickMarkers([{time:1,open:10,high:9,low:10,close:12},{time:2,open:NaN,high:12,low:10,close:12},bars[7]]),[]);
const completed=A.noWickMarkers([...bars,{time:9,open:11,high:11,low:11,close:11}]);
assert.equal(completed.at(-1).time,8,'the former live candle is eligible only once a following candle appears');
assert.equal(new Set(markers.map(marker=>marker.id)).size,markers.length);
console.log('No Wick signals passed: correct candle sides, tiny wick exclusion, dojis, invalid bars, and completed candles only.');
