"""Small server-rendered candle snapshots. No browser or account information."""
import io
import math
from datetime import datetime,timezone,timedelta
from bisect import bisect_left

def draw_overlays(image,snapshot,bars,step,low,high,box,font):
 from PIL import Image,ImageDraw
 left,top,right,bottom=box;w,h=right-left,bottom-top
 layer=Image.new('RGBA',(w,h));draw=ImageDraw.Draw(layer)
 times=[bar['time'] for bar in bars]
 def x(time):
  i=bisect_left(times,time)
  if not i:return step*(1+(time-times[0])/max(1,times[1]-times[0] if len(times)>1 else 60))
  if i==len(times):return step*(len(times)+(time-times[-1])/max(1,times[-1]-times[-2] if len(times)>1 else 60))
  return step*(i+(time-times[i-1])/max(1,times[i]-times[i-1]))
 def point(anchor):return x(anchor['time']),h-(anchor['price']-low)/(high-low)*h
 def line(a,b,color,style='SOLID'):
  # Clip before passing coordinates to Pillow; distant anchors may be huge.
  ax,ay=a;dx,dy=b[0]-ax,b[1]-ay;start,end=0.,1.
  for p,q in ((-dx,ax),(dx,w-1-ax),(-dy,ay),(dy,h-1-ay)):
   if p==0:
    if q<0:return
   elif p<0:start=max(start,q/p)
   else:end=min(end,q/p)
  if start>end:return
  a=(ax+dx*start,ay+dy*start);b=(ax+dx*end,ay+dy*end)
  if style=='SOLID':draw.line((a,b),fill=color,width=2);return
  length=math.hypot(b[0]-a[0],b[1]-a[1]);dash=2 if style=='DOTTED' else 8;gap=5
  for offset in range(0,int(length)+1,dash+gap):
   ratio=offset/max(length,1);last=min(length,offset+dash)/max(length,1)
   draw.line((a[0]+(b[0]-a[0])*ratio,a[1]+(b[1]-a[1])*ratio,a[0]+(b[0]-a[0])*last,a[1]+(b[1]-a[1])*last),fill=color,width=2)
 def label(text,a,color):
  if not text:return
  draw.text((max(3,min(w-180,a[0]+5)),max(2,min(h-22,a[1]-21))),text[:80],font=font,fill=color)
 def rect(a,b,color):
  x1,x2=sorted((a[0],b[0]));y1,y2=sorted((a[1],b[1]))
  if x2<0 or x1>w or y2<0 or y1>h:return False
  draw.rectangle((max(0,x1),max(0,y1),min(w-1,x2),min(h-1,y2)),fill=color+'28')
  for p,q in (((x1,y1),(x2,y1)),((x2,y1),(x2,y2)),((x2,y2),(x1,y2)),((x1,y2),(x1,y1))):line(p,q,color)
  return True
 for item in snapshot.get('drawings',[])[:500]:
  try:
   kind=item['type'];a=point(item['a']);color=item.get('color','#e4bd70');text=item.get('text','');style=item.get('style','DASHED' if kind=='level' else 'SOLID')
   if kind=='level':
    if 0<=a[1]<h:line((0,a[1]),(w-1,a[1]),color,style);label(f"{item['a']['price']:g}"+(' · '+text if text else ''),(3,a[1]),color)
    continue
   b=point(item['b'])
   if max(a[0],b[0])<0 or min(a[0],b[0])>w:continue
   if kind=='trend':
    if max(a[1],b[1])<0 or min(a[1],b[1])>h:continue
    line(a,b,color,style);label(text,((a[0]+b[0])/2,(a[1]+b[1])/2),color)
   elif kind=='rectangle':
    if rect(a,b,color):label(text,(min(a[0],b[0]),min(a[1],b[1])+24),color)
   elif kind=='fib':
    for ratio in (0,.236,.382,.5,.618,.786,1):
     y=a[1]+(b[1]-a[1])*ratio
     if 0<=y<h:line((a[0],y),(b[0],y),color);label(str(ratio),(min(a[0],b[0]),y),color)
   elif kind in ('long-position','short-position'):
    c=point(item['c']);rect(a,b,'#29b99b');rect(a,(b[0],c[1]),'#ef7385')
    for p,name,tint,price in ((a,'Entry','#b8c7dc',item['a']['price']),(b,'TP','#42d5b1',item['b']['price']),(c,'SL','#f27791',item['c']['price'])):
     if 0<=p[1]<h:line((a[0],p[1]),(b[0],p[1]),tint);label(f'{name} {price:g}',(min(a[0],b[0]),p[1]),tint)
  except (KeyError,TypeError,ValueError,OverflowError):continue
 image.paste(layer,(left,top),layer)

