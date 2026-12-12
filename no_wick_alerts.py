"""Server-owned No Wick alerts and optional Telegram trade reviews."""
import copy
from collections import deque
from datetime import datetime,timezone,timedelta
import json
import math
from pathlib import Path
import secrets
import threading
import time
from ea_bridge import atomic,read_json
from desktop_notifications import WindowsDesktopNotifier
from telegram_trade import TelegramTradeApprovals
from telegram_accounts import TelegramAccounts
from credentials import KeyStore
from telegram_notifications import TelegramNotifications
from no_wick_chart import render_chart
from notification_drawings import NotificationDrawings,symbol_key
from no_wick_history import NoWickHistory

FRAMES=['M1','M2','M3','M4','M5','M6','M10','M12','M15','M20','M30','H1','H2','H3','H4','H6','H8','H12','D1','W1','MN1']
def default_telegram_orders():return dict(enabled=True,buffer_pips=2)
def default_config():return dict(shared=dict(timeframes=['M5','M15'],direction='BOTH'),symbols=[],channels=dict(desktop=True,sound=True),telegram_orders=default_telegram_orders())
def settings(value):
 if not isinstance(value,dict) or value.get('direction') not in ('BULL','BEAR','BOTH'):raise ValueError('Choose bullish, bearish or both.')
 frames=value.get('timeframes')
 if not isinstance(frames,list) or not 1<=len(frames)<=8 or any(not isinstance(frame,str) or frame not in FRAMES for frame in frames) or len(set(frames))!=len(frames):raise ValueError('Choose 1–8 different native MT5 timeframes.')
 return dict(timeframes=frames[:],direction=value['direction'])
def no_wick_direction(bar):
 if not all(math.isfinite(bar[key]) for key in ('open','high','low','close')) or bar['high']<max(bar['open'],bar['close']) or bar['low']>min(bar['open'],bar['close']):
  return None
 if bar['close']>bar['open'] and bar['low']==bar['open']:return 'BULL'
 if bar['close']<bar['open'] and bar['high']==bar['open']:return 'BEAR'
 return None
def validate_config(value,known):
 if not isinstance(value,dict):raise ValueError('Invalid No Wick settings.')
 shared=settings(value.get('shared'));rows=value.get('symbols');channels=value.get('channels')
 if not isinstance(rows,list) or len(rows)>30:raise ValueError('Select up to 30 symbols.')
 if not isinstance(channels,dict) or not {'desktop','sound'}<=set(channels)<= {'desktop','sound','telegram'} or any(type(v) is not bool for v in channels.values()) or not any(channels.values()):raise ValueError('Enable desktop notifications, sound or Telegram.')
 clean=[];pairs=[];seen=set()
 for row in rows:
  if not isinstance(row,dict) or row.get('symbol') not in known or row.get('mode') not in ('shared','custom'):raise ValueError('Choose a valid broker symbol and shared/custom mode.')
  symbol=row['symbol']
  if symbol in seen:raise ValueError('A symbol can be selected only once.')
  seen.add(symbol);effective=settings(row.get('settings')) if row['mode']=='custom' else shared;item=dict(symbol=symbol,mode=row['mode'])
  if row['mode']=='custom':item['settings']=effective
  clean.append(item);pairs.extend(dict(symbol=symbol,timeframe=frame,direction=effective['direction']) for frame in effective['timeframes'])
 if len(pairs)>100:raise ValueError('Maximum 100 symbol/timeframe combinations.')
 config=dict(shared=shared,symbols=clean,channels=copy.deepcopy(channels),telegram_orders=default_telegram_orders())
 if 'telegram_orders' in value:
  orders=value['telegram_orders']
  if not isinstance(orders,dict) or type(orders.get('enabled')) is not bool:
   raise ValueError('Invalid Telegram order settings.')
  buffer=orders.get('buffer_pips')
  if type(buffer) not in (int,float) or not math.isfinite(buffer) or not 0<=buffer<=10000:
   raise ValueError('Choose a Telegram stop buffer from 0 to 10,000 pips.')
  config['telegram_orders']=dict(enabled=orders['enabled'],buffer_pips=buffer)
 return config,pairs

