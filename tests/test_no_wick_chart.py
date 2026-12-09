import io
import unittest
from no_wick_chart import render_chart

class ChartTests(unittest.TestCase):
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
