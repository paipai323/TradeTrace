"""Single-setup, tick-driven simulation. No live preview, send, monitor or journal access."""
import bisect
import copy
from datetime import datetime, timezone
import math
import secrets
import threading
import time
from types import SimpleNamespace as Row
from condition_engine import FRAMES, STRUCTURE, finite, validate
from condition_monitor import ConditionRun
from terminal import Terminal

SECONDS={'M1':60,'M5':300,'M15':900,'M30':1800,'H1':3600,'H4':14400,'D1':86400}
MAX_TICKS=500000
MAX_ATTEMPTS=500
MAX_TOTAL_EVENTS=20000

class Cancelled(ValueError):pass

def validate_request(body):
    if not isinstance(body,dict):raise ValueError('Invalid backtest request.')
    for key in ('start','end','equity','commission','slippage'):
        if not finite(body.get(key)):raise ValueError('Enter finite backtest dates, equity and costs.')
    if not 0<body['end']-body['start']<=7*86400 or body['start']<946684800 or body['end']>time.time():raise ValueError('Choose a past period of up to 7 days.')
    if not 0<body['equity']<=1e12 or not 0<=body['commission']<=10000 or not 0<=body['slippage']<=100000:raise ValueError('Invalid starting equity or costs.')
    if not isinstance(body.get('simulate_trade'),bool):raise ValueError('Choose conditions-only or a simulated trade.')
    if not isinstance(body.get('symbol'),str) or not 0<len(body['symbol'])<=128:raise ValueError('Choose a broker symbol.')
    if not isinstance(body.get('repeat',False),bool) or body.get('equity_mode','fixed') not in ('fixed','compound'):raise ValueError('Choose single/repeated testing and fixed/compounding equity.')
    if body.get('kind')=='strategy':
        from strategy_bridge import validate_strategy
        validate_strategy(dict(symbol=body['symbol'],request_id='historical-strategy',expected_account=str(body.get('expected_account','')),expected_server=body.get('expected_server'),config=body.get('strategy_config')))
        body={**body,'rows':[],'settings':{}}
    elif body.get('kind') not in (None,'setup'):raise ValueError('Unsupported backtest type.')
    validate(body.get('rows'))
    if not isinstance(body.get('settings'),dict):raise ValueError('Setup settings are missing.')
    return copy.deepcopy(body)

class SimMT:
    """Deliberate whitelist: no order_send/order_check or live connection methods."""
    ORDER_TYPE_BUY=0;ORDER_TYPE_SELL=1;ORDER_TYPE_BUY_LIMIT=2;ORDER_TYPE_SELL_LIMIT=3;ORDER_TYPE_BUY_STOP=4;ORDER_TYPE_SELL_STOP=5
    ORDER_FILLING_FOK=0;ORDER_FILLING_IOC=1;ORDER_FILLING_RETURN=2;TRADE_ACTION_DEAL=1;TRADE_ACTION_PENDING=5;ORDER_TIME_GTC=0;ORDER_TIME_SPECIFIED=2;ACCOUNT_TRADE_MODE_DEMO=0
    def __init__(self,owner):self.owner=owner
    def symbol_info(self,symbol):return self.owner.info
    def symbol_info_tick(self,symbol):return Row(time=self.owner.quote[0],bid=self.owner.quote[1],ask=self.owner.quote[2])
    def positions_get(self,symbol=None):
        trade=self.owner.trade
        return [Row(symbol=self.owner.body['symbol'])] if trade and trade['state']=='open' and symbol in (None,self.owner.body['symbol']) else []
    def orders_get(self,symbol=None):
        trade=self.owner.trade
        return [Row(symbol=self.owner.body['symbol'])] if trade and trade['state']=='pending' and symbol in (None,self.owner.body['symbol']) else []
    def order_calc_profit(self,kind,symbol,volume,entry,exit):return (1 if kind==0 else -1)*(exit-entry)*volume*self.owner.factor

