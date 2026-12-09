import unittest
from datetime import datetime,timezone
from unittest.mock import Mock
from tests import test_terminal

class PendingExpiryTests(unittest.TestCase):
 def test_confirmed_broker_offset_uses_broker_candle_and_utc_display_deadline(self):
  self.terminal.quote_clock.offsets[('123','Demo','EURUSD')]=7200;self.tick.time=self.now+7200;self.mt.copy_rates_from_pos.return_value=[dict(time=self.bar+7200)]
  result=self.terminal.preview(self.body)
  self.assertEqual(result['request']['expiration'],self.bar+7200+45*60)
  self.assertEqual(result['expiration_utc'],self.bar+45*60)
  self.mt.order_send.assert_not_called()

 def test_shifted_broker_deadline_still_expires_at_confirmation(self):
  self.terminal.quote_clock.offsets[('123','Demo','EURUSD')]=7200;self.tick.time=self.now+7200;self.mt.copy_rates_from_pos.return_value=[dict(time=self.bar+7200)];self.body['pending_expiry']['candles']=1
  result=self.terminal.preview(self.body);self.now=self.bar+15*60;self.tick.time=self.now+7200
  with self.assertRaisesRegex(ValueError,'expiry.*passed'):self.terminal.submit(result)
  self.mt.order_send.assert_not_called()
 def test_shifted_broker_clock_does_not_accept_stale_or_future_candles(self):
  self.terminal.quote_clock.offsets[('123','Demo','EURUSD')]=7200;self.tick.time=self.now+7200
  for stamp in (self.now+7200+60,self.now+7200-3600):
   self.mt.copy_rates_from_pos.return_value=[dict(time=stamp)]
   with self.subTest(stamp=stamp),self.assertRaisesRegex(ValueError,'candle.*stale|candle.*invalid'):self.terminal.preview(self.body)
  self.mt.order_send.assert_not_called()
 def setUp(self):
  test_terminal.TerminalTests.setUp(self)
  self.now=int(datetime(2026,11,22,3,7,tzinfo=timezone.utc).timestamp())
  self.terminal._order_clock=lambda:self.now;self.tick.time=self.now
  self.mt.ORDER_TIME_SPECIFIED=2;self.mt.TIMEFRAME_M15=15
  self.mt.symbol_info.return_value.expiration_mode=5
  self.bar=self.now-7*60
  self.mt.copy_rates_from_pos.return_value=[dict(time=self.bar)]
  self.body.update(order_kind='PENDING',price=1.09,sl=1.08,tp=1.1,pending_expiry=dict(mode='CANDLES',timeframe='M15',candles=3))
 def test_three_candle_closes_includes_partial_candle_and_uses_broker_expiry(self):
  result=self.terminal.preview(self.body)
  self.assertEqual(result['request']['type_time'],2);self.assertEqual(result['request']['expiration'],self.bar+45*60)
  self.mt.copy_rates_from_pos.assert_called_once_with('EURUSD',15,0,1);self.mt.order_send.assert_not_called()
 def test_review_deadline_is_frozen_at_confirmation(self):
  result=self.terminal.preview(self.body);deadline=self.bar+45*60
  self.now+=9*60;self.tick.time=self.now;self.mt.copy_rates_from_pos.return_value=[dict(time=self.bar+15*60)]
  sent=self.terminal.submit(result);self.assertEqual(self.mt.order_send.call_args.args[0]['expiration'],deadline);self.assertEqual(sent['expires_at'],deadline)
 def test_past_expiry_rejected_at_confirmation_without_sending(self):
  self.body['pending_expiry']['candles']=1;result=self.terminal.preview(self.body);self.now=self.bar+15*60;self.tick.time=self.now
  with self.assertRaisesRegex(ValueError,'expiry.*passed'):self.terminal.submit(result)
  self.mt.order_send.assert_not_called()
 def test_unsupported_broker_has_no_gtc_fallback(self):
  self.mt.symbol_info.return_value.expiration_mode=1
  with self.assertRaisesRegex(ValueError,'Broker.*expiry'):self.terminal.preview(self.body)
  self.mt.order_check.assert_not_called();self.mt.order_send.assert_not_called()
 def test_invalid_or_market_expiry_is_rejected(self):
  for value in (None,{},dict(mode='BAD'),dict(mode='CANDLES',timeframe='MN1',candles=3),dict(mode='CANDLES',timeframe='M15',candles=0),dict(mode='CANDLES',timeframe='M15',candles=True),dict(mode='CANDLES',timeframe='M15',candles=1.5),dict(mode='CANDLES',timeframe='M15',candles=1001)):
   with self.subTest(value=value),self.assertRaises(ValueError):self.terminal.preview({**self.body,'pending_expiry':value})
  with self.assertRaises(ValueError):self.terminal.preview({**self.body,'order_kind':'MARKET'})
 def test_old_missing_or_future_candle_data_is_rejected(self):
  for rows in (None,[],[dict(time=self.now+60)],[dict(time=self.now-3600)]):
   self.mt.copy_rates_from_pos.return_value=rows
   with self.subTest(rows=rows),self.assertRaisesRegex(ValueError,'candle'):self.terminal.preview(self.body)
 def test_default_gtc_and_explicit_gtc_need_no_candle_history(self):
  self.body.pop('pending_expiry')
  for body in (self.body,{**self.body,'pending_expiry':dict(mode='GTC')}):
   result=self.terminal.preview(body);self.assertEqual(result['request']['type_time'],0);self.assertNotIn('expiration',result['request'])
  self.mt.copy_rates_from_pos.assert_not_called()
if __name__=='__main__':unittest.main()


