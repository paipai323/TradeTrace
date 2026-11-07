import copy
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from ea_bridge import EABridge,ENGINE,atomic,read_json
from strategy_bridge import Strategies,validate_strategy
from condition_monitor import ConditionMonitor
from tests.test_condition_monitor import FakeTerminal


class StrategyTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name);self.now=1000.
        self.terminal=FakeTerminal(lambda:self.now);self.context=dict(root=str(self.root/'native'),account='123',server='Demo',currency='USD',demo=True)
        self.entries=[];self.terminal.bridge=SimpleNamespace(journal=SimpleNamespace(record_condition_entry=lambda *args:self.entries.append(args)))
        self.bridge=EABridge(self.terminal,self.root/'bridge.json',lambda:self.now,lambda:self.context)
        self.strategies=Strategies(self.bridge,self.root/'strategies.json');self.beat()
        self.body=dict(request_id='strategy-request-1',symbol='TEST',expected_account='123',expected_server='Demo',config=dict(signal='BOTH',direction='TREND',entry='RETEST',action='ALERT',timeframe='M15',trend_timeframe='H1',risk=.5,rr=2,sensitivity=2,buffer=10,expiry=30,cooldown=1,max_trades=10))
    def beat(self,**changes):
        value=dict(version=1,engine=ENGINE,strategy_version=1,account='123',server='Demo',instance='native-1',utc=self.now,orders_enabled=False,live_enabled=False);value.update(changes);atomic(Path(self.context['root'])/'heartbeat.json',value)
    def state(self,rid,**changes):
        value=dict(id=rid,instance='native-1',phase='running',attempts=0,message='Waiting for a fresh signal',started=1000000,updated=self.now);value.update(changes);atomic(Path(self.context['root'])/(rid+'.state.json'),value)
    def start(self):return self.strategies.start(self.body)['items'][0]['id']
    def test_strategy_has_no_condition_list_or_python_runner(self):
        rid=self.start();command=read_json(Path(self.context['root'])/(rid+'.cmd.json'))
        self.assertNotIn('rows',command['body']);self.assertEqual(command['body']['config']['direction'],'TREND')
        manager=ConditionMonitor(self.terminal,threading.RLock(),lambda:self.now,ea_bridge=self.bridge);manager.strategies=self.strategies
        for _ in range(3):manager.tick()
        self.assertEqual(manager.status()['runs'],[]);self.assertEqual(self.terminal.sent,[]);self.assertEqual(self.terminal.prepared,[])
    def test_retries_are_idempotent(self):
        rid=self.start();self.assertEqual(self.start(),rid)
        self.body['config']['risk']=1
        with self.assertRaisesRegex(ValueError,'different settings'):self.start()
    def test_duplicate_symbol_blocked_until_stop_ack(self):
        rid=self.start();self.state(rid);self.body['request_id']='another'
        with self.assertRaisesRegex(ValueError,'active'):self.start()
        self.strategies.stop(dict(id=rid))
        with self.assertRaisesRegex(ValueError,'active'):self.start()
        self.state(rid,phase='stopped');self.strategies.start(self.body);self.assertEqual(len(self.strategies.records),2)
    def test_second_symbol_allowed(self):
        self.start();self.body.update(request_id='second-symbol',symbol='OTHER');self.strategies.start(self.body)
        self.assertEqual(len(self.strategies.records),2)
    def test_stop_waits_for_native_ack(self):
        rid=self.start();self.state(rid);value=self.strategies.stop(dict(id=rid))
        self.assertEqual(value['items'][0]['state']['phase'],'running');self.assertTrue((Path(self.context['root'])/(rid+'.stop.json')).exists())
        self.state(rid,phase='stopped');self.assertEqual(self.strategies.status()['items'][0]['state']['phase'],'stopped')
    def test_native_features_and_permissions_required(self):
        self.beat(strategy_version=0)
        with self.assertRaisesRegex(ValueError,'Update'):self.start()
        self.beat();self.body['config']['action']='AUTO'
        with self.assertRaisesRegex(ValueError,'permissions'):self.start()
        self.beat(orders_enabled=True);self.start()
    def test_live_permission_separate(self):
        self.context['demo']=False;self.body['config']['action']='AUTO';self.beat(orders_enabled=True)
        with self.assertRaisesRegex(ValueError,'permissions'):self.start()
        self.beat(orders_enabled=True,live_enabled=True);self.start()
    def test_invalid_inputs_rejected(self):
        for key,value in [('risk',0),('risk',2.1),('sensitivity',1.5),('max_trades',21),('cooldown',0),('entry','CONFIRM'),('action','REVIEW'),('trend_timeframe','M5'),('buffer',True),('expiry',0)]:
            changed=copy.deepcopy(self.body);changed['config'][key]=value
            with self.subTest(key=key,value=value),self.assertRaises(ValueError):validate_strategy(changed)
        with self.assertRaisesRegex(ValueError,'condition setup'):validate_strategy(dict(self.body,rows=[]))
    def test_clock_expiry_blocks_delayed_arm(self):
        rid=self.start();self.now+=20;self.beat();state=self.strategies.status()['items'][0]['state']
        self.assertEqual(state['phase'],'stopped');self.assertEqual(self.start(),rid)
    def test_account_change_blocks_start(self):
        self.body['expected_account']='456'
        with self.assertRaisesRegex(ValueError,'Account changed'):self.start()
    def test_stale_bridge_does_not_stop_native_strategy(self):
        rid=self.start();self.state(rid);self.now+=40
        state=self.strategies.status()['items'][0]['state'];self.assertEqual(state['phase'],'running');self.assertTrue(state['ea_unverified'])
    def test_ea_reload_disarms_strategy_without_rearming(self):
        rid=self.start();self.state(rid);self.beat(instance='native-2')
        self.assertEqual(self.strategies.status()['items'][0]['state']['phase'],'saved')
        self.assertEqual(len(list(Path(self.context['root']).glob('str-*.cmd.json'))),1)
    def test_server_restart_reads_existing_native_state(self):
        rid=self.start();self.state(rid)
        restored=Strategies(self.bridge,self.root/'strategies.json');self.assertEqual(restored.status()['items'][0]['state']['phase'],'running')
        self.assertEqual(restored.active_count(),1)
    def test_missing_index_discovers_existing_native_commands(self):
        rid=self.start();self.state(rid);(self.root/'strategies.json').unlink()
        restored=Strategies(self.bridge,self.root/'strategies.json');self.assertEqual(restored.status()['items'][0]['id'],rid)
    def test_uncertain_native_order_blocks_restart(self):
        rid=self.start();self.state(rid,phase='stopped',uncertain=True);self.body['request_id']='new'
        with self.assertRaisesRegex(ValueError,'unconfirmed'):self.start()
    def test_disk_failure_prevents_publication(self):
        with patch.object(self.strategies,'save',side_effect=OSError('disk failure')):
            with self.assertRaisesRegex(ValueError,'No command published'):self.start()
        self.assertEqual(list(Path(self.context['root']).glob('str-*.cmd.json')),[])
    def test_corrupt_index_blocks_starts(self):
        (self.root/'strategies.json').write_text('broken');self.strategies=Strategies(self.bridge,self.root/'strategies.json')
        with self.assertRaisesRegex(ValueError,'index unreadable'):self.start()
    def test_new_native_trade_discovered_with_existing_bridge_history(self):
        # Simulate a child receipt generated later by the native strategy, not Python.
        def child(serial):
            rid='ea-'+str(serial).zfill(32)
            body=dict(request_id=rid,symbol='TEST',expected_account='123',expected_server='Demo',settings=dict(executor='EA',strategy=dict(id='parent',name='BOS/MS strategy'),action='ALERT',sizing='AUTO',timeout='0',gap='0',autoPlan=dict(enabled=False),ticket=dict(side='BUY',**{'order-kind':'MARKET'},volume=.01,sl=90,tp=120)),rows=[dict(rule='BOS_UP',mode='CANDLE',timeframe='M15',sensitivity=2)])
            atomic(Path(self.context['root'])/(rid+'.cmd.json'),dict(version=1,id=rid,body=body,instance='native-1',expires=self.now+20))
            self.state(rid,phase='finished',index=1,result=dict(retcode=10009,order=str(serial),deal='12',operation='open'),attempted=True,sent=True)
            return rid
        first=child(1);self.assertEqual(self.bridge.rows()[0]['id'],first)
        second=child(2);self.now+=6;self.beat();rows=self.bridge.rows()
        self.assertEqual({row['id'] for row in rows},{first,second});self.assertEqual(len(self.entries),2)
        self.assertEqual(self.entries[1][-1]['setup']['settings']['strategy']['name'],'BOS/MS strategy')

if __name__=='__main__':unittest.main()
