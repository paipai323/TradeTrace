import copy
import threading
import unittest
from backtest import validate_request,Cancelled
from strategy_backtest import simulate_strategy

START=1700000100.
def request():return dict(kind='strategy',symbol='TEST',expected_account='123',expected_server='Demo',start=START,end=START+1000,equity=10000.,commission=0.,slippage=0.,simulate_trade=True,repeat=True,equity_mode='fixed',strategy_config=dict(signal='BOTH',direction='TREND',entry='RETEST',action='ALERT',timeframe='M5',trend_timeframe='H1',risk=.5,rr=2,sensitivity=1,buffer=1,expiry=1,cooldown=1,max_trades=2))
def dataset():
    values=[10,14,11,16,12,15,13,17,14,18,15,11,13,10]
    m5=[[(START+(i-7)*300)*1000,p,p+.2,p-.2,p,10] for i,p in enumerate(values)]
    m5[8][1:5]=[17,17,10.5,14]
    base=int(START//3600)*3600
    h1=[[(base+(i-7)*3600)*1000,p,p+.2,p-.2,p,10] for i,p in enumerate(values)]
    m1=[[(START+i*60)*1000,15,30,1,15,10] for i in range(-50,30)]
    ticks=[]
    for sec in range(0,1001,2):
        price=17 if sec<300 else 17 if sec==300 else 15.1 if sec==302 else 10.5 if sec==304 else 14 if sec<900 else 18 if sec==900 else 17.1 if sec==902 else 9 if sec>=904 else 18
        ticks.append([START+sec,price,price+.01])
    return dict(ticks=ticks,bars={'M1':m1,'M5':m5,'H1':h1},spec=dict(point=.01,trade_tick_size=.01,volume_min=.1,volume_max=100,volume_step=.1,trade_stops_level=0,digits=2,expiration_mode=4),money_per_price_lot=1,currency='USD',warnings=[])

class StrategyBacktestTests(unittest.TestCase):
    def test_repeated_strategy_uses_fresh_signals_and_exits(self):
        result=simulate_strategy(dataset(),validate_request(request()))
        self.assertEqual(result['kind'],'strategy');self.assertEqual(result['summary']['attempts'],2);self.assertEqual(result['summary']['trades'],2)
        self.assertEqual(result['attempts'][0]['started'],START+300);self.assertEqual(result['attempts'][1]['started'],START+900)
        self.assertFalse(result['stopped_early']);self.assertEqual(result['source_action'],'ALERT');self.assertTrue(result['simulated_execution'])
    def test_no_journal_live_order_or_file_surface(self):
        from strategy_backtest import StrategyTerminal
        terminal=StrategyTerminal(dataset(),request())
        self.assertFalse(hasattr(terminal.mt,'order_send'));self.assertFalse(hasattr(terminal.mt,'order_check'));self.assertFalse(hasattr(terminal.bridge,'journal'))
        result=simulate_strategy(dataset(),request());self.assertTrue(all(attempt['trade']['kind']=='LIMIT' for attempt in result['attempts']))
    def test_trend_filter_is_higher_timeframe_and_no_lookahead(self):
        data=dataset();data['bars']['H1']=[[b[0],40-b[1],40-b[3],40-b[2],40-b[4],10] for b in data['bars']['H1']]
        result=simulate_strategy(data,request());self.assertEqual(result['summary']['attempts'],0)
    def test_future_bars_cannot_change_earlier_trade(self):
        data=dataset();expected=simulate_strategy(data,request())['attempts'][0]['trade']
        for bar in data['bars']['M5']:
            if bar[0]/1000>=START+900:bar[2]=999999
        self.assertEqual(simulate_strategy(data,request())['attempts'][0]['trade'],expected)
    def test_limit_and_sizing_modes_are_honored(self):
        body=request();body['strategy_config']['max_trades']=1
        result=simulate_strategy(dataset(),body);self.assertEqual(result['summary']['attempts'],1);self.assertEqual(result['summary']['trades'],1)
        body=request();body['equity_mode']='compound';result=simulate_strategy(dataset(),body)
        self.assertLess(result['attempts'][1]['sizing_equity'],10000);self.assertEqual(result['equity_mode'],'compound')
    def test_alert_only_records_signals_without_fills(self):
        body=request();body['simulate_trade']=False;result=simulate_strategy(dataset(),body)
        self.assertEqual(result['summary']['conditions_passed'],2);self.assertEqual(result['summary']['trades'],0)
    def test_pending_expiry_and_commission(self):
        data=dataset();data['ticks']=[[t,18,18.01] for t,_,_ in data['ticks']]
        result=simulate_strategy(data,request());self.assertEqual(result['summary']['expired'],2)
        body=request();body['commission']=1;with_cost=simulate_strategy(dataset(),body);without=simulate_strategy(dataset(),request())
        self.assertLess(with_cost['summary']['net'],without['summary']['net'])
    def test_cancel_and_validation(self):
        flag=threading.Event();flag.set()
        with self.assertRaises(Cancelled):simulate_strategy(dataset(),request(),flag)
        body=request();body['strategy_config']['risk']=9
        with self.assertRaises(ValueError):validate_request(body)
    def test_history_loader_requests_signal_and_trend_frames(self):
        from backtest import load_history
        from types import SimpleNamespace as Row
        from unittest.mock import Mock
        data=dataset();body=validate_request(request());mt=Mock(TIMEFRAME_M1='M1',TIMEFRAME_M5='M5',TIMEFRAME_H1='H1',COPY_TICKS_ALL=0,ORDER_TYPE_BUY=0)
        mt.symbol_info.return_value=Row(visible=True,**data['spec']);mt.copy_rates_range.side_effect=lambda symbol,frame,*args:[dict(time=b[0]/1000,open=b[1],high=b[2],low=b[3],close=b[4],tick_volume=b[5]) for b in data['bars'][frame]]
        mt.copy_ticks_range.side_effect=lambda symbol,begin,end,flags:[dict(time_msc=t*1000,bid=bid,ask=ask) for t,bid,ask in data['ticks'] if begin.timestamp()<=t<=end.timestamp()]
        mt.order_calc_profit.side_effect=lambda side,symbol,volume,entry,exit:volume*(exit-entry)
        terminal=Row(connection=lambda:(mt,Row(login=123,server='Demo',currency='USD')))
        loaded=load_history(terminal,threading.RLock(),body,threading.Event(),lambda *args:None)
        self.assertEqual(set(loaded['bars']),{'M1','M5','H1'});mt.order_send.assert_not_called();mt.order_check.assert_not_called()

if __name__=='__main__':unittest.main()
