"""Local FILE_COMMON bridge. Native runs are mirrors and are NEVER Python runners."""
import copy
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import threading
import time
from condition_engine import validate,finite
from entry_quality import validate_quality

PROTOCOL=1
ENGINE='tt-ea-1'
ID=re.compile(r'ea-[0-9a-f]{32}\Z')
ACTIVE={'running','paused','finishing','queued'}

def server_hash(value):
    code=2166136261
    for byte in value.encode('utf-8'):code=((code^byte)*16777619)&0xffffffff
    return f'{code:08X}'

def read_json(path,limit=262144):
    if path.stat().st_size>limit:raise ValueError('EA file exceeds protocol limit.')
    value=json.loads(path.read_text(encoding='utf-8-sig'))
    if not isinstance(value,dict):raise ValueError('Invalid EA file.')
    return value

def atomic(path,value):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True);temp=path.with_name(path.name+'.tmp-'+secrets.token_hex(8))
    try:
        with temp.open('w',encoding='utf-8',newline='\n') as stream:json.dump(value,stream,allow_nan=False,ensure_ascii=True,separators=(',',':'));stream.flush();os.fsync(stream.fileno())
        os.replace(temp,path)
    finally:
        if temp.exists():temp.unlink()

def validate_native(body):
    rows=validate(body.get('rows'))
    if not rows:raise ValueError('EA mode requires at least one condition.')
    settings=body.get('settings');ticket=settings.get('ticket') if isinstance(settings,dict) else None
    if not isinstance(ticket,dict) or ticket.get('side') not in ('BUY','SELL') or ticket.get('order-kind') not in ('MARKET','PENDING'):raise ValueError('Choose an EA order side and type.')
    if settings.get('action') not in ('ALERT','AUTO'):raise ValueError('EA v1 supports alerts or automatic entry. Use Python for review-before-entry.')
    if settings.get('sizing') in ('AUTO_25','AUTO_1','AUTO_05') or str(settings.get('sizing','')).startswith('PERCENT:'):raise ValueError('Use the TradeTrace server executor for custom, 2.5%, 1% or 0.5% ticket sizing. The current MT5 companion supports 2% ticket sizing only.')
    if settings.get('sizing') not in ('MANUAL','AUTO'):raise ValueError('Invalid EA sizing.')
    if body.get('group_policy','ALL')!='ALL' or body.get('group'):raise ValueError('EA v1 supports independent setups only; clear the linked group.')
    for key in ('timeout','gap'):
        try:value=float(settings.get(key))
        except (TypeError,ValueError):raise ValueError('Invalid EA timing settings.')
        if not math.isfinite(value) or not 0<=value<=1000000:raise ValueError('Invalid EA timing settings.')
    validate_quality(settings.get('entryQuality'),rows)
    plan=settings.get('autoPlan') or {'enabled':False}
    if not isinstance(plan,dict) or not isinstance(plan.get('enabled',False),bool) or not isinstance(plan.get('hold_breakout',False),bool):raise ValueError('Invalid automatic plan.')
    if plan.get('enabled'):
        if plan.get('entry') not in ('MARKET','RETEST'):raise ValueError('EA v1 supports market and retest-limit plans; use Python for retest + confirmation.')
        for key,low,high in [('risk',.01,2),('rr',.1,100),('buffer',0,1000000),('sensitivity',1,10),('expiry',1,1440)]:
            value=plan.get(key)
            if not finite(value) or not low<=value<=high or key in ('buffer','sensitivity','expiry') and int(value)!=value:raise ValueError('Invalid EA automatic-plan '+key+'.')
        if plan.get('timeframe') not in ('M1','M5','M15','M30','H1','H4','D1') or plan.get('stop_basis','SWING') not in ('SWING','SIGNAL'):raise ValueError('Invalid EA stop configuration.')
        direction='_UP' if ticket['side']=='BUY' else '_DOWN'
        if (plan.get('entry')=='RETEST' or plan.get('stop_basis')=='SIGNAL' or plan.get('hold_breakout')) and not any(row['rule'] in ('BOS'+direction,'MS'+direction) for row in rows):raise ValueError('EA plan requires a matching BOS/MS condition.')
    elif settings['action']=='AUTO':
        for key in ('sl','tp','volume'):
            try:value=float(ticket.get(key) or 0)
            except (ValueError,TypeError):raise ValueError('Set positive EA ticket protection and lots.')
            if not math.isfinite(value) or value<=0:raise ValueError('Set positive EA ticket protection and lots.')
    guard=settings.get('invalidation') or {'enabled':False}
    if not isinstance(guard,dict) or not isinstance(guard.get('enabled',False),bool):raise ValueError('Invalid EA cancellation settings.')
    if guard.get('enabled'):
        if guard.get('source')=='LEVEL':
            if not finite(guard.get('level')) or guard['level']<=0 or guard.get('direction') not in ('ABOVE','BELOW'):raise ValueError('Set a valid EA cancellation level.')
        elif guard.get('source')=='SWING':
            if guard.get('timeframe') not in ('M1','M5','M15','M30','H1','H4','D1') or not finite(guard.get('sensitivity')) or not 1<=guard['sensitivity']<=10 or int(guard['sensitivity'])!=guard['sensitivity'] or not finite(guard.get('buffer')) or not 0<=guard['buffer']<=1000000 or int(guard['buffer'])!=guard['buffer']:raise ValueError('Invalid EA cancellation swing.')
        else:raise ValueError('Choose EA level/swing cancellation.')
    return rows