def render_chart(snapshot):
 from PIL import Image,ImageDraw,ImageFont
 bars=[bar for bar in snapshot['bars'] if bar['time']<=snapshot['candle']][-60:]
 if not bars or bars[-1]['time']!=snapshot['candle']:raise ValueError('Signal candle missing from chart history.')
 if any(not all(math.isfinite(bar[key]) for key in ('time','open','high','low','close')) or bar['high']<max(bar['open'],bar['close']) or bar['low']>min(bar['open'],bar['close']) for bar in bars):raise ValueError('Invalid chart prices.')
 image=Image.new('RGB',(1200,680),'#0e1623');draw=ImageDraw.Draw(image)
 def font(size):
  for name in ('C:/Windows/Fonts/arial.ttf','DejaVuSans.ttf'):
   try:return ImageFont.truetype(name,size)
   except OSError:pass
  return ImageFont.load_default(size=size)
 normal,small,title=font(19),font(15),font(28)
 bull=snapshot['direction']=='BULL';accent='#42d5b1' if bull else '#f27791'
 order=snapshot.get('order_levels')
 is_demo_test=snapshot.get('demo_test') is True
 historical=snapshot.get('historical_signal') is True
 draw.text((32,23),f"{snapshot['symbol']}  /  {snapshot['timeframe']}",font=title,fill='#eef5ff')
 subtitle=('DEMO TEST  |  HISTORICAL NO WICK' if is_demo_test and historical else
           'DEMO TEST  |  PENDING ORDER REVIEW' if is_demo_test else
           ('BUY' if bull else 'SELL')+' LIMIT  |  NO WICK ORDER REVIEW' if order else
           ('BULLISH' if bull else 'BEARISH')+' NO WICK  |  CLOSED CANDLE')
 draw.text((32,66),subtitle,font=normal,fill=accent)
 offset=snapshot.get('broker_time_offset',0)
 stamp=lambda raw:datetime.fromtimestamp(raw-offset,timezone.utc)
 signal=bars[-1];closed=stamp(snapshot['close_time']) if snapshot.get('close_time') else stamp(signal['time'])
 time_label=('Signal candle opened ' if historical else 'Last candle opened ') if is_demo_test and not snapshot.get('close_time') else 'Closed '
 draw.text((32,103),time_label+closed.strftime('%d %b %Y %H:%M UTC')+'  /  '+closed.astimezone(timezone(timedelta(hours=7))).strftime('%d %b %H:%M Bangkok'),font=small,fill='#9db0cb')
 left,right,top,bottom=32,(805 if order else 1075),165,553
 low=min(bar['low'] for bar in bars);high=max(bar['high'] for bar in bars)
 if order:
  prices=[order[key] for key in ('entry','sl','tp')]
  if not all(math.isfinite(price) and price>0 for price in prices):raise ValueError('Invalid order levels.')
  low=min(low,*prices);high=max(high,*prices)
 padding=max((high-low)*.12,abs(high)*.00001,1e-7);low-=padding;high+=padding
 y=lambda price:round(bottom-(price-low)/(high-low)*(bottom-top))
 decimals=min(6,max(2,max(len(f"{bar[key]:.6f}".rstrip('0').split('.')[-1]) for bar in bars for key in ('open','high','low','close'))))
 for i in range(6):
  price=low+(high-low)*i/5;cy=y(price);draw.line((left,cy,right,cy),fill='#263448');draw.text((right+12,cy-9),f'{price:.{decimals}f}',font=small,fill='#9db0cb')
 step=(right-left)/(len(bars)+2);width=max(3,min(12,step*.64))
 for i,bar in enumerate(bars):
  x=round(left+step*(i+1));color='#42cba8' if bar['close']>=bar['open'] else '#ee718b'
  if i==len(bars)-1 and (not is_demo_test or historical):draw.rectangle((x-step*.48,top,x+step*.48,bottom),fill='#213348')
  draw.line((x,y(bar['high']),x,y(bar['low'])),fill=color,width=2)
  a,b=sorted((y(bar['open']),y(bar['close'])));draw.rectangle((x-width/2,a,x+width/2,max(a+2,b)),fill=color)
  if i%max(1,len(bars)//6)==0:draw.text((x-20,bottom+13),stamp(bar['time']).strftime('%H:%M'),font=small,fill='#9db0cb')
 draw_overlays(image,snapshot,bars,step,low,high,(left,top,right,bottom),small)
 for i,bar in enumerate(bars):
  current=i==len(bars)-1 and (not is_demo_test or historical)
  direction=snapshot['direction'] if current else 'BULL' if bar['close']>bar['open'] and bar['low']==bar['open'] else 'BEAR' if bar['close']<bar['open'] and bar['high']==bar['open'] else None
  if direction is None:continue
  up=direction=='BULL';color='#42d5b1' if up else '#f27791';x=round(left+step*(i+1))
  tip=y(bar['low'])+10 if up else y(bar['high'])-10;length=30 if current else 18;tail=tip+length if up else tip-length;radius=8 if current else 5;head=11 if current else 8
  draw.line((x,tail,x,tip),fill=color,width=3 if current else 2);draw.polygon([(x,tip),(x-radius,tip+(head if up else -head)),(x+radius,tip+(head if up else -head))],fill=color)
 if order:
  levels=[('Pending entry',order['entry'],'#8cb8ff'),('Stop loss',order['sl'],'#f27791'),('Take profit',order['tp'],'#42d5b1')]
  estimate=snapshot.get('order_estimate')
  notes={}
  if estimate:
   currency=estimate['currency']
   notes={'Stop loss':f"Est. loss {estimate['risk']:,.2f} {currency}  |  {estimate['risk_pips']:,.1f} pips",
          'Take profit':f"Est. gain {estimate['reward']:,.2f} {currency}  |  {estimate['reward_pips']:,.1f} pips"}
  for _,price,color in levels:
   cy=y(price)
   draw.line((left,cy,right,cy),fill=color,width=2)
  # Keep the three labels readable even when their price lines are close.
  label_height,gap=48,7
  previous=top-gap
  for i,(name,price,color) in enumerate(sorted(levels,key=lambda level:y(level[1]))):
   cy=y(price)
   limit=bottom-(len(levels)-i)*(label_height+gap)
   label_top=max(previous+gap,min(cy-label_height//2,limit))
   previous=label_top+label_height
   title=f'{name}  {price:.10f}'.rstrip('0').rstrip('.')
   note=notes.get(name,'')
   label_left,label_right=895,1175
   center=label_top+label_height//2
   draw.line((label_left-12,cy,label_left,center),fill=color,width=2)
   draw.rounded_rectangle((label_left,label_top,label_right,previous),radius=6,fill='#101c2c',outline=color,width=2)
   draw.text((label_left+12,label_top+(5 if note else 12)),title,font=normal,fill=color)
   if note:draw.text((label_left+12,label_top+26),note,font=small,fill='#e6eef9')
  if estimate:draw.text((32,605),'P/L estimates at the pending entry price, before fees and gaps.',font=small,fill='#9db0cb')
 else:
  draw.text((32,605),f"O {signal['open']:.{decimals}f}    H {signal['high']:.{decimals}f}    L {signal['low']:.{decimals}f}    C {signal['close']:.{decimals}f}",font=normal,fill='#d9e6f6')
 draw.text((32,644),'TradeTrace  |  Broker candles  |  Time axis: UTC',font=small,fill='#8196b2')
 output=io.BytesIO();image.save(output,format='PNG');return output.getvalue()
