import time
import unittest
from types import SimpleNamespace as Row
from tests import test_terminal

class BulkCloseTests(unittest.TestCase):
 def setUp(self):
  test_terminal.TerminalTests.setUp(self)
  self.positions={41:Row(ticket=41,symbol='EURUSD',type=0,volume=.1,price_open=1.09,profit=7.81),42:Row(ticket=42,symbol='GBPUSD',type=1,volume=.2,price_open=1.12,profit=-2.5)}
  self.mt.positions_get.side_effect=lambda **kw:tuple(p for p in self.positions.values() if not kw or p.ticket==kw.get('ticket'))
  def send(request):
   self.positions.pop(request['position'],None)
   return Row(retcode=10009,comment='Done',order=request['position'],deal=99,price=request['price'],volume=request['volume'])
  self.mt.order_send.side_effect=send
  self.body=dict(scope='ALL',expected_account='123',expected_server='Demo')
 def preview(self,**values):return self.terminal.bulk_close_preview({**self.body,**values})
 def test_review_is_read_only_and_symbol_scope_is_exact(self):
  result=self.preview();self.assertEqual(len(result['positions']),2);self.assertAlmostEqual(result['profit'],5.31);self.assertAlmostEqual(result['lots'],.3);self.mt.order_send.assert_not_called()
  selected=self.preview(scope='SYMBOL',symbol='GBPUSD');self.assertEqual([p['ticket'] for p in selected['positions']],['42'])
 def test_confirm_closes_only_reviewed_exact_tickets_once(self):
  review=self.preview();self.positions[43]=Row(ticket=43,symbol='EURUSD',type=0,volume=.1,price_open=1.09,profit=0)
  result=self.terminal.bulk_close_submit(review);self.assertEqual([r['status'] for r in result['results']],['closed','closed']);self.assertEqual(set(self.positions),{43});self.assertEqual(self.mt.order_send.call_count,2)
  sent=[call.args[0] for call in self.mt.order_send.call_args_list];self.assertEqual([(r['position'],r['type'],r['volume']) for r in sent],[(41,1,.1),(42,0,.2)])
  with self.assertRaises(ValueError):self.terminal.bulk_close_submit(review)
  self.assertEqual(self.mt.order_send.call_count,2);self.mt.orders_get.assert_not_called()
 def test_changed_position_aborts_entire_preflight(self):
  review=self.preview();self.positions[42].volume=.1
  with self.assertRaisesRegex(ValueError,'changed'):self.terminal.bulk_close_submit(review)
  self.mt.order_send.assert_not_called()
 def test_account_change_and_expiry_never_send(self):
  for change in ('account','expiry'):
   self.account.login=123;review=self.preview()
   if change=='account':self.account.login=456
   else:self.terminal.bulk_close_previews[review['preview']]['expires']=0
   with self.assertRaises(ValueError):self.terminal.bulk_close_submit(review)
  self.mt.order_send.assert_not_called()
 def test_unknown_outcome_stops_remaining_positions_without_retry(self):
  review=self.preview();self.mt.order_send.side_effect=None;self.mt.order_send.return_value=None
  result=self.terminal.bulk_close_submit(review);self.assertEqual([r['status'] for r in result['results']],['unknown','not_sent']);self.assertEqual(self.mt.order_send.call_count,1)
 def test_known_rejection_is_reported_and_next_position_can_close(self):
  real=self.mt.order_send.side_effect
  self.mt.order_send.side_effect=lambda request:Row(retcode=10021,comment='Price off',order=0,deal=0,price=0,volume=0) if request['position']==41 else real(request)
  result=self.terminal.bulk_close_submit(self.preview());self.assertEqual([r['status'] for r in result['results']],['rejected','closed']);self.assertEqual(set(self.positions),{41})
 def test_partial_fill_is_reported_without_retry(self):
  real=self.mt.order_send.side_effect
  def send(request):
   if request['position']!=41:return real(request)
   self.positions[41].volume=.05;return Row(retcode=10010,comment='Partial',order=41,deal=99,price=request['price'],volume=.05)
  self.mt.order_send.side_effect=send
  result=self.terminal.bulk_close_submit(self.preview());self.assertEqual(result['results'][0]['status'],'partial');self.assertEqual(result['results'][0]['remaining_volume'],.05);self.assertEqual(self.mt.order_send.call_count,2)
 def test_account_switch_after_first_send_stops_next(self):
  real=self.mt.order_send.side_effect
  def send(request):result=real(request);self.account.login=456;return result
  self.mt.order_send.side_effect=send
  result=self.terminal.bulk_close_submit(self.preview());self.assertEqual(result['results'][1]['status'],'not_sent');self.assertEqual(self.mt.order_send.call_count,1)
 def test_stale_quote_empty_scope_and_wrong_expected_account_rejected(self):
  for values in (dict(scope='BAD'),dict(scope='SYMBOL',symbol='UNKNOWN'),dict(expected_account='999')):
   with self.assertRaises(ValueError):self.preview(**values)
  self.tick.time=time.time()-60
  with self.assertRaisesRegex(ValueError,'stale'):self.preview()
  self.mt.order_send.assert_not_called()
 def test_ambiguous_broker_codes_halt_remaining_without_retry(self):
  for code in (10011,10012,10028,10031,19999):
   with self.subTest(code=code):
    self.mt.order_send.reset_mock();self.mt.order_send.side_effect=None;self.mt.order_send.return_value=Row(retcode=code,comment='Uncertain broker status',order=0,deal=0,price=0,volume=0)
    result=self.terminal.bulk_close_submit(self.preview());self.assertEqual([r['status'] for r in result['results']],['unknown','not_sent']);self.assertEqual(self.mt.order_send.call_count,1)

if __name__=='__main__':unittest.main()