def locked(method):
    def call(self,*args,**kwargs):
        with self.lock:return method(self,*args,**kwargs)
    return call

class EABridge:
    def __init__(self,terminal,path,clock=time.time,locate=None):
        self.lock=threading.RLock();self.terminal=terminal;self.path=Path(path);self.clock=clock;self.locator=locate;self.records={};self.error='';self.status_error='';self.context=None;self.discovered_at={}
        if self.path.exists():
            try:
                for record in read_json(self.path,4*1024*1024)['records']:
                    if ID.fullmatch(record['id']):self.records[record['id']]=record
            except Exception as error:self.error='EA index unreadable; native starts blocked: '+str(error)
    def _save(self):atomic(self.path,dict(version=1,records=[{key:value for key,value in record.items() if not key.startswith('_')} for record in self.records.values()]))
    def _locate(self):
        if self.locator:return self.locator()
        mt,account=self.terminal.connection();info=mt.terminal_info()
        common=Path(info.commondata_path)
        if not common.is_absolute():raise ValueError('MT5 common-data path is unavailable.')
        return dict(root=str(common/'Files'/'TradeTraceEA'/(str(account.login)+'_'+server_hash(account.server))),account=str(account.login),server=account.server,currency=account.currency,demo=account.trade_mode==mt.ACCOUNT_TRADE_MODE_DEMO)
    def heartbeat(self,context):
        value=read_json(Path(context['root'])/'heartbeat.json')
        if value.get('version')!=PROTOCOL or value.get('engine')!=ENGINE:raise ValueError('EA protocol mismatch. Install the matching TradeTrace EA package.')
        if (value.get('account'),value.get('server'))!=(context['account'],context['server']):raise ValueError('EA account/server mismatch.')
        if not finite(value.get('utc')) or not -5<=self.clock()-value['utc']<=10:raise ValueError('EA heartbeat is stale. It may still be monitoring; check MT5.')
        if not isinstance(value.get('instance'),str) or not 4<=len(value['instance'])<=128:raise ValueError('Invalid EA instance.')
        return value
    def _discover(self,context):
        key=context['root']
        if key in self.discovered_at and self.clock()-self.discovered_at[key]<5:return
        self.discovered_at[key]=self.clock()
        changed=False;root=Path(context['root'])
        if not root.exists():return
        for path in list(root.glob('ea-*.cmd.json'))[:1000]:
            rid=path.name[:-9]
            if not ID.fullmatch(rid) or rid in self.records:continue
            try:
                command=read_json(path);body=command['body']
                if command.get('version')!=PROTOCOL or command.get('id')!=rid or (str(body.get('expected_account')),body.get('expected_server'))!=(context['account'],context['server']):continue
                validate_native(body)
                self.records[rid]=dict(id=rid,root=str(root),body=body,fingerprint=hashlib.sha256(json.dumps(body,sort_keys=True,allow_nan=False).encode()).hexdigest(),account=context['account'],server=context['server'],currency=context['currency'],demo=context['demo'],instance=command['instance'],created=float(command['expires'])-20,expires=command['expires'],journal_recorded=False)
                changed=True
            except Exception:continue
        if changed:self._save()

    @locked
    def status(self):
        try:
            context=self._locate();self.context=context;beat=self.heartbeat(context)
            self._discover(context)
            return dict(connected=True,orders_enabled=beat.get('orders_enabled') is True,live_enabled=beat.get('live_enabled') is True,demo=context['demo'],account=context['account'],server=context['server'],strategy_version=beat.get('strategy_version'),terminal_data_path=beat.get('terminal_data_path'),external_version=beat.get('external_version'),external_enabled=beat.get('external_enabled') is True,instance=beat['instance'],message=beat.get('message','EA connected'),folder=context['root'],version=ENGINE,error=self.error or self.status_error)
        except Exception as error:return dict(connected=False,orders_enabled=False,live_enabled=False,message='EA unavailable: '+str(error),error=self.error or self.status_error)
    @locked
    def start(self,body):
        if self.error:raise ValueError(self.error)
        rows=validate_native(body)
        context=self._locate()
        self._discover(context)
        request_id=body.get('request_id')
        if not isinstance(request_id,str) or not 1<=len(request_id)<=128:raise ValueError('EA Start needs a unique request ID.')
        fingerprint=hashlib.sha256(json.dumps(body,sort_keys=True,allow_nan=False).encode()).hexdigest()
        previous=next((record for record in self.records.values() if record['body'].get('request_id')==request_id),None)
        if previous:
            if previous['fingerprint']!=fingerprint:raise ValueError('EA request ID already used with different settings.')
            return previous['id']
        context=self._locate();beat=self.heartbeat(context)
        if (str(body.get('expected_account')),body.get('expected_server'))!=(context['account'],context['server']):raise ValueError('Account changed before EA Start.')
        if body['settings']['action']=='AUTO' and (beat.get('orders_enabled') is not True or not context['demo'] and beat.get('live_enabled') is not True):raise ValueError('Enable the EA order permissions in MT5 before arming automatic entry.')
        if len(self.records)>=100:raise ValueError('EA bridge retains up to 100 setup records. Stop and archive native history before adding more.')
        rid='ea-'+secrets.token_hex(16);record=dict(id=rid,root=context['root'],body=copy.deepcopy(body),fingerprint=fingerprint,account=context['account'],server=context['server'],currency=context['currency'],demo=context['demo'],instance=beat['instance'],created=self.clock(),expires=int(self.clock())+20,journal_recorded=False)
        record['body']['rows']=rows;record['body']['settings']['executor']='EA'
        command=dict(version=PROTOCOL,id=rid,instance=beat['instance'],expires=record['expires'],body=record['body'])
        self.records[rid]=record
        try:self._save()
        except Exception:self.records.pop(rid,None);raise ValueError('Cannot save EA command ownership. No command published.')
        try:atomic(Path(record['root'])/(rid+'.cmd.json'),command)
        except Exception as error:record['publish_error']=str(error);self._save();raise ValueError('EA command publication failed. Check monitoring status before starting again.')
        return rid
    @locked
    def stop(self,rid):
        record=self.records.get(rid)
        if not record:raise ValueError('Unknown EA setup.')
        state=self._state(record)
        if state['phase'] not in ACTIVE:return
        atomic(Path(record['root'])/(rid+'.stop.json'),dict(version=PROTOCOL,id=rid,account=record['account'],server=record['server']))
        record['stop_requested']=True;self._save()
    def _state(self,record):
        path=Path(record['root'])/(record['id']+'.state.json')
        state=None
        try:
            candidate=read_json(path)
            if candidate.get('id')!=record['id']:raise ValueError('EA state identity mismatch.')
            if candidate.get('phase') not in ('running','paused','finishing','finished','saved','stopped','invalidated','skipped'):raise ValueError('Unknown EA phase.')
            state=candidate
            context=dict(root=record['root'],account=record['account'],server=record['server']);beat=self.heartbeat(context)
            if state.get('instance')!=beat['instance'] and state['phase'] in ACTIVE:
                state=dict(state,phase='saved',message='EA was reloaded. Waiting setup is disarmed; review and explicitly Start a fresh setup.')
            return state
        except FileNotFoundError as error:
            if state is not None:return dict(state,message='EA status unverified; it may still be monitoring. '+str(error),ea_unverified=True)
            return dict(phase='stopped' if self.clock()>=record['expires'] else 'queued',message='EA command was not acknowledged before expiry; no delayed arm is allowed.' if self.clock()>record['expires'] else 'Command queued; waiting for EA acknowledgement.',index=0,started=int(record['created']*1000))
        except Exception as error:
            # Never infer that a native setup stopped simply because its bridge is stale.
            cached=state or record.get('_last_state') or dict(phase='running',index=0,started=int(record['created']*1000))
            return dict(cached,message='EA status unverified; it may still be monitoring. '+str(error),ea_unverified=True)
    @locked
    def rows(self):
        rows=[]
        try:self._discover(self._locate())
        except Exception:pass # Existing mirrors remain authoritative when disconnected.
        for record in self.records.values():
            state=self._state(record);record['_last_state']=state
            body=record['body'];settings=copy.deepcopy(body['settings']);settings['executor']='EA';phase=state['phase'];phase='running' if phase=='queued' else phase
            row=dict(id=record['id'],generation=1,request_id=body['request_id'],scope=json.dumps([record['server'],record['account']],separators=(',',':')),account=record['account'],server=record['server'],symbol=body['symbol'],demo=record['demo'],executor='EA',settings=settings,rows=copy.deepcopy(body['rows']),action=settings['action'],phase=phase,name=body.get('name') or body['symbol']+' '+settings['ticket']['side']+' · EA',group='',group_policy='ALL',attempted=bool(state.get('attempted')),sent=bool(state.get('sent')),started=state.get('started',int(record['created']*1000)),last_poll=state.get('updated'),last_observed_at=state.get('updated'),last_quote_time=state.get('last_quote_time'),message=state.get('message','EA setup'),review=None,result=state.get('result'),invalidation=state.get('guard') or {'enabled':False},observations=[{key:value for key,value in observation.items() if not(key=='structure' and value is None)} for observation in state.get('observations',[]) if isinstance(observation,dict)],events=state.get('events') or [],event_no=max([event.get('id',-1) for event in state.get('events',[])]+[-1])+1,interruption=None,ea_unverified=bool(state.get('ea_unverified')),saved=dict(previous_phase='running',uncertain=bool(state.get('sent') and not state.get('result'))) if phase=='saved' else None)
            if record.get('stop_requested') and phase in ACTIVE:row['message']='Stop requested; waiting for EA acknowledgement. It may still execute until MT5 processes Stop.'
            row['_ea_index']=max(0,min(len(body['rows']),int(state.get('index',0))));row['_ea_structure']=state.get('structure')
            result=row['result']
            if isinstance(result,dict) and result.get('retcode') in (10008,10009,10010) and str(result.get('order','')).isdigit() and int(result['order'])>0 and not record.get('journal_recorded'):
                try:
                    setup=dict(monitor_id=row['id'],name=row['name'],started=row['started'],completed=state.get('updated',self.clock())*1000,action=row['action'],settings=settings,rows=row['rows'],observations=row['observations'],invalidation=row['invalidation'],monitor='MT5 EA')
                    if state.get('automatic_plan'):setup['automatic_plan']=state['automatic_plan']
                    payload=dict(setup=setup,request=dict(symbol=row['symbol'],sl=result.get('requested_sl'),tp=result.get('requested_tp')),result=result,demo=row['demo'])
                    self.terminal.bridge.journal.record_condition_entry(row['id'],row['account'],row['server'],record['currency'],payload)
                    record['journal_recorded']=True;self._save()
                except Exception as error:row['message']+=' Journal sync pending: '+str(error)
            rows.append(row)
        return rows