def same_identity(a,b):return (a.get('account'),a.get('server'))==(b.get('account'),b.get('server')) and str(a.get('terminal_data_path','')).replace('\\','/').casefold().rstrip('/')==str(b.get('terminal_data_path','')).replace('\\','/').casefold().rstrip('/')
def config_symbols(value):return [row['symbol'] for row in value.get('symbols',[]) if isinstance(row,dict) and isinstance(row.get('symbol'),str)] if isinstance(value,dict) and isinstance(value.get('symbols'),list) else []
def resolve_alert_symbols(config,ctx):
 known=ctx['symbols'];preferred=ctx.get('tradable_symbols',known);mapped={};rows=[];seen=set();missing=[]
 for row in config['symbols']:
  symbol=row['symbol'];key=symbol_key(symbol,standard_suffix=True);matches=[name for name in preferred if symbol_key(name,standard_suffix=True)==key]
  actual=symbol if symbol in preferred else key if key in preferred else matches[0] if len(matches)==1 else symbol if symbol in known and not matches else None
  mapped[symbol]=actual
  if actual is None:missing.append(symbol)
  elif actual not in seen:rows.append(dict(row,symbol=actual));seen.add(actual)
 return dict(config,symbols=rows),mapped,missing
class MT5NoWickFeed:
 def __init__(self,terminal):self.terminal=terminal
 def demo_review_signal(self,pair):
  mt,account=self.terminal.connection()
  if account.trade_mode!=mt.ACCOUNT_TRADE_MODE_DEMO:raise ValueError('Demo account required.')
  symbol,frame=pair['symbol'],pair['timeframe']
  rows=mt.copy_rates_from_pos(symbol,getattr(mt,'TIMEFRAME_'+frame),1,120)
  if rows is None or not len(rows):raise ValueError('Closed candles unavailable.')
  bars=[{key:float(row[key]) if key!='time' else int(row[key]) for key in ('time','open','high','low','close')} for row in rows]
  info,tick=mt.symbol_info(symbol),mt.symbol_info_tick(symbol)
  if info is None or tick is None or not self.terminal.fresh_quote(tick,symbol,account) or not 0<tick.bid<=tick.ask:
   raise ValueError('Wait for a fresh demo quote before sending the card.')
  distance=info.trade_stops_level*info.point
  for index in range(len(bars)-1,-1,-1):
   candle=bars[index]
   direction=no_wick_direction(candle)
   if direction is None or pair['direction'] not in ('BOTH',direction):continue
   entry=candle['open']
   gap=tick.ask-entry if direction=='BULL' else entry-tick.bid
   if gap<=0 or gap+info.trade_tick_size*1e-6<distance:continue
   chart=dict(symbol=symbol,timeframe=frame,direction=direction,candle=candle['time'],
              bars=bars[max(0,index-59):index+1],broker_time_offset=self.terminal.broker_offset(symbol,account),
              demo_test=True,historical_signal=True)
   self.terminal.bridge.check()
   return dict(symbol=symbol,timeframe=frame,direction=direction,entry=entry,chart=chart,
               candle_utc=candle['time']-self.terminal.broker_offset(symbol,account))
  raise ValueError(f'No closed {symbol} {frame} No Wick in the last 120 candles has an open that still qualifies as a limit entry.')
 def review_signal_on_account(self,signal):
  ctx=self.context();mt,account=self.terminal.connection()
  _,mapping,_=resolve_alert_symbols(dict(symbols=[dict(symbol=signal['symbol'])]),ctx)
  symbol=mapping.get(signal['symbol']);frame=signal['timeframe']
  if not symbol or symbol not in ctx['tradable_symbols']:
   raise ValueError('This signal has no matching tradable symbol on the selected account.')
  if not mt.symbol_select(symbol,True):raise ValueError('MT5 could not select the destination symbol.')
  tick=mt.symbol_info_tick(symbol)
  if tick is None or not self.terminal.fresh_quote(tick,symbol,account):
   raise ValueError('Waiting for a fresh quote on this account. Tap Review trade again.')
  offset=self.terminal.broker_offset(symbol,account)
  target=signal.get('candle_utc')
  if target is None:raise ValueError('The source candle timestamp is unavailable.')
  rows=mt.copy_rates_from_pos(symbol,getattr(mt,'TIMEFRAME_'+frame),1,180)
  if rows is None or not len(rows):raise ValueError('The selected account has no closed candle history.')
  bars=[{key:float(row[key]) if key!='time' else int(row[key]) for key in ('time','open','high','low','close')} for row in rows]
  index=next((i for i,b in enumerate(bars) if b['time']-offset==target),None)
  if index is None or no_wick_direction(bars[index])!=signal['direction']:
   raise ValueError('The same candle is not a matching No Wick on this account’s broker feed.')
  self.terminal.bridge.check()
  candle=bars[index]
  chart=dict(symbol=symbol,timeframe=frame,direction=signal['direction'],candle=candle['time'],
             bars=bars[max(0,index-59):index+1],broker_time_offset=offset)
  if index+1<len(bars):chart['close_time']=bars[index+1]['time']
  if (signal.get('chart') or {}).get('historical_signal'):chart['historical_signal']=True
  return dict(signal,symbol=symbol,entry=candle['open'],chart=chart)
 def snapshot(self,pair,candle):
  before=self.context(False);mt=self.terminal.bridge.mt
  rates=mt.copy_rates_from_pos(pair['symbol'],getattr(mt,'TIMEFRAME_'+pair['timeframe']),0,61)
  if not same_identity(before,self.context(False)):raise ConnectionError('MT5 account changed while reading chart history.')
  if rates is None:raise ValueError('Chart history unavailable.')
  bars=[{key:float(row[key]) if key!='time' else int(row[key]) for key in ('time','open','high','low','close')} for row in rates if row['time']<=candle][-60:]
  if not bars or bars[-1]['time']!=candle:raise ValueError('Signal candle missing from chart history.')
  return bars
 def context(self,symbols=True):
  bridge=self.terminal.bridge;mt=bridge.mt
  if mt is None:raise ConnectionError('Connect to MT5 first.')
  account=mt.account_info();info=mt.terminal_info()
  if account is None or info is None:raise ConnectionError('MT5 connection unavailable.')
  if not account.login or not isinstance(account.server,str) or not account.server.strip() or not isinstance(info.data_path,str) or not info.data_path.strip():raise ConnectionError('Waiting for MT5 account to reconnect.')
  rows=(mt.symbols_get() or []) if symbols else []
  return dict(account=str(account.login),server=account.server,terminal_data_path=info.data_path,broker_connected=bool(info.connected),symbols=[item.name for item in rows],tradable_symbols=[item.name for item in rows if getattr(item,'trade_mode',4) in (1,2,4)])
 def read(self,pair):
  context=self.context(False)
  if not context['broker_connected']:raise ConnectionError('MT5 broker disconnected.')
  mt=self.terminal.bridge.mt;symbol=pair['symbol'];frame=getattr(mt,'TIMEFRAME_'+pair['timeframe'])
  if not mt.symbol_select(symbol,True):raise ValueError('Broker symbol unavailable.')
  tick=mt.symbol_info_tick(symbol);rates=mt.copy_rates_from_pos(symbol,frame,0,2)
  if tick is None or rates is None or len(rates)!=2:raise ValueError('Waiting for broker candle history.')
  account=mt.account_info();current=self.context(False)
  if account is None or not same_identity(context,current):raise ConnectionError('MT5 account changed while reading candles.')
  quote=self.terminal.quote_time(tick,symbol,account)
  return dict(**current,quote_time=quote,broker_time_offset=self.terminal.broker_offset(symbol,account),bars=[{key:float(row[key]) if key!='time' else int(row[key]) for key in ('time','open','high','low','close')} for row in rates])
