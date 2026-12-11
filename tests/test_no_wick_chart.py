import io
import unittest
from no_wick_chart import render_chart

class OrderChartTests(unittest.TestCase):
 def test_order_levels_outside_candles_are_included_with_distinct_colors(self):
  from PIL import Image,ImageDraw
  from unittest.mock import patch
  snapshot=dict(symbol='EURUSDm',timeframe='M15',direction='BULL',candle=120,
                bars=[dict(time=120,open=10,high=12,low=10,close=11)],
                demo_test=True,order_levels=dict(entry=9,sl=8,tp=13),
                order_estimate=dict(risk=20,reward=80,risk_pips=10,reward_pips=40,currency='USD'))
  with patch.object(ImageDraw.ImageDraw,'text',autospec=True,side_effect=ImageDraw.ImageDraw.text) as text:
   result=render_chart(snapshot)
  labels=[call.args[2] for call in text.call_args_list]
  self.assertIn('Est. loss 20.00 USD  |  10.0 pips',labels)
  self.assertIn('Est. gain 80.00 USD  |  40.0 pips',labels)
  for call in text.call_args_list:
   if call.args[2] in ('Est. loss 20.00 USD  |  10.0 pips','Est. gain 80.00 USD  |  40.0 pips'):
    self.assertGreater(call.args[1][0],805,'Order callouts are outside the candle plot')
  with Image.open(io.BytesIO(result)) as chart:
   for price,color in [(9,(140,184,255)),(8,(242,119,145)),(13,(66,213,177))]:
    y=round(553-(price-7.4)/(13.6-7.4)*(553-165))
    self.assertEqual(chart.getpixel((45,y)),color)

class ChartTests(unittest.TestCase):
 def test_previous_bull_and_bear_arrows_exclude_dojis(self):
  from PIL import Image
  bars=[dict(time=1000,open=10,high=12,low=10,close=11),dict(time=1900,open=12,high=12,low=10,close=11),dict(time=2800,open=11,high=12,low=10,close=11),dict(time=3700,open=10,high=13,low=10,close=12)]
  snapshot=dict(symbol='TEST',timeframe='M15',direction='BULL',candle=3700,bars=bars)
  chart=Image.open(io.BytesIO(render_chart(snapshot)))
  step=1043/6;y=lambda price:round(553-(price-9.64)/3.72*388)
  self.assertEqual(chart.getpixel((round(32+step),y(10)+14)),(66,213,177),'earlier bullish no-wick has a green arrow below')
  self.assertEqual(chart.getpixel((round(32+step*2),y(12)-14)),(242,119,145),'earlier bearish no-wick has a red arrow above')
  self.assertNotEqual(chart.getpixel((round(32+step*3),y(10)+14)),(66,213,177),'doji has no no-wick arrow')
 def test_drawings_overlay_changes_picture_without_changing_candle_range(self):
  bars=[dict(time=1000+i*900,open=160,high=161,low=159,close=160.5) for i in range(5)]
  snapshot=dict(symbol='USDJPY',timeframe='M15',direction='BULL',candle=4600,bars=bars)
  plain=render_chart(snapshot)
  for kind in ('level','trend','rectangle','fib','long-position','short-position'):
   snapshot['drawings']=[dict(type=kind,a=dict(time=1000,price=160),b=dict(time=3700,price=160.8),c=dict(time=1000,price=159.5),text='My zone',color='#ff0000')]
   self.assertNotEqual(plain,render_chart(snapshot),kind)
  snapshot['drawings']=[dict(type='level',a=dict(time=1000,price=9999))]
  self.assertEqual(plain,render_chart(snapshot))
 def test_chart_is_png_with_signal_and_only_closed_history(self):
  from PIL import Image
  bars=[dict(time=1000+i*900,open=160+i*.01,high=160.1+i*.01,low=159.9+i*.01,close=160.04+i*.01) for i in range(65)]
  snapshot=dict(symbol='USDJPY',timeframe='M15',direction='BULL',candle=bars[-2]['time'],bars=bars,broker_time_offset=7200)
  image=render_chart(snapshot)
  self.assertTrue(image.startswith(b'\x89PNG\r\n\x1a\n'));self.assertLess(len(image),5_000_000)
  with Image.open(io.BytesIO(image)) as chart:self.assertEqual(chart.size,(1200,680))
  # Future candles must never influence the exported chart.
  bars[-1].update(open=999,high=1000,low=998,close=999)
  self.assertEqual(image,render_chart(snapshot))
 def test_missing_signal_or_invalid_prices_do_not_render_misleading_chart(self):
  snapshot=dict(symbol='USDJPY',timeframe='M15',direction='BEAR',candle=1000,bars=[dict(time=900,open=1,high=2,low=0,close=1)])
  with self.assertRaises(ValueError):render_chart(snapshot)
  snapshot['candle']=900;snapshot['bars'][0]['high']=float('nan')
  with self.assertRaises(ValueError):render_chart(snapshot)
