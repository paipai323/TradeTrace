import base64
import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock
from types import SimpleNamespace as Row
from external_eas import ExternalEAs
from ea_bridge import EABridge,ENGINE,atomic

class ExternalEATests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name);self.now=1000.
        self.context=dict(root=str(self.root/'common'),data_path=str(self.root/'mt5'),account='123',server='Demo',demo=True,currency='USD')
        self.mt=Mock();self.account=Row(login=123,server='Demo',currency='USD');self.terminal=Row(connection=lambda:(self.mt,self.account),bridge=Row(journal=Mock()))
        self.bridge=EABridge(self.terminal,self.root/'bridge.json',lambda:self.now,lambda:self.context)
        self.library=ExternalEAs(self.terminal,self.bridge,self.root/'library',lambda:self.context);self.beat()
        self.binary=b'EX5'+b'\x00'*50
    def beat(self,**changes):
        value=dict(version=1,engine=ENGINE,account='123',server='Demo',instance='controller-1',utc=self.now,orders_enabled=True,live_enabled=False,external_version=1,external_enabled=True,terminal_data_path=self.context['data_path']);value.update(changes);atomic(Path(self.context['root'])/'heartbeat.json',value)
    def identity(self):return dict(expected_account='123',expected_server='Demo')
    def imported(self):
        self.library.import_file(dict(name='Example.ex5',data=base64.b64encode(self.binary).decode()));return next(iter(self.library.items.values()))
    def ready(self):
        item=self.imported();self.library.install(dict(id=item['id'],**self.identity()))
        path='Experts\\TradeTraceImported\\'+item['id']+'\\Example.ex5'
        template='<chart>\n<expert>\nname=Example\npath='+path+'\n<inputs>\nMagic=987654\n</inputs>\n</expert>\n</chart>'
        self.library.preset(dict(id=item['id'],data=base64.b64encode(template.encode('utf-16')).decode(),**self.identity()))
        return dict(id=item['id'],profile=item['profiles'][0]['id'],symbol='TEST',timeframe='M15',magic='987654',request_id='external-start-1',**self.identity())
    def state(self,rid,**changes):
        value=dict(id=rid,account='123',server='Demo',instance='controller-1',phase='attached',chart_id='134210853361192186',updated=self.now,message='Expected EA attached');value.update(changes);atomic(Path(self.context['root'])/(rid+'.state.json'),value)
    def test_import_and_copy_do_not_publish_run_commands(self):
        item=self.imported();self.library.install(dict(id=item['id'],**self.identity()))
        self.assertEqual(Path(item['installed_path']).read_bytes(),self.binary);self.assertEqual(self.library.runs,{})
        self.assertEqual(list(Path(self.context['root']).glob('*.cmd.json')),[]);self.mt.order_send.assert_not_called()
    def test_import_rejects_paths_invalid_headers_and_scripts(self):
        for name,data in [('../Bad.ex5',self.binary),('Bad.ex5',b'not an ex5'),('Script.mq5',b'void OnStart() {}')]:
            with self.assertRaises(ValueError):self.library.import_file(dict(name=name,data=base64.b64encode(data).decode()))
    def test_source_is_saved_without_compile_or_execution(self):
        self.library.import_file(dict(name='Source.mq5',data=base64.b64encode(b'void OnTick() {}').decode()))
        self.assertEqual(next(iter(self.library.items.values()))['kind'],'mq5');self.mt.order_send.assert_not_called()
    def test_start_is_idempotent_bound_to_account_and_preset(self):
        body=self.ready();first=self.library.start(body);rid=first['runs'][0]['id'];self.assertEqual(first['runs'][0]['state']['phase'],'queued')
        self.assertEqual(self.library.start(copy.deepcopy(body))['runs'][0]['id'],rid)
        changed=dict(body,magic='765432')
        with self.assertRaisesRegex(ValueError,'changed settings'):self.library.start(changed)
        self.assertEqual(len(list(Path(self.context['root']).glob('*.cmd.json'))),1)
    def test_no_duplicate_while_attached_unverified_or_stopping(self):
        body=self.ready();rid=self.library.start(body)['runs'][0]['id'];body['request_id']='new-request'
        for phase in ('attached','stopping','unverified'):
            self.state(rid,phase=phase)
            with self.subTest(phase=phase),self.assertRaisesRegex(ValueError,'active/unverified'):self.library.start(body)
    def test_controller_update_and_permissions_required(self):
        body=self.ready();self.beat(external_version=0)
        with self.assertRaisesRegex(ValueError,'update'):self.library.start(body)
        self.beat(external_enabled=False)
        with self.assertRaisesRegex(ValueError,'permissions'):self.library.start(body)
        self.beat();self.context['demo']=False
        with self.assertRaisesRegex(ValueError,'permissions'):self.library.start(body)
        self.beat(live_enabled=True);self.library.start(body)
    def test_stale_receipt_never_claims_ea_stopped(self):
        body=self.ready();rid=self.library.start(body)['runs'][0]['id'];self.state(rid);self.now+=20;self.beat()
        self.assertEqual(self.library.status()['runs'][0]['state']['phase'],'unverified')
    def test_missing_receipt_after_expiry_needs_reconciliation(self):
        body=self.ready();self.library.start(body);self.now+=20;self.beat()
        self.assertEqual(self.library.status()['runs'][0]['state']['phase'],'unverified')
    def test_stop_is_a_request_until_actual_close_ack(self):
        body=self.ready();rid=self.library.start(body)['runs'][0]['id'];self.state(rid)
        self.assertEqual(self.library.stop(dict(id=rid))['runs'][0]['state']['phase'],'attached')
        self.assertTrue((Path(self.context['root'])/(rid+'.stop.json')).exists());self.state(rid,phase='stopped')
        self.assertEqual(self.library.status()['runs'][0]['state']['phase'],'stopped');self.mt.order_send.assert_not_called()
    def test_default_template_cannot_silently_launch_another_ea(self):
        body=self.ready();default=Path(self.context['data_path'])/'MQL5/Profiles/Templates/default.tpl';default.parent.mkdir(parents=True);default.write_text('<chart><expert>another</expert></chart>')
        with self.assertRaisesRegex(ValueError,'default.tpl'):self.library.start(body)
    def test_preset_and_program_hashes_are_frozen(self):
        body=self.ready();Path(next(iter(self.library.items.values()))['installed_path']).write_bytes(self.binary+b'changed')
        with self.assertRaisesRegex(ValueError,'changed'):self.library.start(body)
    def test_replacing_running_program_is_not_allowed(self):
        item=self.imported();self.library.install(dict(id=item['id'],**self.identity()));Path(item['installed_path']).write_bytes(b'other')
        with self.assertRaisesRegex(ValueError,'overwriting'):self.library.install(dict(id=item['id'],**self.identity()))
    def test_magic_binding_uses_exact_large_integer_and_symbol(self):
        body=self.ready();body['magic']='9007199254740993';rid=self.library.start(body)['runs'][0]['id']
        self.mt.positions_get.return_value=[Row(ticket=1,symbol='TEST',magic=9007199254740993,volume=.1,profit=2),Row(ticket=2,symbol='OTHER',magic=9007199254740993,volume=1),Row(ticket=3,symbol='TEST',magic=0,volume=1)]
        self.mt.orders_get.return_value=[];self.assertEqual(self.library.exposure(dict(id=rid))['positions'][0]['ticket'],'1')
        self.assertEqual(len(self.library.exposure(dict(id=rid))['positions']),1)
    def test_account_change_blocks_start(self):
        body=self.ready();body['expected_account']='456'
        with self.assertRaisesRegex(ValueError,'account changed'):self.library.start(body)
    def test_server_reload_does_not_publish_or_restart(self):
        body=self.ready();rid=self.library.start(body)['runs'][0]['id'];self.state(rid)
        restored=ExternalEAs(self.terminal,self.bridge,self.root/'library',lambda:self.context)
        self.assertEqual(restored.status()['runs'][0]['state']['phase'],'attached');self.assertEqual(len(list(Path(self.context['root']).glob('*.cmd.json'))),1)
    def test_closed_sync_links_exact_magic_and_preserves_journal_selection(self):
        from tests.test_core import deal
        body=self.ready();rid=self.library.start(body)['runs'][0]['id']
        self.mt.history_deals_get.return_value=[deal(1,0,0,symbol='TEST',magic=987654),deal(2,1,1,symbol='TEST',magic=0,profit=2)]
        result=self.library.sync(dict(id=rid));self.assertEqual(result['synced'],1)
        call=self.terminal.bridge.journal.sync.call_args;self.assertFalse(call.kwargs['select_account']);trade=call.args[3][0]
        self.assertEqual(trade['magic'],'987654');self.assertEqual(trade['external_ea']['id'],body['id']);self.assertNotIn('run_id',trade['external_ea'])
    def test_generic_refresh_retains_explicit_ea_attribution(self):
        from journal import Journal
        journal=Journal(self.root/'journal.sqlite');trade=dict(id='7',symbol='TEST',magic='987654',net=2,entry_order=8,external_ea=dict(id='lib-test',name='Example.ex5'))
        account=journal.sync(123,'Demo','USD',[trade]);generic={k:v for k,v in trade.items() if k!='external_ea'};journal.sync(123,'Demo','USD',[generic])
        with journal.db() as con:
            import json
            saved=json.loads(con.execute('SELECT snapshot FROM trades WHERE account=?',(account,)).fetchone()['snapshot'])
        self.assertEqual(saved['external_ea']['name'],'Example.ex5')
    def test_reserved_device_filenames_rejected(self):
        for name in ('CON.ex5','NUL.ex5','COM1.ex5'):
            with self.subTest(name=name),self.assertRaises(ValueError):self.library.import_file(dict(name=name,data=base64.b64encode(self.binary).decode()))
    def test_offline_controller_does_not_block_file_preparation(self):
        (Path(self.context['root'])/'heartbeat.json').unlink();item=self.imported();status=self.library.status()
        self.assertFalse(status['connection']['connected']);self.assertTrue(status['connection']['mt5_connected'])
        self.library.install(dict(id=item['id'],**self.identity()));self.assertTrue(Path(item['installed_path']).exists())
    def test_controller_is_bound_to_the_exact_mt5_data_folder(self):
        body=self.ready();self.beat(terminal_data_path=str(self.root/'other-terminal'))
        with self.assertRaisesRegex(ValueError,'installation'):self.library.start(body)
        self.assertFalse(self.library.status()['connection']['external_terminal_match'])

if __name__=='__main__':unittest.main()