class SimTerminal(Terminal):
    def __init__(self,dataset,body):
        self.now=dataset['ticks'][0][0];self.quote=dataset['ticks'][0];self.info=Row(**{'filling_mode':0,**dataset['spec']});self.factor=dataset['money_per_price_lot']
        self.account=Row(login=1,server='Historical simulation',currency=dataset['currency'],equity=body['equity'],trade_mode=0)
        self.mt=SimMT(self);self.bridge=Row(check=lambda:None);self.previews={};self.trade=None;self.body=body
        self.tick_times=[tick[0] for tick in dataset['ticks']];self.histories=dataset['bars'];self.ends={tf:[bar[0]/1000+SECONDS[tf] for bar in bars] for tf,bars in self.histories.items()}
        self.cash=body['equity'];self.curve=[];self.peak=body['equity'];self.drawdown=0.;self.drawdown_percent=0.;self.last_curve=-math.inf;self.last_curve_state=None
    def connection(self,trading=False):return self.mt,self.account
    def _order_clock(self):return self.now
    def market(self,body):
        tf=body['timeframe'];rows=self.histories.get(tf,[]);index=bisect.bisect_right(self.ends.get(tf,[]),self.now)
        closed=rows[max(0,index-1000):index]
        expected=math.floor(self.now/SECONDS[tf])*SECONDS[tf]-SECONDS[tf]
        at=bisect.bisect_left(self.tick_times,expected)
        if at<len(self.tick_times) and self.tick_times[at]<expected+SECONDS[tf] and (not closed or closed[-1][0]/1000!=expected):raise ValueError('Missing '+tf+' closed candle despite historical tick coverage.')
        # A synthetic forming row is never consumed as a closed candle.
        forming=[math.floor(self.now/SECONDS[tf])*SECONDS[tf]*1000,*([self.quote[1]]*4),0]
        return dict(positions=[dict(symbol=row.symbol) for row in self.mt.positions_get()],orders=[dict(symbol=row.symbol) for row in self.mt.orders_get()],account='1',server=self.account.server,demo=True,trading_allowed=True,bid=self.quote[1],ask=self.quote[2],quote_time=self.quote[0],bars=closed+[forming],equity=self.account.equity,currency=self.account.currency,point=self.info.point,tick_size=self.info.trade_tick_size,volume_min=self.info.volume_min,volume_step=self.info.volume_step,volume_max=self.info.volume_max)
    def preview(self,body):
        # Reuse local order/risk/quality validation, with broker checks disabled.
        # self.connection() returns only SimMT, which has no trading methods.
        request,_=self.request(body,broker_check=False)
        kind='MARKET' if request['action']==self.mt.TRADE_ACTION_DEAL else 'LIMIT' if request['type'] in (self.mt.ORDER_TYPE_BUY_LIMIT,self.mt.ORDER_TYPE_SELL_LIMIT) else 'STOP'
        token='simulation-only';self.previews[token]=dict(body,price=request['price'],sl=request['sl'],tp=request['tp'],volume=request['volume'],order_kind=kind)
        return dict(preview=token,expires_in=60,account='1',server=self.account.server,demo=True,order_kind=kind,request=request)
    def condition_plan(self,body):
        planned,calculation=self.calculate_condition_plan(body);result=self.preview(planned);result['calculation']=calculation;return result
    def submit(self,body):
        request=self.previews.pop(body['preview']);self.trade=dict(state='pending',created=self.now,side=request['side'],kind=request['order_kind'],requested_entry=request['price'],sl=request['sl'],tp=request['tp'],volume=request['volume'],expires=request.get('condition_expires_at'),commission=0.,gross=None,net=None)
        if request['order_kind']=='MARKET':self.fill(self.quote[2] if request['side']=='BUY' else self.quote[1],True)
        return dict(retcode=10009,comment='SIMULATED ONLY',order='SIM',deal='SIM',journal_recorded=False)
    def fill(self,price,slip):
        trade=self.trade;direction=1 if trade['side']=='BUY' else -1
        trade.update(state='open',filled=self.now,entry=price+direction*self.body['slippage']*self.info.trade_tick_size if slip else price,commission=self.body['commission']*trade['volume'])
        trade['entry']=round(trade['entry'],self.info.digits)
        trade['initial_risk']=abs(trade['entry']-trade['sl'])*self.factor*trade['volume']
    def tick_trade(self):
        trade=self.trade
        if not trade:return
        buy=trade['side']=='BUY';direction=1 if buy else -1;bid,ask=self.quote[1:]
        if trade['state']=='pending':
            if trade['expires'] and self.now>=trade['expires']:trade.update(state='expired',message='Simulated pending order expired unfilled.');return
            quote=ask if buy else bid;entry=trade['requested_entry']
            hit=(quote<=entry if buy else quote>=entry) if trade['kind']=='LIMIT' else (quote>=entry if buy else quote<=entry)
            if hit:self.fill(entry if trade['kind']=='LIMIT' else quote,trade['kind']!='LIMIT')
        if trade['state']=='open':
            quote=bid if buy else ask;reason='Stop loss' if direction*(quote-trade['sl'])<=0 else 'Take profit' if direction*(quote-trade['tp'])>=0 else None
            if reason:
                exit=quote-direction*self.body['slippage']*self.info.trade_tick_size if reason=='Stop loss' else trade['tp']
                exit=round(exit,self.info.digits)
                gross=direction*(exit-trade['entry'])*trade['volume']*self.factor
                trade.update(state='closed',closed=self.now,exit=exit,reason=reason,gross=gross,net=gross-trade['commission'])
                trade['r_multiple']=trade['net']/trade['initial_risk'] if trade['initial_risk']>0 else None
        self.mark_equity()
    def mark_equity(self):
        trade=self.trade;net=0.
        if trade and trade['state'] in ('open','closed'):
            net=trade['net'] if trade['state']=='closed' else (1 if trade['side']=='BUY' else -1)*((self.quote[1] if trade['side']=='BUY' else self.quote[2])-trade['entry'])*trade['volume']*self.factor-trade['commission']
            if trade['state']=='open':trade['floating_net']=net
        equity=self.cash+net;self.peak=max(self.peak,equity);dd=self.peak-equity
        self.drawdown=max(self.drawdown,dd);self.drawdown_percent=max(self.drawdown_percent,100*dd/self.peak)
        state=trade['state'] if trade else None
        if self.now-self.last_curve>=60 or state!=self.last_curve_state:
            point=[int(self.now*1000),equity]
            if self.curve and self.curve[-1][0]==point[0]:self.curve[-1]=point
            else:self.curve.append(point)
            self.last_curve=self.now;self.last_curve_state=state


