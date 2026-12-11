import threading
import unittest
from types import SimpleNamespace as Row
from unittest.mock import Mock, patch

from telegram_trade import TelegramTradeApprovals


class TelegramPositionTests(unittest.TestCase):
    def setUp(self):
        self.mt=Mock(POSITION_TYPE_BUY=0,POSITION_TYPE_SELL=1,ORDER_TYPE_BUY=0,ORDER_TYPE_SELL=1,ACCOUNT_TRADE_MODE_DEMO=0)
        self.account=Row(login=12,server='Demo',trade_mode=0,currency='USD')
        self.position=Row(ticket=42,identifier=9,symbol='EURUSDm',type=0,volume=.42,profit=10.5)
        self.mt.positions_get.side_effect=self.positions_get
        self.terminal=Mock()
        self.terminal.connection.return_value=(self.mt,self.account)
        self.request=dict(position=42,symbol='EURUSDm',type=1,volume=.42,price=1.08)
        self.terminal.close_preview.return_value=dict(account='12',server='Demo',request=self.request,preview='preview-close')
        self.terminal.submit.side_effect=self.submit
        self.orders=[]
        self.context=dict(account='12',server='Demo',terminal_data_path='C:/fixture',broker_connected=True)
        monitor=Row(running=False,active_config=None,
                    shared_config=dict(telegram_orders=dict(enabled=True),channels=dict(telegram=True)),
                    shutdown=threading.Event(),lock=threading.RLock(),api_lock=threading.RLock(),
                    telegram=Mock(revision=4),feed=Mock())
        monitor.feed.context.return_value=self.context
        self.trade=TelegramTradeApprovals(monitor,self.terminal)

    def positions_get(self, ticket=None):
        return [self.position] if self.position is not None and ticket in (None,self.position.ticket) else []

    def submit(self, body, *, reviewed_guard):
        reviewed_guard(dict(self.request,price=1.0801),self.account)
        self.orders.append(body)
        return dict(retcode=10009,comment='Fixture close',remaining_volume=0)

    def command(self, text, sender=12, revision=4):
        message=dict(chat=dict(type='private',id=12),text=text,**{'from':dict(id=sender)})
        return self.trade.handle(dict(message=message),'12',revision)

    def tap(self, data, sender=12, revision=4):
        callback=dict(data=data,message=dict(chat=dict(type='private',id=12)),**{'from':dict(id=sender)})
        return self.trade.handle(dict(callback_query=callback),'12',revision)

    def review(self):
        message,buttons=self.command('/positions')
        self.assertIn('DEMO',message)
        self.assertIn('EURUSDm BUY',message)
        self.assertIn('+10.50 USD',message)
        self.terminal.submit.assert_not_called()
        message,buttons=self.tap(buttons[0][0][1])
        self.assertIn('Close whole position #42',message)
        self.assertIn('0.42 lots',message)
        self.assertEqual(buttons[0][0][0],'Confirm close')
        self.assertEqual(buttons[0][0][2],'danger')
        self.terminal.close_preview.assert_called_with({'position':'42'},valid_for=300)
        self.terminal.submit.assert_not_called()
        return buttons[0]

    def test_only_the_current_private_confirmation_closes_once(self):
        confirm,_=self.review()
        self.assertIsNone(self.tap(confirm[1],sender=13))
        self.assertIsNone(self.tap(confirm[1],revision=3))
        self.assertEqual(self.orders,[])
        message,_=self.tap(confirm[1])
        self.assertIn('Position #42 closed.',message)
        self.assertEqual(self.orders,[dict(preview='preview-close')])
        self.tap(confirm[1])
        self.assertEqual(len(self.orders),1)

    def test_account_switch_or_volume_change_blocks_send(self):
        for change in ('account','volume'):
            with self.subTest(change=change):
                confirm,_=self.review()
                if change=='account':
                    self.context['terminal_data_path']='C:/other'
                else:
                    self.position.volume=.12
                message,_=self.tap(confirm[1])
                self.assertIn('No close order sent',message)
                self.assertEqual(self.orders,[])
                self.context['terminal_data_path']='C:/fixture'
                self.position.volume=.42
                self.terminal.submit.reset_mock()

    def test_cancel_and_expired_review_never_submit(self):
        confirm,cancel=self.review()
        self.tap(cancel[1])
        self.tap(confirm[1])
        self.terminal.submit.assert_not_called()
        confirm,_=self.review()
        with patch('telegram_positions.time.monotonic',return_value=10**12):
            self.tap(confirm[1])
        self.terminal.submit.assert_not_called()

    def test_second_review_invalidates_first_and_replaced_position_is_not_closed(self):
        first,_=self.review()
        second,_=self.review()
        self.tap(first[1])
        self.terminal.submit.assert_not_called()
        self.position.identifier=100
        message,_=self.tap(second[1])
        self.assertIn('No close order sent',message)
        self.assertEqual(self.orders,[])

    def pending_fixture(self):
        self.pending=Row(ticket=89,symbol='EURUSDm',type=2,volume_current=.42,price_open=1.079,
                         sl=1.078,tp=1.08,type_time=0,time_expiration=0)
        self.mt.TRADE_ACTION_REMOVE=8
        self.mt.order_calc_profit.side_effect=lambda side,symbol,volume,entry,price: (price-entry)*volume*100000
        self.mt.orders_get.side_effect=lambda ticket=None:[self.pending] if self.pending and ticket in (None,89) else []
        request=dict(order=89,symbol='EURUSDm',action=8)
        self.terminal.cancel_preview.return_value=dict(account='12',server='Demo',request=request,preview='fake-cancel')
        def cancel(body, *, reviewed_guard):
            reviewed_guard(request,self.account)
            self.orders.append(body)
            return dict(retcode=10009,comment='Fixture cancellation')
        self.terminal.submit.side_effect=cancel

    def review_pending(self):
        message,buttons=self.command('/orders')
        self.assertIn('EURUSDm Buy Limit',message)
        self.assertIn('Entry 1.079',message)
        self.assertIn('🔴 Est. loss at SL -42.00 USD',message)
        self.assertIn('🟢 Est. gain at TP +42.00 USD',message)
        self.terminal.submit.assert_not_called()
        message,buttons=self.tap(buttons[0][0][1])
        self.assertIn('Cancel pending order',message)
        self.assertIn('Est. gain at TP +42.00 USD',message)
        self.assertEqual(buttons[0][0][0],'Confirm cancellation')
        self.assertEqual(buttons[0][0][2],'danger')
        self.terminal.cancel_preview.assert_called_with({'order':'89'},valid_for=300)
        self.terminal.submit.assert_not_called()
        return buttons[0]

    def test_pending_cancel_requires_private_confirmation_and_runs_once(self):
        self.pending_fixture()
        confirm,_=self.review_pending()
        self.assertIsNone(self.tap(confirm[1],sender=13))
        self.terminal.submit.assert_not_called()
        result,_=self.tap(confirm[1])
        self.assertIn('Pending order #89 cancelled',result)
        self.tap(confirm[1])
        self.assertEqual(self.orders,[dict(preview='fake-cancel')])

    def test_pending_fill_or_edit_after_review_blocks_cancellation(self):
        for change in ('fill','edit'):
            with self.subTest(change=change):
                self.pending_fixture()
                confirm,_=self.review_pending()
                if change=='fill':self.pending=None
                else:self.pending.volume_current=.20
                result,_=self.tap(confirm[1])
                self.assertIn('No cancellation sent',result)
                self.assertEqual(self.orders,[])
                self.terminal.submit.reset_mock()

    def test_pending_keep_and_expiry_do_not_cancel(self):
        self.pending_fixture()
        confirm,keep=self.review_pending()
        self.tap(keep[1])
        self.tap(confirm[1])
        self.terminal.submit.assert_not_called()
        confirm,_=self.review_pending()
        with patch('telegram_positions.time.monotonic',return_value=10**12):
            self.tap(confirm[1])
        self.terminal.submit.assert_not_called()

    def test_sell_stop_limit_estimates_use_limit_price_and_sell_side(self):
        self.pending_fixture()
        self.pending.type=7
        self.pending.price_open=1.079
        self.pending.price_stoplimit=1.080
        self.pending.sl=1.081
        self.pending.tp=1.078
        self.mt.order_calc_profit.side_effect=lambda side,symbol,volume,entry,price:(entry-price)*volume*100000
        result,_=self.command('/orders')
        self.assertIn('Trigger 1.079 → Limit 1.08',result)
        self.assertIn('Est. loss at SL -42.00 USD',result)
        self.assertIn('Est. gain at TP +84.00 USD',result)
        self.mt.order_calc_profit.assert_any_call(self.mt.ORDER_TYPE_SELL,'EURUSDm',.42,1.080,1.078)
