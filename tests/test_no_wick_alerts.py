import copy
import tempfile
import threading
import unittest
from pathlib import Path
from no_wick_alerts import NoWickAlerts, MT5NoWickFeed, validate_config
from unittest.mock import Mock
from types import SimpleNamespace as Row

class BrokerClockFeedTests(unittest.TestCase):
 def test_incomplete_reconnecting_identity_is_unavailable_not_new_account(self):
  terminal=Mock();mt=terminal.bridge.mt;mt.terminal_info.return_value=Row(data_path='C:/MT5',connected=True)
  for account in (Row(login=0,server='Demo'),Row(login=123,server='')):
   mt.account_info.return_value=account
   with self.assertRaises(ConnectionError):MT5NoWickFeed(terminal).context(False)
 def test_snapshot_is_bounded_excludes_forming_and_checks_account(self):
  terminal=Mock();mt=terminal.bridge.mt;mt.account_info.return_value=Row(login=123,server='Demo');mt.terminal_info.return_value=Row(data_path='C:/MT5',connected=True)
  bars=[dict(time=1000+i*900,open=10,high=13,low=10,close=12) for i in range(61)];mt.copy_rates_from_pos.return_value=bars
  feed=MT5NoWickFeed(terminal);result=feed.snapshot(dict(symbol='USDJPY',timeframe='M15'),bars[-2]['time'])
  self.assertEqual(len(result),60);self.assertEqual(result[-1]['time'],bars[-2]['time']);self.assertEqual(mt.copy_rates_from_pos.call_args.args[-1],61)
  mt.account_info.side_effect=[Row(login=123,server='Demo'),Row(login=456,server='Demo')]
  with self.assertRaises(ConnectionError):feed.snapshot(dict(symbol='USDJPY',timeframe='M15'),bars[-2]['time'])
 def test_usdjpy_1915_signal_notifies_at_close_after_clock_confirmation(self):
  from datetime import datetime,timezone
  from terminal import Terminal
  now=[datetime(2026,12,8,17,29,50,tzinfo=timezone.utc).timestamp()];offset=7200
  stamp=lambda hour,minute:int(datetime(2026,12,8,hour,minute,tzinfo=timezone.utc).timestamp())
  mt=Mock();mt.account_info.return_value=Row(login=123,server='Demo');mt.terminal_info.return_value=Row(data_path='C:/MT5',connected=True);mt.symbols_get.return_value=[Row(name='USDJPY')];mt.symbol_info_tick.side_effect=lambda symbol:Row(time=now[0]+offset)
  bars=[dict(time=stamp(19,0),open=160.681,high=160.734,low=160.678,close=160.717),dict(time=stamp(19,15),open=160.717,high=160.717,low=160.662,close=160.679)];mt.copy_rates_from_pos.side_effect=lambda *args:bars
  terminal=Terminal(Row(mt=mt,check=Mock()));terminal._order_clock=lambda:now[0];timestamp=terminal.quote_clock.timestamp;terminal.quote_clock.timestamp=lambda key,raw,current:timestamp(key,raw,current,now[0])
  with tempfile.TemporaryDirectory() as folder:
   notifier=Notifier();manager=NoWickAlerts(MT5NoWickFeed(terminal),Path(folder)/'alerts.json',threading.RLock(),notifier=notifier,clock=lambda:now[0]);manager.start(dict(expected_account='123',expected_server='Demo',expected_terminal_data_path='C:/MT5',config=dict(shared=dict(timeframes=['M15'],direction='BOTH'),symbols=[dict(symbol='USDJPY',mode='shared')],channels=dict(desktop=True,sound=False))))
   manager.tick();self.assertEqual(notifier.sent,[]);now[0]+=1;manager.tick();self.assertEqual(manager.pairs[0]['state'],'Monitoring new closed candles')
   now[0]=stamp(17,30)+1;bars[:]=[bars[1],dict(time=stamp(19,30),open=160.679,high=160.731,low=160.671,close=160.722)];manager.tick();manager.dispatch_once()
   self.assertEqual(len(notifier.sent),1);self.assertIn('Bearish No Wick',notifier.sent[0][1]);self.assertIn('2026-12-08 17:30 UTC',notifier.sent[0][1]);self.assertIn('2026-12-09 00:30 Bangkok',notifier.sent[0][1]);self.assertEqual(next(e for e in manager.events if e['type']=='detected')['candle'],stamp(19,15))

 def test_feed_uses_verified_quote_clock_without_retiming_chart_candles(self):
  terminal=Mock();mt=terminal.bridge.mt;mt.account_info.return_value=Row(login=123,server='Demo');mt.terminal_info.return_value=Row(data_path='C:/MT5',connected=True);mt.symbol_info_tick.return_value=Row(time=8200)
  mt.copy_rates_from_pos.return_value=[dict(time=7800,open=10,high=10,low=9,close=9.5),dict(time=8100,open=9.5,high=10,low=9,close=9.7)];terminal.quote_time.return_value=1000;terminal.broker_offset.return_value=7200
  result=MT5NoWickFeed(terminal).read(dict(symbol='USDJPY',timeframe='M15'))
  self.assertEqual(result['quote_time'],1000);self.assertEqual(result['broker_time_offset'],7200);self.assertEqual(result['bars'][0]['time'],7800);terminal.quote_time.assert_called_once()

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
 def test_telegram_order_review_defaults_on_and_preserves_opt_out(self):
  legacy=copy.deepcopy(self.config);legacy.pop('telegram_orders')
  config,_=validate_config(legacy,['EURUSD','XAUUSD'])
  self.assertEqual(config['telegram_orders'],dict(enabled=True,buffer_pips=2))
  self.assertEqual(config['channels'],legacy['channels'])
  legacy['telegram_orders']=dict(enabled=False,buffer_pips=3)
  config,_=validate_config(legacy,['EURUSD','XAUUSD'])
  self.assertEqual(config['telegram_orders'],legacy['telegram_orders'])
 def test_legacy_account_list_is_migrated_when_new_account_has_no_list(self):
  import json
  self.path.write_text(json.dumps(dict(version=1,drafts={self.manager._key(self.feed.context()):self.config})))
  self.feed.account='456';other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now,telegram=self.manager.telegram)
  self.assertEqual(other.status()['config'],self.config);other.tick();self.assertTrue(other.running);self.assertEqual(other.run_context['account'],'456')
 def test_cent_account_prefers_tradable_alias_over_disabled_plain_symbol(self):
  self.manager.save(self.body);context=self.feed.context
  self.feed.context=lambda symbols=True:dict(context(symbols),symbols=['EURUSD','EURUSDc','XAUUSD'],tradable_symbols=['EURUSDc','XAUUSD'])
  self.manager.start(self.body);self.assertIn('EURUSDc',{pair['symbol'] for pair in self.manager.pairs});self.assertNotIn('EURUSD',{pair['symbol'] for pair in self.manager.pairs})
 def test_restart_retains_recent_detections_without_redelivering(self):
  self.single();self.manager.tick();self.next(900,1200)
  detected=next(e for e in self.manager.events if e['type']=='detected')
  for _ in range(110):self.manager._event('notification_requested','Diagnostic activity must not evict recent signals.')
  other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now,telegram=self.manager.telegram)
  self.assertIn(detected,other.status()['state']['events']);other.tick();other.dispatch_once();other.dispatch_telegram_once();self.assertEqual(self.notifier.sent,[])
  self.feed.account='456';self.assertIn(detected,other.status()['state']['events']);self.assertEqual(self.notifier.sent,[])
  self.feed.account='123';self.now+=86401;self.assertFalse(any(e['type']=='detected' for e in other.status()['state']['events']))
 def test_startup_waits_for_mt5_and_rejects_invalid_saved_settings(self):
  self.manager.save(self.body)
  other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now,telegram=self.manager.telegram)
  context=self.feed.context;self.feed.context=Mock(side_effect=ConnectionError('Connect MT5 first.'))
  other.tick();self.assertFalse(other.running);self.assertTrue(other.startup_pending)
  self.feed.context=context;other.shared_config['shared']['timeframes']=['INVALID']
  other.tick();self.assertFalse(other.running);self.assertIn('Automatic No Wick start failed',other.message);self.assertFalse(other.startup_pending)
 def test_stop_before_connection_cancels_pending_startup(self):
  self.manager.save(self.body)
  other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now,telegram=self.manager.telegram)
  self.feed.offline=True;other.tick();other.stop(self.body);self.feed.offline=False;other.tick();self.assertFalse(other.running)
 def test_startup_automatically_starts_saved_settings_without_history_alerts(self):
  self.manager.save(self.body)
  other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now,telegram=self.manager.telegram)
  other.tick();self.assertTrue(other.running);self.assertEqual(len(other.pairs),3);other.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_startup_waits_for_broker_and_stop_cancels_automatic_start(self):
  self.manager.save(self.body)
  other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now,telegram=self.manager.telegram)
  self.feed.offline=True;other.tick();self.assertFalse(other.running)
  self.feed.offline=False;other.tick();self.assertTrue(other.running)
  other.stop(self.body);other.tick();self.assertFalse(other.running)
 def test_startup_uses_shared_monitoring_list_on_another_account(self):
  self.manager.save(self.body);self.feed.account='456'
  other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now,telegram=self.manager.telegram)
  self.assertEqual(other.status()['config'],self.config);other.tick();self.assertTrue(other.running);self.assertEqual(other.run_context['account'],'456')
 def test_shared_list_retains_unavailable_symbols_and_maps_cent_names(self):
  self.manager.save(self.body);context=self.feed.context;self.feed.account='456'
  self.feed.context=lambda symbols=True:dict(context(symbols),symbols=['EURUSDc'])
  state=self.manager.status();self.assertEqual(state['config']['symbols'],self.config['symbols']);self.assertEqual(state['symbol_mapping']['EURUSD'],'EURUSDc');self.assertIn('XAUUSD',state['unavailable_symbols'])
  self.manager.start(dict(self.body,expected_account='456',config=state['config']));self.assertEqual({pair['symbol'] for pair in self.manager.pairs},{'EURUSDc'})
  self.assertEqual(self.manager.status()['config']['symbols'],self.config['symbols'])
 def test_cleared_shared_list_does_not_restore_legacy_account_symbols(self):
  self.manager.save(self.body);config=copy.deepcopy(self.config);config['symbols']=[];self.manager.save(dict(self.body,config=config));self.feed.account='456'
  other=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now,telegram=self.manager.telegram)
  self.assertEqual(other.status()['config']['symbols'],[])
 def test_broker_offset_alert_keeps_chart_anchor_and_corrects_notification_time(self):
  original=self.feed.read
  def shifted(pair):
   data=original(pair);data['broker_time_offset']=7200
   for bar in data['bars']:bar['time']+=7200
   return data
  self.feed.read=shifted;self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once()
  self.assertEqual(len(self.notifier.sent),1);self.assertIn('1970-01-01 00:20 UTC',self.notifier.sent[0][1]);self.assertIn('07:20 Bangkok',self.notifier.sent[0][1]);self.assertEqual(next(e for e in self.manager.events if e['type']=='detected')['candle'],8100)

 def test_normalized_but_stale_quotes_still_do_not_notify(self):
  original=self.feed.read
  def stale(pair):
   data=original(pair);data['quote_time']=self.now-60;data['broker_time_offset']=7200;return data
  self.feed.read=stale;self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def setUp(self):
  self.folder=tempfile.TemporaryDirectory();self.addCleanup(self.folder.cleanup);self.now=1000.;self.feed=Feed(lambda:self.now);self.notifier=Notifier();self.path=Path(self.folder.name)/'draft.json';self.manager=NoWickAlerts(self.feed,self.path,threading.RLock(),notifier=self.notifier,clock=lambda:self.now)
  self.config=dict(shared=dict(timeframes=['M5','M15'],direction='BOTH'),symbols=[dict(symbol='EURUSD',mode='shared'),dict(symbol='XAUUSD',mode='custom',settings=dict(timeframes=['H1'],direction='BEAR'))],channels=dict(desktop=True,sound=True),telegram_orders=dict(enabled=True,buffer_pips=2))
  self.body=dict(expected_account='123',expected_server='Demo',expected_terminal_data_path='C:/MT5',config=self.config)
 def single(self):self.config['symbols']=self.config['symbols'][:1];self.config['shared']['timeframes']=['M5'];self.manager.start(self.body)
 def next(self,closed,forming):self.now+=1;self.feed.closed=closed;self.feed.forming=forming;self.manager.tick()
 def test_shared_custom_configuration(self):
  config,pairs=validate_config(self.config,['EURUSD','XAUUSD']);self.assertEqual([(p['symbol'],p['timeframe'],p['direction']) for p in pairs],[('EURUSD','M5','BOTH'),('EURUSD','M15','BOTH'),('XAUUSD','H1','BEAR')])
 def test_no_history_alert_on_start_only_new_closed_candles(self):
  self.single();self.manager.tick();self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
  self.next(900,1200);self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1);self.assertIn('EURUSD',self.notifier.sent[0][1]);self.assertIn('M5',self.notifier.sent[0][1])
  event=next(e for e in self.manager.events if e['type']=='detected');self.assertEqual((event['account'],event['server'],event['terminal_data_path']),('123','Demo','C:/MT5'))
  self.manager.tick();self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1)
 def test_real_wicks_and_dojis_do_not_notify(self):
  self.single();self.manager.tick();self.feed.low=9.99999;self.next(900,1200);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
  self.feed.close=10;self.next(1200,1500);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_history_rollback_does_not_repeat_a_candle(self):
  self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once();self.next(600,900);self.next(900,1200);self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1)
 def test_gap_and_reconnect_skip_history(self):
  self.single();self.manager.tick();self.now+=35;self.feed.closed=900;self.feed.forming=1200;self.manager.tick();self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
  self.feed.offline=True;self.manager.tick();self.feed.offline=False;self.next(1200,1500);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_outage_cancels_queue_then_resumes_only_new_candles(self):
  self.single();self.manager.tick();self.next(900,1200);self.assertTrue(self.manager.queue)
  self.feed.offline=True;self.manager.dispatch_once();self.manager.tick();self.assertTrue(self.manager.running);self.assertEqual(self.manager.phase,'paused');self.assertFalse(self.manager.queue)
  self.feed.offline=False;self.next(1200,1500);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
  self.next(1500,1800);self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1)
 def test_manual_stop_during_disconnect_does_not_resume(self):
  self.single();self.manager.tick();self.feed.offline=True;self.manager.tick();self.manager.stop(self.body)
  self.feed.offline=False;self.next(900,1200);self.manager.dispatch_once();self.assertFalse(self.manager.running);self.assertEqual(self.notifier.sent,[])
 def test_stop_cancels_queued_signals(self):
  self.single();self.manager.tick();self.next(900,1200);self.manager.stop(self.body);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[])
 def test_account_or_terminal_change_waits_and_original_account_resumes(self):
  context=self.feed.context;self.feed.context=lambda symbols=True:dict(context(symbols),symbols=['UNAVAILABLE']) if self.feed.path=='C:/Other' else context(symbols)
  self.single();self.manager.tick();self.feed.path='C:/Other';self.next(900,1200);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[]);self.assertEqual(self.manager.status()['state']['phase'],'paused');self.assertTrue(self.manager.running)
  self.feed.path='C:/MT5';self.next(1200,1500);self.manager.dispatch_once();self.assertEqual(self.notifier.sent,[]);self.assertEqual(self.manager.phase,'running')
  self.next(1500,1800);self.manager.dispatch_once();self.assertEqual(len(self.notifier.sent),1)
 def test_reconnect_uses_returned_accounts_saved_settings(self):
  self.single();self.manager.tick();self.feed.account='456';config=copy.deepcopy(self.config);config['shared']['timeframes']=['M15']
  self.manager.save(dict(self.body,expected_account='456',config=config));self.manager.tick()
  self.assertTrue(self.manager.running);self.assertEqual(self.manager.run_context['account'],'456');self.assertEqual(self.manager.pairs[0]['timeframe'],'M15');self.assertEqual(self.notifier.sent,[])
  self.manager.stop(dict(self.body,expected_account='456'));self.manager.tick();self.assertFalse(self.manager.running)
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