class SimulationRun(ConditionRun):
    def __init__(self,*args,**kwargs):self.trace=[];self.skipped_quote_samples=0;super().__init__(*args,**kwargs)
    def tick(self):
        # Historical silence is data coverage, not evidence that the live
        # connection or worker slept. Never evaluate on an aged quote.
        if self.run and self.run['phase']=='running':
            self.run['last_poll']=self.clock()
            if self.clock()-self.terminal.quote[0]>30:
                self.skipped_quote_samples+=1
                return
        super().tick()
    def _event(self,kind,message):
        super()._event(kind,message)
        self.trace.append(copy.deepcopy(self.run['events'][-1]))
        if len(self.trace)>5000:raise ValueError('More than 5,000 condition events. Shorten the backtest period.')


def _wording(value):
    return value.replace('Check MT5 before starting again.','').replace('Check MT5.','').replace('Server monitoring','Historical simulation').replace('No order sent.','No simulated order created.').replace('local server monitoring','historical simulation').replace('One automatic submission. Check MT5 for final status.','One simulated order attempt.')


def _attempt(runner,sim,number,started,ended):
    run=runner.run;trade=copy.deepcopy(sim.trade)
    state=trade['state'] if trade else 'conditions_passed' if run['phase']=='finished' and run['attempted'] and run['action']=='ALERT' else 'skipped' if run['phase']=='finished' and run['attempted'] else run['phase']
    message=('Historical data interrupted this test: '+run['interruption']['detail']) if run.get('interruption') else _wording(run['message'])
    events=[dict(event,message=_wording(event['message'])) for event in runner.trace]
    if trade:
        for event in events:
            if event['type']=='Finished':event.update(type='Simulated order created',message='One '+trade['kind']+' simulation order created. No live broker operation.')
        if trade.get('filled'):events.append(dict(at=int(trade['filled']*1000),type='Simulated fill',message=f"{trade['side']} {trade['volume']} lots at {trade['entry']}."))
        if trade.get('closed'):events.append(dict(at=int(trade['closed']*1000),type='Simulated exit',message=f"{trade['reason']} at {trade['exit']}; net {trade['net']:.2f} {sim.account.currency}."))
        events.sort(key=lambda event:event['at'])
    return dict(number=number,state=state,phase=run['phase'],started=started,ended=ended,message=message,trade=trade,events=events,observations=copy.deepcopy(run['observations']),invalidation=copy.deepcopy(run['invalidation']),completed_steps=run['sequence'].index,sizing_equity=sim.account.equity)


