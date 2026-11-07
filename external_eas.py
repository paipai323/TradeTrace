"""Imported EA artifacts and explicit, account-bound MT5 controller commands."""
import base64
import copy
from datetime import datetime,timezone,timedelta
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
from ea_bridge import atomic,read_json
from condition_engine import FRAMES
from core import closed_positions

LIB=re.compile(r'lib-[0-9a-f]{32}\Z')
RUN=re.compile(r'ext-[0-9a-f]{32}\Z')
NAME=re.compile(r'[^<>:"/\\|?*\x00-\x1f]{1,80}\.(?:ex5|mq5)\Z',re.I)
RESERVED={'CON','PRN','AUX','NUL','CONIN$','CONOUT$'}|{prefix+n for prefix in ('COM','LPT') for n in ('¹','²','³')}|{prefix+str(n) for prefix in ('COM','LPT') for n in range(1,10)}
BUSY={'queued','preparing','attached','stopping','unverified'}

def binary(path,data):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True);temp=path.with_name(path.name+'.tmp-'+secrets.token_hex(8))
    try:
        with temp.open('wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
        os.replace(temp,path)
    finally:
        if temp.exists():temp.unlink()

def decoded(data):
    try:return data.decode('utf-16') if data.startswith((b'\xff\xfe',b'\xfe\xff')) else data.decode('utf-16-le') if data[:100].count(b'\x00')>10 else data.decode('utf-8-sig')
    except UnicodeError:raise ValueError('Use an UTF-8 or UTF-16 MT5 source/template file.')

def same_terminal(a,b):return bool(a and b and os.path.normcase(os.path.normpath(str(a)))==os.path.normcase(os.path.normpath(str(b))))

class ExternalEAs:
    def __init__(self,terminal,bridge,path,locate=None):
        self.terminal=terminal;self.bridge=bridge;self.root=Path(path);self.path=self.root/'index.json';self.locator=locate;self.items={};self.runs={};self.error=''
        if self.path.exists():
            try:
                data=read_json(self.path,8*1024*1024)
                for item in data['items']:
                    if not LIB.fullmatch(item['id']) or not NAME.fullmatch(item['name']):raise ValueError('Invalid imported EA metadata.')
                    self.items[item['id']]=item
                for run in data['runs']:
                    if not RUN.fullmatch(run['id']):raise ValueError('Invalid managed EA run.')
                    self.runs[run['id']]=run
            except Exception as error:self.error='External EA library unreadable; changes blocked: '+str(error)
    def save(self):
        if self.error:raise ValueError(self.error)
        atomic(self.path,dict(version=1,items=list(self.items.values()),runs=list(self.runs.values())))
    def context(self):
        if self.locator:return self.locator()
        context=self.bridge._locate();mt,_=self.terminal.connection();path=Path(mt.terminal_info().data_path)
        if not path.is_absolute():raise ValueError('MT5 data folder unavailable.')
        return dict(context,data_path=str(path))
    def identity(self,body,context):
        if (str(body.get('expected_account')),body.get('expected_server'))!=(context['account'],context['server']):raise ValueError('MT5 account changed. Review before continuing.')
    def upload(self,body,limit):
        if not isinstance(body.get('data'),str) or len(body['data'])>limit*4/3+8:raise ValueError('File is too large.')
        try:data=base64.b64decode(body['data'],validate=True)
        except (ValueError,TypeError):raise ValueError('Invalid file encoding.')
        if not 1<=len(data)<=limit:raise ValueError('Invalid file size.')
        return data
    def artifact(self,body):
        if self.error:raise ValueError(self.error)
        item=self.items.get(body.get('id'))
        if not item:raise ValueError('Unknown imported EA.')
        return item
    def import_file(self,body):
        if self.error:raise ValueError(self.error)
        name=body.get('name','')
        if not isinstance(name,str) or not NAME.fullmatch(name) or name[0] in '. ' or name.split('.')[0].rstrip(' .').upper() in RESERVED:raise ValueError('Choose a valid .ex5 or .mq5 filename without path separators or Windows reserved device names.')
        data=self.upload(body,10*1024*1024);kind=name.rsplit('.',1)[1].lower()
        if kind=='ex5' and (not data.startswith(b'EX5') or len(data)<16):raise ValueError('File does not have an MT5 EX5 header.')
        if kind=='mq5':
            source=decoded(data)
            if '\x00' in source or not re.search(r'\b(?:OnInit|OnTick|OnTimer)\s*\(',source):raise ValueError('Source does not look like an EA. Indicators/scripts are not supported.')
        digest=hashlib.sha256(data).hexdigest()
        if any(item['sha256']==digest and item['name']==name for item in self.items.values()):return self.status()
        if len(self.items)>=100:raise ValueError('EA library capacity reached (100).')
        rid='lib-'+secrets.token_hex(16);binary(self.root/rid/name,data)
        self.items[rid]=dict(id=rid,name=name,kind=kind,sha256=digest,size=len(data),profiles=[])
        try:self.save()
        except Exception:self.items.pop(rid,None);raise
        return self.status()
    def install(self,body):
        item=self.artifact(body);context=self.context();self.identity(body,context)
        source=self.root/item['id']/item['name'];data=source.read_bytes()
        if hashlib.sha256(data).hexdigest()!=item['sha256']:raise ValueError('Imported file hash changed; installation blocked.')
        target=Path(context['data_path'])/'MQL5'/'Experts'/'TradeTraceImported'/item['id']/item['name']
        if target.exists() and target.read_bytes()!=data:raise ValueError('Installed file differs. Import a new EA version instead of overwriting a potentially running program.')
        binary(target,data);item['installed_path']=str(target);self.save();return self.status()
    def preset(self,body):
        item=self.artifact(body);context=self.context();self.identity(body,context);data=self.upload(body,1024*1024);text=decoded(data)
        lower=text.lower()
        if lower.count('<expert>')!=1 or lower.count('</expert>')!=1 or lower.index('<expert>')>=lower.index('</expert>'):raise ValueError('Save an MT5 chart template containing exactly this installed EA.')
        blocks=[text[lower.index('<expert>'):lower.index('</expert>')+9]]
        path=re.search(r'^path=(.+)$',blocks[0],re.M|re.I)
        expected='Experts\\TradeTraceImported\\'+item['id']+'\\'+Path(item['name']).stem+'.ex5'
        if not path or path[1].strip().replace('/','\\').lstrip('\\').lower()!=expected.lower():raise ValueError('Preset must reference the installed TradeTraceImported copy. Configure that EA in MT5, save its .tpl template, then import it here.')
        target=Path(context['data_path'])/'MQL5'/Path(expected.replace('\\','/'))
        if not target.is_file():raise ValueError('Compiled EA not found. Compile MQ5 with its required dependencies in MetaEditor first.')
        digest=hashlib.sha256(data).hexdigest();name=item['id']+'-'+digest[:16]+'.tpl';relative='TradeTraceExternal\\'+name
        preset_path=Path(context['data_path'])/'MQL5'/'Files'/'TradeTraceExternal'/name
        if preset_path.exists() and preset_path.read_bytes()!=data:raise ValueError('Preset identifier collision; existing file will not be overwritten.')
        binary(preset_path,data)
        profile=dict(name=str(body.get('name') or ('Preset '+digest[:8]))[:100],id=digest[:16],file=relative,sha256=digest,account=context['account'],server=context['server'],data_path=context['data_path'],expert=Path(item['name']).stem,expert_file=expected,expert_sha256=hashlib.sha256(target.read_bytes()).hexdigest())
        item['profiles']=[old for old in item['profiles'] if (old['id'],old['data_path'])!=(profile['id'],profile['data_path'])]+[profile];self.save();return self.status()
    def state(self,run):
        try:
            state=read_json(Path(run['root'])/(run['id']+'.state.json'))
            if state.get('id')!=run['id'] or state.get('phase') not in BUSY|{'stopped','failed'}:raise ValueError('Invalid controller receipt.')
        except FileNotFoundError:
            return dict(phase='unverified' if self.bridge.clock()>=run['expires'] else 'queued',message='No controller receipt after expiry. Do not assume the EA stopped; wait for controller reconciliation or check MT5.' if self.bridge.clock()>=run['expires'] else 'Waiting for MT5 controller acknowledgement.')
        except Exception as error:return dict(phase='unverified',message='Controller state unverified; EA may still run. '+str(error))
        if state['phase'] in BUSY and self.bridge.clock()-state.get('updated',0)>10:return dict(state,phase='unverified',message='Controller receipt is stale; EA may still run. Check MT5.')
        try:
            beat=self.bridge.heartbeat(dict(root=run['root'],account=run['account'],server=run['server']))
            if not same_terminal(run.get('data_path'),beat.get('terminal_data_path')):raise ValueError('Controller is attached in a different MT5 data folder.')
        except Exception as error:return dict(state,phase='unverified' if state['phase'] in BUSY else state['phase'],message='Controller unavailable; EA may still run. '+str(error))
        return state
    def status(self):
        connection=self.bridge.status()
        try:
            context=self.context();connection.update(mt5_connected=True,data_path=context['data_path'],account=context['account'],server=context['server'],demo=context['demo'])
            connection['external_terminal_match']=same_terminal(context['data_path'],connection.get('terminal_data_path'))
        except Exception:connection['mt5_connected']=False
        return dict(connection=connection,error=self.error,items=copy.deepcopy(list(self.items.values())),runs=[dict(id=run['id'],library_id=run['library_id'],account=run['account'],server=run['server'],symbol=run['symbol'],timeframe=run['timeframe'],magic=run['magic'],profile=run['profile'],state=self.state(run)) for run in self.runs.values()])
    def start(self,body):
        item=self.artifact(body);context=self.context();self.identity(body,context);beat=self.bridge.heartbeat(context)
        if beat.get('external_version')!=1:raise ValueError('Install the controller update and attach it once in MT5 for external EA management.')
        if not same_terminal(context['data_path'],beat.get('terminal_data_path')):raise ValueError('Connect the MT5 installation that owns the controller, or attach the controller in this terminal first.')
        if beat.get('external_enabled') is not True or beat.get('orders_enabled') is not True or not context['demo'] and beat.get('live_enabled') is not True:raise ValueError('Enable external EA management and the intended trading permissions in the MT5 controller inputs first.')
        symbol=body.get('symbol');frame=body.get('timeframe');magic=str(body.get('magic',''));request=body.get('request_id')
        if not isinstance(symbol,str) or not 1<=len(symbol)<=128 or frame not in FRAMES or not re.fullmatch(r'[1-9][0-9]{0,18}',magic) or int(magic)>9223372036854775807:raise ValueError('Choose symbol/timeframe and a unique nonzero magic number (up to signed 64-bit).')
        if not isinstance(request,str) or not 8<=len(request)<=100:raise ValueError('A unique Start request is required.')
        frozen={key:body[key] for key in ('id','profile','symbol','timeframe','magic','request_id','expected_account','expected_server')};fingerprint=hashlib.sha256(json.dumps(frozen,sort_keys=True).encode()).hexdigest()
        for old in self.runs.values():
            if (old['account'],old['server'],old['magic'])==(context['account'],context['server'],magic) and old['library_id']!=item['id']:raise ValueError('This magic number is already associated with another imported EA. Use a new unique magic number for a new EA/version.')
            if old['request_id']==request:
                if old['fingerprint']!=fingerprint:raise ValueError('Start request reused with changed settings.')
                return self.status()
            if (old['account'],old['server'])==(context['account'],context['server']) and self.state(old)['phase'] in BUSY and (old['library_id']==item['id'] or old['magic']==magic):raise ValueError('This EA or magic number already has an active/unverified managed run. Stop and wait for acknowledgement first.')
        profile=next((p for p in item['profiles'] if p['id']==body.get('profile') and p['data_path']==context['data_path'] and (p['account'],p['server'])==(context['account'],context['server'])),None)
        if not profile:raise ValueError('Import a saved MT5 preset for this EA/account first.')
        template=Path(context['data_path'])/'MQL5'/'Files'/Path(profile['file'].replace('\\','/'));expert=Path(context['data_path'])/'MQL5'/Path(profile['expert_file'].replace('\\','/'))
        if hashlib.sha256(template.read_bytes()).hexdigest()!=profile['sha256'] or hashlib.sha256(expert.read_bytes()).hexdigest()!=profile['expert_sha256']:raise ValueError('Preset or compiled EA changed; register a fresh preset before starting.')
        default=Path(context['data_path'])/'MQL5'/'Profiles'/'Templates'/'default.tpl'
        if default.exists() and re.search(r'<expert\b',decoded(default.read_bytes()),re.I):raise ValueError('MT5 default.tpl contains an EA. Use a default chart template without an EA before managed chart creation.')
        if sum(self.state(run)['phase'] in BUSY for run in self.runs.values())>=20:raise ValueError('Up to 20 managed EA runs can be active/unverified at once.')
        if len(self.runs)>=100:raise ValueError('Managed run history capacity reached (100).')
        rid='ext-'+secrets.token_hex(16);run=dict(id=rid,library_id=item['id'],account=context['account'],server=context['server'],symbol=symbol,timeframe=frame,magic=magic,root=context['root'],data_path=context['data_path'],profile=profile['id'],request_id=request,fingerprint=fingerprint,expires=int(self.bridge.clock())+20)
        command=dict(version=1,id=rid,instance=beat['instance'],expires=run['expires'],account=run['account'],server=run['server'],symbol=symbol,timeframe=frame,terminal_data_path=context['data_path'],expert=profile['expert'],template=profile['file'])
        self.runs[rid]=run
        try:self.save()
        except Exception:self.runs.pop(rid,None);raise
        atomic(Path(run['root'])/(rid+'.cmd.json'),command);return self.status()
    def stop(self,body):
        run=self.runs.get(body.get('id'))
        if not run:raise ValueError('Unknown managed EA run.')
        if self.state(run)['phase'] in BUSY:atomic(Path(run['root'])/(run['id']+'.stop.json'),dict(id=run['id'],account=run['account'],server=run['server']))
        return self.status()
    def exposure(self,body):
        run=self.runs.get(body.get('id'))
        if not run:raise ValueError('Choose a managed EA run.')
        context=self.context()
        if (context['account'],context['server'])!=(run['account'],run['server']):raise ValueError('Switch MT5 to the run account to inspect trades.')
        mt,_=self.terminal.connection();positions=mt.positions_get();orders=mt.orders_get()
        if positions is None or orders is None:raise ValueError('MT5 exposure unavailable.')
        def selected(rows):return [dict(ticket=str(row.ticket),symbol=row.symbol,volume=getattr(row,'volume',getattr(row,'volume_current',0)),profit=getattr(row,'profit',None)) for row in rows if str(getattr(row,'magic',0))==run['magic'] and row.symbol==run['symbol']]
        return dict(positions=selected(positions),orders=selected(orders),note='Matched by the declared magic number and symbol, not proof of internal EA health. The preset must actually set this magic.')
    def sync(self,body):
        run=self.runs.get(body.get('id'))
        if not run:raise ValueError('Unknown managed EA run.')
        context=self.context()
        if (context['account'],context['server'])!=(run['account'],run['server']):raise ValueError('Switch to this EA run account first.')
        mt,account=self.terminal.connection();end=datetime.now(timezone.utc);deals=mt.history_deals_get(datetime(2000,1,1,tzinfo=timezone.utc),end)
        if deals is None:raise ValueError('MT5 history unavailable.')
        trades,skipped=closed_positions(deals);trades=[dict(t,external_ea=dict(id=run['library_id'],attribution='Declared magic and symbol',name=self.items[run['library_id']]['name'],magic=run['magic'])) for t in trades if t.get('magic')==run['magic'] and t['symbol']==run['symbol']]
        self.terminal.bridge.journal.sync(account.login,account.server,account.currency,trades,select_account=False)
        return dict(synced=len(trades),skipped=skipped,note='Supported closed positions only; scale-ins, partial closes and reversals retain the existing journal exclusion rules.')
