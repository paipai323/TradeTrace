"""Repeated BOS/MS strategy hosted by the serialized TradeTrace monitor worker."""
import copy
import hashlib
import json
from pathlib import Path
import secrets
import threading
from condition_engine import Structure,finite
from condition_monitor import closed
from ea_bridge import atomic,read_json
from entry_quality import EntryQualitySkipped
from terminal import ConditionInvalidated
from strategy_bridge import validate_strategy,SECONDS

ACTIVE={'running','paused','finishing'}
ACCEPTED={10008,10009,10010}
UNKNOWN={10012,10031}


class ServerStrategies:
    def __init__(self,terminal,monitor,path,native=None):
        self.terminal=terminal;self.monitor=monitor;self.lock=monitor.lock;self.clock=monitor.clock;self.path=Path(path) if path is not None else None;self.native=native;self.records={};self.error='';self.closing=False
        if self.path and self.path.exists():
            try:
                for row in read_json(self.path,4*1024*1024)['records']:
                    if not isinstance(row,dict) or not isinstance(row.get('id'),str) or not row['id'].startswith('srv-') or len(row['id'])!=36:raise ValueError('Invalid server strategy ID.')
                    validate_strategy(row['body'])
                    if row.get('fingerprint')!=hashlib.sha256(json.dumps(row['body'],sort_keys=True,allow_nan=False).encode()).hexdigest():raise ValueError('Saved strategy settings do not match their fingerprint.')
                    state=row.get('state')
                    if not isinstance(state,dict) or state.get('phase') not in ACTIVE|{'saved','stopped','finished'} or type(state.get('attempts')) is not int or not 0<=state['attempts']<=20:raise ValueError('Invalid server strategy state.')
                    row['_cancel']=threading.Event()
                    if row['state']['phase'] in ACTIVE:
                        row['state'].update(phase='saved',uncertain=bool(row['state'].get('uncertain') or row['state'].get('in_flight')),message='Server restarted. Strategy is saved and disarmed; review and explicitly Start a new run. No missed signals are replayed.')
                    self.records[row['id']]=row
            except Exception as error:self.error='Server strategy history unreadable; starts blocked: '+str(error)

    def _save(self):
        if self.path is None:return
        if self.error:raise ValueError(self.error)
        try:atomic(self.path,dict(version=1,records=[{key:copy.deepcopy(value) for key,value in row.items() if not key.startswith('_')} for row in self.records.values()]))
        except Exception as error:self.error='Cannot persist server strategies; execution blocked: '+str(error);raise ValueError(self.error) from error

    def _note(self,row,message):
        state=row['state'];state.update(message=message,updated=self.clock());state.setdefault('events',[]).append(dict(at=int(self.clock()*1000),message=message));state['events']=state['events'][-50:]

    def _finish(self,row,message,phase='stopped'):
        row['_cancel'].set();row['state']['phase']=phase;self._note(row,message)

    def connection(self):
        try:
            mt,account=self.terminal.connection();identity=(str(account.login),account.server)
            demo=account.trade_mode==mt.ACCOUNT_TRADE_MODE_DEMO if mt is not None else bool(getattr(account,'demo',True))
            enabled=False;message='MT5 connected. Server and MT5 must remain running; no EA attachment is required.'
            try:
                _,trading=self.terminal.connection(trading=True);enabled=(str(trading.login),trading.server)==identity
            except Exception as error:message+=' Automatic trading unavailable: '+str(error)
            return dict(executor='PYTHON',connected=True,account=identity[0],server=identity[1],demo=demo,orders_enabled=enabled,live_enabled=enabled,message=message)
        except Exception as error:return dict(executor='PYTHON',connected=False,orders_enabled=False,live_enabled=False,message='MT5 connection unavailable: '+str(error))

    def _native_items(self):
        if not self.native:return []
        # Discover existing commands even if their EA heartbeat is missing. A missing
        # bridge must never silently hand ownership of an active strategy to Python.
        self.native.discover(self.native.bridge._locate())
        return [dict(item,executor='EA') for item in self.native.status()['items']]

    def status(self):
        items=[dict(id=row['id'],executor='PYTHON',symbol=row['body']['symbol'],account=row['body']['expected_account'],server=row['body']['expected_server'],config=copy.deepcopy(row['body']['config']),state=copy.deepcopy(row['state'])) for row in self.records.values()]
        try:items+=self._native_items()
        except Exception as error:return dict(connection=self.connection(),items=items,error=self.error or 'Existing EA strategy status is unavailable: '+str(error))
        return dict(connection=self.connection(),items=items,error=self.error or (self.native.error if self.native else ''))

    def active_count(self):return sum(row['state']['phase'] in ACTIVE for row in self.records.values())+(self.native.active_count() if self.native else 0)

    def _market(self,body,frame,demo=None):
        data=self.terminal.market(dict(symbol=body['symbol'],timeframe=frame))
        if (data.get('account'),data.get('server'))!=(body['expected_account'],body['expected_server']):raise ValueError('MT5 account/server changed.')
        if demo is not None and bool(data.get('demo'))!=demo:raise ValueError('MT5 account type changed.')
        if body['config']['action']=='AUTO' and data.get('trading_allowed') is not True:raise ValueError('Enable Algo Trading and external Python trading in MT5.')
        if not all(finite(data.get(key)) and data[key]>0 for key in ('bid','ask')) or data['ask']<data['bid']:raise ValueError('Invalid broker quote.')
        if not finite(data.get('quote_time')) or data['quote_time']>self.clock()+5:raise ValueError('Invalid broker quote timestamp.')
        if not isinstance(data.get('positions'),list) or not isinstance(data.get('orders'),list):raise ValueError('Broker exposure is unavailable.')
        return data

    def _bars(self,data,strength):
        bars=closed(data)
        if len(bars)<2*strength+1:raise ValueError('Not enough completed candles for strategy warm-up.')
        previous=-1
        for bar in bars:
            if not all(finite(bar.get(key)) and bar[key]>0 for key in ('time','open','high','low','close')) or bar['time']<=previous or bar['low']>min(bar['open'],bar['close']) or bar['high']<max(bar['open'],bar['close']):raise ValueError('Invalid or unordered strategy candle history.')
            previous=bar['time']
        return bars

    def _exposure(self,data,symbol):return any(item.get('symbol')==symbol for kind in ('positions','orders') for item in data[kind])

    def start(self,body):
        if self.closing or self.monitor.shutdown.is_set():raise ValueError('Server is shutting down. No strategy started.')
        if self.error or self.native and self.native.error:raise ValueError(self.error or self.native.error)
        config=validate_strategy(body);fingerprint=hashlib.sha256(json.dumps(body,sort_keys=True,allow_nan=False).encode()).hexdigest()
        for row in self.records.values():
            if row['body']['request_id']==body['request_id']:
                if row['fingerprint']!=fingerprint:raise ValueError('Strategy request ID already used with different settings.')
                return dict(self.status(),started_id=row['id'])
        ownership=self.status()
        if ownership.get('error'):raise ValueError(ownership['error'])
        for item in ownership['items']:
            if (item['account'],item['server'],item['symbol'])==(body['expected_account'],body['expected_server'],body['symbol']) and (item['state']['phase'] in ACTIVE|{'queued'} or item['state'].get('uncertain')):raise ValueError('This symbol has an active or unconfirmed strategy. Stop its current owner and check MT5 before starting another run.')
        if self.native and self.native.error:raise ValueError(self.native.error)
        if len(self.records)>=100:raise ValueError('Server strategy history capacity reached (100).')
        if self.active_count()>=20:raise ValueError('Up to 20 strategies can run at once.')
        _,account=self.terminal.connection(trading=config['action']=='AUTO')
        if (str(account.login),account.server)!=(body['expected_account'],body['expected_server']):raise ValueError('Account changed before strategy Start.')
        data=self._market(body,config['timeframe'])
        if data['quote_time']<self.clock()-30:raise ValueError('Fresh broker quote required to Start strategy.')
        bars=self._bars(data,config['sensitivity']);tracker=Structure(config['sensitivity'])
        for bar in bars:tracker.push(bar)
        if config['direction']=='TREND':
            higher=self._market(body,config['trend_timeframe'],bool(data.get('demo')))
            if higher['quote_time']<self.clock()-30:raise ValueError('Fresh trend quote required.')
            self._bars(higher,config['sensitivity'])
        rid='srv-'+secrets.token_hex(16)
        row=dict(id=rid,body=copy.deepcopy(body),fingerprint=fingerprint,demo=bool(data.get('demo')),state=dict(phase='running',attempts=0,uncertain=False,in_flight=False,started=int(self.clock()*1000),updated=self.clock(),last_child='',last_result=None,bias=tracker.bias,last_candle=tracker.last_time,events=[]),_tracker=tracker,_last_bar=copy.deepcopy(bars[-1]),_last_poll=self.clock(),_last_attempt_bar=None,_cancel=threading.Event())
        self._note(row,'TradeTrace server strategy started. Waiting for a fresh completed BOS/MS signal; historical signals are ignored.')
        self.records[rid]=row
        try:self._save()
        except Exception:self.records.pop(rid,None);raise
        return dict(self.status(),started_id=rid)

    def signal_stop(self,body):
        row=self.records.get(body.get('id'))
        if row:row['_cancel'].set()

    def stop(self,body):
        row=self.records.get(body.get('id'))
        if not row:
            if self.native:return self._stop_native(body)
            raise ValueError('Unknown strategy.')
        if row['state']['phase'] in ACTIVE|{'saved'}:
            self._finish(row,'Stopped by user. Existing positions and pending orders remain in MT5.');self._save()
        return self.status()

    def _stop_native(self,body):self.native.stop(body);return self.status()

    def close(self):
        self.closing=True
        for row in self.records.values():
            if row['state']['phase'] in ACTIVE:self._finish(row,'Server stopped. Strategy saved and disarmed; explicitly Start a new run after restart. Existing broker orders remain in MT5.','saved')
        if not self.error:
            try:self._save()
            except Exception:pass

    def tick(self):
        if self.closing or self.monitor.shutdown.is_set():return
        for row in list(self.records.values()):
            if row['state']['phase'] not in ACTIVE:continue
            if self.error:self._finish(row,self.error);continue
            try:self._tick(row)
            except Exception as error:
                self._finish(row,'Strategy stopped: '+str(error)+' No automatic retry; review and explicitly Start again.')
                if not self.error:
                    try:self._save()
                    except Exception:pass

    def _tick(self,row):
        state=row['state'];config=row['body']['config'];now=self.clock()
        if row['_cancel'].is_set():self._finish(row,'Stopped by user. Existing broker orders remain in MT5.');self._save();return
        if now-row['_last_poll']>30:raise ValueError('Server polling gap over 30 seconds. Missed signals are not replayed.')
        row['_last_poll']=now
        data=self._market(row['body'],config['timeframe'],row['demo'])
        if data['quote_time']<now-30:
            if state['phase']!='paused':
                state['phase']='paused';row['_pause_deadline']=now+120;self._note(row,'Stale quote: evaluation and orders paused for up to 120 seconds.');self._save()
            elif now>=row['_pause_deadline']:raise ValueError('Quote recovery window expired.')
            return
        bars=self._bars(data,config['sensitivity']);last=row['_last_bar'];observed=next((bar for bar in bars if bar['time']==last['time']),None)
        if observed!=last:raise ValueError('Observed candle changed or continuity is unavailable.')
        if state['phase']=='paused':
            if bars[-1]['time']!=last['time']:raise ValueError('A required candle closed during the quote pause. No missed signal replay.')
            if now>=row['_pause_deadline']:raise ValueError('Quote recovery window expired.')
            state['phase']='running';self._note(row,'Fresh quotes restored. Signal evaluation resumes on the next poll.');self._save();return
        tracker=row['_tracker'];newer=[bar for bar in bars if bar['time']>tracker.last_time]
        if len(newer)>1:raise ValueError('Required strategy candles were missed. No historical entry replay.')
        if not newer:return
        if newer[0]['time']-last['time']>SECONDS[config['timeframe']]:raise ValueError('Required strategy candle history has a gap. No historical entry replay.')
        signals=tracker.push(newer[0]);row['_last_bar']=copy.deepcopy(newer[0]);state.update(bias=tracker.bias,last_candle=tracker.last_time)
        if not signals:
            self._note(row,'Waiting for a fresh BOS/MS signal candle close.');self._save();return
        for signal in signals:
            if config['signal']!='BOTH' and signal['type']!=config['signal']:continue
            if config['direction'] in ('BUY','SELL') and signal['direction']!=(1 if config['direction']=='BUY' else -1):continue
            if config['direction']=='TREND':
                higher=self._market(row['body'],config['trend_timeframe'],row['demo'])
                if higher['quote_time']<self.clock()-30:raise ValueError('Trend quote is stale at signal time.')
                trend=Structure(config['sensitivity'])
                for bar in self._bars(higher,config['sensitivity']):trend.push(bar)
                if trend.bias!=signal['direction']:self._note(row,'Signal skipped: higher-timeframe structure does not match, or is unclear.');continue
            if row['_last_attempt_bar'] is not None and signal['candle']['time']-row['_last_attempt_bar']<config['cooldown']*SECONDS[config['timeframe']]:self._note(row,'Signal skipped: candle cooldown.');continue
            if self._exposure(data,row['body']['symbol']):self._note(row,'Signal skipped: symbol already has a position or pending order, including manual orders.');continue
            self._attempt(row,signal,data);break
        self._save()

    def _before_send(self,row,signal,runner):
        try:
            if row['_cancel'].is_set() or self.monitor.shutdown.is_set() or self.closing:raise EntryQualitySkipped('Strategy Stop processed before submission. No order sent.')
            config=row['body']['config'];data=self._market(row['body'],config['timeframe'],row['demo'])
            if data['quote_time']<self.clock()-30:raise EntryQualitySkipped('Quote became stale before strategy submission.')
            if self._exposure(data,row['body']['symbol']):raise EntryQualitySkipped('Symbol exposure appeared during preparation. No additional strategy order sent.')
            if self._bars(data,config['sensitivity'])[-1]!=signal['candle']:raise EntryQualitySkipped('Signal candle changed during order preparation.')
            if config['direction']=='TREND':
                trend=Structure(config['sensitivity']);higher=self._market(row['body'],config['trend_timeframe'],row['demo'])
                if higher['quote_time']<self.clock()-30:raise EntryQualitySkipped('Trend quote became stale.')
                for bar in self._bars(higher,config['sensitivity']):trend.push(bar)
                if trend.bias!=signal['direction']:raise EntryQualitySkipped('Higher-timeframe structure no longer matches the strategy signal.')
        except Exception:
            runner.run['sent']=False;self.terminal.previews.pop(runner.run.get('_prepared_preview'),None);raise
        self.monitor._before_auto_send(runner)

    def _final_cancel(self,row):
        if row['_cancel'].is_set() or self.monitor.shutdown.is_set() or self.closing:raise EntryQualitySkipped('Strategy stopped before broker submission. No order sent.')

    def _attempt(self,row,signal,data):
        state=row['state'];config=row['body']['config']
        if row['_cancel'].is_set():self._finish(row,'Stopped before signal attempt. No order sent.');return
        if state['attempts']>=config['max_trades']:self._finish(row,'Configured signal-attempt limit reached.','finished');return
        state['attempts']+=1;row['_last_attempt_bar']=signal['candle']['time'];state['in_flight']=True
        self._note(row,'Preparing '+signal['type']+' signal attempt '+str(state['attempts'])+'/'+str(config['max_trades'])+'.');self._save()
        side='BUY' if signal['direction']==1 else 'SELL'
        body=dict(request_id=row['id']+'-'+str(state['attempts']),executor='PYTHON',multiple=True,replace_id=None,name=row['body']['symbol']+' '+side+' · server strategy '+signal['type'],symbol=row['body']['symbol'],expected_account=row['body']['expected_account'],expected_server=row['body']['expected_server'],rows=[dict(rule=signal['type']+('_UP' if signal['direction']==1 else '_DOWN'),mode='CANDLE',timeframe=config['timeframe'],sensitivity=config['sensitivity'])],settings=dict(executor='PYTHON',strategy=dict(id=row['id'],name='BOS/MS server strategy',execution='SERVER',config=copy.deepcopy(config)),action=config['action'],sizing='AUTO',timeout='0',gap='0',autoPlan=dict(enabled=True,entry=config['entry'],timeframe=config['timeframe'],sensitivity=config['sensitivity'],stop_basis='SWING',hold_breakout=True,risk=config['risk'],rr=config['rr'],buffer=config['buffer'],expiry=config['expiry']),ticket=dict(side=side,**{'order-kind':'MARKET'},volume=.01,sl=0,tp=0)))
        runner=None
        try:
            rid=self.monitor.start(body)['run']['id'];runner=self.monitor.runners[rid];run=runner.run;state['last_child']=rid;self._save()
            run['_cancel']=row['_cancel'];run['sequence'].index=1;run['sequence'].done=True
            run['observations']=[dict(type='passed',index=0,observed_at=int(self.clock()*1000),quote_time=data['quote_time'],bid=data['bid'],candle=copy.deepcopy(signal['candle']),structure=copy.deepcopy(signal))]
            runner.before_send=lambda child:self._before_send(row,signal,child)
            runner.final_before_send=lambda:self._final_cancel(row)
            runner._event('Strategy signal',signal['type']+' observed by server strategy '+row['id']+'.')
            runner._complete(data)
        except (EntryQualitySkipped,ConditionInvalidated) as error:
            if runner:runner.run['sent']=False;runner._finish(str(error),'skipped')
            self._note(row,'Signal attempt skipped: '+str(error))
        except Exception as error:
            if runner:runner._finish('Strategy attempt ended: '+str(error)+'. No automatic retry.','finished' if runner.run.get('sent') else 'skipped')
            self._note(row,'Signal attempt ended: '+str(error))
        finally:
            if runner:
                run=runner.run;result=run.get('result');state['last_result']=copy.deepcopy(result)
                unknown=bool(run.get('sent') and (not result or result.get('retcode') in UNKNOWN or result.get('retcode') in ACCEPTED and not str(result.get('order','')).isdigit() or result.get('retcode') in ACCEPTED and int(result.get('order',0))<=0))
                if unknown:
                    state['uncertain']=True;self._finish(row,'Order outcome unconfirmed. Strategy disarmed; check MT5. No automatic retry.')
                else:run.pop('_submission_intent',None)
                self.terminal.previews.pop(run.pop('_prepared_preview',None),None)
                try:self.monitor._persist(strict=True)
                except Exception as error:
                    state['uncertain']=bool(run.get('sent'));self._finish(row,'Execution history could not be persisted: '+str(error)+'. Check MT5 before a new strategy run.')
                if state['phase']=='running':self._note(row,run['message'])
            state['in_flight']=False
        if row['_cancel'].is_set() and state['phase']=='running':self._finish(row,'Stopped by user. Existing broker orders remain in MT5.')
        if state['phase']=='running' and state['attempts']>=config['max_trades']:self._finish(row,'Configured signal-attempt limit reached. Existing broker orders remain in MT5.','finished')
