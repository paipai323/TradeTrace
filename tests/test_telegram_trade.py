import threading
import unittest
from types import SimpleNamespace as Row
from unittest.mock import Mock, patch

from telegram_trade import TelegramTradeApprovals, confirmed_swing, order_plan


class TelegramTradeTests(unittest.TestCase):
    def setUp(self):
        self.identity = dict(account='12', server='Demo', terminal_data_path='C:/fixture')
        self.terminal = Mock()
        self.monitor = Row(running=True, active_config=dict(channels=dict(telegram=True),
                           telegram_orders=dict(enabled=True,buffer_pips=2)), generation=1, last_tick=100,
                           shutdown=threading.Event(), lock=threading.RLock(), api_lock=threading.RLock(),
                           clock=lambda:100, telegram=Mock(revision=3), feed=Mock())
        self.monitor.feed.context.return_value = self.identity
        self.trades = TelegramTradeApprovals(self.monitor, self.terminal)
        self.request = dict(symbol='EURUSD', price=1.1, sl=1.09, tp=1.11, volume=.5, deviation=20,type=0)
        self.terminal.preview.return_value = dict(preview='fake',request=self.request,account='12',server='Demo',demo=True)
        self.account = Row(equity=10000,margin_mode=2,currency='USD')
        self.mt = self.terminal.bridge.mt
        self.mt.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING=2
        self.mt.symbol_info.return_value=Row(point=.00001)
        self.mt.order_calc_profit.return_value=-200
        self.sent=[]
        def submit(body, *, reviewed_guard):
            reviewed_guard(dict(self.request), self.account)
            self.sent.append(body)
            return dict(retcode=10009,comment='Fixture',order='42',deal='43',volume=.5,price=1.1)
        self.terminal.submit.side_effect=submit
        item=dict(at=99,revision=3,generation=1,context=self.identity)
        self.trades.offer(item,dict(symbol='EURUSD',timeframe='M15',direction='BULL'))
        self.code=next(iter(self.trades.offers))
        plan=patch('telegram_trade.order_plan',return_value=(
            dict(symbol='EURUSD'),dict(price=1.1,risk=200,reward=200,budget=250,currency='USD')))
        self.plan=plan.start()
        self.addCleanup(plan.stop)

    def tap(self, data, sender=12, revision=3):
        return self.trades.handle(dict(callback_query=dict(data=data, **{'from':dict(id=sender)},
                                  message=dict(chat=dict(type='private',id=12)))), '12', revision)

    def review(self):
        content, buttons=self.tap('nw:r:'+self.code)
        self.assertIn('2.5%',content)
        self.assertIn('SL 1.09',content)
        return buttons[0][0][1]

    def test_edit_replaces_approval_and_only_current_approval_sends_once(self):
        original=self.review()
        self.terminal.submit.assert_not_called()
        _, buttons=self.trades.handle(dict(message=dict(chat=dict(type='private',id=12),
            text=f'/levels {self.code} 1.09 auto', **{'from':dict(id=12)})), '12', 3)
        self.assertEqual(self.plan.call_args.args[-1],(1.09,None))
        updated=buttons[0][0][1]
        self.tap(original)
        self.assertIsNone(self.tap(updated,sender=34))
        self.terminal.submit.assert_not_called()
        content,_=self.tap(updated)
        self.assertIn('deal 43',content)
        self.tap(updated)
        self.assertEqual(self.sent,[dict(preview='fake')])

    def test_expired_offer_or_account_switch_never_submits(self):
        approval=self.review()
        self.monitor.feed.context.return_value=dict(self.identity,account='99')
        self.tap(approval)
        self.terminal.submit.assert_not_called()
        self.monitor.feed.context.return_value=self.identity
        self.monitor.clock=lambda:401
        self.monitor.last_tick=401
        self.tap(approval)
        self.terminal.submit.assert_not_called()

    def test_expired_preview_and_stopped_monitor_never_submit(self):
        approval=self.review()
        with patch('telegram_trade.time.monotonic',return_value=10**12):
            text,_=self.tap(approval)
        self.assertIn('expired',text)
        approval=self.review()
        self.monitor.running=False
        self.tap(approval)
        self.terminal.submit.assert_not_called()

    def test_quote_change_never_reaches_broker(self):
        approval=self.review()
        preview=self.trades.offers[self.code]['approval'][1]
        preview['request']=dict(self.request,price=1.1001)
        text,_=self.tap(approval)
        self.assertIn('No order sent',text)
        self.assertEqual(self.sent,[])

    def test_intermediate_edit_cannot_submit(self):
        approval=self.review()
        self.tap('nw:s:'+self.code)
        self.tap(approval)
        self.terminal.submit.assert_not_called()

    def test_strict_bos_uses_close(self):
        # Two rising swing pairs establish bullish structure in the shared engine.
        highs=[10,11,15,11,10,10,11,16,11,11,12,12,17,17]
        lows=[8,9,10,8,6,8,9,11,9,8,9,10,11,12]
        bars=[dict(time=i+1,high=h,low=l,open=(h+l)/2,close=(h+l)/2) for i,(h,l) in enumerate(zip(highs,lows))]
        self.assertIsNone(confirmed_swing(bars,'BUY'))
        bars[-1]['close']=16.5
        self.assertEqual(confirmed_swing(bars,'BUY'),8)

    def test_stop_buffer_pips_and_lots_use_broker_equity(self):
        self.plan.side_effect=order_plan
        self.terminal.connection.return_value=(self.mt,self.account)
        self.mt.symbol_info.return_value=Row(point=.00001,trade_tick_size=.00001,digits=5,volume_min=.01,volume_step=.01,volume_max=10)
        self.mt.symbol_info_tick.return_value=Row(bid=1.0999,ask=1.1)
        self.mt.ORDER_TYPE_BUY=0
        self.mt.order_calc_profit.side_effect=lambda side,symbol,volume,entry,stop:(stop-entry)*100000*volume
        offer=dict(symbol='EURUSD',side='BUY',swing=1.098)
        body,plan=order_plan(self.terminal,offer,2)
        self.assertAlmostEqual(body['sl'],1.0978)
        self.assertAlmostEqual(body['tp'],1.1022)
        self.assertEqual(plan['budget'],250)
        self.assertLessEqual(plan['adverse_loss'],250)
        edited,_=order_plan(self.terminal,offer,2,(1.099,1.104))
        self.assertGreater(edited['volume'],body['volume'])
        self.assertEqual(edited['tp'],1.104)
