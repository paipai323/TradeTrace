"""Small server-rendered candle snapshots. No browser or account information."""
import io
import math
from datetime import datetime,timezone,timedelta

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
 draw.text((32,23),f"{snapshot['symbol']}  /  {snapshot['timeframe']}",font=title,fill='#eef5ff')
 draw.text((32,66),('BULLISH' if bull else 'BEARISH')+' NO WICK  |  CLOSED CANDLE',font=normal,fill=accent)
 offset=snapshot.get('broker_time_offset',0)
 stamp=lambda raw:datetime.fromtimestamp(raw-offset,timezone.utc)
 signal=bars[-1];closed=stamp(snapshot['close_time']) if snapshot.get('close_time') else stamp(signal['time'])
 draw.text((32,103),'Closed '+closed.strftime('%d %b %Y %H:%M UTC')+'  /  '+closed.astimezone(timezone(timedelta(hours=7))).strftime('%d %b %H:%M Bangkok'),font=small,fill='#9db0cb')
 left,right,top,bottom=32,1075,165,553
 low=min(bar['low'] for bar in bars);high=max(bar['high'] for bar in bars);padding=max((high-low)*.12,abs(high)*.00001,1e-7);low-=padding;high+=padding
 y=lambda price:round(bottom-(price-low)/(high-low)*(bottom-top))
 decimals=min(6,max(2,max(len(f"{bar[key]:.6f}".rstrip('0').split('.')[-1]) for bar in bars for key in ('open','high','low','close'))))
 for i in range(6):
  price=low+(high-low)*i/5;cy=y(price);draw.line((left,cy,right,cy),fill='#263448');draw.text((right+12,cy-9),f'{price:.{decimals}f}',font=small,fill='#9db0cb')
 step=(right-left)/(len(bars)+2);width=max(3,min(12,step*.64))
 for i,bar in enumerate(bars):
  x=round(left+step*(i+1));color='#42cba8' if bar['close']>=bar['open'] else '#ee718b'
  if i==len(bars)-1:draw.rectangle((x-step*.48,top,x+step*.48,bottom),fill='#213348')
  draw.line((x,y(bar['high']),x,y(bar['low'])),fill=color,width=2)
  a,b=sorted((y(bar['open']),y(bar['close'])));draw.rectangle((x-width/2,a,x+width/2,max(a+2,b)),fill=color)
  if i%max(1,len(bars)//6)==0:draw.text((x-20,bottom+13),stamp(bar['time']).strftime('%H:%M'),font=small,fill='#9db0cb')
 x=round(left+step*len(bars));tip=y(signal['low'])+10 if bull else y(signal['high'])-10;tail=tip+30 if bull else tip-30
 draw.line((x,tail,x,tip),fill=accent,width=3);draw.polygon([(x,tip),(x-8,tip+(11 if bull else -11)),(x+8,tip+(11 if bull else -11))],fill=accent)
 draw.text((32,605),f"O {signal['open']:.{decimals}f}    H {signal['high']:.{decimals}f}    L {signal['low']:.{decimals}f}    C {signal['close']:.{decimals}f}",font=normal,fill='#d9e6f6')
 draw.text((32,644),'TradeTrace  |  Broker candles  |  Time axis: UTC',font=small,fill='#8196b2')
 output=io.BytesIO();image.save(output,format='PNG');return output.getvalue()