def repeated_summary(attempts):
    trades=[attempt['trade'] for attempt in attempts if attempt.get('trade',{} ) and attempt['trade']['state']=='closed']
    wins=[trade for trade in trades if trade['net']>0];losses=[trade for trade in trades if trade['net']<0];rs=[trade['r_multiple'] for trade in trades if finite(trade.get('r_multiple'))]
    gross_profit=sum(trade['net'] for trade in wins);gross_loss=-sum(trade['net'] for trade in losses)
    return dict(attempts=len(attempts),trades=len(trades),wins=len(wins),losses=len(losses),flat=len(trades)-len(wins)-len(losses),win_rate=len(wins)/len(trades)*100 if trades else None,net=sum(trade['net'] for trade in trades),average_r=sum(rs)/len(rs) if rs else None,total_r=sum(rs),r_count=len(rs),profit_factor=gross_profit/gross_loss if gross_loss else None,no_losses=bool(wins) and not losses,expired=sum(attempt['state']=='expired' for attempt in attempts),skipped=sum(attempt['state'] in ('skipped','invalidated','start_rejected') for attempt in attempts),open=sum(attempt['state']=='open' for attempt in attempts),pending=sum(attempt['state']=='pending' for attempt in attempts),conditions_passed=sum(attempt['state']=='conditions_passed' for attempt in attempts))


