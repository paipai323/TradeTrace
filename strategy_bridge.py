"""Strategy control plane only. All signals and order attempts belong to MT5."""
import copy
import hashlib
import json
from pathlib import Path
import re
import secrets
from ea_bridge import atomic,read_json,locked,ACTIVE
from condition_engine import finite,FRAMES

SID=re.compile(r'str-[0-9a-f]{32}\Z')
SECONDS=dict(zip(FRAMES,(60,300,900,1800,3600,14400,86400)))

def validate_strategy(body):
    if not isinstance(body,dict):raise ValueError('Invalid strategy request.')
    if any(key in body for key in ('rows','settings')):raise ValueError('Strategy mode uses strategy inputs, not a condition setup.')
    for key in ('symbol','request_id','expected_account','expected_server'):
        if not isinstance(body.get(key),str) or not 1<=len(body[key])<=128:raise ValueError('Missing or invalid '+key+'.')
    config=body.get('config')
    if not isinstance(config,dict):raise ValueError('Choose strategy settings.')
    enums=dict(signal=('BOS','MS','BOTH'),direction=('BOTH','BUY','SELL','TREND'),entry=('MARKET','RETEST'),action=('ALERT','AUTO'),timeframe=FRAMES,trend_timeframe=FRAMES)
    for key,choices in enums.items():
        if config.get(key) not in choices:raise ValueError('Invalid strategy '+key+'.')
    if config['direction']=='TREND' and SECONDS[config['trend_timeframe']]<=SECONDS[config['timeframe']]:raise ValueError('Trend timeframe must be higher than signal timeframe.')
    for key,lo,hi,integer in [('risk',.01,2,False),('rr',.1,100,False),('sensitivity',1,10,True),('buffer',0,1000000,True),('expiry',1,1440,True),('cooldown',1,100,True),('max_trades',1,20,True)]:
        value=config.get(key)
        if not finite(value) or not lo<=value<=hi or integer and int(value)!=value:raise ValueError('Invalid strategy '+key+'.')
    return copy.deepcopy(config)

class Strategies:
    def __init__(self,bridge,path):
        self.bridge=bridge;self.lock=bridge.lock;self.path=Path(path);self.records={};self.error=''
        if self.path.exists():
            try:
                for record in read_json(self.path,4*1024*1024)['records']:
                    if not SID.fullmatch(record['id']):raise ValueError('Invalid strategy ID')
                    validate_strategy(record['body']);self.records[record['id']]=record
            except Exception as error:self.error='Strategy index unreadable; starts blocked: '+str(error)
    def save(self):atomic(self.path,dict(records=[{k:v for k,v in row.items() if not k.startswith('_')} for row in self.records.values()]))
    def discover(self,context):
        changed=False
        for path in list(Path(context['root']).glob('str-*.cmd.json'))[:100]:
            rid=path.name[:-9]
            if not SID.fullmatch(rid) or rid in self.records:continue
            try:
                command=read_json(path);body=command['body'];validate_strategy(body)
                if command.get('id')!=rid or command.get('version')!=1 or (body['expected_account'],body['expected_server'])!=(context['account'],context['server']):continue
                self.records[rid]=dict(id=rid,root=context['root'],account=context['account'],server=context['server'],body=body,instance=command['instance'],created=command['expires']-20,expires=command['expires'],fingerprint=self.fingerprint(body));changed=True
            except Exception:continue
        if changed:self.save()
    def fingerprint(self,body):return hashlib.sha256(json.dumps(body,sort_keys=True,allow_nan=False).encode()).hexdigest()
    @locked
    def status(self):
        connection=self.bridge.status()
        try:
            if connection['connected']:self.discover(self.bridge.context)
        except Exception as error:self.error=str(error)
        items=[]
        for row in self.records.values():
            state=self.bridge._state(row);row['_last_state']=state
            if row.get('stop_requested') and state['phase'] in ACTIVE:state=dict(state,message='Stop requested; waiting for native acknowledgement. Existing orders remain in MT5.')
            items.append(dict(id=row['id'],symbol=row['body']['symbol'],account=row['account'],server=row['server'],config=row['body']['config'],state=state))
        return dict(connection=connection,items=items,error=self.error)
    @locked
    def active_count(self):return sum(self.bridge._state(row)['phase'] in ACTIVE for row in self.records.values())
    @locked
    def start(self,body):
        if self.error or self.bridge.error:raise ValueError(self.error or self.bridge.error)
        config=validate_strategy(body);context=self.bridge._locate();beat=self.bridge.heartbeat(context)
        if beat.get('strategy_version')!=1:raise ValueError('Update and reattach the TradeTrace EA package for BOS/MS strategy support.')
        if (body['expected_account'],body['expected_server'])!=(context['account'],context['server']):raise ValueError('Account changed before strategy Start.')
        self.discover(context)
        fingerprint=self.fingerprint(body)
        for old in self.records.values():
            if old['body']['request_id']==body['request_id']:
                if old['fingerprint']!=fingerprint:raise ValueError('Strategy request ID already used with different settings.')
                return self.status()
        if config['action']=='AUTO' and (beat.get('orders_enabled') is not True or not context['demo'] and beat.get('live_enabled') is not True):raise ValueError('Enable native order permissions in MT5 before automatic strategy execution.')
        for old in self.records.values():
            state=self.bridge._state(old)
            if (old['account'],old['server'],old['body']['symbol'])==(context['account'],context['server'],body['symbol']) and (state['phase'] in ACTIVE or state.get('uncertain')):raise ValueError('This symbol already has an active or unconfirmed strategy. Stop and wait for acknowledgement, or check MT5.')
        if len(self.records)>=100:raise ValueError('Strategy history capacity reached (100). No new strategy started.')
        rid='str-'+secrets.token_hex(16);row=dict(id=rid,root=context['root'],account=context['account'],server=context['server'],body=copy.deepcopy(body),instance=beat['instance'],created=self.bridge.clock(),expires=int(self.bridge.clock())+20,fingerprint=fingerprint)
        self.records[rid]=row
        try:self.save()
        except Exception:self.records.pop(rid);raise ValueError('Cannot save strategy ownership. No command published.')
        atomic(Path(context['root'])/(rid+'.cmd.json'),dict(version=1,id=rid,instance=beat['instance'],expires=row['expires'],body=row['body']))
        return self.status()
    @locked
    def stop(self,body):
        rid=body.get('id');row=self.records.get(rid)
        if not row:raise ValueError('Unknown strategy.')
        if self.bridge._state(row)['phase'] in ACTIVE:
            atomic(Path(row['root'])/(rid+'.stop.json'),dict(version=1,id=rid,account=row['account'],server=row['server']))
            row['stop_requested']=True;self.save()
        return self.status()
