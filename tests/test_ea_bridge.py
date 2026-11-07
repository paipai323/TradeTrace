import copy
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from types import SimpleNamespace

from ea_bridge import EABridge, ENGINE, atomic, read_json, server_hash, validate_native
from condition_monitor import ConditionMonitor
from tests.test_condition_monitor import FakeTerminal


class EABridgeTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.now=1000.
        self.terminal=FakeTerminal(lambda:self.now);self.entries=[]
        self.terminal.bridge=SimpleNamespace(journal=SimpleNamespace(record_condition_entry=lambda *args:self.entries.append(args)))
        self.context=dict(root=str(self.root/'native'),account='123',server='Demo',currency='USD',demo=True)
        self.bridge=EABridge(self.terminal,self.root/'index.json',lambda:self.now,lambda:self.context)
        self.beat()
        self.body=dict(request_id='native-1',executor='EA',multiple=True,symbol='TEST',expected_account='123',expected_server='Demo',rows=[dict(rule='TRADED_ABOVE',mode='LIVE',timeframe='M1',level=100)],settings=dict(executor='EA',action='ALERT',sizing='MANUAL',timeout='0',gap='300',autoPlan=dict(enabled=False),ticket=dict(side='BUY',**{'order-kind':'MARKET','order-price':''},volume=.01,sl=90,tp=120)))
    def beat(self,**changes):
        value=dict(version=1,engine=ENGINE,account='123',server='Demo',instance='session-1',utc=self.now,orders_enabled=True,live_enabled=False)
        value.update(changes);atomic(Path(self.context['root'])/'heartbeat.json',value)
    def state(self,rid,**changes):
        value=dict(id=rid,instance='session-1',phase='running',index=0,started=1000000,updated=self.now,events=[],observations=[],sent=False,attempted=False)
        value.update(changes);atomic(Path(self.context['root'])/(rid+'.state.json'),value)
    def manager(self):return ConditionMonitor(self.terminal,threading.RLock(),lambda:self.now,ea_bridge=self.bridge)
    def test_command_is_immutable_and_idempotent(self):
        rid=self.bridge.start(self.body);command=read_json(Path(self.context['root'])/(rid+'.cmd.json'))
        self.assertEqual(command['body']['settings']['executor'],'EA')
        self.assertEqual(self.bridge.start(copy.deepcopy(self.body)),rid)
        self.body['rows'][0]['level']=101
        with self.assertRaisesRegex(ValueError,'different settings'):self.bridge.start(self.body)
        self.assertEqual(len(list(Path(self.context['root']).glob('*.cmd.json'))),1)
        self.assertEqual(command['body']['rows'][0]['level'],100)
    def test_missing_stale_mismatched_heartbeat_blocks_start(self):
        for changes in (dict(utc=980),dict(account='456'),dict(engine='other')):
            with self.subTest(changes=changes):
                self.beat(**changes)
                with self.assertRaises(ValueError):self.bridge.start(self.body)
        (Path(self.context['root'])/'heartbeat.json').unlink()
        with self.assertRaises(FileNotFoundError):self.bridge.start(self.body)
        self.assertEqual(self.bridge.records,{})
    def test_live_requires_both_native_permissions(self):
        self.body['settings']['action']='AUTO';self.context['demo']=False
        with self.assertRaisesRegex(ValueError,'permissions'):self.bridge.start(self.body)
        self.beat(live_enabled=True,orders_enabled=False)
        with self.assertRaisesRegex(ValueError,'permissions'):self.bridge.start(self.body)
        self.beat(live_enabled=True);self.bridge.start(self.body)
    def test_account_change_blocks_command(self):
        self.body['expected_account']='456'
        with self.assertRaisesRegex(ValueError,'Account changed'):self.bridge.start(self.body)
    def test_unsupported_features_are_rejected(self):
        variants=[dict(group='linked'),dict(group_policy='FIRST_ENTRY')]
        for changes in variants:
            with self.assertRaises(ValueError):validate_native(dict(self.body,**changes))
        changed=copy.deepcopy(self.body);changed['settings']['action']='REVIEW'
        with self.assertRaisesRegex(ValueError,'review-before-entry'):validate_native(changed)
        changed=copy.deepcopy(self.body);changed['settings']['autoPlan']=dict(enabled=True,entry='CONFIRM')
        with self.assertRaisesRegex(ValueError,'retest'):validate_native(changed)
    def test_unacknowledged_command_expires_and_never_republishes(self):
        rid=self.bridge.start(self.body);self.assertEqual(self.bridge.rows()[0]['phase'],'running')
        self.now=1020;self.assertEqual(self.bridge.rows()[0]['phase'],'stopped')
        self.assertEqual(self.bridge.start(self.body),rid)
        self.assertEqual(read_json(Path(self.context['root'])/(rid+'.cmd.json'))['expires'],1020)
    def test_bridge_loss_does_not_claim_native_stopped(self):
        rid=self.bridge.start(self.body);self.state(rid);self.now=1040
        state=self.bridge.rows()[0];self.assertEqual(state['phase'],'running');self.assertTrue(state['ea_unverified'])
        (Path(self.context['root'])/'heartbeat.json').unlink()
        self.assertEqual(self.bridge.rows()[0]['phase'],'running')
    def test_native_reload_disarms_old_session(self):
        rid=self.bridge.start(self.body);self.state(rid);self.beat(instance='session-2')
        row=self.bridge.rows()[0];self.assertEqual(row['phase'],'saved');self.assertIn('disarmed',row['message'])
    def test_corrupt_native_state_cannot_imply_stopped(self):
        rid=self.bridge.start(self.body);self.state(rid,phase='unexpected')
        row=self.bridge.rows()[0];self.assertEqual(row['phase'],'running');self.assertTrue(row['ea_unverified'])
    def test_stop_needs_acknowledgement(self):
        rid=self.bridge.start(self.body);self.state(rid);self.bridge.stop(rid)
        self.assertTrue((Path(self.context['root'])/(rid+'.stop.json')).exists())
        self.assertEqual(self.bridge.rows()[0]['phase'],'running')
        self.state(rid,phase='stopped');self.assertEqual(self.bridge.rows()[0]['phase'],'stopped')
    def test_no_python_evaluation_or_execution_of_native_owner(self):
        monitor=self.manager();rid=monitor.start(self.body)['run']['id'];self.state(rid)
        self.terminal.bid=110
        for _ in range(3):self.now+=2;self.beat();monitor.tick()
        self.assertEqual(self.terminal.prepared,[]);self.assertEqual(self.terminal.sent,[])
        self.assertEqual(monitor.status()['run']['applied']['index'],0)
    def test_server_shutdown_leaves_native_running(self):
        monitor=self.manager();rid=monitor.start(self.body)['run']['id'];self.state(rid);monitor.close()
        self.assertFalse((Path(self.context['root'])/(rid+'.stop.json')).exists())
        restored=self.manager();self.assertEqual(restored.status()['runs'][0]['phase'],'running')
    def test_cross_owner_replacement_requires_stop_ack(self):
        monitor=self.manager();rid=monitor.start(self.body)['run']['id'];self.state(rid)
        changed=copy.deepcopy(self.body);changed.update(request_id='python-1',executor='PYTHON',multiple=False);changed['settings']['executor']='PYTHON'
        with self.assertRaisesRegex(ValueError,'acknowledgement'):monitor.start(changed)
        monitor.stop(dict(id=rid))
        changed.update(multiple=True,replace_id=rid)
        with self.assertRaisesRegex(ValueError,'acknowledgement'):monitor.start(changed)
        self.state(rid,phase='stopped');self.assertNotEqual(monitor.start(changed)['run']['id'],rid)
    def test_unknown_order_outcome_blocks_replacement(self):
        monitor=self.manager();rid=monitor.start(self.body)['run']['id'];self.state(rid,phase='finished',sent=True,attempted=True,result=None)
        changed=copy.deepcopy(self.body);changed.update(request_id='retry',replace_id=rid)
        with self.assertRaisesRegex(ValueError,'unconfirmed'):monitor.start(changed)
    def test_accepted_execution_journals_once(self):
        rid=self.bridge.start(self.body);result=dict(retcode=10009,order='42',deal='43',price=101,volume=.01,operation='open',requested_sl=90,requested_tp=120)
        self.state(rid,phase='finished',sent=True,attempted=True,result=result,observations=[dict(rule='TRADED_ABOVE',structure=None)])
        row=self.bridge.rows()[0];self.bridge.rows();self.assertEqual(len(self.entries),1)
        self.assertEqual(self.entries[0][-1]['result']['order'],'42');self.assertNotIn('structure',row['observations'][0])
        restored=EABridge(self.terminal,self.root/'index.json',lambda:self.now,lambda:self.context);restored.rows();self.assertEqual(len(self.entries),1)
    def test_unknown_or_rejected_execution_is_not_journaled(self):
        rid=self.bridge.start(self.body)
        for result in (None,dict(retcode=10030,order='0'),dict(retcode=10009,order='0')):
            self.state(rid,phase='finished',sent=True,result=result);self.bridge.rows()
        self.assertEqual(self.entries,[])
    def test_lost_index_recovers_native_receipt_without_new_command(self):
        rid=self.bridge.start(self.body);self.state(rid);(self.root/'index.json').unlink()
        restored=EABridge(self.terminal,self.root/'index.json',lambda:self.now,lambda:self.context)
        self.assertTrue(restored.status()['connected']);self.assertEqual(restored.rows()[0]['id'],rid)
        self.assertEqual(len(list(Path(self.context['root']).glob('*.cmd.json'))),1)
    def test_ownership_must_be_saved_before_publication(self):
        with patch.object(self.bridge,'_save',side_effect=OSError('disk failure')):
            with self.assertRaisesRegex(ValueError,'No command published'):self.bridge.start(self.body)
        self.assertEqual(list(Path(self.context['root']).glob('*.cmd.json')),[])
    def test_corrupt_index_blocks_new_starts(self):
        (self.root/'index.json').write_text('broken')
        broken=EABridge(self.terminal,self.root/'index.json',lambda:self.now,lambda:self.context)
        with self.assertRaisesRegex(ValueError,'index unreadable'):broken.start(self.body)
    def test_server_hash_uses_utf8_bytes(self):
        self.assertEqual(server_hash('hello'),'4F9F2CAB')


if __name__=='__main__':unittest.main()