class NoWickAlerts:
 def __init__(self,feed,path,api_lock,notifier=None,clock=time.time,telegram=None):
  self.feed=feed;self.path=Path(path);self.api_lock=api_lock;self.lock=threading.RLock();self.notifier=notifier or WindowsDesktopNotifier();self.clock=clock;self.drafts={};self.warning='';self.events=deque(maxlen=100);self.queue=deque(maxlen=100);self.running=False;self.phase='stopped';self.message='Select symbols and click Start.';self.pairs=[];self.cursor=0;self.generation=0;self.revision='';self.run_context=None;self.last_context=None;self.last_tick=None;self.active_config=None;self.last_dispatch=None;self.shutdown=threading.Event();self.threads=[]
  self.telegram=telegram or TelegramNotifications(KeyStore(self.path.with_name('no-wick-telegram.bin')));self.phone_queue=deque(maxlen=100);self.last_phone=None
  self.telegram_accounts=TelegramAccounts(self.path.with_name('no-wick-telegram-accounts.json'))
  self.telegram_trades=TelegramTradeApprovals(self,feed.terminal) if isinstance(feed,MT5NoWickFeed) else None
  self.shared_config=None
  if self.path.exists():
   try:
    saved=read_json(self.path,1048576);self.drafts=saved['drafts'];assert isinstance(self.drafts,dict);self.shared_config=saved.get('shared_config')
   except Exception:self.warning='Saved alert drafts could not be read. Monitoring remains stopped.';self.drafts={}
  self.startup_pending=bool(self.drafts) or self.shared_config is not None
  self.drawing_store=NotificationDrawings(self.path.with_name('no-wick-drawings.json'))
  self.history=NoWickHistory(self.path.with_name('no-wick-history.json'))
 def _event(self,kind,message,**fields):
  event=dict(at=int(self.clock()*1000),type=kind,message=message,**fields);self.events.append(event)
  if kind=='detected':self.history.record(event)
 def _key(self,ctx):return json.dumps([ctx['account'],ctx['server'],ctx['terminal_data_path']],separators=(',',':'))
 def _context(self):
  ctx=self.feed.context();self.last_context=ctx;return ctx
 def _identity(self,body,allow_offline=False):
  try:ctx=self._context()
  except Exception:
   if not allow_offline or not self.last_context:raise
   ctx=self.last_context
  expected=dict(account=body.get('expected_account'),server=body.get('expected_server'),terminal_data_path=body.get('expected_terminal_data_path'))
  if not same_identity(ctx,expected):raise ValueError('MT5 account or terminal changed. Refresh before applying alerts.')
  return ctx
 def _draft(self,ctx):
  legacy=self.drafts.get(self._key(ctx))
  if not config_symbols(legacy):legacy=next((value for value in reversed(list(self.drafts.values())) if config_symbols(value)),default_config())
  value=copy.deepcopy(self.shared_config if self.shared_config is not None else legacy)
  if not isinstance(value,dict):self.warning='Invalid saved alert draft; showing defaults.';return default_config()
  if isinstance(value.get('channels'),dict) and 'push' in value['channels']:value['channels']=dict(desktop=True,sound=bool(value['channels'].get('sound',True)))
  try:return validate_config(value,config_symbols(value))[0]
  except ValueError:self.warning='Saved settings are invalid or broker symbols changed. Showing defaults; current monitoring is unchanged.';return default_config()
 def status(self):
  with self.api_lock,self.lock:
   connection=dict(connected=False,account=None,server=None,message='Connect MT5 to select symbols.');config=default_config();symbols=[]
   try:
    ctx=self._context();symbols=ctx['symbols'];connection.update(ctx,connected=ctx.get('broker_connected',True),message='TradeTrace server monitors these alerts. The browser may close.');config=self._draft(ctx)
   except Exception as error:
    if self.last_context:connection.update(self.last_context);config=self._draft(self.last_context)
    connection.update(connected=False,message=str(error))
   public=[{key:p[key] for key in ('symbol','timeframe','direction','state')} for p in self.pairs]
   events=self.history.recent(self.clock())+[event for event in self.events if event['type']!='detected']
   events.sort(key=lambda event:event['at'])
   _,mapping,missing=resolve_alert_symbols(config,dict(connection,symbols=symbols))
   return dict(telegram=self.telegram.status(),telegram_accounts=self.telegram_accounts.public(connection),connection=connection,state=dict(phase=self.phase,message=self.message,revision=self.revision,pairs=public,queued=len(self.queue)+len(self.phone_queue),events=events),config=config,symbol_mapping=mapping,unavailable_symbols=missing,symbols=symbols,frames=FRAMES,warning=self.warning or self.history.warning)
 def _configured(self,body,ctx):
  value=body.get('config');names=config_symbols(value)
  if any(not 0<len(name)<=128 for name in names):raise ValueError('Choose valid broker symbol names.')
  return validate_config(value,names)[0]
 def save(self,body):
  with self.api_lock,self.lock:
   ctx=self._identity(body);config=self._configured(body,ctx);drafts=copy.deepcopy(self.drafts);drafts[self._key(ctx)]=config;atomic(self.path,dict(version=2,drafts=drafts,shared_config=config));self.drafts=drafts;self.shared_config=config;self.warning='';return self.status()
 def start(self,body):
  with self.api_lock,self.lock:
   if self.shutdown.is_set():raise ValueError('Server is shutting down.')
   ctx=self._identity(body);configured=self._configured(body,ctx);config,_,missing=resolve_alert_symbols(configured,ctx);config,pairs=validate_config(config,ctx['symbols'])
   if not ctx.get('broker_connected',True):raise ValueError('Connect MT5 to its broker before Start.')
   if not pairs:raise ValueError('Select at least one symbol available on the connected account. Unavailable symbols remain saved.')
   if config['channels'].get('telegram') and not self.telegram.status()['configured']:raise ValueError('Save your Telegram connection first.')
   self.save(body);self.startup_pending=False;self.generation+=1;self.queue.clear();self.phone_queue.clear();self.running=True;self.phase='running';self.revision=secrets.token_hex(12);self.run_context=ctx;self.active_config=config;self.cursor=0;self.last_tick=self.clock();self.pairs=[dict(**p,closed=0,forming=0,watermark=0,observed=None,state='Establishing a fresh baseline') for p in pairs];self.message='Monitoring new closed candles in the TradeTrace server. Browser may close.';self._event('started',self.message);return self.status()
 def stop(self,body):
  with self.api_lock,self.lock:
   self._identity(body,True);self.startup_pending=False;self._stop('Stopped by user.');return self.status()
 def _stop(self,message):self.running=False;self.phase='stopped';self.message=message;self.generation+=1;self.queue.clear();self.phone_queue.clear();self._event('stopped',message)
 def test(self,body):
  with self.api_lock,self.lock:
   ctx=self._identity(body,True);config=self._configured(body,ctx)
   if len(self.queue)>=100:raise ValueError('Notification queue is full. Wait before sending a test.')
   self.queue.append(dict(test=True,generation=self.generation,at=self.clock(),channels=config['channels'],message='TradeTrace notification test. No Wick alerts can run with the browser closed.'));self._event('test_requested','Desktop test queued.');return self.status()
 def _baseline(self):
  for pair in self.pairs:pair.update(closed=0,forming=0,observed=None,state='Reconnecting; fresh baseline required')
  self.generation+=1;self.queue.clear();self.phone_queue.clear()
 def _context_changed(self,ctx):
  self._baseline();self.phase='paused';self.message='MT5 account or terminal changed. Waiting for the monitored account to return, or saved No Wick settings for the connected account.'
  config=self._draft(ctx)
  if config and ctx.get('broker_connected',True):
   try:self.start(dict(expected_account=ctx['account'],expected_server=ctx['server'],expected_terminal_data_path=ctx['terminal_data_path'],config=config))
   except Exception as error:self.phase='paused';self.message='Waiting for valid No Wick settings on the connected account: '+str(error)
 def tick(self):
  with self.api_lock,self.lock:
   if self.startup_pending and not self.shutdown.is_set():
    try:ctx=self._context()
    except Exception:return
    if not ctx.get('broker_connected',True):return
    self.startup_pending=False
    config=self._draft(ctx)
    if config:
     try:self.start(dict(expected_account=ctx['account'],expected_server=ctx['server'],expected_terminal_data_path=ctx['terminal_data_path'],config=config))
     except Exception as error:
      self.message='Automatic No Wick start failed: '+str(error);self.warning=self.message;self._event('startup_failed',self.message)
   if not self.running or not self.pairs:return
   now=self.clock()
   if self.last_tick is not None and (now<self.last_tick or now-self.last_tick>30):self._baseline();self._event('gap','Polling gap: missed candles skipped.')
   self.last_tick=now;pair=self.pairs[self.cursor];self.cursor=(self.cursor+1)%len(self.pairs)
   try:
    ctx=self.feed.context(False)
    if not ctx.get('broker_connected',True):raise ConnectionError('MT5 broker disconnected.')
    if not same_identity(ctx,self.run_context):self._context_changed(ctx);return
    data=self.feed.read(pair)
    if not same_identity(data,self.run_context):self._context_changed(data);return
    quote=data['quote_time']
    if not isinstance(quote,(int,float)) or not math.isfinite(quote) or not -5<=now-quote<=30:raise ValueError('Waiting for fresh broker quotes.')
    bars=data['bars']
    if len(bars)!=2:raise ValueError('Waiting for broker candle history.')
    candle,forming=bars;closed,opened=candle['time'],forming['time']
    if not all(math.isfinite(candle[k]) for k in ('time','open','high','low','close')) or opened<=closed or closed<=0 or candle['high']<max(candle['open'],candle['close']) or candle['low']>min(candle['open'],candle['close']):raise ValueError('Invalid broker candle data.')
    self.phase='running';self.message='Monitoring new closed candles in the TradeTrace server. Browser may close.'
    if pair['observed'] is not None and now-pair['observed']>30:pair.update(closed=0,forming=0)
    pair['observed']=now;pair['state']='Monitoring new closed candles'
    if not pair['closed']:pair.update(closed=closed,forming=opened,watermark=max(pair['watermark'],closed));return
    if pair['closed']==closed:return
    continuous=pair['forming']==closed and closed>pair['closed'];unclaimed=closed>pair['watermark'];pair.update(closed=closed,forming=opened,watermark=max(pair['watermark'],closed))
    if not continuous:pair['state']='Missed/revised candles skipped';return
    if not unclaimed:return
    direction=no_wick_direction(candle)
    if direction is None or pair['direction'] not in ('BOTH',direction):return
    close_utc=datetime.fromtimestamp(opened-data.get('broker_time_offset',0),timezone.utc);close_time=close_utc.strftime('%Y-%m-%d %H:%M UTC')+' / '+close_utc.astimezone(timezone(timedelta(hours=7))).strftime('%Y-%m-%d %H:%M Bangkok (UTC+7)');message=f"{pair['symbol']} · {pair['timeframe']} · {'Bullish' if direction=='BULL' else 'Bearish'} No Wick · closed {close_time}"
    if len(self.queue)>=100:self._event('dropped','Notification queue full.',symbol=pair['symbol'],timeframe=pair['timeframe']);return
    chart=None
    if self.active_config['channels'].get('telegram') and callable(getattr(self.feed,'snapshot',None)):
     try:chart=dict(symbol=pair['symbol'],timeframe=pair['timeframe'],direction=direction,candle=closed,close_time=opened,broker_time_offset=data.get('broker_time_offset',0),bars=self.feed.snapshot(pair,closed),drawings=self.drawing_store.snapshot(pair['symbol']))
     except Exception:self._event('chart_unavailable','Chart history unavailable; Telegram will receive text only.')
    self.queue.append(dict(test=False,generation=self.generation,at=now,channels=self.active_config['channels'],message=message,chart=chart,signal=dict(symbol=pair['symbol'],timeframe=pair['timeframe'],direction=direction,entry=candle['open'],candle_utc=closed-data.get('broker_time_offset',0))));self._event('detected',message,symbol=pair['symbol'],timeframe=pair['timeframe'],direction=direction,candle=closed,account=self.run_context['account'],server=self.run_context['server'],terminal_data_path=self.run_context['terminal_data_path'])
   except ConnectionError as error:self._baseline();self.phase='paused';self.message=str(error)+' Alerts will resume from fresh candles, without history replay.'
   except Exception as error:pair.update(closed=0,forming=0,observed=None,state=str(error))
 def dispatch_once(self):
  with self.api_lock,self.lock:
   now=self.clock()
   if self.queue and self.running:
    if self.last_tick is not None and (now<self.last_tick or now-self.last_tick>30):self._baseline();self._event('gap','Old pre-sleep notifications skipped.');return
    try:ctx=self.feed.context(False)
    except Exception:self._baseline();self.phase='paused';self.message='MT5 unavailable; waiting for fresh candles.';return
    if not same_identity(ctx,self.run_context):self._context_changed(ctx);return
    if not ctx.get('broker_connected',True):self._baseline();self.phase='paused';self.message='MT5 broker disconnected; waiting for fresh candles.';return
   if self.last_dispatch is not None and 0<=now-self.last_dispatch<2:return
   batch=[]
   while self.queue and len(batch)<8:
    item=self.queue.popleft()
    if item['generation']!=self.generation or not(item['test'] or self.running):continue
    if not 0<=now-item['at']<=120:self._event('expired','Old queued notification skipped.');continue
    if batch and (item['channels']!=batch[0]['channels'] or item['test']!=batch[0]['test']):self.queue.appendleft(item);break
    batch.append(item)
   if not batch:return
   self.last_dispatch=now;title='TradeTrace · Desktop test' if batch[0]['test'] else 'TradeTrace · No Wick' if len(batch)==1 else f'TradeTrace · {len(batch)} No Wick alerts';message='\n'.join(item['message'] for item in batch)
   if batch[0]['channels'].get('telegram'):
    if self.telegram.status()['configured'] and len(self.phone_queue)<100:self.phone_queue.append(dict(message=title+'\n'+message,charts=[dict(message='TradeTrace · No Wick\n'+item['message'],chart=item.get('chart'),signal=item.get('signal')) for item in batch],generation=self.generation,at=min(item['at'] for item in batch),test=batch[0]['test'],context=copy.deepcopy(self.run_context or self.last_context),revision=self.telegram.revision))
    else:self._event('telegram_failed','Telegram is not configured or its queue is full. No automatic retry.')
   if not (batch[0]['channels']['desktop'] or batch[0]['channels']['sound']):return
   if len(message)>255:message=message[:215]+'… Full signal details in TradeTrace.'
   try:self.notifier.notify(title,message,desktop=batch[0]['channels']['desktop'],sound=batch[0]['channels']['sound']);self._event('notification_requested',f'Windows notification requested for {len(batch)} alert(s). Windows notification settings control banner/sound display.')
   except Exception as error:self._event('notification_failed',str(error)+' No automatic retry.')
 def telegram_find(self,body):
  with self.api_lock,self.lock:self._identity(body,True)
  chats=self.telegram.find_chats(body.get('token',''))
  with self.api_lock,self.lock:
   self._identity(body,True);result=self.status();result['chats']=chats;return result
 def telegram_save(self,body):
  with self.api_lock,self.lock:
   self._identity(body,True);self.telegram.save(body);self.phone_queue.clear();return self.status()
 def telegram_forget(self,body):
  with self.api_lock,self.lock:
   self._identity(body,True);self.telegram.forget();self.phone_queue.clear();return self.status()
 def telegram_account_save(self,body):
  with self.api_lock,self.lock:
   ctx=self._identity(body)
   if not self.telegram_trades:raise ValueError('Connect MT5 before registering accounts.')
   _,account=self.feed.terminal.connection()
   self.telegram_accounts.save(ctx,account.trade_mode)
   return self.status()
 def telegram_account_remove(self,body):
  with self.api_lock,self.lock:
   ctx=self._identity(body)
   self.telegram_accounts.remove(body.get('account_id'),ctx)
   return self.status()
 def switch_telegram_account(self,profile):
  # The private picker calls this under the same locks as order submission.
  bridge=self.feed.terminal.bridge
  was_running=self.running
  self._baseline()
  if was_running:self.phase='paused'
  try:
   bridge.switch_saved_account(profile['account'],profile['server'],profile['mode'],profile['terminal_data_path'])
  except ValueError:
   if was_running:
    try:
     bridge.check()
     self._context_changed(self._context())
    except Exception:self.message='MT5 account switch could not be verified. Reconnect TradeTrace to resume monitoring.'
   raise
  ctx=self._context()
  if was_running:self._context_changed(ctx)
  self._event('telegram_account_switched','MT5 switched from the Telegram account picker.')
  return ctx
 def telegram_test(self,body):
  with self.api_lock,self.lock:
   ctx=self._identity(body,True)
   if not self.telegram.status()['configured']:raise ValueError('Save your Telegram connection first.')
   if len(self.phone_queue)>=100:raise ValueError('Telegram queue is full. Wait before sending a test.')
   self.phone_queue.append(dict(message='TradeTrace · Telegram test. No Wick alerts can reach this phone with the browser closed.',generation=self.generation,at=self.clock(),test=True,context=copy.deepcopy(ctx),revision=self.telegram.revision));self._event('telegram_test_requested','Telegram test queued.');return self.status()
 def dispatch_telegram_once(self):
  # Only queue checks touch MT5 locks. HTTPS runs outside both locks.
  with self.api_lock,self.lock:
   now=self.clock()
   if self.last_phone is not None and 0<=now-self.last_phone<2:return
   if not self.phone_queue:return
   item=self.phone_queue.popleft()
   if item['generation']!=self.generation or not(item['test'] or self.running):return
   if not 0<=now-item['at']<=120:self._event('telegram_skipped','Old Telegram alert skipped.');return
   if not item['test'] and (self.last_tick is None or not 0<=now-self.last_tick<=30):self._baseline();self._event('gap','Old pre-sleep Telegram alerts skipped.');return
   try:ctx=self.feed.context(False)
   except Exception:self._event('telegram_skipped','MT5 unavailable; queued Telegram alert skipped.');return
   if not same_identity(ctx,item['context']) or not ctx.get('broker_connected',True):self._event('telegram_skipped','MT5 connection changed; queued Telegram alert skipped.');return
   if item['revision']!=self.telegram.revision:self._event('telegram_skipped','Telegram connection changed; queued alert skipped.');return
   self.last_phone=now
  if item.get('demo_test'):
   try:
    sent=self.telegram_trades.offer(item,item['signal'])
    if sent:
     with self.lock:self._event('telegram_demo_sent','Demo approval card delivered.',symbol=item['signal']['symbol'])
   except Exception:
    with self.lock:self._event('telegram_failed','Demo approval card could not be delivered.')
   return
  rendered=[]
  for signal in item.get('charts') or [dict(message=item['message'],chart=None)]:
   photo=None
   if signal.get('chart'):
    try:photo=render_chart(signal['chart'])
    except Exception:
     with self.lock:self._event('chart_unavailable','Chart image unavailable; Telegram will receive text only.')
   rendered.append((signal['message'],photo))
  # Rendering and HTTPS never hold the MT5 lock. Recheck after rendering so
  # Stop, account switches and sleep cannot release an obsolete picture.
  with self.api_lock,self.lock:
   now=self.clock()
   if item['generation']!=self.generation or not(item['test'] or self.running) or not 0<=now-item['at']<=120:return
   if not item['test'] and (self.last_tick is None or not 0<=now-self.last_tick<=30):return
   try:ctx=self.feed.context(False)
   except Exception:return
   if not same_identity(ctx,item['context']) or not ctx.get('broker_connected',True) or item['revision']!=self.telegram.revision:return
   photos=[signal for signal in rendered if signal[1] is not None];texts=[signal[0] for signal in rendered if signal[1] is None]
   if photos and texts:
    # A text fallback is a separate request. Return it through the guarded
    # queue so Stop/account changes during the photo upload cancel it too.
    fallback=dict(item);fallback['message']='\n\n'.join(texts);fallback.pop('charts',None)
    self.phone_queue.appendleft(fallback);rendered=photos
  try:
   if len(rendered)>1:self.telegram.send_batch(rendered,revision=item['revision'])
   else:self.telegram.send(rendered[0][0],revision=item['revision'],photo=rendered[0][1])
   with self.lock:self._event('telegram_sent','Telegram accepted the message. Phone notification settings control sound and display.')
   if not item['test'] and self.telegram_trades:
    for row in item.get('charts',[]):
     if row.get('signal'):self.telegram_trades.offer(item,dict(row['signal'],chart=row.get('chart')))
  except Exception as error:
   # The transport only raises sanitized errors. Never log arbitrary exception URLs.
   message=str(error) if isinstance(error,ValueError) and str(error).startswith('Telegram') else 'Telegram delivery failed. No automatic retry.'
   with self.lock:self._event('telegram_failed',message)
 def active_count(self):
  with self.lock:return int(self.running)
 def telegram_demo_test(self,body):
  with self.api_lock,self.lock:
   ctx=self._identity(body)
   if not self.telegram_trades or not self.telegram_trades.is_demo():
    raise ValueError('Connect a demo account to send a demo approval card.')
   if not self.telegram_trades.enabled() or not self.telegram.status()['configured']:
    raise ValueError('Enable Telegram order approvals and start No Wick monitoring first.')
   if len(self.phone_queue)>=100:raise ValueError('Telegram queue is full.')
   symbol=body.get('symbol')
   pair=next((item for item in self.pairs if not symbol or item['symbol']==symbol),None)
   if not pair or pair['symbol'] not in ctx.get('tradable_symbols',ctx.get('symbols',[])):
    raise ValueError('Choose a tradable demo symbol in the active No Wick monitor.')
   item=dict(demo_test=True,test=True,generation=self.generation,at=self.clock(),context=copy.deepcopy(ctx),
             revision=self.telegram.revision)
   if not self.telegram_trades.valid(item):raise ValueError('Wait for the demo monitor to establish a fresh baseline.')
   item['signal']=self.feed.demo_review_signal(pair)
   self.phone_queue.append(item)
   self._event('telegram_demo_requested','Demo approval card queued.',symbol=pair['symbol'])
   return self.status()
 def launch(self):
  if self.threads:return
  def scan():
   while not self.shutdown.wait(.1):
    try:self.tick()
    except Exception as error:
     with self.lock:self._event('scan_error',str(error))
  def notify():
   try:
    while not self.shutdown.wait(.1):
     try:self.notifier.pump();self.dispatch_once()
     except Exception as error:
      with self.lock:self._event('desktop_error',str(error))
      self.notifier.close()
   finally:self.notifier.close()
  def phone():
   while not self.shutdown.wait(.1):
    try:self.dispatch_telegram_once()
    except Exception:
     with self.lock:self._event('telegram_failed','Telegram delivery failed. No automatic retry.')
  def approvals():
   delay=2
   while not self.shutdown.wait(delay):
    try:self.telegram_trades.poll();delay=2
    except Exception:delay=10
  workers=[(scan,'no-wick-monitor'),(notify,'desktop-notifications'),(phone,'telegram-notifications')]
  if self.telegram_trades:workers.append((approvals,'telegram-order-approvals'))
  for target,name in workers:
   thread=threading.Thread(target=target,name=name,daemon=True);self.threads.append(thread);thread.start()
 def close(self):
  self.shutdown.set()
  with self.lock:self.running=False;self.queue.clear();self.phone_queue.clear()
  for thread in self.threads:thread.join(timeout=5)
