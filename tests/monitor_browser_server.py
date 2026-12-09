"""Isolated browser fixture: production HTTP/monitor, fake broker. Not shipped as an app mode."""
import argparse
import copy
import json
import os
from pathlib import Path
import sys
import threading
import time
from types import SimpleNamespace as Row
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import server
from condition_monitor import ConditionMonitor
from keep_awake import KeepAwake
from restart_resume import RestartPolicy
from entry_quality import check_quality


class FakeTerminal:
    def __init__(self):
        self.fixture_orders=[];self.fixture_positions=[];self.fixture_bars=None;self.quote_age=0;self.bid=1.103;self.account='123';self.sent=[];self.previews={};self.failure=None;self.preview_delay=0;self.preview_started=threading.Event()
    def connection(self,trading=False):return None,Row(login=self.account,server='Test-Demo')
    def symbols(self):return dict(symbols=['EURUSD','GBPUSD'],visible=['EURUSD'],account=self.account,server='Test-Demo',currency='USD',demo=True)
    def market(self,body):
        if self.failure:raise ValueError(self.failure)
        bars=self.fixture_bars if self.fixture_bars is not None else [[int(time.time()//300)*300000-(299-i)*300000,1.1+i*.00001,1.1003+i*.00001,1.0997+i*.00001,1.1001+i*.00001,100] for i in range(300)]
        return dict(bars=bars,bid=self.bid,ask=self.bid+.0001,quote_time=time.time()-self.quote_age,digits=5,tick_size=.00001,point=.00001,stops_distance=.0001,
                    volume_min=.01,volume_max=10,volume_step=.01,balance=10000,equity=10000,margin_free=10000,currency='USD',account=self.account,server='Test-Demo',demo=True,trading_allowed=True,positions=self.fixture_positions,orders=self.fixture_orders)
    def exposure(self,body=None):return dict(account=self.account,server='Test-Demo',currency='USD',equity=10000,risk=40,risk_percent=.4,unknown=[dict(ticket='unknown')],items=[dict(kind='position',risk=25),dict(kind='pending',risk=15)],checked_at=time.time())
    def quotes(self,body):return dict(quotes={s:dict(bid=self.bid,ask=self.bid+.0001,time=time.time()) for s in body['symbols']})
    def closed(self,body):return dict(positions=[])
    def estimate(self,body):return dict(account=self.account,server='Test-Demo',currency='USD',sl=-10,tp=20)
    def plan(self,body):
        direction=1 if body['side']=='BUY' else -1;entry=float(body['entry']);volume=float(body['volume'])
        return dict(account=self.account,server='Test-Demo',currency='USD',risk=abs((float(body['stop'])-entry)*100000*volume),reward=direction*(float(body['target'])-entry)*100000*volume)
    def request(self,body,*,broker_check=True):
        market=body['order_kind']=='MARKET';entry=(self.bid+.0001 if body['side']=='BUY' else self.bid) if market else float(body['price']);sl=float(body['sl']);tp=float(body['tp']);direction=1 if body['side']=='BUY' else -1
        check_quality(body.get('condition_entry_quality'),entry,sl,tp,body['side'],.00001,market)
        if direction*(entry-sl)<=0 or direction*(tp-entry)<=0:raise ValueError('Invalid protection at current quote.')
        return dict(price=entry,sl=sl,tp=tp,volume=float(body['volume'])),Row(login=self.account,server='Test-Demo')
    def preview(self,body):
        self.preview_started.set();time.sleep(self.preview_delay)
        key='test-preview-'+str(len(self.previews)+len(self.sent));self.previews[key]=copy.deepcopy(body)
        return dict(preview=key,account=self.account,server='Test-Demo',demo=True,expires_in=60,order_kind=body['order_kind'],
                    request=dict(symbol=body['symbol'],volume=float(body['volume']),price=self.bid+.0001,sl=float(body['sl']),tp=float(body['tp'])))
    def submit(self,body):
        saved=self.previews.pop(body['preview'])
        if saved.get('condition_entry_quality',{}).get('enabled'):
            market=saved['order_kind']=='MARKET';entry=(self.bid+.0001 if saved['side']=='BUY' else self.bid) if market else float(saved['price'])
            check_quality(saved['condition_entry_quality'],entry,float(saved['sl']),float(saved['tp']),saved['side'],.00001,market)
        self.sent.append(saved)
        return dict(retcode=10009,comment='Fake broker execution',order=str(len(self.sent)),deal=str(len(self.sent)),volume=float(saved['volume']),price=self.bid+.0001,operation='open' if saved['order_kind']=='MARKET' else 'pending',requested_price=saved.get('price'),journal_recorded=True,message='Fake broker only')


class FakePower:
    def __init__(self):self.source='ac';self.failure=False;self.held=False
    def acquire(self):
        if self.failure:raise OSError('Test power request unavailable')
        self.held=True
    def release(self):self.held=False
    def power_source(self):return self.source

power=FakePower();saved_path=os.environ.get('TRADETRACE_TEST_MONITOR_STORE')
awake=KeepAwake(Path(saved_path).with_name('keep-awake.json') if saved_path else None,backend=power)
terminal=FakeTerminal();server.terminal=terminal;server.condition_monitor=ConditionMonitor(terminal,server.api_lock,interval=.1,storage_path=saved_path,keep_awake=awake,resume_policy=RestartPolicy(Path(saved_path).with_name('restart-resume.json') if saved_path else None))
# Visible-Terminal alert status polling must remain inside the synthetic broker.
alert_feed=Row(context=lambda symbols=True:dict(account=terminal.account,server='Test-Demo',terminal_data_path='C:/MT5/data',broker_connected=True,symbols=getattr(terminal,'fixture_alert_symbols',terminal.symbols()['symbols'])))


# Server strategy fixture uses the production engine against this fake terminal.
import tempfile
from server_strategy import ServerStrategies
strategy_fixture=tempfile.TemporaryDirectory(prefix='tradetrace-server-strategy-')
from notification_drawings import NotificationDrawings
server.no_wick_alerts=server.NoWickAlerts(alert_feed,Path(strategy_fixture.name)/'no-wick-alerts.json',server.api_lock,notifier=Row())
server.strategies=ServerStrategies(terminal,server.condition_monitor,Path(strategy_fixture.name)/'server-strategies.json')
server.condition_monitor.strategies=server.strategies

# Local synthetic native transport; never loads MT5 or sends broker orders.
ea_fixture=None
if os.environ.get('TRADETRACE_TEST_EA')=='1':
    import tempfile
    from ea_bridge import EABridge,ENGINE,atomic
    ea_fixture=tempfile.TemporaryDirectory(prefix='tradetrace-ea-fixture-')
    ea_root=Path(ea_fixture.name)
    ea_context=dict(root=str(ea_root/'native'),account='123',server='Test-Demo',currency='USD',demo=True)
    server.condition_monitor.ea_bridge=EABridge(terminal,ea_root/'index.json',locate=lambda:ea_context)
    def ea_beat():
        atomic(Path(ea_context['root'])/'heartbeat.json',dict(version=1,engine=ENGINE,account='123',server='Test-Demo',instance='fixture-native',strategy_version=1,utc=time.time(),orders_enabled=True,live_enabled=False,message='Synthetic MT5 EA connected'))
    ea_beat()
    from strategy_bridge import Strategies
    server.native_strategies=Strategies(server.condition_monitor.ea_bridge,ea_root/'strategies.json')
    server.strategies.native=server.native_strategies


# Separate fake external-controller transport, never the real MT5 directory.
from ea_bridge import EABridge,ENGINE,atomic
from external_eas import ExternalEAs
external_context=dict(root=str(Path(strategy_fixture.name)/'external-common'),data_path=str(Path(strategy_fixture.name)/'fake-mt5'),account='123',server='Test-Demo',currency='USD',demo=True)
external_bridge=EABridge(terminal,Path(strategy_fixture.name)/'external-bridge.json',locate=lambda:external_context)
server.external_eas=ExternalEAs(terminal,external_bridge,Path(strategy_fixture.name)/'external-library',locate=lambda:external_context)
def external_beat():
    atomic(Path(external_context['root'])/'heartbeat.json',dict(version=1,engine=ENGINE,account='123',server='Test-Demo',instance='external-fixture',utc=time.time(),orders_enabled=True,live_enabled=False,external_version=1,external_enabled=True,terminal_data_path=external_context['data_path']))
def external_controller():
    external_beat()
    for rid,run in server.external_eas.runs.items():
        phase='stopped' if (Path(run['root'])/(rid+'.stop.json')).exists() else 'attached'
        atomic(Path(run['root'])/(rid+'.state.json'),dict(id=rid,account=run['account'],server=run['server'],instance='external-fixture',phase=phase,chart_id='134210853361192186',updated=time.time(),message='Synthetic managed chart '+phase))


class Handler(server.Handler):
    def do_GET(self):
        if self.path=='/test/preview-started':return self.send({'started':terminal.preview_started.is_set()})
        return super().do_GET()

    def handle_api(self):
        if self.headers.get('X-Replay-Token')!=server.token:return super().handle_api()
        if os.environ.get('TRADETRACE_TEST_EXTERNAL')=='1' and self.path.startswith('/api/external-eas/'):external_controller()
        basic={'/api/session':dict(connected=True,key_saved=False,account='123',server='Test-Demo',currency='USD',direct=False),
               '/api/connect-all':dict(account='123',server='Test-Demo',currency='USD',native={}),
               '/api/journal/overview':dict(accounts=[],account=None,trades=[],condition_entries=[]),'/api/history':dict(trades=[],skipped=0)}
        if self.path in basic:
            self.rfile.read(int(self.headers['Content-Length']));return self.send(basic[self.path])
        if self.path=='/api/test/feed':
            body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            if ea_fixture:
                if body.get('ea_offline'):
                    (Path(ea_context['root'])/'heartbeat.json').unlink(missing_ok=True)
                else:ea_beat()
                if body.get('strategy_ack'):
                    for rid in server.native_strategies.records:
                        atomic(Path(ea_context['root'])/(rid+'.state.json'),dict(id=rid,instance='fixture-native',phase='stopped' if body.get('strategy_stopped') else 'running',attempts=0,started=int(time.time()*1000),updated=time.time(),message='Synthetic native strategy acknowledgement',events=[]))
                if body.get('ea_ack'):
                    bridge=server.condition_monitor.ea_bridge
                    for rid in bridge.records:
                        atomic(Path(ea_context['root'])/(rid+'.state.json'),dict(id=rid,instance='fixture-native',phase='stopped' if body.get('ea_stopped') else 'running',index=0,started=int(time.time()*1000),updated=time.time(),message='Synthetic native acknowledgement',events=[],observations=[],sent=False,attempted=False))
            if 'bars' in body:terminal.fixture_bars=body['bars']
            if 'quote_age' in body:terminal.quote_age=body['quote_age']
            if 'poll_gap' in body and server.condition_monitor.run:
                run=server.condition_monitor.run;run['last_poll']=run['last_observed_at']=run['last_quote_time']=time.time()-body['poll_gap']
            if 'power_source' in body:power.source=body['power_source']
            if 'power_failure' in body:power.failure=body['power_failure']
            if 'orders' in body:terminal.fixture_orders=body['orders']
            if 'positions' in body:terminal.fixture_positions=body['positions']
            if 'bid' in body:terminal.bid=body['bid']
            if 'account' in body:terminal.account=body['account']
            if 'alert_symbols' in body:terminal.fixture_alert_symbols=body['alert_symbols']
            if 'failure' in body:terminal.failure=body['failure']
            if 'preview_delay' in body:terminal.preview_delay=body['preview_delay'];terminal.preview_started.clear()
            if body.get('expire_pause') and server.condition_monitor.run and server.condition_monitor.run.get('quote_pause'):server.condition_monitor.run['quote_pause']['deadline']=time.time()-1
            if body.get('expire') and server.condition_monitor.run:server.condition_monitor.run['review_deadline']=time.time()-1
            return self.send(dict(sent=len(terminal.sent),previews=len(terminal.previews),state=server.condition_monitor.status()))
        return super().handle_api()


if os.environ.get('TRADETRACE_TEST_BACKTEST')=='1':
    from backtest import Backtests,Cancelled
    def fake_history(source,lock,body,cancel,progress):
        if body['commission']==999:
            progress('Loading cancellable fixture',.1);cancel.wait(5)
            if cancel.is_set():raise Cancelled('Backtest cancelled.')
        if body['symbol']=='GBPUSD':raise ValueError('No historical Bid/Ask ticks available for fixture symbol.')
        if body.get('kind')=='strategy':
            from tests.test_strategy_backtest import dataset,START
            data=dataset();delta=body['start']-START
            data['ticks']=[[row[0]+delta,*row[1:]] for row in data['ticks']]
            for frame,seconds in [('M1',60),('M5',300),('H1',3600)]:
                offset=int(body['start']//seconds)*seconds-int(START//seconds)*seconds
                data['bars'][frame]=[[row[0]+offset*1000,*row[1:]] for row in data['bars'][frame]]
            return data
        begin=body['start'];end=body['end'];histories={};gap=42 if body['slippage']==7 else 2
        for frame,seconds in [('M1',60),('M5',300)]:
            base=int(begin//seconds)*seconds
            histories[frame]=[[stamp*1000,1.103,1.108,1.102,1.103,10] for stamp in range(base-60*seconds,int(end)+seconds,seconds)]
        ticks=[[begin,1.103,1.1031],[begin+gap,1.105,1.1051],[begin+gap+2,1.107,1.1071]]
        if body.get('repeat'):ticks += [[begin+gap+3,1.103,1.1031],[begin+gap+5,1.105,1.1051],[begin+gap+7,1.107,1.1071]]
        if body.get('repeat') and not body['simulate_trade'] and body['slippage']==13:ticks=[[begin+i*2,1.103 if i==0 else 1.105,1.1031 if i==0 else 1.1051] for i in range(121)]
        return dict(ticks=ticks,bars=histories,spec=dict(point=.00001,trade_tick_size=.00001,volume_min=.01,volume_max=100,volume_step=.01,trade_stops_level=0,digits=5,expiration_mode=4),currency='USD',money_per_price_lot=100000,warnings=['Synthetic fixture history only.'])
    server.backtests=Backtests(terminal,server.api_lock,fake_history)


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,required=True);args=parser.parse_args()
    app=server.AppServer(('127.0.0.1',args.port),Handler);server.condition_monitor.launch()
    if os.environ.get('TRADETRACE_TEST_MONITOR_STORE'):
        def stop_from_stdin():
            if sys.stdin.readline().strip()=='stop':app.shutdown()
        threading.Thread(target=stop_from_stdin,daemon=True).start()
    print(f'http://127.0.0.1:{args.port}',flush=True)
    try:app.serve_forever()
    finally:server.backtests.close();app.server_close();server.condition_monitor.close()
