from entry_quality import check_quality, EntryQualitySkipped
"""Local market workspace and single-use market order previews."""
import hashlib
import json
import math
import secrets
import time
from datetime import datetime, timezone, timedelta
from timeframes import NATIVE, interval, aggregate
from quote_clock import QuoteClock


def check_breakout(guard,side,tick):
    if not guard:return
    try:level=float(guard['level'])
    except (KeyError,TypeError,ValueError):raise ValueError('Matching breakout level unavailable.')
    if not math.isfinite(level) or level<=0:raise ValueError('Invalid breakout level.')
    quote=tick.bid if side=='BUY' else tick.ask
    if not (quote>level if side=='BUY' else quote<level):
        raise EntryQualitySkipped(f'Breakout no longer holding: {"Bid" if side=="BUY" else "Ask"} {quote} must remain {"above" if side=="BUY" else "below"} {level}. No order sent.')


class ConditionInvalidated(ValueError):
    def __init__(self,bid):
        self.bid=bid
        super().__init__(f'Setup invalidated at Bid {bid}; no order sent.')


class Terminal:
    def __init__(self, bridge):
        self.bridge = bridge
        self.previews = {}
        self.bulk_close_previews = {}
        self.condition_attempts = {}
        self.quote_clock = QuoteClock()

    def quote_time(self, tick, symbol, account):
        return self.quote_clock.timestamp((str(account.login),account.server,symbol),tick.time,self._order_clock())

    def fresh_quote(self, tick, symbol, account):
        stamp=self.quote_time(tick,symbol,account)
        return math.isfinite(stamp) and -5<=self._order_clock()-stamp<=30

    def broker_offset(self, symbol, account):
        return self.quote_clock.offsets.get((str(account.login),account.server,symbol),0)

    def connection(self, trading=False):
        self.bridge.check()
        mt = self.bridge.mt
        account, terminal = mt.account_info(), mt.terminal_info()
        if account is None or terminal is None or not terminal.connected:
            raise ValueError('MT5 is disconnected.')
        if trading:
            if not account.trade_allowed or not account.trade_expert or not terminal.trade_allowed or terminal.tradeapi_disabled:
                raise ValueError('Enable trading and external Python trading in MT5 settings.')
        return mt, account

    def symbols(self):
        mt, account = self.connection()
        rows = mt.symbols_get()
        if rows is None:
            raise ValueError('Cannot load broker symbols.')
        return dict(symbols=sorted(s.name for s in rows), tradable_symbols=[s.name for s in rows if getattr(s,'trade_mode',4) in (1,2,4)], visible=[s.name for s in rows if s.visible], account=str(account.login), server=account.server,
                    currency=account.currency, demo=account.trade_mode == mt.ACCOUNT_TRADE_MODE_DEMO)

    def quotes(self, body):
        mt, account = self.connection()
        symbols = body.get('symbols', [])
        if not isinstance(symbols, list) or len(symbols) > 40 or not all(isinstance(s, str) and 0 < len(s) <= 128 for s in symbols):
            raise ValueError('Choose up to 40 broker symbols.')
        quotes = {}
        for symbol in dict.fromkeys(symbols):
            info = mt.symbol_info(symbol)
            if info is None:
                continue
            if not info.visible and not mt.symbol_select(symbol, True):
                continue
            tick = mt.symbol_info_tick(symbol)
            if tick is not None and 0 < tick.bid <= tick.ask and math.isfinite(tick.bid) and math.isfinite(tick.ask):
                quotes[symbol] = dict(bid=tick.bid, ask=tick.ask, time=self.quote_time(tick,symbol,account),broker_time=tick.time)
        self.bridge.check()
        return dict(quotes=quotes, account=str(account.login), server=account.server)

    def earlier(self, body):
        """Read a bounded older page without requesting or changing broker exposure."""
        from chart_practice import load_earlier, _closed_at
        symbol, frame, before = body.get('symbol'), body.get('timeframe'), body.get('before')
        if not isinstance(symbol, str) or not 0 < len(symbol) <= 128:
            raise ValueError('Choose a broker symbol.')
        unit, count = interval(frame)
        if type(before) is not int or not 0 < before < int(time.time()):
            raise ValueError('Choose a valid history cursor in the past.')
        if frame in NATIVE:
            result = load_earlier(self, body)
            _, account = self.connection()
            return dict(result, account=str(account.login), server=account.server)
        mt, account = self.connection()
        if mt.symbol_info(symbol) is None or not mt.symbol_select(symbol, True):
            raise ValueError('Select an available broker symbol.')
        end = datetime.fromtimestamp(before, timezone.utc) - timedelta(microseconds=1)
        if unit == 'S':
            start = datetime.fromtimestamp(max(0, before - 1200), timezone.utc)
            rows = mt.copy_ticks_range(symbol, start, end, mt.COPY_TICKS_INFO)
            values = aggregate(rows, frame, ticks=True) if rows is not None else None
        else:
            source = {'M':'M1','H':'H1','D':'D1','W':'W1','MN':'MN1'}[unit]
            rows = mt.copy_rates_from(symbol, getattr(mt, 'TIMEFRAME_' + source), end, min(60000, count * 152))
            values = aggregate(rows, frame) if rows is not None else None
        if values is None:
            raise ValueError('Earlier broker history is unavailable. Try again after MT5 loads history.')
        self.bridge.check()
        candles = [dict(time=int(row[0] / 1000), open=row[1], high=row[2], low=row[3], close=row[4], volume=row[5])
                   for row in values if row[0] / 1000 < before and _closed_at({'time':int(row[0] / 1000)}, frame) <= before][-150:]
        next_before=max(0,before-1200) if unit=='S' and not candles else None
        return dict(candles=candles, exhausted=not candles and (unit!='S' or next_before==0), next_before=next_before, symbol=symbol, timeframe=frame, before=before,
                    account=str(account.login), server=account.server)

    def market(self, body):
        mt, account = self.connection()
        symbol = str(body.get('symbol', ''))
        timeframe = body.get('timeframe', 'M5')
        unit,count = interval(timeframe)
        info = mt.symbol_info(symbol)
        if info is None or not mt.symbol_select(symbol, True):
            raise ValueError('Select an available broker symbol.')
        note = ''
        if unit == 'S':
            end=datetime.now(timezone.utc)
            rates=mt.copy_ticks_range(symbol,end-timedelta(minutes=20),end,mt.COPY_TICKS_INFO)
            bars=aggregate(rates,timeframe,ticks=True) if rates is not None else None
            note='Second candles use broker bid ticks from the last 20 minutes; intervals without ticks are omitted.'
        elif timeframe in NATIVE:
            rates=mt.copy_rates_from_pos(symbol,getattr(mt,'TIMEFRAME_'+timeframe),0,1000)
            bars=[[int(r['time'])*1000,float(r['open']),float(r['high']),float(r['low']),float(r['close']),int(r['tick_volume'])] for r in rates] if rates is not None else None
        else:
            source={'M':'M1','H':'H1','D':'D1','W':'W1','MN':'MN1'}[unit]
            rates=mt.copy_rates_from_pos(symbol,getattr(mt,'TIMEFRAME_'+source),0,min(60000,count*1001+count))
            bars=aggregate(rates,timeframe) if rates is not None else None
            note='Custom interval aggregated from broker '+source+' candles, aligned in UTC; history depends on MT5 coverage.'
        tick = mt.symbol_info_tick(symbol)
        positions = mt.positions_get()
        orders = mt.orders_get()
        if rates is None or tick is None or positions is None or orders is None:
            raise ValueError('Market data or positions unavailable. Check MT5 connection.')
        self.bridge.check()
        fields = ('ticket', 'symbol', 'type', 'volume', 'price_open', 'price_current', 'sl', 'tp', 'profit')
        protection_warning = None
        if getattr(self.bridge, 'journal', None):
            try:
                for position in positions:
                    self.bridge.journal.record_levels(account.login, account.server, position.symbol,
                        position=getattr(position, 'identifier', position.ticket), sl=position.sl, tp=position.tp)
            except Exception:
                protection_warning = 'SL/TP history could not be saved locally.'
        terminal = mt.terminal_info()
        trading_allowed = bool(account.trade_allowed and account.trade_expert and terminal and terminal.connected and terminal.trade_allowed and not terminal.tradeapi_disabled)
        trends = alignment_dashboard(mt, symbol) if body.get('trend_dashboard') is True else None
        quote_time_utc = self.quote_time(tick,symbol,account)
        closed_m5 = None
        if body.get('include_closed_m5') is True:
            try:
                if timeframe == 'M5':
                    row = rates[-2] if len(rates) >= 2 else None
                else:
                    last = mt.copy_rates_from_pos(symbol, mt.TIMEFRAME_M5, 1, 1)
                    row = last[0] if last is not None and len(last) else None
                if row is not None:
                    closed_at = int(row['time']) + 300
                    values = {key: float(row[key]) for key in ('open','high','low','close')}
                    if (0 < closed_at <= tick.time and all(math.isfinite(value) for value in values.values())
                            and values['high'] >= max(values['open'], values['close'])
                            and values['low'] <= min(values['open'], values['close'])):
                        closed_m5 = dict(values, closed_at=closed_at - (tick.time - quote_time_utc))
            except Exception:
                # Optional candle context must not interrupt the order ticket.
                pass
        self.bridge.check()
        return dict(bars=bars, closed_m5=closed_m5, interval_note=note, trend_alignment=trends, trading_allowed=trading_allowed, protection_warning=protection_warning,
                    bid=tick.bid, ask=tick.ask, quote_time=tick.time, quote_time_utc=quote_time_utc, digits=info.digits,
                    tick_size=info.trade_tick_size,point=info.point,stops_distance=info.trade_stops_level*info.point,
                    volume_min=info.volume_min, volume_max=info.volume_max, volume_step=info.volume_step,
                    specified_expiry=bool(int(getattr(info,'expiration_mode',0))&4),
                    balance=account.balance, equity=account.equity, margin_free=account.margin_free,
                    currency=account.currency, account=str(account.login), server=account.server,
                    demo=account.trade_mode == mt.ACCOUNT_TRADE_MODE_DEMO,
                    orders=[dict(ticket=str(o.ticket),symbol=o.symbol,type=o.type,volume=o.volume_current,
                                 price=o.price_open,sl=o.sl,tp=o.tp,expires_at=int(getattr(o,'time_expiration',0)),expires_at_utc=int(getattr(o,'time_expiration',0))-self.broker_offset(o.symbol,account) if getattr(o,'time_expiration',0) else 0) for o in orders],
                    positions=[{k: str(getattr(p,k)) if k == 'ticket' else getattr(p,k) for k in fields} for p in positions])

    def exposure(self, body=None):
        mt,account=self.connection();positions=mt.positions_get();orders=mt.orders_get()
        if positions is None or orders is None:raise ValueError('Cannot read account exposure from MT5.')
        if not math.isfinite(account.equity):raise ValueError('Account equity is unavailable.')
        total=0.;unknown=[];items=[]
        for kind,rows in (('position',positions),('pending',orders)):
            for row in rows:
                ticket=str(row.ticket);sl=float(row.sl or 0);volume=float(row.volume if kind=='position' else row.volume_current)
                side=0 if row.type in (0,2,4,6) else 1
                tick=mt.symbol_info_tick(row.symbol) if kind=='position' else None
                entry=(tick.bid if side==0 else tick.ask) if tick else (getattr(row,'price_stoplimit',0) if row.type in (6,7) else row.price_open)
                if not all(math.isfinite(value) for value in (sl,entry,volume)) or sl<=0 or entry<=0 or volume<=0 or kind=='position' and (tick is None or not self.fresh_quote(tick,row.symbol,account)):unknown.append(dict(ticket=ticket,symbol=row.symbol,kind=kind,reason='Missing stop or quote'));continue
                loss=mt.order_calc_profit(side,row.symbol,volume,entry,sl)
                if loss is None or not math.isfinite(loss):unknown.append(dict(ticket=ticket,symbol=row.symbol,kind=kind,reason='Broker calculation unavailable'));continue
                risk=max(0.,-float(loss));total+=risk;items.append(dict(ticket=ticket,symbol=row.symbol,kind=kind,risk=risk))
        self.bridge.check()
        return dict(account=str(account.login),server=account.server,currency=account.currency,equity=account.equity,risk=total,risk_percent=total/account.equity*100 if account.equity>0 else None,unknown=unknown,items=items,checked_at=time.time(),note='Open positions: additional loss from current quote to SL. Pending: entry to SL. Gross estimate; gaps, costs and slippage excluded. No hedge offsets assumed.')

    def _order_clock(self):return time.time()

    def calculate_condition_plan(self, body):
        """Calculate condition prices and sizing without order checks or review tokens."""
        mt,account=self.connection(trading=True)
        if (str(account.login),account.server)!=(str(body.get('expected_account')),body.get('expected_server')):
            raise ValueError('Condition account changed. Start again.')
        symbol,side=str(body.get('symbol','')),body.get('side')
        info,tick=mt.symbol_info(symbol),mt.symbol_info_tick(symbol)
        if info is None or tick is None or side not in ('BUY','SELL'):
            raise ValueError('Select a valid symbol and side.')
        if not self.fresh_quote(tick,symbol,account) or not (0<tick.bid<=tick.ask):
            raise ValueError('Quote is stale or invalid.')
        settings=body.get('auto_plan')
        if not isinstance(settings,dict):raise ValueError('Automatic trade plan settings are missing.')
        def number(key,low,high):
            try:value=float(settings.get(key))
            except (TypeError,ValueError):raise ValueError('Invalid automatic plan '+key+'.')
            if not math.isfinite(value) or not low<=value<=high:raise ValueError('Invalid automatic plan '+key+'.')
            return value
        risk_percent=number('risk',.01,2);multiple=number('rr',.1,100);buffer=number('buffer',0,1000000)
        if not buffer.is_integer():raise ValueError('SL buffer must be a whole number of broker ticks.')
        sensitivity=number('sensitivity',1,10)
        if not sensitivity.is_integer() or settings.get('timeframe') not in ('M1','M5','M15','M30','H1','H4','D1'):
            raise ValueError('Choose a valid swing timeframe and sensitivity.')
        entry_mode=settings.get('entry')
        if entry_mode not in ('MARKET','RETEST','CONFIRM'):raise ValueError('Choose market or retest limit entry.')
        if not all(math.isfinite(v) and v>0 for v in (info.trade_tick_size,info.point,info.volume_min,info.volume_step,info.volume_max,account.equity)):
            raise ValueError('Broker contract or equity is unavailable.')
        unit=info.trade_tick_size;direction=1 if side=='BUY' else -1
        def rounded(value,up):return round((math.ceil(value/unit-1e-8) if up else math.floor(value/unit+1e-8))*unit,10)
        swing=body.get('stop_swing') or {}
        try:anchor=float(swing['price']);confirmed=float(swing['confirmed_time']);swing_time=float(swing['time'])
        except (KeyError,ValueError,TypeError):raise ValueError('A confirmed stop swing is unavailable.')
        if not all(math.isfinite(v) for v in (anchor,confirmed,swing_time)) or anchor<=0 or not swing_time<confirmed<=tick.time:
            raise ValueError('A valid confirmed stop swing is required.')
        basis=settings.get('stop_basis','SWING')
        if basis not in ('SWING','SIGNAL'):raise ValueError('Invalid stop basis.')
        signal=body.get('signal_candle') or {}
        if basis=='SIGNAL':
            try:low=float(signal['low']);high=float(signal['high']);stamp=float(signal['time'])
            except (KeyError,TypeError,ValueError):raise ValueError('A completed matching BOS/MS signal candle is required for the stop.')
            if not all(math.isfinite(v) for v in (low,high,stamp)) or not 0<low<=high or not 0<stamp<tick.time:raise ValueError('Invalid completed signal candle.')
            anchor=min(anchor,low) if side=='BUY' else max(anchor,high)
        if not isinstance(settings.get('hold_breakout',False),bool):raise ValueError('Invalid breakout holding setting.')
        breakout={'level':body.get('retest_level')} if (settings.get('hold_breakout') or entry_mode=='CONFIRM') and entry_mode in ('MARKET','CONFIRM') else None
        check_breakout(breakout,side,tick)
        stop=rounded(anchor-direction*buffer*unit,side=='SELL')
        expires_at=None
        if entry_mode in ('MARKET','CONFIRM'):entry=tick.ask if side=='BUY' else tick.bid
        else:
            try:entry=rounded(float(body.get('retest_level')),side=='SELL')
            except (ValueError,TypeError,OverflowError):raise ValueError('A matching BOS/MS retest level is unavailable.')
            if not math.isfinite(entry) or entry<=0:raise ValueError('A matching BOS/MS retest level is unavailable.')
            if (side=='BUY' and entry>=tick.ask) or (side=='SELL' and entry<=tick.bid):
                raise ValueError('Retest price has already been reached or is on the wrong side. No stop-order fallback.')
            expiry=number('expiry',1,1440)
            if not expiry.is_integer():raise ValueError('Expiry must be whole minutes.')
            if not int(getattr(info,'expiration_mode',0))&4:raise ValueError('Broker does not support specified pending-order expiry for this symbol.')
            expires_at=int(self._order_clock()+self.broker_offset(symbol,account)+expiry*60)
        adverse=entry+direction*20*info.point if entry_mode in ('MARKET','CONFIRM') else entry
        distance=direction*(adverse-stop)
        if stop<=0 or distance<=0 or direction*(entry-stop)<=0:raise ValueError('Confirmed swing and buffer do not give a valid stop beyond entry.')
        target=rounded(adverse+direction*multiple*distance,side=='BUY')
        if target<=0:raise ValueError('Calculated target is not a valid positive price.')
        order_type=mt.ORDER_TYPE_BUY if side=='BUY' else mt.ORDER_TYPE_SELL
        def loss(volume):
            value=mt.order_calc_profit(order_type,symbol,volume,adverse,stop)
            if value is None or not math.isfinite(value) or value>=0:raise ValueError('Broker risk calculation unavailable or stop is not a loss.')
            return abs(value)
        minimum_loss=loss(info.volume_min);budget=account.equity*risk_percent/100
        raw=min(info.volume_max,budget/minimum_loss*info.volume_min)
        volume=round(math.floor(raw/info.volume_step+1e-9)*info.volume_step,8)
        if volume<info.volume_min:raise ValueError('Minimum lot exceeds the selected risk budget.')
        modeled=loss(volume)
        if modeled>budget+1e-8:raise ValueError('Rounded lots exceed the selected risk budget.')
        reward=mt.order_calc_profit(order_type,symbol,volume,adverse,target)
        if reward is None or not math.isfinite(reward) or reward<=0:raise ValueError('Broker reward calculation unavailable.')
        calculation=dict(entry=entry,modeled_entry=adverse,sl=stop,tp=target,volume=volume,risk_percent=risk_percent,
                         budget=budget,modeled_loss=modeled,modeled_reward=reward,rr=multiple,currency=account.currency,
                         stop_swing=dict(swing),stop_basis=basis,stop_anchor=anchor,signal_candle=dict(signal) if basis=='SIGNAL' else None,hold_breakout=bool(breakout),breakout_level=body.get('retest_level') if breakout else None,buffer_ticks=buffer,expires_at=expires_at,expires_at_utc=expires_at-self.broker_offset(symbol,account) if expires_at else None)
        setup={**(body.get('condition_setup') or {}),'automatic_plan':calculation}
        planned={**body,'condition_entry':True,'condition_risk_auto':True,'condition_risk_percent':risk_percent,
                 'condition_risk_budget':budget,'condition_breakout':breakout,'condition_min_rr':multiple,'condition_setup':setup,
                 'order_kind':'MARKET' if entry_mode in ('MARKET','CONFIRM') else 'LIMIT','price':entry,'sl':stop,'tp':target,'volume':volume}
        if expires_at:planned['condition_expires_at']=expires_at
        planned=json.loads(json.dumps(planned,allow_nan=False))
        return planned,calculation

    def condition_plan(self, body):
        planned,calculation=self.calculate_condition_plan(body)
        result=self.preview(planned);result['calculation']=calculation
        return result

    def plan(self, body):
        """Estimate a hypothetical position; never validates or sends an order."""
        mt,account=self.connection()
        symbol,side=str(body.get('symbol','')),body.get('side')
        info,tick=mt.symbol_info(symbol),mt.symbol_info_tick(symbol)
        if info is None or tick is None or side not in ('BUY','SELL'):
            raise ValueError('Select a valid broker symbol and side.')
        volume,entry,stop,target=[float(body.get(k) or 0) for k in ('volume','entry','stop','target')]
        if not all(math.isfinite(v) and v>0 for v in (volume,entry,stop,target)):
            raise ValueError('Enter positive finite prices and lot volume.')
        direction=1 if side=='BUY' else -1
        if direction*(entry-stop)<=0 or direction*(target-entry)<=0:
            raise ValueError('Stop and target must be on opposite sides of entry.')
        if not info.volume_min<=volume<=info.volume_max or abs(volume/info.volume_step-round(volume/info.volume_step))>1e-7:
            raise ValueError(f'Choose {info.volume_min}–{info.volume_max} lots in steps of {info.volume_step}.')
        action=mt.ORDER_TYPE_BUY if side=='BUY' else mt.ORDER_TYPE_SELL
        risk=mt.order_calc_profit(action,symbol,volume,entry,stop)
        reward=mt.order_calc_profit(action,symbol,volume,entry,target)
        quote=tick.bid if side=='BUY' else tick.ask
        mark=mt.order_calc_profit(action,symbol,volume,entry,quote) if math.isfinite(quote) and quote>0 else None
        if risk is None or reward is None or not math.isfinite(risk) or not math.isfinite(reward):
            raise ValueError('Broker profit calculation unavailable for this plan.')
        self.bridge.check()
        return dict(account=str(account.login),server=account.server,currency=account.currency,risk=abs(risk),reward=reward,
                    mark_to_market=mark if mark is not None and math.isfinite(mark) else None,quote_time=self.quote_time(tick,symbol,account),
                    note='Hypothetical gross estimate; excludes commission, swap and slippage. This is not an open position.')

    def estimate(self, body):
        """Read-only signed P/L for each optional draft protection level."""
        mt,account=self.connection()
        symbol,side=str(body.get('symbol','')),body.get('side')
        info=mt.symbol_info(symbol)
        if info is None or side not in ('BUY','SELL'):raise ValueError('Select a valid symbol and side.')
        volume,entry,sl,tp=[float(body.get(k) or 0) for k in ('volume','entry','sl','tp')]
        if not all(math.isfinite(v) for v in (volume,entry,sl,tp)) or volume<=0 or entry<=0 or min(sl,tp)<0:
            raise ValueError('Enter positive entry and volume, with valid optional SL/TP prices.')
        if not info.volume_min<=volume<=info.volume_max or abs(volume/info.volume_step-round(volume/info.volume_step))>1e-7:
            raise ValueError('Volume must respect the broker lot limits and step.')
        values={}
        for field,price in (('sl',sl),('tp',tp)):
            value=mt.order_calc_profit(mt.ORDER_TYPE_BUY if side=='BUY' else mt.ORDER_TYPE_SELL,symbol,volume,entry,price) if price else None
            if price and (value is None or not math.isfinite(value)):raise ValueError('Broker profit estimate unavailable.')
            values[field]=value
        self.bridge.check()
        return dict(account=str(account.login),server=account.server,currency=account.currency,**values)

    def closed(self, body):
        from core import closed_positions
        mt,account=self.connection()
        end=datetime.now(timezone.utc)
        # Include entries before the display window, so older positions closed
        # recently retain their entry price and opening commission.
        # MT5 can expose broker-local deal timestamps ahead of UTC. Widen the
        # read bound without rebasing the recorded timestamps used for replay.
        deals=mt.history_deals_get(datetime(2000,1,1,tzinfo=timezone.utc),end+timedelta(hours=14))
        if deals is None:raise ValueError('Cannot read closed positions from MT5. Try again.')
        positions,skipped=closed_positions(deals)
        cutoff=(end-timedelta(days=30)).timestamp()*1000
        recent=[p for p in positions if p['end']>=cutoff]
        self.bridge.check()
        if body.get('sync_journal') is True:
            self.bridge.journal.sync(account.login,account.server,account.currency,recent,select_account=False)
        return dict(account=str(account.login),server=account.server,currency=account.currency,positions=recent[:100],
                    note='Last 30 days · up to 100 closed positions · net includes commission, swap and fees. Scale-ins, partial closes and reversals are omitted.')

    def manual_pending_expiry(self,mt,info,body,pending,frozen=None,clock_offset=0):
        value=body.get('pending_expiry')
        if not isinstance(value,dict) or value.get('mode') not in ('GTC','CANDLES'):raise ValueError('Choose Good till cancelled or candle expiry.')
        if value['mode']=='GTC':return None
        if not pending or body.get('condition_entry'):raise ValueError('Candle expiry is only available for manual pending orders.')
        frames={'M1':60,'M5':300,'M15':900,'M30':1800,'H1':3600,'H4':14400,'D1':86400}
        frame=value.get('timeframe');count=value.get('candles')
        if frame not in frames or type(count) is not int or not 1<=count<=1000:raise ValueError('Choose an expiry timeframe and 1–1000 whole candles.')
        if not int(getattr(info,'expiration_mode',0))&4:raise ValueError('Broker does not support specified pending-order expiry for this symbol. Choose Good till cancelled or another symbol.')
        now=self._order_clock()+clock_offset
        if frozen is not None:
            if type(frozen) is not int or frozen<=now:raise ValueError('Pending order expiry has passed. Review again.')
            return frozen
        rows=mt.copy_rates_from_pos(body['symbol'],getattr(mt,'TIMEFRAME_'+frame),0,1)
        if rows is None or len(rows)!=1:raise ValueError('Current broker candle is unavailable. Wait for fresh candle data.')
        try:start=float(rows[0]['time'])
        except (KeyError,TypeError,ValueError):raise ValueError('Current broker candle is invalid.')
        if not math.isfinite(start) or not start.is_integer() or start<=0 or not start<=now<start+frames[frame]:raise ValueError('Current broker candle is stale or invalid. Wait for fresh candle data.')
        return int(start)+frames[frame]*count

    def request(self, body, position=None, pending_order=None, *, broker_check=True, manual_expiration=None):
        if body.get('operation') == 'position-sltp':
            return self.position_request(body)
        if body.get('operation') == 'close':
            return self.close_request(body)
        if body.get('operation') == 'cancel':
            return self.cancel_request(body)
        if body.get('operation') == 'modify':
            return self.modify_request(body)
        mt, account = self.connection(trading=True)
        symbol, side = str(body.get('symbol', '')), body.get('side')
        info, tick = mt.symbol_info(symbol), mt.symbol_info_tick(symbol)
        strategy=((body.get('condition_setup') or {}).get('settings') or {}).get('strategy') or {}
        if strategy.get('execution')=='SERVER':
            positions,orders=mt.positions_get(symbol=symbol),mt.orders_get(symbol=symbol)
            if positions is None or orders is None:raise EntryQualitySkipped('Strategy symbol exposure is unavailable. No order sent.')
            if positions or orders:raise EntryQualitySkipped('Strategy symbol already has a position or pending order. No additional order sent.')
        if body.get('condition_breakout') and body.get('order_kind','MARKET')=='MARKET' and tick:check_breakout(body['condition_breakout'],body.get('side'),tick)
        if info is None or tick is None or side not in ('BUY', 'SELL'):
            raise ValueError('Select a valid symbol and side.')
        if not self.fresh_quote(tick,symbol,account) or not (0 < tick.bid <= tick.ask):
            raise ValueError('Quote is stale or invalid. Wait for a fresh market quote.')
        volume, sl, tp = [float(body.get(k) or 0) for k in ('volume', 'sl', 'tp')]
        if not all(math.isfinite(v) for v in (volume, sl, tp)) or min(sl, tp) < 0:
            raise ValueError('Enter finite, positive prices and volume.')
        if not info.volume_min <= volume <= info.volume_max or abs(volume/info.volume_step-round(volume/info.volume_step)) > 1e-7:
            raise ValueError(f'Volume must be {info.volume_min}–{info.volume_max} lots in steps of {info.volume_step}.')
        for value in (sl, tp):
            if value and abs(value/info.trade_tick_size-round(value/info.trade_tick_size)) > 1e-6:
                raise ValueError('SL/TP must align with the symbol price tick size.')
        distance = info.trade_stops_level * info.point
        kind=body.get('order_kind','MARKET')
        if kind not in ('MARKET','PENDING','LIMIT','STOP') or (position is not None and kind!='MARKET'):
            raise ValueError('Choose Market or Pending.')
        pending=kind!='MARKET'
        price=float(body.get('price') or 0) if pending else tick.ask if side=='BUY' else tick.bid
        if pending:
            if not math.isfinite(price) or price<=0 or abs(price/info.trade_tick_size-round(price/info.trade_tick_size))>1e-6:
                raise ValueError('Pending entry must be a positive price aligned with the broker tick size.')
            quote=tick.ask if side=='BUY' else tick.bid
            if kind=='PENDING':
                if price==quote:raise ValueError('Pending entry must be above or below the current quote.')
                kind='LIMIT' if (side=='BUY' and price<quote) or (side=='SELL' and price>quote) else 'STOP'
            below=(side=='BUY' and kind=='LIMIT') or (side=='SELL' and kind=='STOP')
            gap=quote-price if below else price-quote
            if gap<=0 or gap+info.trade_tick_size*1e-6<distance:
                raise ValueError(f'{side} {kind} entry must be {"below" if below else "above"} the current {"ask" if side=="BUY" else "bid"}, respecting broker stop distance.')
        if body.get('condition_entry'):
            if (str(account.login), account.server) != (str(body.get('expected_account')), body.get('expected_server')):
                raise ValueError('Condition account changed. Start again.')
            guard=body.get('condition_invalidation') or {}
            if not isinstance(guard,dict):raise ValueError('Invalid condition invalidation guard.')
            if guard.get('enabled'):
                level=guard.get('level');direction=guard.get('direction')
                if not isinstance(level,(int,float)) or isinstance(level,bool) or not math.isfinite(level) or level<=0 or direction not in ('BELOW','ABOVE'):raise ValueError('Invalid condition cancellation level.')
                if tick.bid<=level if direction=='BELOW' else tick.bid>=level:raise ConditionInvalidated(tick.bid)
            quality=check_quality(body.get('condition_entry_quality'),price,sl,tp,side,info.point,not pending)
            if quality is not None and isinstance(body.get('condition_setup'),dict):body['condition_setup']['entry_quality_result']=quality
        reference = price if pending else tick.bid if side == 'BUY' else tick.ask
        if side == 'BUY' and ((sl and sl >= reference-distance) or (tp and tp <= reference+distance)):
            raise ValueError('Buy SL must be below bid and TP above bid, respecting broker stop distance.')
        if side == 'SELL' and ((sl and sl <= reference+distance) or (tp and tp >= reference-distance)):
            raise ValueError('Sell SL must be above ask and TP below ask, respecting broker stop distance.')
        filling = mt.ORDER_FILLING_FOK if info.filling_mode & 1 else mt.ORDER_FILLING_IOC if info.filling_mode & 2 else mt.ORDER_FILLING_RETURN
        order_type=getattr(mt,'ORDER_TYPE_'+side+'_'+kind) if pending else mt.ORDER_TYPE_BUY if side=='BUY' else mt.ORDER_TYPE_SELL
        request = dict(action=mt.TRADE_ACTION_PENDING if pending else mt.TRADE_ACTION_DEAL, symbol=symbol, volume=volume,
                       type=order_type,price=price, sl=sl, tp=tp, deviation=20,
                       type_time=mt.ORDER_TIME_GTC, type_filling=mt.ORDER_FILLING_RETURN if pending else filling, comment='TradeTrace close' if position is not None else 'TradeTrace')
        if 'pending_expiry' in body:
            expires=self.manual_pending_expiry(mt,info,body,pending,manual_expiration,self.broker_offset(symbol,account))
            if expires is not None:request['type_time']=mt.ORDER_TIME_SPECIFIED;request['expiration']=expires
        if body.get('condition_expires_at') is not None:
            expires=body['condition_expires_at']
            if not pending or not isinstance(expires,int) or expires<=self._order_clock()+self.broker_offset(symbol,account):raise ValueError('Retest order expiry has passed. Start again.')
            if not int(getattr(info,'expiration_mode',0))&4:raise ValueError('Broker does not support specified pending-order expiry.')
            request['type_time']=mt.ORDER_TIME_SPECIFIED;request['expiration']=expires
        if position is not None:request['position']=position
        if pending_order is not None:
            request=dict(action=mt.TRADE_ACTION_MODIFY,order=pending_order.ticket,symbol=symbol,price=price,sl=sl,tp=tp,
                         type_time=pending_order.type_time,expiration=pending_order.time_expiration)
        if body.get('condition_entry'):
            if not sl or not tp:
                raise ValueError('Condition entries require SL and TP.')
            if body.get('condition_risk_auto'):
                percent=float(body.get('condition_risk_percent',2))
                if not math.isfinite(percent) or not .01<=percent<=100:raise ValueError('Choose .01–100% equity risk.')
                adverse = price if pending and body.get('condition_min_rr') else price + (1 if side == 'BUY' else -1) * 20 * info.point
                loss = mt.order_calc_profit(mt.ORDER_TYPE_BUY if side == 'BUY' else mt.ORDER_TYPE_SELL, symbol, volume, adverse, sl)
                original_budget=float(body.get('condition_risk_budget',account.equity*percent/100))
                budget=min(account.equity*percent/100,original_budget)
                if loss is None or not math.isfinite(loss) or loss>=0 or not math.isfinite(original_budget) or not math.isfinite(budget) or budget<=0 or not math.isfinite(account.equity) or account.equity <= 0 or abs(loss) > budget+1e-8:
                    raise ValueError(f'Current modeled loss exceeds {percent:g}% equity budget or is unavailable. Start again to resize.')
                if body.get('condition_min_rr'):
                    multiple=float(body['condition_min_rr']);direction=1 if side=='BUY' else -1
                    risk=direction*(adverse-sl);reward=direction*(tp-adverse)
                    if not math.isfinite(multiple) or multiple<=0 or risk<=0 or reward/risk+1e-7<multiple:
                        raise ValueError('Price moved beyond the reviewed reward/risk plan. Start again to calculate a new plan.')
        if broker_check:
            checked = mt.order_check(request)
            if checked is None or checked.retcode != 0:
                raise ValueError('Broker order check failed: ' + (checked.comment if checked else str(mt.last_error())))
        return request, account

    def position_request(self, body):
        mt,account=self.connection(trading=True)
        ticket=str(body.get('position',''))
        if not ticket.isdigit() or not 0<int(ticket)<2**64:raise ValueError('Invalid position ticket.')
        positions=mt.positions_get(ticket=int(ticket))
        if positions is None:raise ValueError('Cannot read the position. Check MT5.')
        position=next((p for p in positions if p.ticket==int(ticket)),None)
        if position is None:raise ValueError('This position is no longer open.')
        if position.type not in (mt.POSITION_TYPE_BUY,mt.POSITION_TYPE_SELL):raise ValueError('Unsupported position type.')
        snapshot={k:getattr(position,k) for k in ('symbol','type','volume','price_open','sl','tp')}
        if 'expected' in body and body['expected']!=snapshot:raise ValueError('Position changed since review. Review its current levels again.')
        body['expected']=snapshot
        body['_protection_position'] = getattr(position, 'identifier', position.ticket)
        if not mt.symbol_select(position.symbol,True):raise ValueError('Cannot load the position symbol.')
        info,tick=mt.symbol_info(position.symbol),mt.symbol_info_tick(position.symbol)
        if info is None or tick is None:raise ValueError('Cannot read the position quote.')
        if not self.fresh_quote(tick,position.symbol,account) or not (0<tick.bid<=tick.ask):raise ValueError('Quote is stale or invalid. Wait for a fresh quote.')
        sl,tp=[float(body.get(k) or 0) for k in ('sl','tp')]
        if not all(math.isfinite(v) and v>=0 for v in (sl,tp)):raise ValueError('Enter finite, positive SL/TP prices, or zero to remove.')
        for value in (sl,tp):
            if value and abs(value/info.trade_tick_size-round(value/info.trade_tick_size))>1e-6:raise ValueError('SL/TP must align with the symbol price tick size.')
        buy=position.type==mt.POSITION_TYPE_BUY
        reference=tick.bid if buy else tick.ask
        distance=info.trade_stops_level*info.point
        if (buy and ((sl and sl>=reference-distance) or (tp and tp<=reference+distance))) or (not buy and ((sl and sl<=reference+distance) or (tp and tp>=reference-distance))):
            raise ValueError('SL/TP must be on the correct side of the current closing quote, respecting broker stop distance.')
        request=dict(action=mt.TRADE_ACTION_SLTP,position=position.ticket,symbol=position.symbol,sl=sl,tp=tp)
        checked=mt.order_check(request)
        if checked is None or checked.retcode!=0:raise ValueError('Broker protection check failed: '+(checked.comment if checked else str(mt.last_error())))
        return request,account

    def position_preview(self, body):
        return self.preview(dict(operation='position-sltp',position=str(body.get('position','')),sl=body.get('sl',0),tp=body.get('tp',0)))

    def close_request(self, body):
        mt,account=self.connection(trading=True)
        ticket=str(body.get('position',''))
        if not ticket.isdigit() or not 0<int(ticket)<2**64:
            raise ValueError('Invalid position ticket.')
        positions=mt.positions_get(ticket=int(ticket))
        if positions is None:
            raise ValueError('Cannot read the position. Check MT5 before retrying.')
        position=next((p for p in positions if p.ticket==int(ticket)),None)
        if position is None:
            raise ValueError('This position is no longer open.')
        if position.type not in (mt.POSITION_TYPE_BUY,mt.POSITION_TYPE_SELL):
            raise ValueError('Unsupported position type.')
        if not mt.symbol_select(position.symbol,True):
            raise ValueError('Cannot load the position symbol.')
        # Closing a hedged position must name its exact ticket; an opposite order
        # without this field could open a second position instead.
        return self.request(dict(symbol=position.symbol,
            side='SELL' if position.type==mt.POSITION_TYPE_BUY else 'BUY',volume=position.volume),position=position.ticket)

    def bulk_close_preview(self,body):
        from bulk_close import preview
        return preview(self,body)

    def bulk_close_submit(self,body):
        from bulk_close import submit
        return submit(self,body)

    def close_preview(self, body, *, valid_for=60):
        return self.preview(dict(operation='close',position=str(body.get('position',''))),valid_for=valid_for)

    def cancel_request(self, body):
        mt,account=self.connection(trading=True)
        ticket=str(body.get('order',''))
        if not ticket.isdigit() or not 0<int(ticket)<2**64:raise ValueError('Invalid pending order ticket.')
        orders=mt.orders_get(ticket=int(ticket))
        if orders is None:raise ValueError('Cannot read pending orders. Check MT5 before retrying.')
        order=next((o for o in orders if o.ticket==int(ticket)),None)
        if order is None:raise ValueError('This order is no longer pending. It may have filled; check positions.')
        allowed=(mt.ORDER_TYPE_BUY_LIMIT,mt.ORDER_TYPE_SELL_LIMIT,mt.ORDER_TYPE_BUY_STOP,mt.ORDER_TYPE_SELL_STOP,
                 getattr(mt,'ORDER_TYPE_BUY_STOP_LIMIT',6),getattr(mt,'ORDER_TYPE_SELL_STOP_LIMIT',7))
        if order.type not in allowed:raise ValueError('Unsupported pending order type.')
        request=dict(action=mt.TRADE_ACTION_REMOVE,order=order.ticket,symbol=order.symbol)
        checked=mt.order_check(request)
        if checked is None or checked.retcode!=0:raise ValueError('Broker cancellation check failed: '+(checked.comment if checked else str(mt.last_error())))
        return request,account

    def cancel_preview(self, body, *, valid_for=60):
        return self.preview(dict(operation='cancel',order=str(body.get('order',''))),valid_for=valid_for)

    def modify_request(self, body):
        mt,account=self.connection(trading=True)
        ticket=str(body.get('order',''))
        if not ticket.isdigit() or not 0<int(ticket)<2**64:raise ValueError('Invalid pending order ticket.')
        orders=mt.orders_get(ticket=int(ticket))
        if orders is None:raise ValueError('Cannot read pending order. Check MT5.')
        order=next((o for o in orders if o.ticket==int(ticket)),None)
        if order is None:raise ValueError('Order is no longer pending. Check open positions.')
        kinds={mt.ORDER_TYPE_BUY_LIMIT:('BUY','LIMIT'),mt.ORDER_TYPE_SELL_LIMIT:('SELL','LIMIT'),
               mt.ORDER_TYPE_BUY_STOP:('BUY','STOP'),mt.ORDER_TYPE_SELL_STOP:('SELL','STOP')}
        if order.type not in kinds:raise ValueError('This pending order type cannot be edited here.')
        snapshot={k:getattr(order,k) for k in ('symbol','type','volume_current','price_open','sl','tp','type_time','time_expiration')}
        if 'expected' in body and body['expected']!=snapshot:raise ValueError('Pending order changed since review. Review the current order again.')
        body['expected']=snapshot
        side,kind=kinds[order.type]
        # Keep its broker order type. Crossing the quote requires a new order,
        # rather than silently cancelling and replacing an existing order.
        return self.request(dict(symbol=order.symbol,side=side,order_kind=kind,price=body.get('price'),
                                 sl=body.get('sl',order.sl),tp=body.get('tp',order.tp),volume=order.volume_current),pending_order=order)

    def modify_preview(self, body):
        return self.preview(dict(operation='modify',order=str(body.get('order','')),price=body.get('price'),
                                 sl=body.get('sl',0),tp=body.get('tp',0)))

    def preview(self, body, *, valid_for=60):
        request, account = self.request(body)
        manual_expiration=request.get('expiration') if isinstance(body.get('pending_expiry'),dict) and body['pending_expiry'].get('mode')=='CANDLES' else None
        if 'pending_expiry' in body:body={**body,'pending_expiry':dict(body['pending_expiry'])}
        resolved_kind=body.get('order_kind','MARKET')
        if resolved_kind=='PENDING':
            mt=self.bridge.mt
            resolved_kind='LIMIT' if request['type'] in (mt.ORDER_TYPE_BUY_LIMIT,mt.ORDER_TYPE_SELL_LIMIT) else 'STOP'
            body={**body,'order_kind':resolved_kind}
        if body.get('condition_entry') and body.get('condition_setup') is not None:
            setup=body['condition_setup']
            if not isinstance(setup,dict) or len(json.dumps(setup,allow_nan=False).encode('utf-8'))>60000:
                raise ValueError('Invalid or oversized condition setup snapshot.')
            for field in ('rows','observations'):
                items=setup.get(field,[])
                if not isinstance(items,list) or len(items)>100 or any(not isinstance(item,dict) for item in items):
                    raise ValueError('Invalid condition setup '+field+'.')
            body={**body,'condition_setup':json.loads(json.dumps(setup,allow_nan=False))}
        now = time.monotonic()
        self.previews = {k:v for k,v in self.previews.items() if v['expires'] > now}
        if len(self.previews) >= 100:
            raise ValueError('Too many previews. Wait a minute.')
        key = secrets.token_urlsafe(24)
        self.previews[key] = dict(body=dict(body), request=dict(request), manual_expiration=manual_expiration, account=account.login, server=account.server, trade_mode=account.trade_mode, expires=now+valid_for)
        return dict(preview=key, request=request, expiration_utc=request['expiration']-self.broker_offset(request['symbol'],account) if request.get('expiration') else None, order_kind=resolved_kind, account=str(account.login), server=account.server, demo=account.trade_mode == self.bridge.mt.ACCOUNT_TRADE_MODE_DEMO, expires_in=valid_for)

    def submit(self, body, *, reviewed_guard=None):
        preview = self.previews.pop(str(body.get('preview', '')), None)
        if not preview or preview['expires'] < time.monotonic():
            raise ValueError('Preview expired or already used. Review a new order.')
        operation = preview['body'].get('operation') or ('pending' if preview['body'].get('order_kind','MARKET')!='MARKET' else 'open')
        manual_entry = operation in ('open','pending') and not preview['body'].get('condition_entry')
        checks = body.get('no_wick_checklist') if manual_entry else None
        checklist_keys = {'trend', 'confluence', 'news'}
        if checks is not None and (not isinstance(checks, dict) or not checklist_keys <= checks.keys() <= checklist_keys | {'entry'}
                                   or any(type(value) is not bool for value in checks.values())):
            raise ValueError('Invalid No Wick checklist. Review the order again.')
        readout = body.get('no_wick_m5_readout') if manual_entry else None
        checklist_snapshot = dict(checks) if checks and any(checks.values()) else {}
        if isinstance(readout, str) and readout.startswith('Last closed M5') and len(readout) <= 120:
            checklist_snapshot['m5_readout'] = readout
        request, account = self.request(preview['body'],manual_expiration=preview.get('manual_expiration'))
        if (account.login, account.server, account.trade_mode) != (preview['account'], preview['server'], preview['trade_mode']):
            raise ValueError('Account changed. Review a new order.')
        closing=preview['body'].get('operation')=='close'
        if closing and any(request.get(field)!=preview['request'].get(field) for field in ('position','symbol','type','volume')):
            raise ValueError('Position changed since review. Review the remaining position again.')
        if preview['body'].get('condition_entry'):
            monitor_id=preview['body'].get('condition_monitor_id')
            if monitor_id is not None and (not isinstance(monitor_id,str) or len(monitor_id)!=32):raise ValueError('Invalid condition monitor identifier.')
            key = (account.login, account.server, request['symbol'],monitor_id) if monitor_id else (account.login, account.server, request['symbol'])
            now = time.monotonic()
            if now - self.condition_attempts.get(key, -float('inf')) < 60:
                raise ValueError('This condition setup attempted an entry in the last 60 seconds. Check MT5.')
            self.condition_attempts[key] = now
        final_guard=body.get('_before_order_send')
        if callable(final_guard):final_guard()
        if reviewed_guard is not None:reviewed_guard(request,account)
        protection_stamp = int(time.time()*1000)
        result = self.bridge.mt.order_send(request)
        if result is None:
            raise ValueError('Execution outcome unknown. Check MT5 positions and history before placing another order.')
        remaining=None
        if closing:
            try:
                positions=self.bridge.mt.positions_get(ticket=request['position'])
                if positions is not None:remaining=sum(p.volume for p in positions if p.ticket==request['position'])
            except Exception:
                pass # A failed refresh must never conceal a completed send.
        response = dict(retcode=result.retcode, comment=result.comment, order=str(result.order), deal=str(result.deal),
                    operation=operation,remaining_volume=remaining,expires_at=request.get('expiration'),expires_at_utc=request['expiration']-self.broker_offset(request['symbol'],account) if request.get('expiration') else None,
                    price=result.price, volume=result.volume, requested_price=request.get('price'), order_type=request.get('type'),
                    message='Check MT5 positions/history for final execution status. Do not automatically retry.')
        if result.retcode in (10008,10009,10010) and operation not in ('close','cancel') and getattr(self.bridge, 'journal', None):
            try:
                self.bridge.journal.record_levels(account.login, account.server, request['symbol'],
                    position=preview['body'].get('_protection_position', request.get('position', '')), order=request.get('order') or result.order,
                    sl=request.get('sl', 0), tp=request.get('tp', 0), stamp=protection_stamp)
                response['protection_recorded'] = True
            except Exception:
                # Never turn a completed broker send into an apparent failure/retry.
                response['protection_recorded'] = False
                response['protection_warning'] = 'Order request completed, but SL/TP history could not be saved. Check MT5; do not resend.'
        if preview['body'].get('condition_entry') and result.retcode in (10008,10009,10010):
            try:
                self.bridge.journal.record_condition_entry(
                    hashlib.sha256(str(body.get('preview','')).encode()).hexdigest(),account.login,account.server,account.currency,
                    dict(setup=preview['body'].get('condition_setup') or {}, request=dict(request), result=dict(response),
                         demo=account.trade_mode==self.bridge.mt.ACCOUNT_TRADE_MODE_DEMO))
                response['journal_recorded']=True
            except Exception:
                # A storage failure after order_send must never look like a failed trade or trigger retry.
                response['journal_recorded']=False
                response['journal_warning']='Order request completed, but the setup could not be saved to the journal. Check MT5; do not resend.'
        if checklist_snapshot and result.retcode in (10008,10009,10010):
            try:
                self.bridge.journal.record_no_wick_checklist(account.login, account.server, result.order, result.deal, checklist_snapshot)
                response['no_wick_checklist_saved'] = True
            except Exception:
                response['no_wick_checklist_warning'] = 'Order request completed, but the No Wick checklist could not be saved. Check MT5; do not resend.'
        return response


