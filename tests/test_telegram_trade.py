import threading
import unittest
from types import SimpleNamespace as Row
from unittest.mock import Mock, patch

from telegram_trade import TelegramTradeApprovals, confirmed_swing, order_plan
from no_wick_alerts import MT5NoWickFeed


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
        self.mt.ORDER_TYPE_BUY=0
        self.mt.order_calc_profit.return_value=-200
        self.sent=[]
        def submit(body, *, reviewed_guard):
            reviewed_guard(dict(self.request), self.account)
            self.sent.append(body)
            return dict(retcode=10008,comment='Fixture',order='42',deal='0',volume=0,price=0)
        self.terminal.submit.side_effect=submit
        item=dict(at=99,revision=3,generation=1,context=self.identity)
        self.trades.offer(item,dict(symbol='EURUSD',timeframe='M15',direction='BULL',entry=1.1))
        self.code=next(iter(self.trades.offers))
        plan=patch('telegram_trade.order_plan',return_value=(
            dict(symbol='EURUSD'),dict(price=1.1,risk=200,reward=200,budget=250,risk_pips=100,reward_pips=100,
                                       risk_percent=2.5,suggested_tp=1.11,currency='USD')))
        self.plan=plan.start()
        self.addCleanup(plan.stop)

    def tap(self, data, sender=12, revision=3):
        return self.trades.handle(dict(callback_query=dict(data=data, **{'from':dict(id=sender)},
                                  message=dict(chat=dict(type='private',id=12)))), '12', revision)

    def review(self):
        content, buttons=self.tap('nw:r:'+self.code)
        self.assertIn('2.5%',content)
        self.assertIn('SL 1.09',content)
        self.assertIn('BUY LIMIT EURUSD',content)
        self.assertIn('Fixed entry 1.1',content)
        self.assertIn('Approval expires in 5 minutes',content)
        self.assertEqual(self.terminal.preview.call_args.kwargs,dict(valid_for=300))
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
        self.assertIn('Pending order accepted',content)
        self.mt.order_calc_profit.assert_called_with(0,'EURUSD',.5,1.1,1.09)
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

    def test_five_minutes_start_at_review_even_near_alert_expiry(self):
        now=[395]
        self.monitor.clock=lambda:now[0]
        self.monitor.last_tick=now[0]
        with patch('telegram_trade.time.monotonic',side_effect=lambda:now[0]):
            approval=self.review()
            now[0]+=299
            self.monitor.last_tick=now[0]
            self.trades.offer(dict(at=now[0],revision=3,generation=1,context=self.identity),
                              dict(symbol='EURUSD',timeframe='M15',direction='BULL',entry=1.1))
            result,_=self.tap(approval)
        self.assertIn('Pending order accepted',result)
        self.assertEqual(self.sent,[dict(preview='fake')])

    def test_demo_test_card_requires_demo_at_delivery_and_approval(self):
        self.account.trade_mode=0
        self.mt.ACCOUNT_TRADE_MODE_DEMO=0
        self.terminal.connection.return_value=(self.mt,self.account)
        item=dict(at=99,revision=3,generation=1,context=self.identity,demo_test=True)
        signal=dict(symbol='EURUSD',timeframe='M15',direction='BULL')
        self.account.trade_mode=2
        self.assertIsNone(self.trades.offer(item,signal))
        self.account.trade_mode=0
        self.assertTrue(self.trades.offer(item,signal))
        self.assertIn('DEMO TEST',self.monitor.telegram.trade_message.call_args.args[0])
        self.code=next(reversed(self.trades.offers))
        approval=self.review()
        self.terminal.submit.assert_not_called()
        self.account.trade_mode=2
        self.tap(approval)
        self.terminal.submit.assert_not_called()
        self.account.trade_mode=0
        self.tap(approval)
        self.assertEqual(self.sent,[dict(preview='fake')])

    def test_demo_uses_actual_closed_no_wick_with_valid_fixed_limit(self):
        self.account.trade_mode=0
        self.mt.ACCOUNT_TRADE_MODE_DEMO=0
        self.mt.TIMEFRAME_M15=15
        self.terminal.connection.return_value=(self.mt,self.account)
        self.terminal.broker_offset.return_value=7200
        self.mt.symbol_info.return_value=Row(point=.00001,trade_tick_size=.00001,trade_stops_level=10)
        self.mt.symbol_info_tick.return_value=Row(bid=1.1005,ask=1.1006)
        self.mt.copy_rates_from_pos.return_value=[
            dict(time=900,open=1.099,low=1.099,high=1.101,close=1.100),
            dict(time=1800,open=1.100,low=1.100,high=1.102,close=1.101),
            dict(time=2700,open=1.101,low=1.101,high=1.103,close=1.102),
        ]
        feed=MT5NoWickFeed(self.terminal)
        signal=feed.demo_review_signal(dict(symbol='EURUSDm',timeframe='M15',direction='BOTH'))
        self.mt.copy_rates_from_pos.assert_called_with('EURUSDm',15,1,120)
        self.assertEqual((signal['direction'],signal['entry'],signal['chart']['candle']),('BULL',1.100,1800))
        self.assertEqual(len(signal['chart']['bars']),2)
        self.assertTrue(signal['chart']['historical_signal'])
        with self.assertRaisesRegex(ValueError,'No closed'):
            feed.demo_review_signal(dict(symbol='EURUSDm',timeframe='M15',direction='BEAR'))

    def test_change_to_fixed_entry_never_reaches_broker(self):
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

    def test_choose_account_rebuilds_review_and_disables_old_approval(self):
        original_approval=self.review()
        live=dict(self.identity,account='50',server='Live',mode=2)
        self.monitor.telegram_accounts=Mock()
        self.monitor.telegram_accounts.matching.return_value={'registered':live}
        self.terminal.connection.return_value=(self.mt,Row(login=12,server='Demo',trade_mode=0))
        self.mt.ACCOUNT_TRADE_MODE_DEMO=0
        self.terminal.previews={'previous':'stale'}
        self.monitor.phase='running'
        self.monitor.feed.review_signal_on_account.return_value=dict(symbol='EURUSDm',entry=1.1,chart={'bars':[]})
        def switch(profile):
            self.monitor.generation+=1
            self.monitor.feed.context.return_value=profile
            self.terminal.preview.return_value=dict(preview='new-broker-review',request=self.request,
                                                    account='50',server='Live',demo=False)
            return profile
        self.monitor.switch_telegram_account=Mock(side_effect=switch)
        _,accounts=self.tap('nw:k:'+self.code)
        self.assertIn('LIVE',accounts[1][0][0])
        _,buttons=self.tap(accounts[1][0][1])
        self.monitor.telegram_accounts.save.assert_called_once_with(self.identity,0)
        self.monitor.switch_telegram_account.assert_called_once_with(live)
        self.assertEqual(self.terminal.previews,{})
        self.tap(original_approval)
        self.terminal.submit.assert_not_called()
        reply=self.tap(buttons[0][0][1])
        self.assertIn('LIVE · 50 · Live',reply[0])
        self.assertIn('EURUSDm',reply[0])
        self.monitor.feed.review_signal_on_account.assert_called_once()
        self.terminal.submit.assert_not_called()
        self.assertNotEqual(reply[1][0][0][1],original_approval)

    def test_button_edits_keep_tp_until_apply_and_only_latest_approval_places_order(self):
        self.plan.side_effect=order_plan
        self.terminal.connection.return_value=(self.mt,self.account)
        self.mt.symbol_info.return_value=Row(point=.00001,trade_tick_size=.00001,digits=5,volume_min=.01,
            volume_step=.01,volume_max=10,trade_stops_level=0)
        self.mt.symbol_info_tick.return_value=Row(bid=1.1019,ask=1.102)
        self.mt.order_calc_profit.side_effect=lambda side,symbol,volume,entry,exit:(exit-entry)*100000*volume
        offer=self.trades.offers[self.code]
        offer['swing']=1.098

        def preview(body, *, valid_for):
            self.request=dict(symbol=body['symbol'],price=body['price'],sl=body['sl'],
                              tp=body['tp'],volume=body['volume'],deviation=20,type=0)
            return dict(preview='fake',request=self.request,account='12',server='Demo',demo=True)
        self.terminal.preview.side_effect=preview
        _,buttons=self.tap('nw:r:'+self.code)
        first=buttons[0][0][1]
        initial_tp=self.request['tp']
        initial_volume=self.request['volume']

        def edit(field,value):
            prompt,_,options=self.tap(f'nw:f:{self.code}:{field}')
            self.assertTrue(options['force_reply'])
            self.tap(first)
            update=dict(chat=dict(type='private',id=12),text=value,**{'from':dict(id=12)},
                        reply_to_message=dict(text=prompt,**{'from':dict(is_bot=True)}))
            return self.trades.handle(dict(message=update),'12',3)

        text,_=edit('sl','1.099')
        self.assertEqual(self.request['tp'],initial_tp)
        self.assertIn('Suggested 1:1 TP 1.101',text)
        self.assertGreater(self.request['volume'],initial_volume)
        edit('entry','1.1001')
        self.assertEqual(self.request['tp'],initial_tp)
        text,_=edit('risk','1.25%')
        self.assertIn('1.25% equity budget',text)
        edit('tp','1.102')
        self.assertEqual(self.request['tp'],1.102)
        _,buttons=self.tap('nw:t:'+self.code)
        self.assertAlmostEqual(self.request['tp'],1.1012)
        self.terminal.submit.assert_not_called()
        result,_=self.tap(buttons[0][0][1])
        self.assertIn('Pending order accepted',result)
        self.assertEqual(self.sent,[dict(preview='fake')])

    def test_review_renders_levels_and_sends_photo_with_approval_without_submitting(self):
        self.trades.offers[self.code]['chart'] = dict(symbol='EURUSD',timeframe='M15',bars=[{}])
        callback = dict(id='callback',data='nw:r:'+self.code,**{'from':dict(id=12)},
                        message=dict(chat=dict(type='private',id=12)))
        self.monitor.telegram.status.return_value=dict(configured=True)
        self.monitor.telegram.trade_updates.return_value=('12',[dict(update_id=1,callback_query=callback)])
        with patch('telegram_trade.render_chart',return_value=b'fixture-png') as render:
            self.trades.poll()
        self.assertEqual(render.call_args.args[0]['order_levels'],dict(entry=1.1,sl=1.09,tp=1.11))
        self.assertEqual(render.call_args.args[0]['order_estimate'],dict(risk=200,reward=200,risk_pips=100,reward_pips=100,currency='USD'))
        sent=self.monitor.telegram.trade_message.call_args
        self.assertEqual(sent.kwargs['photo'],b'fixture-png')
        self.assertEqual(sent.args[1][0][0][0],'Approve & send')
        self.terminal.submit.assert_not_called()

    def test_strict_bos_uses_close(self):
        # Two rising swing pairs establish bullish structure in the shared engine.
        highs=[10,11,15,11,10,10,11,16,11,11,12,12,17,17]
        lows=[8,9,10,8,6,8,9,11,9,8,9,10,11,12]
        bars=[dict(time=i+1,high=h,low=l,open=(h+l)/2,close=(h+l)/2) for i,(h,l) in enumerate(zip(highs,lows))]
        self.assertIsNone(confirmed_swing(bars,'BUY'))
        bars[-1]['close']=16.5
        self.assertEqual(confirmed_swing(bars,'BUY'),8)

    def test_bos_accepts_latest_opposite_swing_before_the_broken_level(self):
        highs=[10,10,10,11,12,15,13,12,12,12,13,16,14,14,17,17]
        lows=[8,7,6,8,9,10,9,8,7,9,10,11,12,12,13,14]
        bars=[dict(time=i+1,high=h,low=l,open=(h+l)/2,close=(h+l)/2) for i,(h,l) in enumerate(zip(highs,lows))]
        bars[-1]['close']=16.5
        mirrored=[dict(time=b['time'],high=30-b['low'],low=30-b['high'],open=30-b['open'],close=30-b['close']) for b in bars]
        for side,history,price in [('BUY',bars,7),('SELL',mirrored,23)]:
            with self.subTest(side=side):
                self.assertIsNone(confirmed_swing(history[:-1],side),'Wick alone does not confirm BOS')
                self.assertEqual(confirmed_swing(history,side),price)

    def test_stop_buffer_pips_and_lots_use_broker_equity(self):
        self.plan.side_effect=order_plan
        self.terminal.connection.return_value=(self.mt,self.account)
        self.mt.symbol_info.return_value=Row(point=.00001,trade_tick_size=.00001,digits=5,volume_min=.01,volume_step=.01,volume_max=10,trade_stops_level=0)
        self.mt.symbol_info_tick.return_value=Row(bid=1.1009,ask=1.101)
        self.mt.ORDER_TYPE_BUY=0
        self.mt.order_calc_profit.side_effect=lambda side,symbol,volume,entry,stop:(stop-entry)*100000*volume
        offer=dict(symbol='EURUSD',side='BUY',swing=1.098,entry=1.1)
        body,plan=order_plan(self.terminal,offer,2)
        self.assertAlmostEqual(body['sl'],1.0978)
        self.assertAlmostEqual(body['tp'],1.1022)
        self.assertEqual((body['order_kind'],body['price']),('LIMIT',1.1))
        self.assertEqual(plan['budget'],250)
        self.assertAlmostEqual(plan['risk_pips'],22)
        self.assertAlmostEqual(plan['reward_pips'],22)
        self.assertLessEqual(plan['risk'],250)
        self.mt.symbol_info_tick.return_value=Row(bid=1.1019,ask=1.102)
        self.assertEqual(order_plan(self.terminal,offer,2)[0],body)
        edited,_=order_plan(self.terminal,offer,2,(1.099,1.104))
        self.assertGreater(edited['volume'],body['volume'])
        self.assertEqual(edited['tp'],1.104)

        self.mt.symbol_info_tick.return_value=Row(bid=1.0998,ask=1.0999)
        with self.assertRaisesRegex(ValueError,'already crossed'):
            order_plan(self.terminal,offer,2)
        self.mt.ORDER_TYPE_SELL=1
        self.mt.order_calc_profit.side_effect=lambda side,symbol,volume,entry,stop:(entry-stop)*100000*volume
        sell,_=order_plan(self.terminal,dict(symbol='EURUSD',side='SELL',entry=1.1,swing=1.102),2)
        self.assertEqual((sell['order_kind'],sell['price'],sell['sl'],sell['tp']),('LIMIT',1.1,1.1022,1.0978))
