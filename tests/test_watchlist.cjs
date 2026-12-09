const test=require('node:test'),assert=require('node:assert/strict');
const W=require('../static/terminal-watchlist.js');
const state=()=>W.normalize({watch:['EURUSD','GBPUSD','XAUUSD']});
test('resolves cent and dollar symbol names without guessing ambiguous instruments',()=>{
 assert.equal(W.symbolKey('AUDJPYc'),'AUDJPY');assert.equal(W.symbolKey('XAUUSD.cent'),'XAUUSD');assert.equal(W.symbolKey('US30c'),'US30c');
 assert.equal(W.resolveSymbol('AUDJPYc',['AUDJPY','GBPUSD']),'AUDJPY');assert.equal(W.resolveSymbol('AUDJPY',['AUDJPYc']),'AUDJPYc');
 assert.equal(W.resolveSymbol('AUDJPY',['AUDJPYc','AUDJPY.cent']),null);assert.equal(W.resolveSymbol('AUDJPY',['AUDJPY','AUDJPYc'],['AUDJPYc']),'AUDJPYc');assert.equal(W.resolveSymbol('AUDJPYc',['EURUSD']),null);
});
test('global watchlist migration combines account groups and preserves deletions',()=>{
 const a=state(),b=W.normalize({watch:['XAGUSD','EURUSD'],watchGroups:[{id:'fx',name:'Metals'}],watchGroupBySymbol:{XAGUSD:'fx'},watchFlags:{XAGUSD:'yellow'}});W.addGroup(a,'Forex','fx');W.moveSymbol(a,'EURUSD','fx');W.setFlag(a,'EURUSD','red');
 const merged=W.shareAccounts({a,b});assert.deepEqual(merged.watch,[...a.watch,'XAGUSD']);assert.deepEqual(merged.watchGroups.map(g=>g.name),['Forex','Metals']);assert.notEqual(merged.watchGroups[0].id,merged.watchGroups[1].id);assert.equal(merged.watchFlags.XAGUSD,'yellow');assert.equal(merged.watchFlags.EURUSD,'red');assert.equal(merged.watchGroupBySymbol.XAGUSD,merged.watchGroups[1].id);
 assert.deepEqual(W.shareAccounts({a,b},merged),merged);const empty=W.snapshot({watch:[]});assert.deepEqual(W.shareAccounts({a,b},empty),empty,'Removed global items do not return from old account lists');
 const many={};for(let i=0;i<3;i++)many[i]={watch:Array.from({length:20},(_,j)=>'S'+i+'-'+j)};assert.equal(W.shareAccounts(many).watch.length,60,'Migration does not silently truncate three account lists');
});
test('exports ordered groups and flags without private workspace data or mutation',()=>{
  const s=state();W.addGroup(s,'Forex','fx');W.addGroup(s,'Empty','empty');W.moveSymbol(s,'EURUSD','fx');W.moveSymbol(s,'GBPUSD','fx');W.setFlag(s,'GBPUSD','green');s.drawings={private:true};const before=JSON.stringify(s);
  const data=W.exportWatchlist(s);
  assert.deepEqual(data,{format:'tradetrace-watchlist',version:1,groups:[{name:'Forex',symbols:[{symbol:'EURUSD',flag:null},{symbol:'GBPUSD',flag:'green'}]},{name:'Empty',symbols:[]}],ungrouped:[{symbol:'XAUUSD',flag:null}]});
  assert.deepEqual(W.exportWatchlist(s,'fx').groups,[data.groups[0]]);assert.deepEqual(W.exportWatchlist(s,'fx').ungrouped,[]);assert.equal(JSON.stringify(s),before);assert.throws(()=>W.exportWatchlist(s,'missing'),/unavailable/);
});
test('recent detections are shared across accounts, fresh, deduplicated and sorted',()=>{
  const now=100000000,connection={account:123,server:'Demo',terminal_data_path:'terminal-A'};
  const base={type:'detected',symbol:'EURUSD',timeframe:'M15',direction:'BULL',at:now-60000,...connection};
  const events=[base,{...base,at:now-30000},{...base,symbol:'GBPUSD',direction:'BEAR',at:now-10000},{...base,account:999},{...base,terminal_data_path:'terminal-B'},{...base,at:now-86400001},{...base,type:'test_requested'},{...base,at:now+100000}];
  const result=W.recentAlerts(events,connection,now);assert.deepEqual(result.map(e=>e.symbol),['GBPUSD','EURUSD']);assert.equal(result[1].at,now-30000);
  assert.deepEqual(W.recentAlerts(events,{account:999,server:'Other',terminal_data_path:'other'},now).map(e=>e.symbol),['GBPUSD','EURUSD']);
  assert.equal(W.recentAlerts([{...base,symbol:'USDJPYc',account:999}],connection,now)[0].account,999);
  assert.equal(W.recentAlerts([{...base,symbol:'USDJPYc'},{...base,symbol:'USDJPY',at:now-1000}],connection,now).length,1,'cent and dollar aliases share the latest detection');
  assert.equal(W.alertAge(now-60000,now),'1m ago');assert.equal(W.alertAge(now-1000,now),'just now');
});