def alignment_dashboard(mt, symbol):
    """Classify strict wick pivots using closed broker candles."""
    readings = {}
    for frame in ('M1', 'M5', 'M30', 'H1', 'H4', 'D1'):
        trigger = frame == 'M5'
        strength = 4 if trigger else 2
        rates = mt.copy_rates_from_pos(symbol, getattr(mt, 'TIMEFRAME_' + frame), 1, 500)
        if rates is None or len(rates) < (15 if trigger else 5):
            readings[frame] = 'Unavailable'
            continue
        highs, lows = [], []
        for i in range(len(rates) - strength - 1, strength - 1, -1):
            neighbors = [rates[j] for j in range(i-strength, i+strength+1) if j != i]
            high, low = rates[i]['high'], rates[i]['low']
            if len(highs) < 2 and all(high > bar['high'] for bar in neighbors):
                highs.append(high)
            if len(lows) < 2 and all(low < bar['low'] for bar in neighbors):
                lows.append(low)
            if len(highs) == len(lows) == 2:
                break
        reading = 'Unclear'
        if len(highs) == len(lows) == 2:
            minimum = 0
            if trigger:
                minimum = sum(
                    max(bar['high'], prior['close']) - min(bar['low'], prior['close'])
                    for prior, bar in zip(rates[-15:-1], rates[-14:])
                ) / 14 * 0.25
            high_move, low_move = highs[0]-highs[1], lows[0]-lows[1]
            if high_move > 0 and low_move > 0 and min(high_move, low_move) >= minimum:
                reading = 'Bullish'
            elif high_move < 0 and low_move < 0 and min(-high_move, -low_move) >= minimum:
                reading = 'Bearish'
        readings[frame] = reading
    return readings