class Phone:
 def __init__(self):self.revision=0;self.sent=[];self.photos=[];self.configured=True;self.failure=False;self.hook=None
 def status(self):return dict(configured=self.configured,chat_id='1234',message='Saved')
 def save(self,body):self.configured=True;self.revision+=1
 def forget(self):self.configured=False;self.revision+=1
 def send(self,message,revision=None,photo=None):
  if self.hook:self.hook()
  if self.failure:raise ValueError('Telegram connection failed. No automatic retry.')
  if revision!=self.revision:raise ValueError('Connection changed')
  self.sent.append(message);self.photos.append(photo)
 def send_batch(self,items,revision=None):
  for message,photo in items:self.send(message,revision=revision,photo=photo)
class PhoneAlertsTests(AlertsTests):
 def test_signal_freezes_saved_drawings_and_uses_them_without_browser(self):
  from unittest.mock import patch
  level=dict(type='level',a=dict(time=900,price=11),color='#ff0000',text='Support')
  self.manager.drawing_store.save(dict(drawings={'EURUSD':[level]}));self.chart_signal()
  self.manager.drawing_store.save(dict(drawings={}))
  with patch('no_wick_alerts.render_chart',return_value=b'png') as render:self.manager.dispatch_telegram_once()
  self.assertEqual(render.call_args.args[0]['drawings'],[level]);self.assertEqual(self.phone.photos,[b'png'])
 def test_stop_during_photo_upload_cancels_separate_fallback_text(self):
  from unittest.mock import patch
  self.chart_signal();signals=self.manager.phone_queue[0]['charts'];signals.append(copy.deepcopy(signals[0]));self.phone.hook=lambda:self.manager.stop(self.body)
  with patch('no_wick_alerts.render_chart',side_effect=[b'png',ValueError('failed')]):self.manager.dispatch_telegram_once()
  self.now+=2;self.manager.dispatch_telegram_once();self.assertEqual(len(self.phone.sent),1)
 def test_hundred_signal_burst_drains_in_bounded_albums_before_expiry(self):
  self.chart_signal();signal=self.manager.phone_queue[0]['charts'][0];self.manager.phone_queue.clear()
  self.manager.queue.extend(dict(test=False,generation=self.manager.generation,at=self.now,channels=self.config['channels'],message=signal['message'],chart=signal['chart']) for _ in range(100))
  from unittest.mock import patch
  with patch('no_wick_alerts.render_chart',return_value=b'png'):
   for _ in range(13):
    self.now+=2;self.manager.last_tick=self.now;self.manager.dispatch_once();self.manager.dispatch_telegram_once()
  self.assertEqual(len(self.phone.sent),100);self.assertFalse(self.manager.phone_queue);self.assertFalse(self.manager.queue)
 def chart_signal(self):
  self.feed.snapshot=lambda pair,candle:[dict(time=candle,open=10,high=13,low=10,close=12)]
  self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once()
 def test_telegram_signal_includes_chart_without_holding_locks(self):
  from unittest.mock import patch
  from no_wick_chart import render_chart
  def render(snapshot):
   done=threading.Event()
   def check():
    with self.manager.api_lock,self.manager.lock:done.set()
   thread=threading.Thread(target=check);thread.start();self.assertTrue(done.wait(1));thread.join();return render_chart(snapshot)
  self.chart_signal()
  with patch('no_wick_alerts.render_chart',side_effect=render):self.manager.dispatch_telegram_once()
  self.assertEqual(len(self.phone.sent),1);self.assertTrue(self.phone.photos[0].startswith(b'\x89PNG'))
 def test_batched_detections_keep_separate_matching_charts(self):
  self.chart_signal();signals=self.manager.phone_queue[0]['charts'];item=copy.deepcopy(signals[0]);item['message']='USDJPY M15 Bearish No Wick';item['chart'].update(symbol='USDJPY',timeframe='M15',direction='BEAR');signals.append(item)
  self.manager.dispatch_telegram_once()
  self.assertEqual(len(self.phone.sent),2);self.assertIn('EURUSD',self.phone.sent[0]);self.assertIn('USDJPY',self.phone.sent[1]);self.assertNotEqual(*self.phone.photos)
 def test_chart_history_failure_preserves_text_delivery(self):
  self.feed.snapshot=Mock(side_effect=ValueError('No history'));self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once();self.manager.dispatch_telegram_once()
  self.assertEqual(len(self.phone.sent),1);self.assertIsNone(self.phone.photos[0])
 def test_chart_failure_keeps_text_alert(self):
  self.chart_signal()
  from unittest.mock import patch
  with patch('no_wick_alerts.render_chart',side_effect=ValueError('cannot draw')):self.manager.dispatch_telegram_once()
  self.assertEqual(len(self.phone.sent),1);self.assertIsNone(self.phone.photos[0]);self.assertIn('chart_unavailable',str(self.manager.events))
 def test_stop_while_rendering_cancels_image_and_text(self):
  self.chart_signal()
  from unittest.mock import patch
  def render(snapshot):self.manager.stop(self.body);return b'png'
  with patch('no_wick_alerts.render_chart',side_effect=render):self.manager.dispatch_telegram_once()
  self.assertEqual(self.phone.sent,[])
 def setUp(self):
  super().setUp();self.phone=Phone();self.manager.telegram=self.phone;self.config['channels']['telegram']=True
 def test_phone_only_channel_and_backward_compatible_desktop_config(self):
  self.config['channels'].update(desktop=False,sound=False);self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once();self.manager.dispatch_telegram_once();self.assertEqual(len(self.phone.sent),1);self.assertEqual(self.notifier.sent,[]);self.assertIn('closed',self.phone.sent[0])
 def test_phone_failure_does_not_block_desktop_or_retry(self):
  self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once();self.phone.failure=True;self.manager.dispatch_telegram_once();self.phone.failure=False;self.manager.dispatch_telegram_once();self.assertEqual(len(self.notifier.sent),1);self.assertEqual(self.phone.sent,[]);self.assertIn('telegram_failed',str(self.manager.status()))
 def test_desktop_failure_does_not_drop_phone_alert(self):
  self.single();self.manager.tick();self.next(900,1200);self.notifier.failure=True;self.manager.dispatch_once();self.manager.dispatch_telegram_once();self.assertEqual(len(self.phone.sent),1)
 def test_stop_account_change_and_sleep_cancel_phone_queue(self):
  for change in ('stop','account','sleep','credentials'):
   self.feed.account='123';self.feed.closed=600;self.feed.forming=900;self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once()
   if change=='stop':self.manager.stop(self.body)
   if change=='account':self.feed.account='456'
   if change=='sleep':self.now+=35
   if change=='credentials':self.phone.revision+=1
   self.manager.dispatch_telegram_once();self.assertEqual(self.phone.sent,[],change)
 def test_network_send_holds_neither_manager_nor_mt5_lock(self):
  def hook():
   completed=threading.Event()
   def check():
    with self.manager.api_lock,self.manager.lock:completed.set()
   thread=threading.Thread(target=check);thread.start();self.assertTrue(completed.wait(1),'Telegram must not block MT5');thread.join()
  self.phone.hook=hook;self.single();self.manager.tick();self.next(900,1200);self.manager.dispatch_once();self.manager.dispatch_telegram_once();self.assertEqual(len(self.phone.sent),1)
 def test_telegram_test_does_not_arm_monitoring(self):
  self.manager.telegram_test(self.body);self.manager.dispatch_telegram_once();self.assertEqual(len(self.phone.sent),1);self.assertEqual(self.manager.active_count(),0)
 def test_no_phone_channel_without_saved_connection(self):
  self.phone.configured=False
  with self.assertRaisesRegex(ValueError,'Telegram'):self.single()

 def test_transfer_preserves_original_detection_age(self):
  self.single();self.manager.tick();self.next(900,1200);self.now+=20;self.manager.last_tick=self.now;self.manager.dispatch_once();self.now+=101;self.manager.last_tick=self.now;self.manager.dispatch_telegram_once();self.assertEqual(self.phone.sent,[])

 def test_alert_includes_utc_and_bangkok_time_with_date_rollover(self):
  from datetime import datetime,timezone
  self.single();self.manager.tick()
  candle_close=int(datetime(2026,11,21,20,15,tzinfo=timezone.utc).timestamp())
  self.next(900,candle_close);self.manager.dispatch_once();self.manager.dispatch_telegram_once()
  for message in (self.notifier.sent[0][1],self.phone.sent[0]):
   self.assertIn('2026-11-21 20:15 UTC',message)
   self.assertIn('2026-11-22 03:15 Bangkok (UTC+7)',message)
