import copy
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock
from types import SimpleNamespace as Row
from condition_monitor import ConditionMonitor
from server_strategy import ServerStrategies
from terminal import Terminal


class ServerStrategyTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name);self.now=1000000.;self.visible=8;self.age=0;self.exposed=False;self.entries=[]
        self.values=[10,14,11,16,12,15,13,17,14,18,15,11,13,10,12,9,11]
        self.account=Row(login=123,server='Demo',trade_mode=0,trade_allowed=True,trade_expert=True,equity=10000,currency='USD')
        self.mt=Mock(ACCOUNT_TRADE_MODE_DEMO=0,ORDER_FILLING_FOK=0,ORDER_FILLING_IOC=1,ORDER_FILLING_RETURN=2,TRADE_ACTION_DEAL=1,TRADE_ACTION_PENDING=5,ORDER_TYPE_BUY=0,ORDER_TYPE_SELL=1,ORDER_TYPE_BUY_LIMIT=2,ORDER_TYPE_SELL_LIMIT=3,ORDER_TYPE_BUY_STOP=4,ORDER_TYPE_SELL_STOP=5,ORDER_TIME_GTC=0,ORDER_TIME_SPECIFIED=2)
        self.mt.account_info.return_value=self.account;self.mt.terminal_info.return_value=Row(connected=True,trade_allowed=True,tradeapi_disabled=False)
        self.tick=Row(time=self.now,bid=17.,ask=17.01);self.mt.symbol_info_tick.return_value=self.tick
        self.mt.symbol_info.return_value=Row(volume_min=.01,volume_max=100,volume_step=.01,trade_tick_size=.01,trade_stops_level=0,point=.01,filling_mode=2,expiration_mode=4)
        self.mt.positions_get.side_effect=lambda **kw:[Row(symbol='TEST')] if self.exposed else []
        self.mt.orders_get.return_value=[];self.mt.order_check.return_value=Row(retcode=0,comment='OK')
        self.mt.order_calc_profit.side_effect=lambda side,symbol,volume,entry,exit:(1 if side==0 else -1)*(exit-entry)*volume
        self.mt.order_send.return_value=Row(retcode=10009,comment='Done',order=42,deal=43,price=17.01,volume=1)
        journal=Row(record_condition_entry=lambda *args:self.entries.append(copy.deepcopy(args)))
        self.terminal=Terminal(Row(mt=self.mt,check=lambda:None,journal=journal));self.terminal._order_clock=lambda:self.now
        self.terminal.market=self.market
        self.monitor=ConditionMonitor(self.terminal,threading.RLock(),lambda:self.now,storage_path=self.root/'monitors.json')
        self.strategies=ServerStrategies(self.terminal,self.monitor,self.root/'strategies.json');self.monitor.strategies=self.strategies
        self.body=dict(request_id='server-strategy-1',symbol='TEST',expected_account='123',expected_server='Demo',config=dict(signal='BOTH',direction='TREND',entry='RETEST',action='ALERT',timeframe='M15',trend_timeframe='H1',risk=.5,rr=2,sensitivity=1,buffer=1,expiry=30,cooldown=1,max_trades=10))

    def market(self,body):
        values=self.values[:self.visible] if body['timeframe']!='H1' else self.values[:8]
        frame=900 if body['timeframe']!='H1' else 3600
        bars=[[(900000+i*frame)*1000,p,p+.2,p-.2,p,100] for i,p in enumerate(values)]
        return dict(bars=bars,bid=self.tick.bid,ask=self.tick.ask,quote_time=self.now-self.age,account=str(self.account.login),server=self.account.server,demo=self.account.trade_mode==0,trading_allowed=self.account.trade_allowed,positions=[dict(symbol='TEST')] if self.exposed else [],orders=[],point=.01,tick_size=.01,volume_min=.01,volume_max=100,volume_step=.01,equity=10000)

    def start(self):return self.strategies.start(self.body)['items'][0]['id']
    def step(self,visible=None,seconds=2):
        self.now+=seconds;self.tick.time=self.now-self.age
        if visible is not None:
            self.visible=visible;self.tick.bid=float(self.values[visible-2]);self.tick.ask=self.tick.bid+.01
        with self.monitor.lock:self.monitor.tick()
    def state(self):return self.strategies.status()['items'][0]['state']

    def test_no_ea_required_and_start_ignores_historical_signals(self):
        rid=self.start();self.assertTrue(rid.startswith('srv-'));self.assertEqual(self.state()['attempts'],0)
        self.assertEqual(self.strategies.status()['connection']['executor'],'PYTHON');self.mt.order_send.assert_not_called()
        self.step();self.assertEqual(self.state()['attempts'],0)
    def test_fresh_signal_alert_completes_child_without_order(self):
        self.start();self.step(9);self.assertEqual(self.state()['attempts'],1);self.assertEqual(len(self.monitor.runners),1)
        child=self.monitor.run;self.assertEqual(child['phase'],'finished');self.assertEqual(child['settings']['strategy']['execution'],'SERVER');self.assertEqual(child['observations'][0]['structure']['type'],'BOS');self.mt.order_send.assert_not_called()
    def test_retest_uses_shared_risk_plan_and_journals_actual_execution(self):
        self.body['config']['action']='AUTO';self.start();self.step(9)
        self.mt.order_send.assert_called_once();request=self.mt.order_send.call_args.args[0];self.assertEqual(request['type'],2);self.assertAlmostEqual(request['price'],15.2);self.assertEqual(request['type_time'],2)
        self.assertEqual(request['expiration'],int(self.now+30*60));self.assertEqual(len(self.entries),1)
        setup=self.entries[0][-1]['setup'];self.assertEqual(setup['settings']['strategy']['config']['risk'],.5)
        self.assertLessEqual(setup['automatic_plan']['modeled_loss'],50);self.assertEqual(self.state()['last_result']['order'],'42')
        self.assertNotIn('_submission_intent',self.monitor.run)
    def test_market_entry_uses_market_order_and_holding_guard(self):
        self.body['config'].update(action='AUTO',entry='MARKET');self.start();self.step(9)
        self.assertEqual(self.mt.order_send.call_args.args[0]['type'],0);self.assertEqual(self.entries[0][-1]['setup']['automatic_plan']['hold_breakout'],True)
    def test_signal_not_retried_and_next_fresh_signal_can_enter(self):
        self.body['config']['action']='AUTO';self.start();self.step(9);self.step();self.mt.order_send.assert_called_once()
        self.step(10);self.step(11);self.assertEqual(self.mt.order_send.call_count,2);self.assertEqual(self.state()['attempts'],2)
    def test_symbol_exposure_blocks_signal_and_is_not_replayed(self):
        self.body['config']['action']='AUTO';self.start();self.exposed=True;self.step(9)
        self.assertEqual(self.state()['attempts'],0);self.mt.order_send.assert_not_called()
        self.exposed=False;self.step();self.mt.order_send.assert_not_called();self.step(10);self.step(11);self.mt.order_send.assert_called_once()
    def test_trend_filter_skips_opposite_or_unclear_structure(self):
        original=self.terminal.market
        def market(body):
            data=original(body)
            if body['timeframe']=='H1':data['bars']=[[b[0],30-b[1],30-b[3],30-b[2],30-b[4],100] for b in data['bars']]
            return data
        self.terminal.market=market;self.start();self.step(9);self.assertEqual(self.state()['attempts'],0);self.assertIn('higher-timeframe',self.state()['message'])
    def test_max_attempts_stops_repeated_strategy(self):
        self.body['config']['max_trades']=1;self.start();self.step(9);self.assertEqual(self.state()['phase'],'finished')
        self.step(10);self.step(11);self.assertEqual(self.state()['attempts'],1)
    def test_start_idempotence_and_symbol_owner_guard(self):
        rid=self.start();self.assertEqual(self.start(),rid)
        self.body['request_id']='another-server-request'
        with self.assertRaisesRegex(ValueError,'active'):self.start()
        self.strategies.stop(dict(id=rid));self.strategies.start(self.body);self.assertEqual(len(self.strategies.records),2)
    def test_restart_disarms_and_does_not_rearm(self):
        self.start();restored=ServerStrategies(self.terminal,self.monitor,self.root/'strategies.json')
        self.assertEqual(restored.status()['items'][0]['state']['phase'],'saved');restored.tick();self.mt.order_send.assert_not_called()
    def test_shutdown_saves_strategy_and_stops_worker(self):
        self.start();self.monitor.close();self.assertEqual(self.state()['phase'],'saved');self.assertTrue(self.strategies.closing)
    def test_quote_pause_resumes_without_evaluating_recovery_poll(self):
        self.start();self.age=40;self.step();self.assertEqual(self.state()['phase'],'paused')
        self.age=0;self.step();self.assertEqual(self.state()['phase'],'running');self.assertEqual(self.state()['attempts'],0)
        self.step(9);self.assertEqual(self.state()['attempts'],1)
    def test_closed_candle_during_pause_stops_without_replay(self):
        self.start();self.age=40;self.step();self.age=0;self.step(9)
        self.assertEqual(self.state()['phase'],'stopped');self.assertEqual(self.state()['attempts'],0)
    def test_poll_gap_and_missed_candles_stop(self):
        self.start();self.step(seconds=31);self.assertEqual(self.state()['phase'],'stopped');self.mt.order_send.assert_not_called()
    def test_multiple_new_candles_are_not_replayed(self):
        self.start();self.step(11);self.assertEqual(self.state()['phase'],'stopped');self.assertIn('missed',self.state()['message'])
    def test_account_and_permission_changes_stop_without_orders(self):
        self.body['config']['action']='AUTO';self.start();self.account.trade_allowed=False;self.step(9)
        self.assertEqual(self.state()['phase'],'stopped');self.mt.order_send.assert_not_called()
    def test_unknown_execution_disarms_and_blocks_new_run(self):
        self.body['config']['action']='AUTO';self.mt.order_send.return_value=None;self.start();self.step(9)
        self.assertTrue(self.state()['uncertain']);self.assertEqual(self.state()['phase'],'stopped');self.body['request_id']='fresh-request'
        with self.assertRaisesRegex(ValueError,'unconfirmed'):self.start()
        self.step();self.mt.order_send.assert_called_once()
    def test_stop_during_preparation_prevents_send(self):
        self.body['config']['action']='AUTO';rid=self.start();entered=threading.Event();release=threading.Event();original=self.terminal.condition_plan
        def prepare(body):entered.set();release.wait(3);return original(body)
        self.terminal.condition_plan=prepare;thread=threading.Thread(target=lambda:self.step(9));thread.start();self.assertTrue(entered.wait(2))
        self.strategies.signal_stop(dict(id=rid));release.set();thread.join(4);self.assertFalse(thread.is_alive());self.mt.order_send.assert_not_called();self.assertEqual(self.state()['phase'],'stopped')
    def test_stop_during_final_broker_check_prevents_send(self):
        self.body['config']['action']='AUTO';rid=self.start();checks=[0]
        def check(request):
            checks[0]+=1
            if checks[0]==2:self.strategies.signal_stop(dict(id=rid))
            return Row(retcode=0,comment='OK')
        self.mt.order_check.side_effect=check;self.step(9);self.mt.order_send.assert_not_called();self.assertEqual(self.state()['phase'],'stopped')
    def test_plan_error_consumes_signal_without_retry(self):
        self.body['config']['action']='AUTO';self.start();self.terminal.condition_plan=Mock(side_effect=ValueError('No usable stop swing'))
        self.step(9);self.step();self.assertEqual(self.state()['attempts'],1);self.mt.order_send.assert_not_called()
    def test_external_python_permission_is_required_for_auto_only(self):
        self.mt.terminal_info.return_value.tradeapi_disabled=True
        self.assertFalse(self.strategies.status()['connection']['orders_enabled']);self.start()
        self.strategies.stop(dict(id=next(iter(self.strategies.records))));self.body['request_id']='auto-request';self.body['config']['action']='AUTO'
        with self.assertRaisesRegex(ValueError,'external Python'):self.start()
    def test_strategy_children_never_get_restart_checkpoints(self):
        from restart_resume import checkpoint
        self.start();self.step(9);run=self.monitor.run
        run['phase']='running';run['attempted']=False;run['sequence'].done=False;run['sequence'].index=0
        self.assertIsNone(checkpoint(run,{},self.now,'handoff'))
    def test_corrupt_history_blocks_start_without_orders(self):
        (self.root/'strategies.json').write_text('broken');self.strategies=ServerStrategies(self.terminal,self.monitor,self.root/'strategies.json')
        with self.assertRaisesRegex(ValueError,'unreadable'):self.start()
        self.mt.order_send.assert_not_called()
    def test_existing_native_strategy_blocks_server_start_even_unverified(self):
        native_item=dict(id='str-'+'1'*32,account='123',server='Demo',symbol='TEST',config=self.body['config'],state=dict(phase='running',ea_unverified=True))
        self.strategies.native=Row(error='',bridge=Row(_locate=lambda:{}),discover=lambda context:None,status=lambda:dict(items=[native_item]),active_count=lambda:1)
        with self.assertRaisesRegex(ValueError,'current owner'):self.start()
        self.mt.order_send.assert_not_called()
    def test_inflight_attempt_is_uncertain_after_restart(self):
        self.start();row=next(iter(self.strategies.records.values()));row['state']['in_flight']=True;self.strategies._save()
        restored=ServerStrategies(self.terminal,self.monitor,self.root/'strategies.json');self.assertTrue(restored.status()['items'][0]['state']['uncertain'])
    def test_exposure_rechecked_by_terminal_at_submission(self):
        self.body['config']['action']='AUTO';self.start();original=self.terminal.submit
        def submit(body):self.exposed=True;return original(body)
        self.terminal.submit=submit;self.step(9);self.mt.order_send.assert_not_called();self.assertFalse(self.state()['uncertain']);self.assertIn('position or pending',self.monitor.run['message'])
    def test_pending_order_exposure_blocks_signal(self):
        original=self.terminal.market
        def market(body):data=original(body);data['orders']=[dict(symbol='TEST')];return data
        self.terminal.market=market;self.body['config']['action']='AUTO';self.start();self.step(9);self.assertEqual(self.state()['attempts'],0);self.mt.order_send.assert_not_called()
    def test_candle_revision_stops_strategy(self):
        self.start();original=self.terminal.market
        def market(body):
            data=original(body);data['bars'][-2][4]+=.1;return data
        self.terminal.market=market;self.step();self.assertEqual(self.state()['phase'],'stopped');self.assertIn('changed',self.state()['message'])
    def test_quote_pause_expires_without_new_orders(self):
        self.start();self.age=40;self.step()
        for _ in range(61):self.step()
        self.assertEqual(self.state()['phase'],'stopped');self.assertIn('recovery window',self.state()['message']);self.mt.order_send.assert_not_called()
    def test_persistence_failure_blocks_start(self):
        from unittest.mock import patch
        with patch('server_strategy.atomic',side_effect=OSError('disk failure')):
            with self.assertRaisesRegex(ValueError,'persist'):self.start()
        self.assertEqual(self.strategies.records,{});self.mt.order_send.assert_not_called()
    def test_ms_only_can_generate_a_sell_retest(self):
        self.body['config'].update(action='AUTO',signal='MS',direction='BOTH');self.start()
        for visible in range(9,14):self.step(visible)
        self.mt.order_send.assert_called_once();self.assertEqual(self.mt.order_send.call_args.args[0]['type'],3)
        self.assertEqual(self.monitor.run['observations'][0]['structure']['type'],'MS');self.assertEqual(self.monitor.run['settings']['ticket']['side'],'SELL')

if __name__=='__main__':unittest.main()
