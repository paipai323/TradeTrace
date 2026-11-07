import copy
import threading
import time
import unittest
from types import SimpleNamespace as Row
from backtest import SimTerminal,simulate,Backtests,validate_request,Cancelled

START=1700000100.

def fixture(ticks=None):
    def bars(seconds):
        base=int(START//seconds)*seconds
        return [[(base+i*seconds)*1000,100,101,99,100,10] for i in range(-50,20)]
    return dict(ticks=ticks or [[START,100,100.1],[START+2,102,102.1],[START+4,104,104.1]],bars={'M1':bars(60),'M5':bars(300)},spec=dict(point=.01,trade_tick_size=.01,volume_min=.1,volume_max=100,volume_step=.1,trade_stops_level=0,digits=2,expiration_mode=4),currency='USD',money_per_price_lot=1,warnings=[])

def request():
    return dict(symbol='TEST',expected_account='123',expected_server='Demo',start=START,end=START+120,equity=10000.,commission=0.,slippage=0.,simulate_trade=True,rows=[dict(rule='TRADED_ABOVE',mode='LIVE',timeframe='M1',level=101)],settings=dict(action='REVIEW',sizing='MANUAL',timeout='0',gap='300',autoPlan=dict(enabled=False),ticket=dict(side='BUY',**{'order-kind':'MARKET','order-price':''},volume=1,sl=99,tp=104)))

class BacktestTests(unittest.TestCase):
    def test_market_fills_at_ask_exits_bid_and_applies_costs(self):
        body=request();body['commission']=.5
        result=simulate(fixture(),body);trade=result['trade']
        self.assertEqual(result['state'],'closed');self.assertEqual(trade['entry'],102.1);self.assertAlmostEqual(trade['net'],1.4)
        self.assertEqual(trade['reason'],'Take profit');self.assertEqual(result['source_action'],'REVIEW')
        self.assertEqual(body['settings']['action'],'REVIEW');self.assertGreater(result['max_drawdown'],0)
    def test_no_live_trading_surface(self):
        terminal=SimTerminal(fixture(),request())
        self.assertFalse(hasattr(terminal.mt,'order_send'));self.assertFalse(hasattr(terminal.mt,'order_check'))
        self.assertFalse(hasattr(terminal.bridge,'journal'))
    def test_conditions_only_never_opens_trade(self):
        body=request();body['simulate_trade']=False
        result=simulate(fixture(),body);self.assertIsNone(result['trade']);self.assertEqual(result['state'],'conditions_passed')
    def test_two_second_poll_does_not_invent_intrapsecond_crossing(self):
        data=fixture([[START,100,100.1],[START+1,103,103.1],[START+1.5,100,100.1],[START+2,100,100.1],[START+4,100,100.1]])
        body=request();body['end']=START+4
        result=simulate(data,body);self.assertEqual(result['completed_steps'],0);self.assertIsNone(result['trade'])
    def test_limit_fills_on_ask_and_is_not_filled_before_creation(self):
        body=request();body['rows'][0]['level']=99;body['settings']['ticket'].update({'order-kind':'PENDING','order-price':100,'tp':102})
        data=fixture([[START,99.9,100],[START+2,100.9,101],[START+3,99.9,100],[START+4,102,102.1]])
        result=simulate(data,body);trade=result['trade'];self.assertEqual(trade['kind'],'LIMIT');self.assertEqual(trade['filled'],START+3);self.assertEqual(trade['entry'],100);self.assertEqual(trade['state'],'closed')
    def test_tick_exit_order_and_gap_stop_slippage(self):
        body=request();body['slippage']=2
        data=fixture([[START,100,100.1],[START+2,102,102.1],[START+3,97,97.1],[START+4,105,105.1]])
        trade=simulate(data,body)['trade'];self.assertEqual(trade['reason'],'Stop loss');self.assertEqual(trade['exit'],96.98);self.assertAlmostEqual(trade['entry'],102.12)
    def test_historical_silence_skips_stale_samples_then_continues(self):
        data=fixture([[START,100,100.1],[START+200,102,102.1],[START+202,104,104.1]])
        body=request();body['end']=START+210
        result=simulate(data,body);self.assertEqual(result['state'],'closed')
        self.assertEqual(result['trade']['filled'],START+200)
        self.assertGreater(result['skipped_quote_samples'],0)
        self.assertEqual(result['gap_count'],1)
        self.assertFalse(any(event['type'] in ('Quote pause','Quote resumed','Monitoring interrupted') for event in result['events']))
    def test_configured_sequence_gap_still_resets_progress(self):
        body=request();body['simulate_trade']=False;body['end']=START+402
        body['rows'].append(dict(rule='TRADED_ABOVE',mode='LIVE',timeframe='M1',level=110))
        data=fixture([[START,100,100.1],[START+2,102,102.1],[START+402,111,111.1]])
        result=simulate(data,body)
        self.assertEqual(result['completed_steps'],0)
        self.assertTrue(any(event['type']=='reset' and event['reason']=='quote-gap' for event in result['observations']))
    def test_stale_candle_sampling_does_not_replay_an_unobserved_close(self):
        body=request();body['simulate_trade']=False;body['end']=START+120
        body['rows']=[dict(rule='CLOSE_ABOVE',mode='CANDLE',timeframe='M1',level=101)]
        data=fixture([[START,100,100.1]])
        for row in data['bars']['M1']:
            if row[0]/1000>=START:row[1:5]=[100,104,99,103]
        result=simulate(data,body)
        self.assertEqual(result['completed_steps'],0);self.assertIsNone(result['trade'])
    def test_invalidation_checked_before_entry(self):
        body=request();body['settings']['invalidation']=dict(enabled=True,source='LEVEL',direction='ABOVE',level=102)
        result=simulate(fixture(),body);self.assertEqual(result['state'],'invalidated');self.assertIsNone(result['trade'])
    def test_only_closed_candles_are_visible(self):
        sim=SimTerminal(fixture(),request());before=sim.market({'timeframe':'M1'})['bars'][:-1]
        self.assertTrue(all(row[0]/1000+60<=sim.now for row in before))
        future=sim.histories['M1'][-1];future[2]=999999;self.assertNotIn(future,sim.market({'timeframe':'M1'})['bars'][:-1])
    def test_candle_condition_waits_for_actual_close(self):
        body=request();body['simulate_trade']=False;body['rows']=[dict(rule='CLOSE_ABOVE',mode='CANDLE',timeframe='M1',level=101)]
        start=int(START//60)*60;body['start']=start;body['end']=start+62
        data=fixture([[start,100,100.1],[start+58,102,102.1],[start+60,102,102.1]])
        data['bars']['M1']=[row if row[0]!=start*1000 else [start*1000,100,103,99,102,10] for row in data['bars']['M1']]
        result=simulate(data,body);passed=[event for event in result['observations'] if event['type']=='passed'];self.assertEqual(passed[0]['observed_at'],(start+60)*1000)
    def test_auto_plan_uses_historical_clock_and_shared_calculation(self):
        body=request();sim=SimTerminal(fixture(),body);sim.now=START+2;sim.quote=[sim.now,102,102.1]
        source=dict(symbol='TEST',side='BUY',expected_account='1',expected_server=sim.account.server,auto_plan=dict(risk=1,rr=2,buffer=10,sensitivity=2,timeframe='M1',entry='RETEST',expiry=30,stop_basis='SWING',hold_breakout=False),stop_swing=dict(price=99,time=START-120,confirmed_time=START-60),retest_level=101)
        planned,calculation=sim.calculate_condition_plan(source)
        self.assertEqual(calculation['expires_at'],int(sim.now+1800));self.assertLessEqual(calculation['modeled_loss'],100);self.assertEqual(planned['order_kind'],'LIMIT')
    def test_explicit_cancel_does_not_return_a_partial_success(self):
        cancel=threading.Event();cancel.set()
        with self.assertRaises(Cancelled):simulate(fixture(),request(),cancel)
    def test_bounds_and_finite_inputs(self):
        for field,value in [('end',START-1),('equity',float('nan')),('commission',-1),('simulate_trade','yes')]:
            body=request();body[field]=value
            with self.assertRaises(ValueError):validate_request(body)
    def test_background_job_and_cancel(self):
        entered=threading.Event()
        def loader(terminal,lock,body,cancel,progress):
            entered.set();cancel.wait(2)
            if cancel.is_set():raise Cancelled('Backtest cancelled.')
            return fixture()
        jobs=Backtests(None,threading.RLock(),loader);job=jobs.start(request())['job'];self.assertTrue(entered.wait(1))
        with self.assertRaisesRegex(ValueError,'already running'):jobs.start(request())
        jobs.cancel({'id':job['id']})
        for _ in range(100):
            if jobs.status()['job']['state']=='cancelled':break
            time.sleep(.01)
        self.assertEqual(jobs.status()['job']['state'],'cancelled')
        with self.assertRaises(ValueError):jobs.status({'id':'wrong'})

    def test_missing_closed_candle_is_not_silently_skipped(self):
        body=request();start=int(START//60)*60;body['start']=start;body['end']=start+62
        body['simulate_trade']=False;body['rows']=[dict(rule='CLOSE_ABOVE',mode='CANDLE',timeframe='M1',level=101)]
        data=fixture([[start,100,100.1],[start+60,102,102.1]])
        data['bars']['M1']=[row for row in data['bars']['M1'] if row[0]!=start*1000]
        result=simulate(data,body);self.assertIsNone(result['trade']);self.assertIn('Missing M1',result['message'])
    def test_future_structure_bars_cannot_create_an_early_signal(self):
        body=request();body['end']=START+4;body['simulate_trade']=False
        body['rows']=[dict(rule='BOS_UP',mode='CANDLE',timeframe='M5',sensitivity=2)]
        first=fixture();second=copy.deepcopy(first)
        for row in second['bars']['M5']:
            if row[0]/1000>START:row[1:5]=[200,300,100,250]
        a=simulate(first,body);b=simulate(second,body)
        self.assertEqual(a['observations'],b['observations']);self.assertEqual(a['completed_steps'],b['completed_steps'])
    def test_open_and_unfilled_results_are_not_marked_as_wins(self):
        body=request();body['end']=START+2
        data=fixture([[START,100,100.1],[START+2,102,102.1]])
        result=simulate(data,body);self.assertEqual(result['state'],'open');self.assertIsNone(result['trade']['net']);self.assertIsNotNone(result['trade']['floating_net'])
        body['settings']['ticket'].update({'order-kind':'PENDING','order-price':100})
        result=simulate(data,body);self.assertEqual(result['state'],'pending');self.assertIsNone(result['trade']['net'])


    def test_ticks_after_requested_end_cannot_close_the_trade(self):
        body=request();body['end']=START+2
        result=simulate(fixture(),body)
        self.assertEqual(result['state'],'open');self.assertIsNone(result['trade']['net']);self.assertEqual(result['loaded_ticks'],2)
    def test_shared_request_validation_rejects_off_grid_protection(self):
        body=request();body['settings']['ticket']['sl']=99.001
        result=simulate(fixture(),body);self.assertIsNone(result['trade']);self.assertIn('tick size',result['message'])
    def test_pending_plan_uses_shared_expiry_and_validation(self):
        body=request();sim=SimTerminal(fixture(),body);sim.now=START+2;sim.quote=[sim.now,102,102.1]
        result=sim.condition_plan(dict(symbol='TEST',side='BUY',expected_account='1',expected_server=sim.account.server,auto_plan=dict(risk=1,rr=2,buffer=10,sensitivity=2,timeframe='M1',entry='RETEST',expiry=1,stop_basis='SWING',hold_breakout=False),stop_swing=dict(price=99,time=START-120,confirmed_time=START-60),retest_level=101))
        sim.submit({'preview':result['preview']});self.assertEqual(sim.trade['state'],'pending')
        sim.now+=61;sim.tick_trade();self.assertEqual(sim.trade['state'],'expired')


class HistoryTests(unittest.TestCase):
    def source(self,empty=False,bad_ticks=False,changed=False):
        class History:
            TIMEFRAME_M1='M1';TIMEFRAME_M5='M5';COPY_TICKS_ALL=0;ORDER_TYPE_BUY=0
            def symbol_info(self,symbol):return Row(visible=True,**fixture()['spec'])
            def copy_rates_range(self,symbol,tf,begin,end):
                if empty:return []
                seconds=60 if tf=='M1' else 300
                return [dict(time=stamp,open=100,high=101,low=99,close=100,tick_volume=1) for stamp in range(int(begin.timestamp()//seconds)*seconds,int(end.timestamp()),seconds)]
            def copy_ticks_range(self,symbol,begin,end,flags):
                return [dict(time_msc=int((START+offset)*1000),bid=0 if bad_ticks else 100,ask=100.1) for offset in (0,2,4)]
            def order_calc_profit(self,kind,symbol,volume,entry,exit):return (exit-entry)*volume
        mt=History();calls=[]
        def connection(trading=False):
            calls.append(trading)
            return mt,Row(login=999 if changed and len(calls)>1 else 123,server='Demo',currency='USD')
        return Row(connection=connection),calls
    def test_read_only_loader_returns_warmup_and_ticks(self):
        from backtest import load_history
        source,calls=self.source();data=load_history(source,threading.RLock(),request(),threading.Event(),lambda *args:None)
        self.assertEqual(len(data['ticks']),3);self.assertAlmostEqual(data['money_per_price_lot'],1)
        self.assertTrue(len(data['bars']['M1'])>1000);self.assertFalse(any(calls))
        self.assertFalse(hasattr(source,'submit'))
    def test_missing_history_and_account_change_fail_closed(self):
        from backtest import load_history
        for kwargs,message in [(dict(empty=True),'candle history'),(dict(bad_ticks=True),'No historical Bid/Ask'),(dict(changed=True),'account changed')]:
            source,_=self.source(**kwargs)
            with self.assertRaisesRegex(ValueError,message):load_history(source,threading.RLock(),request(),threading.Event(),lambda *args:None)
    def test_tick_limit_and_cancel(self):
        from backtest import load_history
        from unittest.mock import patch
        source,_=self.source()
        with patch('backtest.MAX_TICKS',2):
            with self.assertRaisesRegex(ValueError,'500,000 ticks'):load_history(source,threading.RLock(),request(),threading.Event(),lambda *args:None)
        cancel=threading.Event();cancel.set()
        with self.assertRaises(Cancelled):load_history(source,threading.RLock(),request(),cancel,lambda *args:None)


class RepeatedTests(unittest.TestCase):
    def repeated(self):
        body=request();body.update(repeat=True,equity_mode='fixed',end=START+9)
        data=fixture([[START,100,100.1],[START+2,102,102.1],[START+4,104,104.1],[START+4,100,100.1],[START+5,100,100.1],[START+7,102,102.1],[START+9,104,104.1]])
        return body,data
    def test_two_sequential_trades_never_reuse_closing_tick(self):
        body,data=self.repeated();result=simulate(data,body)
        self.assertEqual(result['state'],'repeated_complete');self.assertEqual(result['summary']['trades'],2)
        self.assertAlmostEqual(result['summary']['net'],3.8)
        self.assertEqual(result['attempts'][1]['started'],START+5)
        self.assertGreater(result['attempts'][1]['started'],result['attempts'][0]['trade']['closed'])
        self.assertEqual(result['summary']['wins'],2);self.assertIsNone(result['summary']['profit_factor']);self.assertTrue(result['summary']['no_losses'])
    def test_percentage_sizing_fixed_versus_compounding(self):
        body,data=self.repeated();body['equity']=1000.;body['settings']['sizing']='AUTO'
        fixed=simulate(data,body);body['equity_mode']='compound';compound=simulate(data,body)
        self.assertEqual([a['trade']['volume'] for a in fixed['attempts']],[6.,6.])
        self.assertEqual([a['trade']['volume'] for a in compound['attempts']],[6.,6.1])
        self.assertGreater(compound['attempts'][1]['sizing_equity'],body['equity'])
        self.assertGreater(compound['closed_balance'],fixed['closed_balance'])
        self.assertAlmostEqual(compound['equity_curve'][-1][1],compound['closed_balance'])
    def test_new_attempt_recalculates_frozen_swing(self):
        body,data=self.repeated();body['end']=START+190
        body['settings']['invalidation']=dict(enabled=True,source='SWING',timeframe='M1',sensitivity=1,buffer=0)
        data['ticks']=[[START,100,100.1],[START+2,102,102.1],[START+4,104,104.1],[START+185,100,100.1],[START+187,102,102.1],[START+189,104,104.1]]
        for row in data['bars']['M1']:
            if row[0]/1000==START-120:row[3]=97
            if row[0]/1000==START:row[2]=105
            if row[0]/1000==START+60:row[3]=96
            if row[0]/1000==START+120:row[3]=98
        result=simulate(data,body)
        self.assertEqual(result['summary']['trades'],2)
        self.assertEqual([a['invalidation']['level'] for a in result['attempts']],[97,96])
    def test_missing_data_stops_and_retains_prior_trade(self):
        body,data=self.repeated();body['end']=START+70
        data['ticks']=data['ticks'][:3]+[[START+65,100,100.1]]
        data['bars']['M1']=[row for row in data['bars']['M1'] if row[0]/1000!=START]
        result=simulate(data,body)
        self.assertEqual(result['state'],'repeated_stopped');self.assertEqual(result['summary']['trades'],1)
        self.assertIn('Missing M1',result['stop_reason']);self.assertTrue(result['stopped_early'])
    def test_pending_expiry_rearms_at_next_quote_after_expiry(self):
        from unittest.mock import patch
        from backtest import SimTerminal
        body,data=self.repeated();body['end']=START+12;body['settings']['ticket'].update({'order-kind':'PENDING','order-price':100})
        data['ticks']=[[START,100.5,100.6],[START+2,102,102.1],[START+6,100.5,100.6],[START+8,102,102.1],[START+10,104,104.1]]
        original=SimTerminal.submit
        def submit(sim,request):
            result=original(sim,request);sim.trade['expires']=sim.now+3;return result
        with patch.object(SimTerminal,'submit',submit):result=simulate(data,body)
        self.assertEqual(result['summary']['expired'],2);self.assertEqual(result['summary']['trades'],0)
        self.assertEqual(result['attempts'][1]['started'],START+6)
    def test_attempt_limit_is_explicit_not_a_complete_period(self):
        from unittest.mock import patch
        body,data=self.repeated();body['simulate_trade']=False;body['end']=START+20
        data['ticks']=[[START+offset,100 if offset==0 else 102,100.1 if offset==0 else 102.1] for offset in range(0,21,2)]
        with patch('backtest.MAX_ATTEMPTS',2):result=simulate(data,body)
        self.assertEqual(result['state'],'repeated_stopped');self.assertIn('Attempt limit',result['stop_reason'])
        self.assertEqual(result['summary']['conditions_passed'],2);self.assertEqual(result['summary']['trades'],0);self.assertIsNone(result['summary']['win_rate'])
    def test_open_trade_is_not_counted_as_a_closed_win(self):
        body,data=self.repeated();body['end']=START+7
        result=simulate(data,body)
        self.assertEqual(result['summary']['trades'],1);self.assertEqual(result['summary']['open'],1)
        self.assertIsNone(result['attempts'][-1]['trade']['net'])
    def test_invalid_repeat_and_equity_modes(self):
        for key,value in [('repeat','yes'),('equity_mode','double')]:
            body=request();body[key]=value
            with self.assertRaises(ValueError):validate_request(body)

    def test_wins_losses_profit_factor_and_global_drawdown(self):
        body,data=self.repeated();data['ticks'][-1]=[START+9,98,98.1]
        result=simulate(data,body);stats=result['summary']
        self.assertEqual(stats['wins'],1);self.assertEqual(stats['losses'],1);self.assertEqual(stats['win_rate'],50)
        self.assertAlmostEqual(stats['net'],-2.2);self.assertAlmostEqual(stats['profit_factor'],1.9/4.1)
        self.assertAlmostEqual(result['max_drawdown'],4.1);self.assertAlmostEqual(result['closed_balance'],9997.8)
    def test_skipped_entry_reasons_are_retained_without_fake_trades(self):
        body,data=self.repeated();body['settings']['entryQuality']=dict(enabled=True,min_rr=2,max_distance=0,target=0)
        result=simulate(data,body)
        self.assertEqual(result['summary']['trades'],0);self.assertGreaterEqual(result['summary']['skipped'],1)
        skipped=[attempt for attempt in result['attempts'] if attempt['state']=='skipped']
        self.assertTrue(skipped);self.assertTrue(all(attempt['message'] and attempt['trade'] is None for attempt in skipped))

    def test_repeated_mode_records_initial_invalidation_and_waits_for_valid_start(self):
        body,data=self.repeated();body['end']=START+6
        body['settings']['invalidation']=dict(enabled=True,source='LEVEL',direction='BELOW',level=99)
        data['ticks']=[[START,98,98.1],[START+2,100,100.1],[START+4,102,102.1],[START+6,104,104.1]]
        result=simulate(data,body)
        self.assertEqual(result['summary']['trades'],1);self.assertEqual(result['summary']['skipped'],1)
        self.assertEqual(result['attempts'][0]['state'],'start_rejected');self.assertIn('already invalid',result['attempts'][0]['message'])
        self.assertEqual(result['attempts'][1]['started'],START+2)