def simulate(dataset,body,cancel=None,progress=lambda *args:None):
    cancel=cancel or threading.Event();ticks=[tick for tick in dataset['ticks'] if body['start']<=tick[0]<=body['end']]
    if cancel.is_set():raise Cancelled('Backtest cancelled.')
    if not ticks:raise ValueError('No valid Bid/Ask ticks in the chosen period.')
    repeat=body.get('repeat',False);equity_mode=body.get('equity_mode','fixed')
    sim=SimTerminal(dict(dataset,ticks=ticks),body);settings=copy.deepcopy(body['settings']);settings['action']='AUTO' if body['simulate_trade'] else 'ALERT'
    runner=None;attempts=[];processed=0;next_poll=sim.now+2;started=sim.now;finished_at=None;cooldown=0;halt=False;stop_reason='';skipped_samples=0;event_count=0
    def start_cycle():
        nonlocal runner,started,next_poll,finished_at,cooldown,halt,stop_reason
        if cancel.is_set():raise Cancelled('Backtest cancelled.')
        sim.trade=None;sim.previews.clear();sim.account.equity=body['equity'] if equity_mode=='fixed' else sim.cash;started=sim.now
        fresh=SimulationRun(sim,threading.RLock(),lambda:sim.now,2)
        try:fresh.start(dict(request_id='simulation-'+str(len(attempts)+1),symbol=body['symbol'],expected_account='1',expected_server=sim.account.server,rows=body['rows'],settings=copy.deepcopy(settings)))
        except ValueError as error:
            reason=str(error);dynamic_start=('already invalid at the current Bid' in reason or 'usable confirmed invalidation swing' in reason)
            if not repeat or not attempts and not dynamic_start:raise
            attempts.append(dict(number=len(attempts)+1,state='start_rejected',started=sim.now,ended=sim.now,message=reason,trade=None,events=[dict(at=int(sim.now*1000),type='Setup not initialized',message=reason)],observations=[],invalidation=None,completed_steps=0,sizing_equity=sim.account.equity))
            finished_at=sim.now;cooldown=2;runner=None
            if 'usable confirmed invalidation swing' in reason:
                seconds=SECONDS[(settings.get('invalidation') or {}).get('timeframe','M5')]
                cooldown=max(2,(math.floor(sim.now/seconds)+1)*seconds-sim.now)
            if 'Missing ' in reason or 'history' in reason.lower():halt=True;stop_reason=reason
            if len(attempts)>=MAX_ATTEMPTS:halt=True;stop_reason=f'Attempt limit ({MAX_ATTEMPTS}) reached; shorten the period.'
            return
        runner=fresh;next_poll=sim.now+2;sim.mark_equity()
    def finish_cycle():
        nonlocal runner,finished_at,cooldown,halt,stop_reason,skipped_samples,event_count
        if runner is None:return
        trade=sim.trade
        if trade and trade['state'] not in ('closed','expired'):return
        if not trade and runner.run['phase'] in ('running','paused'):return
        attempt=_attempt(runner,sim,len(attempts)+1,started,sim.now);attempts.append(attempt)
        skipped_samples+=runner.skipped_quote_samples;event_count+=len(attempt['events'])
        if trade and trade['state']=='closed':sim.cash+=trade['net']
        if runner.run.get('interruption') or attempt['state']=='stopped':halt=True;stop_reason=attempt['message']
        finished_at=sim.now;cooldown=0 if trade else 2
        sim.trade=None;runner=None
        if not repeat:halt=True
        elif sim.cash<=0:halt=True;stop_reason='Simulated equity depleted. Further setups were not armed.'
        elif len(attempts)>=MAX_ATTEMPTS:halt=True;stop_reason=f'Attempt limit ({MAX_ATTEMPTS}) reached; shorten the period.'
        elif event_count>=MAX_TOTAL_EVENTS:halt=True;stop_reason=f'Event limit ({MAX_TOTAL_EVENTS}) reached; shorten the period.'
    def poll(at):
        sim.now=at
        if runner and runner.run['phase'] in ('running','paused'):
            runner.tick();sim.tick_trade();finish_cycle()
    start_cycle()
    for index,quote in enumerate(ticks):
        if index%1000==0:
            if cancel.is_set():raise Cancelled('Backtest cancelled.')
            progress('Simulating',index/len(ticks))
        if sim.trade and sim.trade['state']=='pending' and sim.trade['expires'] and sim.trade['expires']<=quote[0]:
            sim.now=sim.trade['expires'];sim.trade.update(state='expired',message='Simulated pending order expired unfilled.');finish_cycle()
        while runner and runner.run['phase'] in ('running','paused') and next_poll<quote[0] and not halt:
            poll(next_poll);next_poll+=2
        if halt:break
        sim.now=quote[0];sim.quote=quote
        if runner is None and repeat and finished_at is not None and quote[0]>finished_at and quote[0]>=finished_at+cooldown:start_cycle()
        if halt:break
        sim.tick_trade();finish_cycle()
        if runner and runner.run['phase'] in ('running','paused') and quote[0]>=next_poll:poll(quote[0]);next_poll=quote[0]+2
        processed=index+1
        if halt:break
    while runner and runner.run['phase'] in ('running','paused') and next_poll<=body['end'] and not halt:
        if cancel.is_set():raise Cancelled('Backtest cancelled.')
        poll(next_poll);next_poll+=2
    if sim.trade and sim.trade['state']=='pending' and sim.trade['expires'] and body['end']>=sim.trade['expires']:
        sim.now=sim.trade['expires'];sim.trade.update(state='expired',message='Simulated pending order expired unfilled.');finish_cycle()
    if runner:
        attempts.append(_attempt(runner,sim,len(attempts)+1,started,body['end']));skipped_samples+=runner.skipped_quote_samples
    sim.mark_equity();last=attempts[-1]
    state=('repeated_stopped' if stop_reason else 'repeated_complete') if repeat else last['state']
    # Preserve the existing single-run state for non-order failures.
    if not repeat and last['state']=='skipped' and last.get('phase')=='finished':state='finished'
    warnings=list(dataset.get('warnings',[]))
    if ticks[0][0]-body['start']>5:warnings.append('No quote at the requested start: simulation began at the first available tick.')
    if ticks[-1][0]<body['end']-30:warnings.append('Tick coverage ends more than 30 seconds before the requested end.')
    gaps=[b[0]-a[0] for a,b in zip(ticks,ticks[1:]) if b[0]-a[0]>30]
    if gaps:warnings.append(f'{len(gaps)} quote gaps over 30 seconds; largest {max(gaps):.1f} seconds. Quiet or missing-record intervals are reported as data gaps, not live connection failures. Stale quote samples are skipped until a supplied fresh tick; configured sequence gap/timeout resets still apply.')
    if skipped_samples:warnings.append(f'{skipped_samples} two-second samples skipped because the last supplied quote was over 30 seconds old. No condition evaluation or simulated entry used those stale samples.')
    warnings.append('Historical gaps can mean a quiet market or missing broker records; the simulation cannot distinguish them. Live pause/resume and connection-health timers are not applied to historical silence.')
    warnings+=['UTC timeframe durations are used for candle availability; historical broker session/calendar changes are not reconstructed.', 'Two-second condition sampling; fills and exits use every supplied Bid/Ask tick. No interpolated quotes.', 'Current broker contract/lot/stop rules and a frozen current profit conversion are used; historical FX conversions and historical broker-rule changes are not reconstructed.', 'Spread comes from historical Bid/Ask. Slippage is adverse for market/stop fills and SL exits; limit/TP fills use their requested level. Commission is round-trip per lot; swaps, margin calls, liquidity and partial fills are not modeled.', 'Review-mode drafts are simulated without a human confirmation delay when Simulate trade is selected. Linked setups are excluded.']
    if repeat:warnings.append(f'Repeated mode: one setup/position at a time, re-armed on a strictly later supplied tick after closure/expiry; alerts, cancellations and skips wait at least two seconds. Swing levels are re-established from then-closed history; manual levels stay fixed. Percentage sizing uses {equity_mode} equity; manual lots do not change. At most {MAX_ATTEMPTS} attempts / {MAX_TOTAL_EVENTS} events. Missing required data stops the run. A persistent live price condition can trigger again on a later attempt.')
    if stop_reason:warnings.append('Run stopped early: '+stop_reason)
    chart=[row for row in dataset['bars']['M5'] if body['start']-30000<=row[0]/1000 and row[0]/1000+300<=body['end']]
    stride=max(1,math.ceil(len(sim.curve)/2000));curve=sim.curve[::stride]
    if sim.curve and (not curve or curve[-1]!=sim.curve[-1]):curve.append(sim.curve[-1])
    summary=repeated_summary(attempts)
    return dict(state=state,message=stop_reason or last['message'],trade=last['trade'],events=last['events'],observations=last['observations'],invalidation=last['invalidation'],completed_steps=last['completed_steps'],total_steps=len(body['rows']),repeat=repeat,equity_mode=equity_mode,attempts=attempts if repeat else [],summary=summary,stopped_early=bool(stop_reason) if repeat else False,stop_reason=stop_reason,closed_balance=body['equity']+summary['net'],historical_gap_policy='skip_stale_samples',gap_count=len(gaps),largest_gap=max(gaps,default=0),skipped_quote_samples=skipped_samples,requested_start=body['start'],effective_start=ticks[0][0],requested_end=body['end'],last_tick=ticks[-1][0],processed_ticks=processed,loaded_ticks=len(ticks),currency=dataset['currency'],digits=dataset['spec']['digits'],tick_size=dataset['spec']['trade_tick_size'],initial_equity=body['equity'],max_drawdown=sim.drawdown,max_drawdown_percent=sim.drawdown_percent,equity_curve=curve,chart_bars=chart,chart_timeframe='M5',warnings=warnings,settings=body['settings'],source_action=body['settings'].get('action'),simulated_execution=body['simulate_trade'],source_account=body.get('expected_account'),source_server=body.get('expected_server'),symbol=body['symbol'])


