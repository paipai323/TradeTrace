"""Historical execution of the server strategy with a simulated terminal only."""
import copy
import math
import threading
from backtest import SimTerminal,Cancelled,repeated_summary,_wording
from condition_monitor import ConditionMonitor
from server_strategy import ServerStrategies,ACTIVE

class StrategyTerminal(SimTerminal):
    def submit(self,body):
        if callable(body.get('_before_order_send')):body['_before_order_send']()
        result=super().submit(body)
        return dict(result,order=str(len(self.previews)+int(self.now*1000)),deal='0',operation='open' if self.trade['kind']=='MARKET' else 'pending')

class HistoricalStrategies(ServerStrategies):
    skipped=0
    def _tick(self,row):
        # History gaps are coverage, not evidence that the live server slept.
        row['_last_poll']=self.clock()
        if self.clock()-self.terminal.quote[0]>30:self.skipped+=1;return
        super()._tick(row)

def simulate_strategy(dataset,body,cancel=None,progress=lambda *args:None):
    cancel=cancel or threading.Event();ticks=[tick for tick in dataset['ticks'] if body['start']<=tick[0]<=body['end']]
    if not ticks:raise ValueError('No valid Bid/Ask ticks in the chosen period.')
    if cancel.is_set():raise Cancelled('Backtest cancelled.')
    sim=StrategyTerminal(dict(dataset,ticks=ticks),body);monitor=ConditionMonitor(sim,threading.RLock(),lambda:sim.now)
    engine=HistoricalStrategies(sim,monitor,None);monitor.strategies=engine
    config=copy.deepcopy(body['strategy_config']);config['action']='AUTO' if body['simulate_trade'] else 'ALERT'
    engine.start(dict(request_id='historical-strategy',symbol=body['symbol'],expected_account='1',expected_server=sim.account.server,config=config))
    row=next(iter(engine.records.values()));attempts=[];current=None;seen=set();next_poll=sim.now+2;processed=0
    def capture():
        nonlocal current
        rid=row['state'].get('last_child')
        if not rid or rid in seen:return
        seen.add(rid);run=monitor.runners[rid].run
        current=dict(number=len(attempts)+1,state='running',phase=run['phase'],started=run['started']/1000,ended=sim.now,message=_wording(run['message']),trade=None,events=[dict(event,message=_wording(event['message'])) for event in run['events']],observations=copy.deepcopy(run['observations']),invalidation=None,completed_steps=1,sizing_equity=sim.account.equity)
        if not sim.trade:
            current['state']='conditions_passed' if config['action']=='ALERT' else 'skipped';attempts.append(current);current=None
    def finish():
        nonlocal current
        if current is None or not sim.trade or sim.trade['state'] not in ('closed','expired'):return
        trade=copy.deepcopy(sim.trade);current.update(trade=trade,state=trade['state'],ended=sim.now)
        if trade.get('filled'):current['events'].append(dict(at=int(trade['filled']*1000),type='Simulated fill',message=f"{trade['side']} {trade['volume']} lots at {trade['entry']}."))
        if trade.get('closed'):current['events'].append(dict(at=int(trade['closed']*1000),type='Simulated exit',message=f"{trade['reason']} at {trade['exit']}; net {trade['net']:.2f} {sim.account.currency}."))
        current['events'].sort(key=lambda event:event['at']);attempts.append(current)
        if trade['state']=='closed':sim.cash+=trade['net']
        sim.trade=None;current=None;sim.account.equity=body['equity'] if body.get('equity_mode','fixed')=='fixed' else sim.cash
    def poll(at):
        if cancel.is_set():raise Cancelled('Backtest cancelled.')
        sim.now=at
        if sim.account.equity<=0:
            engine._finish(row,'Simulated equity depleted. No further attempts.');return
        engine.tick();capture();sim.tick_trade();finish();sim.mark_equity()
    for index,quote in enumerate(ticks):
        if index%1000==0:
            if cancel.is_set():raise Cancelled('Backtest cancelled.')
            progress('Simulating',index/len(ticks))
        if sim.trade and sim.trade['state']=='pending' and sim.trade['expires'] and sim.trade['expires']<=quote[0]:
            sim.now=sim.trade['expires'];sim.trade.update(state='expired',message='Simulated pending order expired unfilled.');finish()
        while row['state']['phase'] in ACTIVE and next_poll<quote[0]:
            if next_poll>sim.quote[0]+30:
                engine.skipped+=max(1,math.ceil((quote[0]-next_poll)/2));next_poll=quote[0];break
            poll(next_poll);next_poll+=2
        sim.now=quote[0];sim.quote=quote;sim.tick_trade();finish()
        if row['state']['phase'] in ACTIVE and quote[0]>=next_poll:poll(quote[0]);next_poll=quote[0]+2
        sim.mark_equity();processed=index+1
    while row['state']['phase'] in ACTIVE and next_poll<=body['end']:
        if next_poll>sim.quote[0]+30:engine.skipped+=int((body['end']-next_poll)//2)+1;break
        poll(next_poll);next_poll+=2
    if sim.trade and sim.trade['state']=='pending' and sim.trade['expires'] and sim.trade['expires']<=body['end']:
        sim.now=sim.trade['expires'];sim.trade.update(state='expired',message='Simulated pending order expired unfilled.');finish()
    if current:
        current.update(trade=copy.deepcopy(sim.trade),state=sim.trade['state'] if sim.trade else 'skipped',ended=body['end']);attempts.append(current)
    sim.mark_equity();summary=repeated_summary(attempts);last=attempts[-1] if attempts else dict(trade=None,events=[],observations=[],invalidation=None,completed_steps=0,message='No qualifying signals produced an attempt.')
    state=row['state'];stopped=state['phase']=='stopped';message=_wording(state['message']);gaps=[b[0]-a[0] for a,b in zip(ticks,ticks[1:]) if b[0]-a[0]>30]
    warnings=list(dataset.get('warnings',[]))+[
        'Uses the server BOS/MS strategy engine, including higher-timeframe filtering, fresh signals, exposure blocking, cooldown and the configured per-run attempt limit. No live monitor, broker send or journal is accessible.',
        'Completed candles become available after their UTC frame duration; later candles never enter earlier strategy decisions. The display chart can show later history for review.',
        'Historical silence skips stale quote samples rather than applying live sleep/connection timers. Missing/revised required candle history still stops signal generation. Existing simulated positions/pending orders continue their broker-managed exits/expiry.',
        'Historical Bid/Ask spread and tick fills. Market/SL slippage is adverse; limit/TP use requested levels. Round-trip commission is per lot; swaps, liquidity, margin calls and partial fills are not modeled.',
        'Current broker contract rules and a fixed current profit conversion are used; historical rule/FX changes and broker session calendars are not reconstructed.',
        'This tests the built-in server strategy, not an arbitrary imported EX5 EA. External EAs require MT5 Strategy Tester.'
    ]
    if gaps:warnings.append(f'{len(gaps)} quote gaps over 30 seconds; largest {max(gaps):.1f} seconds.')
    if engine.skipped:warnings.append(f'{engine.skipped} stale two-second samples skipped; no simulated entry used an aged quote.')
    if state['phase']=='finished':warnings.append('Signal generation finished at the configured attempt limit. Existing simulated orders/trades were tracked through the rest of the requested period.')
    if stopped:warnings.append('Signal generation stopped early: '+message)
    if ticks[0][0]>body['start']+5:warnings.append('Simulation began at the first supplied tick after the requested start.')
    if ticks[-1][0]<body['end']-30:warnings.append('Tick coverage ends over 30 seconds before the requested end.')
    curve=sim.curve[::max(1,math.ceil(len(sim.curve)/2000))]
    if sim.curve and (not curve or curve[-1]!=sim.curve[-1]):curve.append(sim.curve[-1])
    return dict(kind='strategy',strategy_config=copy.deepcopy(body['strategy_config']),state='repeated_stopped' if stopped else 'repeated_complete',message=message,repeat=True,equity_mode=body.get('equity_mode','fixed'),attempts=attempts,summary=summary,stopped_early=stopped,stop_reason=message if stopped else '',trade=last['trade'],events=last['events'] or [dict(at=event['at'],type='Strategy event',message=event['message']) for event in state['events']],observations=last['observations'],invalidation=None,completed_steps=last['completed_steps'],total_steps=1,closed_balance=body['equity']+summary['net'],requested_start=body['start'],requested_end=body['end'],effective_start=ticks[0][0],last_tick=ticks[-1][0],processed_ticks=processed,loaded_ticks=len(ticks),currency=dataset['currency'],digits=dataset['spec']['digits'],tick_size=dataset['spec']['trade_tick_size'],initial_equity=body['equity'],max_drawdown=sim.drawdown,max_drawdown_percent=sim.drawdown_percent,equity_curve=curve,chart_bars=[bar for bar in dataset['bars']['M5'] if body['start']-30000<=bar[0]/1000 and bar[0]/1000+300<=body['end']],chart_timeframe='M5',warnings=warnings,settings={},source_action=body['strategy_config']['action'],simulated_execution=body['simulate_trade'],source_account=body.get('expected_account'),source_server=body.get('expected_server'),symbol=body['symbol'],historical_gap_policy='skip_stale_samples',gap_count=len(gaps),largest_gap=max(gaps,default=0),skipped_quote_samples=engine.skipped)
