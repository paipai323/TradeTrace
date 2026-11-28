/* Conventional forex session guides, using each centre's local calendar and DST. */
((root)=>{
  'use strict';
  const day=86400;
  const definitions=[
    {name:'Sydney',zone:'Australia/Sydney',open:7,color:'#b596ed'},
    {name:'Tokyo',zone:'Asia/Tokyo',open:9,color:'#e6ca66'},
    {name:'London',zone:'Europe/London',open:8,color:'#70cda8'},
    {name:'New York',zone:'America/New_York',open:8,color:'#78a7ff'}
  ];
  const formats=new Map(),cache=new Map();
  function utc(date,hour,zone){
    if(!formats.has(zone))formats.set(zone,new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}));
    const wanted=date+hour*3600;let result=wanted;
    for(let i=0;i<3;i++){
      const p=Object.fromEntries(formats.get(zone).formatToParts(new Date(result*1000)).map(p=>[p.type,p.value]));
      const local=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)/1000;
      result+=wanted-local;
    }
    return result;
  }
  function windows(from,to){
    if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to)return [];
    const result=[];
    for(let date=Math.floor(from/day)*day-day;date<=Math.floor(to/day)*day+day;date+=day){
      if(!cache.has(date)){
        const weekday=new Date(date*1000).getUTCDay();
        cache.set(date,weekday===0||weekday===6?[]:definitions.map((s,row)=>({...s,row,start:utc(date,s.open,s.zone),end:utc(date,s.open+9,s.zone)})));
        if(cache.size>512)cache.delete(cache.keys().next().value);
      }
      result.push(...cache.get(date).filter(s=>s.end>from&&s.start<to));
    }
    return result;
  }
  // Session edges sit between candle slots. Closed-market gaps have zero width.
  function logical(bars,time,interval){
    let lo=0,hi=bars.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(bars[mid].time<=time)lo=mid+1;else hi=mid;}
    if(!lo)return -.5;
    const index=lo-1;
    return index-.5+Math.max(0,Math.min(1,(time-bars[index].time)/interval));
  }
  function draw(ctx,size,{bars,interval,range,coordinate,selected=definitions.map(s=>s.name)}){
    if(!bars.length||interval>=day||!range)return;
    const first=Math.max(0,Math.floor(range.from)-1),last=Math.min(bars.length-1,Math.ceil(range.to)+1);
    if(first>last)return;
    const from=bars[first].time,to=bars[last].time+interval;
    ctx.save();ctx.beginPath();ctx.rect(0,0,size.width,size.height);ctx.clip();ctx.font='10px Segoe UI';
    for(const s of windows(from,to)){
      if(!selected.includes(s.name))continue;
      const left=coordinate(logical(bars,Math.max(from,s.start),interval)),right=coordinate(logical(bars,Math.min(to,s.end),interval));
      if(!Number.isFinite(left)||!Number.isFinite(right)||right<=left||right<0||left>size.width)continue;
      const x=Math.max(0,left),width=Math.min(size.width,right)-x;
      ctx.fillStyle=s.color+'12';ctx.fillRect(x,0,width,size.height);
      const labelWidth=ctx.measureText(s.name).width;
      if(width>labelWidth+12){ctx.fillStyle=s.color+'bb';ctx.fillText(s.name,x+6,14+s.row*13);}
    }
    ctx.restore();
  }
  const api={windows,logical,draw};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.TerminalSessions=api;
})(globalThis);