def load_history(terminal,lock,body,cancel,progress):
    def stopped():
        if cancel.is_set():raise Cancelled('Backtest cancelled.')
    with lock:
        mt,account=terminal.connection();identity=(str(account.login),account.server)
        if identity!=(str(body.get('expected_account')),body.get('expected_server')):raise ValueError('Account changed. Reopen Backtest.')
        info=mt.symbol_info(body['symbol'])
        if info is None:raise ValueError('Symbol unavailable in MT5.')
        if not info.visible and not mt.symbol_select(body['symbol'],True):raise ValueError('Cannot select symbol for history.')
        spec={key:getattr(info,key,0) for key in ('point','trade_tick_size','volume_min','volume_max','volume_step','trade_stops_level','digits','expiration_mode')};currency=account.currency
    if not all(finite(spec[key]) and spec[key]>0 for key in ('point','trade_tick_size','volume_min','volume_max','volume_step')):raise ValueError('Broker contract data is unavailable.')
    def check():
        _,active=terminal.connection()
        if (str(active.login),active.server)!=identity:raise ValueError('MT5 account changed during history loading.')
    frames={'M1','M5'}|{row['timeframe'] for row in body['rows'] if row['mode']=='CANDLE'}
    history_settings=[]
    strategy=body.get('strategy_config') if body.get('kind')=='strategy' else None
    if strategy:
        frames.add(strategy['timeframe'])
        if strategy['direction']=='TREND':frames.add(strategy['trend_timeframe'])
    plan=body['settings'].get('autoPlan') or {};guard=body['settings'].get('invalidation') or {}
    if body['simulate_trade'] and plan.get('enabled'):history_settings.append(plan)
    if guard.get('enabled') and guard.get('source')=='SWING':history_settings.append(guard)
    for value in history_settings:frames.add(value.get('timeframe','M5'))
    if not frames<=set(FRAMES):raise ValueError('Unsupported history timeframe.')
    histories={};warnings=[]
    for tf in sorted(frames):
        stopped();progress('Loading '+tf+' candles',0)
        begin=body['start']-SECONDS[tf]*1100
        with lock:
            check();rates=mt.copy_rates_range(body['symbol'],getattr(mt,'TIMEFRAME_'+tf),datetime.fromtimestamp(begin,timezone.utc),datetime.fromtimestamp(body['end'],timezone.utc))
        if rates is None or len(rates)==0:raise ValueError('No '+tf+' candle history. Load this symbol/timeframe in MT5 first.')
        if len(rates)>30000:raise ValueError('Too many historical candles for this period.')
        rows=[[float(row['time'])*1000,*[float(row[key]) for key in ('open','high','low','close')],int(row['tick_volume'])] for row in rates]
        if any(not all(math.isfinite(value) and value>0 for value in row[:5]) or row[2]<max(row[1],row[4]) or row[3]>min(row[1],row[4]) for row in rows) or any(a[0]>=b[0] for a,b in zip(rows,rows[1:])):raise ValueError('Invalid or unsorted '+tf+' candle history.')
        warm=sum(row[0]/1000+SECONDS[tf]<=body['start'] for row in rows)
        required=max([2]+[2*int(row['sensitivity'])+3 for row in body['rows'] if row['rule'] in STRUCTURE and row['timeframe']==tf])
        if strategy and tf in (strategy['timeframe'],strategy['trend_timeframe']):required=max(required,2*int(strategy['sensitivity'])+3)
        for settings in history_settings:
            if settings.get('enabled') and settings.get('timeframe')==tf:required=max(required,2*int(settings.get('sensitivity',2))+3)
        if warm<required:raise ValueError('Insufficient '+tf+' pre-start candles to initialize this setup.')
        if warm<1000:warnings.append(f'{tf}: {warm} warm-up candles available (live chart requests up to 1000).')
        histories[tf]=rows
        if cancel.wait(.01):stopped()
    ticks=[];cursor=body['start'];invalid=0
    while cursor<body['end']:
        stopped();end=min(body['end'],cursor+900);progress('Loading Bid/Ask ticks',(cursor-body['start'])/(body['end']-body['start']))
        with lock:
            check();raw=mt.copy_ticks_range(body['symbol'],datetime.fromtimestamp(cursor,timezone.utc),datetime.fromtimestamp(end,timezone.utc),mt.COPY_TICKS_ALL)
        if raw is None:raise ValueError('MT5 could not supply tick history for this period.')
        if len(raw)>MAX_TICKS or len(ticks)+len(raw)>MAX_TICKS:raise ValueError('Period exceeds 500,000 ticks. Choose a shorter period.')
        for row in raw:
            stamp=float(row['time_msc'])/1000;bid=float(row['bid']);ask=float(row['ask'])
            if stamp<cursor or stamp>=end and end<body['end'] or stamp>body['end']:continue
            if not all(math.isfinite(value) for value in (stamp,bid,ask)) or not 0<bid<=ask:invalid+=1;continue
            tick=[stamp,bid,ask]
            if ticks and stamp<ticks[-1][0]:raise ValueError('Tick history is not in chronological order.')
            if not ticks or tick!=ticks[-1]:ticks.append(tick)
        cursor=end
        if cancel.wait(.01):stopped()
    if not ticks:raise ValueError('No historical Bid/Ask ticks available; candle-only fills are not substituted.')
    with lock:
        check();profit=mt.order_calc_profit(mt.ORDER_TYPE_BUY,body['symbol'],spec['volume_min'],ticks[0][1],ticks[0][1]+spec['trade_tick_size'])
    if not finite(profit) or profit<=0:raise ValueError('Cannot calculate the broker profit conversion for this symbol.')
    if invalid:warnings.append(f'{invalid} invalid Bid/Ask ticks omitted; gaps remain visible to the monitor.')
    return dict(ticks=ticks,bars=histories,spec=spec,currency=currency,money_per_price_lot=profit/(spec['volume_min']*spec['trade_tick_size']),warnings=warnings)

