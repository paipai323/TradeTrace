import copy
import tempfile
import threading
import unittest
from pathlib import Path
from no_wick_alerts import NoWickAlerts, validate_config

class Feed:
 def __init__(self,clock):self.clock=clock;self.account='123';self.path='C:/MT5';self.offline=False;self.forming=900;self.closed=600;self.low=10;self.close=12
 def context(self,symbols=True):return dict(account=self.account,server='Demo',terminal_data_path=self.path,symbols=['EURUSD','XAUUSD'],broker_connected=not self.offline)
 def read(self,pair):
  if self.offline:raise ConnectionError('MT5 disconnected')
  return dict(**self.context(False),quote_time=self.clock(),bars=[dict(time=self.closed,open=10,high=13,low=self.low,close=self.close),dict(time=self.forming,open=12,high=12,low=12,close=12)])
class Notifier:
 def __init__(self):self.sent=[];self.failure=False
 def notify(self,title,message,desktop=True,sound=True):
  if self.failure:raise OSError('Windows unavailable')
  self.sent.append((title,message,desktop,sound))
 def close(self):pass
 def pump(self):pass
class AlertsTests(unittest.TestCase):
 def setUp(self):
  self.folder=tempfile.TemporaryDirectory();self.addCleanup(self.folder.cleanup);self.now=1000.;self.feed=Feed(lambda:self.now);self.notifier=Notifier();self.path=Path(self.folder.name)/'draft.json';self.manager=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now)
  self.config=dict(shared=dict(timeframes=['M5','M15'],direction='BOTH'),symbols=[dict(symbol='EURUSD',mode='shared'),dict(symbol='XAUUSD',mode='custom',settings=dict(timeframes=['H1'],direction='BEAR'))],channels=dict(desktop=True,sound=True))
  self.body=dict(expected_account='123',expected_server='Demo',expected_terminal_data_path='C:/MT5',config=self.config)
 def single(self):self.config['symbols']=self.config['symbols'][:1];self.config['shared']['timeframes']=['M5'];self.manager.start(self.body)
 def next(self,closed,forming):self.now+=1;self.feed.closed=closed;self.feed.forming=forming;self.manager.tick()
 def test_shared_custom_configuration(self):
  config,pairs=validate_config(self.config,['EURUSD','XAUUSD']);self.assertEqual([(p['symbol'],p['timeframe'],p['direction']) for p in pairs],[('EURUSD','M5','BOTH'),('EURUSD','M15','BOTH'),('XAUUSD','H1','BEAR')])
 def test_no_history_alert_on_start_only_new_closed_candles(self):
  self.single();self.manager.tick();self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
  self.next(900,1200);self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1);self.assertIn('EURUSD',self.notifier.sent[0][1]);self.assertIn('M5',self.notifier.sent[0][1])
  self.manager.tick();self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1)
 def test_real_wicks_and_dojis_do_not_notify(self):
  self.single();self.manager.tick();self.feed.low=9.99999;self.next(900,1200);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
  self.feed.close=10;self.next(1200,1500);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_history_rollback_does_not_repeat_a_candle(self):
  self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once();self.next(600,900);self.next(900,1200);self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1)
 def test_gap_and_reconnect_skip_history(self):
  self.single();self.manager.tick();self.now+=35;self.feed.closed=900;self.feed.forming=1200;self.manager.tick();self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
  self.feed.offline=True;self.manager.tick();self.feed.offline=False;self.next(1200,1500);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_stop_cancels_queued_signals(self):
  self.single();self.manager.tick();self.next(900,1200);self.manager.stop(self.body);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_account_or_terminal_change_stops_monitoring(self):
  self.single();self.manager.tick();self.feed.path='C:/Other';self.next(900,1200);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[]);self.assertEqual(self.manager.status()['state']['phase'],'stopped')
 def test_save_and_restart_restore_drafts_not_armed_monitors(self):
  self.manager.save(self.body);self.assertEqual(self.manager.active_count(),0)
  other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now);self.assertEqual(other.status()['config'],self.config);self.assertEqual(other.active_count(),0)
 def test_test_notification_works_without_start(self):
  self.manager.test(self.body);self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1);self.assertEqual(self.manager.active_count(),0)
 def test_windows_failure_is_visible_and_not_retried(self):
  self.single();self.manager.tick();self.next(900,1200);self.notifier.failure=True;self.manager.dispatch_once();self.assertIn('Windows unavailable',str(self.manager.status()['state']['events']));self.notifier.failure=False;self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_wrong_terminal_mutations_rejected(self):
  self.feed.path='C:/Other'
  for method in (self.manager.save,self.manager.start,self.manager.stop,self.manager.test):
   with self.subTest(method=method.__name__),self.assertRaises(ValueError):method(self.body)
 def test_custom_direction_filter(self):
  self.config['symbols']=self.config['symbols'][1:];self.manager.start(self.body);self.manager.tick();self.next(900,1200);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_invalid_and_duplicate_settings(self):
  for change in ('symbol','frames','duplicate','channels'):
   config=copy.deepcopy(self.config)
   if change=='symbol':config['symbols'][0]['symbol']='BAD'
   if change=='frames':config['shared']['timeframes']=['M5','M5']
   if change=='duplicate':config['symbols'].append(config['symbols'][0])
   if change=='channels':config['channels']=dict(desktop=False,sound=False)
   with self.subTest(change=change),self.assertRaises(ValueError):validate_config(config,['EURUSD','XAUUSD'])

 def test_queued_signal_is_cancelled_if_account_changes_before_delivery(self):
  self.single();self.manager.tick();self.next(900,1200);self.feed.account='456';self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_sound_can_be_disabled_without_disabling_banner(self):
  self.config['channels']['sound']=False;self.manager.test(self.body);self.manager.dispatch_once();self.assertEqual(self.notifier.sent[0][2:],(True,False))

 def test_waking_notification_thread_cannot_send_pre_sleep_queue(self):
  self.single();self.manager.tick();self.next(900,1200);self.now+=35;self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])

 def test_background_threads_deliver_without_browser_polling(self):
  import time
  arrived=threading.Event();original=self.notifier.notify
  def notify(*args,**kwargs):original(*args,**kwargs);arrived.set()
  self.notifier.notify=notify;self.single();self.manager.launch();self.addCleanup(self.manager.close)
  deadline=time.monotonic()+2
  while time.monotonic()<deadline and self.manager.status()['state']['pairs'][0]['state']!='Monitoring new closed candles':arrived.wait(.01)
  self.now+=1;self.feed.closed=900;self.feed.forming=1200
  self.assertTrue(arrived.wait(2),'background server monitor must notify without any browser poll')
  self.assertEqual(len(self.notifier.sent),1)
 def test_active_alerts_participate_in_existing_keep_awake_count(self):
  from condition_monitor import ConditionMonitor
  class Awake:
   def update(self,count):return dict(needed=count)
  conditions=ConditionMonitor(None,threading.RLock(),keep_awake=Awake());conditions.desktop_alerts=self.manager
  self.single();self.assertEqual(conditions.status()['keep_awake']['needed'],1)
  self.manager.stop(self.body);self.assertEqual(conditions.status()['keep_awake']['needed'],0)