test('migrates a flat watchlist without changing order or unrelated state',()=>{
  const s=W.normalize({watch:['EURUSD','GBPUSD','EURUSD'],drawings:{keep:true}});
  assert.deepEqual(s.watch,['EURUSD','GBPUSD']);assert.deepEqual(s.watchGroups,[]);
  assert.equal(s.watchGroupBySymbol.EURUSD,undefined);assert.equal(s.drawings.keep,true);
});
test('a symbol belongs to one group and keeps its flag when moved',()=>{
  const s=state();W.addGroup(s,'Forex','fx');W.addGroup(s,'Focus','focus');
  W.setFlag(s,'EURUSD','red');W.moveSymbol(s,'EURUSD','fx');W.moveSymbol(s,'EURUSD','focus');
  assert.equal(s.watchGroupBySymbol.EURUSD,'focus');assert.equal(s.watchFlags.EURUSD,'red');
  assert.equal(s.watch.filter(x=>x==='EURUSD').length,1);
});
test('symbol moves and keyboard shifts preserve order within groups',()=>{
  const s=state();W.addGroup(s,'Forex','fx');W.moveSymbol(s,'EURUSD','fx');W.moveSymbol(s,'GBPUSD','fx','EURUSD');
  assert.deepEqual(s.watch.filter(x=>s.watchGroupBySymbol[x]==='fx'),['GBPUSD','EURUSD']);
  W.shiftSymbol(s,'EURUSD',-1);
  assert.deepEqual(s.watch.filter(x=>s.watchGroupBySymbol[x]==='fx'),['EURUSD','GBPUSD']);
});
test('deleting a group moves its symbols to Ungrouped without deleting flags',()=>{
  const s=state();W.addGroup(s,'Forex','fx');W.moveSymbol(s,'EURUSD','fx');W.setFlag(s,'EURUSD','purple');
  W.deleteGroup(s,'fx');assert.equal(s.watchGroupBySymbol.EURUSD,undefined);
  assert.ok(s.watch.includes('EURUSD'));assert.equal(s.watchFlags.EURUSD,'purple');
});
test('groups can be renamed, reordered and collapsed',()=>{
  const s=state();W.addGroup(s,'Forex','fx');W.addGroup(s,'Metals','metals');W.renameGroup(s,'fx','Currencies');
  W.moveGroup(s,'metals','fx');assert.deepEqual(s.watchGroups.map(g=>g.id),['metals','fx']);
  W.toggleGroup(s,'fx');assert.equal(s.watchGroups[1].collapsed,true);
  W.toggleGroup(s,'');assert.equal(s.watchUngroupedCollapsed,true);
});
test('invalid metadata falls back safely to Ungrouped and unflagged',()=>{
  const s=W.normalize({watch:['EURUSD','GBPUSD'],watchGroups:[{id:'fx',name:' Forex '},{id:'fx',name:'Duplicate'},null],
    watchGroupBySymbol:{EURUSD:'missing',GBPUSD:'fx',unknown:'fx'},watchFlags:{EURUSD:'<script>',GBPUSD:'green',unknown:'red'}});
  assert.equal(s.watchGroups.length,1);assert.equal(s.watchGroups[0].name,'Forex');
  assert.equal(s.watchGroupBySymbol.EURUSD,undefined);assert.equal(s.watchGroupBySymbol.GBPUSD,'fx');
  assert.equal(s.watchFlags.EURUSD,undefined);assert.equal(s.watchFlags.GBPUSD,'green');assert.equal(s.watchFlags.unknown,undefined);
});
test('duplicate names, invalid colors and nonexistent groups do not mutate data',()=>{
  const s=state();W.addGroup(s,'Forex','fx');
  assert.throws(()=>W.addGroup(s,' forex ','other'),/already exists/i);
  assert.throws(()=>W.setFlag(s,'EURUSD','chartreuse'),/color/i);
  assert.throws(()=>W.moveSymbol(s,'EURUSD','missing'),/group/i);
  assert.equal(s.watchGroupBySymbol.EURUSD,undefined);
});
test('clear flags and remove symbols clean associated metadata only',()=>{
  const s=state();W.setFlag(s,'EURUSD','blue');W.setFlag(s,'EURUSD','');assert.equal(s.watchFlags.EURUSD,undefined);
  W.addGroup(s,'FX','fx');W.moveSymbol(s,'GBPUSD','fx');W.setFlag(s,'GBPUSD','yellow');W.removeSymbol(s,'GBPUSD');
  assert.deepEqual(s.watch,['EURUSD','XAUUSD']);assert.equal(s.watchGroupBySymbol.GBPUSD,undefined);assert.equal(s.watchFlags.GBPUSD,undefined);
});
test('symbol names matching object properties remain ordinary ungrouped symbols',()=>{
  const s=W.normalize({watch:['__proto__','constructor']});
  assert.equal(s.watchGroupBySymbol.__proto__,undefined);assert.equal(s.watchGroupBySymbol.constructor,undefined);
  W.addGroup(s,'Special','special');W.moveSymbol(s,'__proto__','special');W.setFlag(s,'__proto__','blue');
  assert.equal(s.watchGroupBySymbol.__proto__,'special');assert.equal(s.watchFlags.__proto__,'blue');
});