class Backtests:
    def __init__(self,terminal,lock,loader=load_history):self.terminal=terminal;self.api_lock=lock;self.loader=loader;self.lock=threading.Lock();self.job=None
    def status(self,body=None):
        with self.lock:
            if body and body.get('id') and (not self.job or self.job['id']!=body['id']):raise ValueError('Backtest no longer available. Run it again.')
            return dict(job=copy.deepcopy({key:value for key,value in self.job.items() if key!='cancel'}) if self.job else None)
    def start(self,body):
        body=validate_request(body)
        with self.lock:
            if self.job and self.job['state'] in ('loading','running'):raise ValueError('A backtest is already running. Cancel it or wait.')
            self.job=dict(id=secrets.token_hex(12),state='loading',stage='Starting',progress=0,cancel=threading.Event(),result=None,error=None)
            job=self.job
        threading.Thread(target=self._work,args=(job,body),daemon=True).start()
        return self.status()
    def cancel(self,body):
        with self.lock:
            if self.job and body.get('id')==self.job['id']:self.job['cancel'].set()
        return self.status(body)
    def close(self):
        with self.lock:
            if self.job:self.job['cancel'].set()
    def _work(self,job,body):
        def progress(stage,fraction):
            with self.lock:job.update(stage=stage,progress=round(fraction*100),state='running' if stage=='Simulating' else 'loading')
        try:
            dataset=self.loader(self.terminal,self.api_lock,body,job['cancel'],progress)
            if body.get('kind')=='strategy':
                from strategy_backtest import simulate_strategy
                result=simulate_strategy(dataset,body,job['cancel'],progress)
            else:result=simulate(dataset,body,job['cancel'],progress)
            if job['cancel'].is_set():raise Cancelled('Backtest cancelled.')
            with self.lock:job.update(state='done',stage='Complete',progress=100,result=result)
        except Exception as error:
            with self.lock:job.update(state='cancelled' if isinstance(error,Cancelled) else 'error',error=str(error),stage='Cancelled' if isinstance(error,Cancelled) else 'Failed')
