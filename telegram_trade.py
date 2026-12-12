"""Single-use Telegram approvals for No Wick limit entries."""
import math
import secrets
import time

from condition_engine import Structure
from no_wick_chart import render_chart
from telegram_positions import ACCOUNT_MENU, TelegramPositions

APPROVAL_SECONDS=300
EDIT_FIELDS={'risk':'Risk %','entry':'Entry','sl':'SL','tp':'TP'}


class InvalidTarget(ValueError):
    def __init__(self,suggested):
        super().__init__('The current TP is on the wrong side of the entry.')
        self.suggested=suggested


def confirmed_swing(bars, side):
    structure = Structure()
    direction = 1 if side == 'BUY' else -1
    result = None
    for bar in bars:
        for event in structure.push(bar):
            if event['type'] != 'BOS':
                if event['direction'] != direction:
                    result = None
                continue
            if event['direction'] == direction:
                pivots = structure.lows if direction == 1 else structure.highs
                if pivots:
                    result = pivots[-1]['price']
    return result


def order_plan(terminal, offer, buffer_pips, levels=None):
    mt, account = terminal.connection(trading=True)
    symbol, side = offer['symbol'], offer['side']
    info, tick = mt.symbol_info(symbol), mt.symbol_info_tick(symbol)
    if info is None or tick is None or not terminal.fresh_quote(tick, symbol, account):
        raise ValueError('Fresh broker quotes are unavailable. Try Review trade again.')
    quote = tick.ask if side == 'BUY' else tick.bid
    sign = 1 if side == 'BUY' else -1
    unit, point = info.trade_tick_size, info.point
    if not all(math.isfinite(x) and x > 0 for x in
               (tick.bid, tick.ask, unit, point, info.volume_min, info.volume_max, info.volume_step, account.equity)) or tick.bid > tick.ask:
        raise ValueError('Broker quote, contract or equity is unavailable.')
    pip = point * (10 if info.digits in (3, 5) else 1)

    def rounded(value, upward):
        ticks = value / unit
        return round((math.ceil(ticks - 1e-8) if upward else math.floor(ticks + 1e-8)) * unit, info.digits)

    distance = info.trade_stops_level * point
    entry = offer.get('entry')
    if not isinstance(entry,(int,float)) or not math.isfinite(entry) or entry <= 0:
        raise ValueError('The No Wick candle open is unavailable.')
    gap = sign * (quote - entry)
    if gap <= 0 or gap + unit * 1e-6 < distance:
        raise ValueError(f'The {side.lower()} limit at {entry:g} is too close to the current quote or is already crossed.')

    stop,target=levels or (None,None)
    if stop is None:
        anchor = offer.get('swing')
        if not anchor:
            raise ValueError('No matching BOS-confirmed swing. Enter a stop manually.')
        stop = rounded(anchor - sign * buffer_pips * pip, sign < 0)
    if not math.isfinite(stop) or stop <= 0 or sign * (entry - stop) <= 0:
        raise ValueError('The stop must be on the loss side of the limit entry.')
    suggested=rounded(entry + (entry - stop), sign > 0)
    if target is None:
        target = suggested
    if not math.isfinite(target) or target <= 0 or sign * (target - entry) <= 0:
        raise InvalidTarget(suggested if suggested>0 else None)
    risk_percent=offer.get('risk_percent',2.5)
    if not math.isfinite(risk_percent) or not .01<=risk_percent<=100:
        raise ValueError('Enter an equity risk from 0.01% to 100%.')
    budget = account.equity * risk_percent/100
    action = mt.ORDER_TYPE_BUY if side == 'BUY' else mt.ORDER_TYPE_SELL
    def loss(volume):
        value = mt.order_calc_profit(action, symbol, volume, entry, stop)
        if value is None or not math.isfinite(value) or value >= 0:
            raise ValueError('MT5 could not estimate the loss at the stop.')
        return -value

    minimum_loss = loss(info.volume_min)
    raw = min(info.volume_max, budget * info.volume_min / minimum_loss)
    volume = round(math.floor(raw / info.volume_step + 1e-9) * info.volume_step, 8)
    if volume < info.volume_min:
        raise ValueError(f'The minimum broker lot exceeds the {risk_percent:g}% equity budget.')
    risk = loss(volume)
    if risk > budget + 1e-8:
        raise ValueError(f'The rounded lots exceed the {risk_percent:g}% equity budget.')
    reward = mt.order_calc_profit(action, symbol, volume, entry, target)
    if reward is None or not math.isfinite(reward) or reward <= 0:
        raise ValueError('MT5 could not estimate the reward at the target.')
    body = dict(symbol=symbol, side=side, order_kind='LIMIT', price=entry, volume=volume, sl=stop, tp=target)
    return body, dict(price=entry, risk=risk, reward=reward, budget=budget,
                      risk_percent=risk_percent,suggested_tp=suggested if suggested>0 else None,
                      risk_pips=abs(entry-stop)/pip, reward_pips=abs(target-entry)/pip,
                      currency=account.currency, equity=account.equity)


class TelegramTradeApprovals:
    def __init__(self, monitor, terminal):
        self.monitor = monitor
        self.terminal = terminal
        self.offers = {}
        self.offset = None
        self.poll_revision = None
        self.positions = TelegramPositions(monitor,terminal)
        self.account_menu=None

    def enabled(self):
        m = self.monitor
        config = m.active_config or {}
        return bool(not m.shutdown.is_set() and m.running and config.get('telegram_orders', {}).get('enabled') and config.get('channels', {}).get('telegram'))

    def valid(self, offer):
        from no_wick_alerts import same_identity
        m = self.monitor
        now = m.clock()
        if not (self.enabled() and offer['generation'] == m.generation and offer['revision'] == m.telegram.revision
                and 0 <= now - offer['at'] <= 300 and m.last_tick is not None and 0 <= now - m.last_tick <= 30):
            return False
        try:
            context = m.feed.context(False)
            if offer.get('demo_test') and not self.is_demo():
                return False
            return same_identity(context, offer['context']) and context.get('broker_connected', True)
        except Exception:
            return False

    def is_demo(self):
        mt, account = self.terminal.connection()
        return account.trade_mode == mt.ACCOUNT_TRADE_MODE_DEMO

    def offer(self, item, signal):
        m = self.monitor
        with m.api_lock, m.lock:
            if not self.valid(item):
                return
            now = m.clock()
            self.offers = {key: value for key, value in self.offers.items()
                           if 0 <= now - value.get('review_context',value['item'])['at'] <= APPROVAL_SECONDS}
            if len(self.offers) >= 100:
                return
            code = secrets.token_urlsafe(9)
            side = 'BUY' if signal['direction'] == 'BULL' else 'SELL'
            chart = signal.get('chart') or {}
            swing = confirmed_swing(chart.get('bars', []), side)
            context = {key: item[key] for key in ('generation','revision','at','context')}
            context['demo_test'] = bool(item.get('demo_test'))
            self.offers[code] = dict(item=context,
                                     at=item['at'], symbol=signal['symbol'], side=side, timeframe=signal['timeframe'],
                                     swing=swing, entry=signal.get('entry'), chart=chart, source_signal=dict(signal))
            title = 'DEMO TEST · historical No Wick\n' if context['demo_test'] else ''
            message = f"{title}{signal['symbol']} {signal['timeframe']} · {side} LIMIT\nReview a pending order within 5 minutes."
        photo=None
        if context['demo_test'] and chart:
            try:photo=render_chart(chart)
            except Exception:pass
        m.telegram.trade_message(message, [[('Review trade', 'nw:r:'+code), ('Skip', 'nw:s:'+code)],ACCOUNT_MENU], item['revision'],photo=photo)
        return True

    def edit_buttons(self,code,suggested=None):
        buttons=[[(EDIT_FIELDS[field],f'nw:f:{code}:{field}') for field in ('risk','entry')],
                 [(EDIT_FIELDS[field],f'nw:f:{code}:{field}') for field in ('sl','tp')]]
        if suggested is not None:
            buttons.append([('Use 1:1 TP',f'nw:t:{code}')])
        return buttons

    def pick_account(self, code=None, offer=None):
        from no_wick_alerts import same_identity
        m=self.monitor
        if not self.positions.enabled():
            return 'Enable Telegram order approvals in TradeTrace first.', []
        try:
            mt,account,_=self.positions.account()
            context=m.feed.context(False)
        except Exception:
            return 'Connect TradeTrace to MT5 to choose an account.', []
        registry=getattr(m,'telegram_accounts',None)
        profiles=registry.matching(context) if registry else {}
        demo_only=bool(offer and offer['item'].get('demo_test'))
        choices={key:row for key,row in profiles.items() if not same_identity(context,row)
                 and (not demo_only or row['mode']==mt.ACCOUNT_TRADE_MODE_DEMO)}
        if not choices and offer is not None:
            offer['account_selected']=True
            return self.review(code,offer)
        token=secrets.token_urlsafe(9)
        self.account_menu=dict(token=token,context=context,revision=m.telegram.revision,
                               generation=m.generation,expires=self.monitor.clock()+APPROVAL_SECONDS,offer=code)
        buttons=[]
        if offer is not None:
            buttons.append([(f'Use current · {self.positions.account_title(mt,account)}',f'ac:{token}:current')])
        for profile_id,row in choices.items():
            mode={0:'DEMO',1:'CONTEST',2:'LIVE'}[row['mode']]
            buttons.append([(f"{mode} · {row['account']} · {row['server']}"[:64],f'ac:{token}:{profile_id}')])
        if not choices:
            return (f'{self.positions.account_title(mt,account)} · Current account\n'
                    'No other accounts are registered for this terminal. Sign in to the other account, reconnect '
                    'TradeTrace and use Register current MT5 account in No Wick Alerts.'),[ACCOUNT_MENU]
        return (f'{self.positions.account_title(mt,account)} · Current account\n'
                'Choose an account to switch this terminal. The current account will stay available in the picker. '
                'No order is placed by switching.'),buttons+[ACCOUNT_MENU]

    def select_account(self, token, profile_id):
        from no_wick_alerts import same_identity
        m=self.monitor;menu=self.account_menu
        if (not self.positions.enabled() or not menu or menu['token']!=token or menu['revision']!=m.telegram.revision
                or menu['generation']!=m.generation or self.monitor.clock()>=menu['expires']):
            return 'Account menu expired. Use /accounts or open the alert again.', []
        try:
            _,account,(login,server,path,mode)=self.positions.account()
            current=dict(account=login,server=server,terminal_data_path=path)
        except Exception:return 'Connect TradeTrace to MT5 first.', []
        if not same_identity(current,menu['context']):
            return 'MT5 account changed. Open a fresh account menu.', []
        code=menu['offer'];offer=self.offers.get(code) if code else None
        if code and (not offer or not self.valid(offer.get('review_context',offer['item']))):
            return 'Order review expired. Wait for a fresh alert.', []
        if profile_id=='current' and offer:
            self.account_menu=None
            offer['account_selected']=True
            return self.review(code,offer)
        registered=m.telegram_accounts.matching(current)
        profile=registered.get(profile_id)
        if not profile or (offer and offer['item'].get('demo_test') and profile['mode']!=0):
            return 'This account is not available for this review.', []
        if not any(same_identity(current,row) for row in registered.values()):
            # Enrollment of the verified source preserves a return path even
            # when the user only registered the destination account.
            try:m.telegram_accounts.save(current,mode)
            except (OSError,ValueError):
                return 'TradeTrace could not remember the current account. MT5 was not switched.', []
        self.account_menu=None
        self.offers.clear()
        self.positions.selections.clear()
        self.positions.reviews.clear()
        self.positions.order_selections.clear()
        self.positions.cancellations.clear()
        self.terminal.previews.clear()
        try:context=m.switch_telegram_account(profile)
        except ValueError as error:return f'{error} No order sent.', [ACCOUNT_MENU]
        mode={0:'DEMO',1:'CONTEST',2:'LIVE'}[profile['mode']]
        message=f"MT5 switched to {mode} · {profile['account']} · {profile['server']}."
        if m.phase=='running':message+=' No Wick is starting a fresh baseline.'
        elif m.running:message+=f' No Wick is paused: {m.message}'
        else:message+=' No Wick is stopped.'
        buttons=[ACCOUNT_MENU]
        if offer and m.phase=='running':
            new_code=secrets.token_urlsafe(9);now=m.clock()
            new_item=dict(generation=m.generation,revision=m.telegram.revision,at=now,context=context,
                          demo_test=offer['item'].get('demo_test',False))
            self.offers[new_code]=dict(item=new_item,at=now,side=offer['side'],symbol=offer['source_signal']['symbol'],
                                     timeframe=offer['timeframe'],source_signal=offer['source_signal'],
                                     account_selected=True,rebuild_signal=True)
            buttons.insert(0,[('Review trade',f'nw:r:{new_code}')])
        return message,buttons

    def review(self, code, offer):
        config = self.monitor.active_config['telegram_orders']
        offer.pop('approval', None)
        offer.pop('prompt', None)
        if offer.get('rebuild_signal'):
            try:signal=self.monitor.feed.review_signal_on_account(offer['source_signal'])
            except ValueError as error:
                return f'{error} No order sent.', [[('Review trade',f'nw:r:{code}')],ACCOUNT_MENU]
            chart=signal['chart']
            offer.update(symbol=signal['symbol'],entry=signal['entry'],chart=chart,
                         swing=confirmed_swing(chart['bars'],offer['side']),rebuild_signal=False)
        suggested=None
        try:
            body, plan = order_plan(self.terminal, offer, config['buffer_pips'], offer.get('levels'))
            suggested=plan['suggested_tp']
            preview = self.terminal.preview(body,valid_for=APPROVAL_SECONDS)
            context=offer['item']['context']
            if (str(preview['account']),preview['server'])!=(context['account'],context['server']):
                return 'MT5 switched accounts during review. No order sent.', []
            if offer['item'].get('demo_test') and not preview['demo']:
                return 'Demo test cancelled. The current account is live.', []
            request = preview['request']
            if request['price'] != plan['price']:
                return 'The broker preview did not preserve the fixed entry. No order sent.', []
        except ValueError as error:
            if isinstance(error,InvalidTarget):suggested=error.suggested
            suggestion=f'\nSuggested 1:1 TP {suggested:g}.' if suggested is not None else ''
            return (f"{offer['symbol']} {offer['side']} · {error}{suggestion}",
                    self.edit_buttons(code,suggested)+[[('Review trade','nw:r:'+code),('Skip','nw:s:'+code)]])
        approval = secrets.token_urlsafe(12)
        reviewed_context=dict(offer['item'],at=self.monitor.clock())
        offer['review_context']=reviewed_context
        offer['approval'] = (approval, preview, plan, time.monotonic()+APPROVAL_SECONDS,reviewed_context)
        offer['levels']=(request['sl'],request['tp'])
        purpose = ('DEMO TEST · historical ' if offer['item'].get('demo_test') else '')+offer['timeframe']+' No Wick'
        title = (f"{'DEMO' if preview['demo'] else 'LIVE'} · {preview['account']} · {preview['server']}\n"
                 f"{offer['side']} LIMIT {offer['symbol']} · {purpose} · {request['volume']:g} lots\n")
        prices = f"Fixed entry {request['price']:g} · SL {request['sl']:g} · TP {request['tp']:g}\n"
        suggestion=f'Suggested 1:1 TP {suggested:g}. ' if suggested is not None else ''
        details = (f"🔴 Est. loss {plan['risk']:.2f} {plan['currency']} · 🟢 Est. gain {plan['reward']:.2f} {plan['currency']} "
                   f"(1:{plan['reward']/plan['risk']:.2f}, {plan['risk_percent']:g}% equity budget). Fees and gaps excluded.\n"
                   f"{suggestion}Order stays open until filled or cancelled. Approval expires in 5 minutes.")
        buttons = [[('Approve & send', 'nw:a:'+code+':'+approval), ('Skip', 'nw:s:'+code)]]+self.edit_buttons(code,suggested)
        if getattr(self.monitor,'telegram_accounts',None):
            buttons.append([('Choose account',f'nw:k:{code}')])
        buttons.append(ACCOUNT_MENU)
        if offer.get('chart'):
            snapshot=dict(offer['chart'], order_levels=dict(entry=request['price'],sl=request['sl'],tp=request['tp']),
                          order_estimate={key:plan[key] for key in ('risk','reward','risk_pips','reward_pips','currency')},
                          demo_test=offer['item'].get('demo_test',False))
            return title+prices+details, buttons, snapshot
        return title+prices+details, buttons

    def approve(self, code, offer, approval_id):
        approval = offer.get('approval')
        if not approval or approval[0] != approval_id:
            return 'This preview was replaced or already used.', []
        del offer['approval']
        _, preview, plan, expires, reviewed_context = approval
        if time.monotonic() >= expires:
            return 'Preview expired. Review the current order.', [[('Review trade', 'nw:r:'+code)]]
        consumed = False

        def before_send(request, account):
            nonlocal consumed
            if not self.valid(reviewed_context):
                raise ValueError('The alert or MT5 connection changed.')
            if request != preview['request']:
                raise ValueError('The fixed entry or other order details changed.')
            mt = self.terminal.bridge.mt
            if offer['item'].get('demo_test') and account.trade_mode != mt.ACCOUNT_TRADE_MODE_DEMO:
                raise ValueError('This test is restricted to demo accounts.')
            if getattr(account, 'margin_mode', None) != getattr(mt, 'ACCOUNT_MARGIN_MODE_RETAIL_HEDGING', 2):
                positions = mt.positions_get(symbol=request['symbol'])
                if positions is None or len(positions):
                    raise ValueError('An existing position on this netting account could be changed by this order.')
            action = mt.ORDER_TYPE_BUY if offer['side'] == 'BUY' else mt.ORDER_TYPE_SELL
            loss = mt.order_calc_profit(action,request['symbol'],request['volume'],request['price'],request['sl'])
            if (not math.isfinite(account.equity) or loss is None or not math.isfinite(loss) or loss >= 0
                    or -loss > min(plan['budget'], account.equity*plan['risk_percent']/100) + 1e-8):
                raise ValueError('The reviewed volume exceeds the current risk budget.')
            self.offers.pop(code, None)
            consumed = True

        try:
            result = self.terminal.submit({'preview':preview['preview']}, reviewed_guard=before_send)
        except Exception as error:
            if consumed:
                return 'Execution result could not be confirmed. Check MT5 before placing another order.', []
            reason = str(error) if isinstance(error,ValueError) else 'MT5 could not validate the pending order.'
            return f'{reason} No order sent.', [[('Review trade', 'nw:r:'+code)]]
        status = 'Pending order accepted' if result['retcode'] in (10008,10009,10010) else 'Pending order rejected'
        result_text = (f"{status} · MT5 {result['retcode']}: {result['comment']}\n"
                       f"Order {result['order']} · requested entry {preview['request']['price']:g}")
        return result_text, [ACCOUNT_MENU]

    def prompt_edit(self,offer,field):
        offer.pop('approval',None)
        prompt=f"{offer['symbol']} {offer['side']} LIMIT · {EDIT_FIELDS[field]}\nReply with the new value (e.g. {'2.5' if field=='risk' else '1.08000'}).\nEdit {secrets.token_urlsafe(6)}"
        offer['prompt']=(field,prompt)
        return prompt,[],dict(force_reply=True)

    def receive_edit(self,code,offer,field,text):
        try:
            value=float(text.removesuffix('%') if field=='risk' else text)
            if not math.isfinite(value) or value<=0 or (field=='risk' and not .01<=value<=100):
                raise ValueError
        except ValueError:
            return self.prompt_edit(offer,field)
        stop,target=offer.get('levels') or (None,None)
        if field=='risk':offer['risk_percent']=value
        elif field=='entry':offer['entry']=value
        elif field=='sl':offer['levels']=(value,target)
        elif field=='tp':offer['levels']=(stop,value)
        return self.review(code,offer)

    def handle(self, update, chat_id, revision):
        callback = update.get('callback_query')
        message = callback.get('message', {}) if isinstance(callback, dict) else update.get('message', {})
        sender = callback.get('from', {}) if isinstance(callback, dict) else message.get('from', {})
        chat = message.get('chat', {})
        if chat.get('type') != 'private' or str(chat.get('id')) != chat_id or str(sender.get('id')) != chat_id:
            return None
        position_command = str(callback.get('data','')) if callback else ''
        if not callback:
            position_command = {'/positions':'pt:list:0','/orders':'pt:orders:0'}.get(str(message.get('text','')).strip(),'')
        if position_command.startswith('pt:'):
            with self.monitor.api_lock,self.monitor.lock:
                if revision != self.monitor.telegram.revision:
                    return None
                return self.positions.handle(position_command)
        if (callback and position_command.startswith('ac:')) or (not callback and str(message.get('text','')).strip()=='/accounts'):
            with self.monitor.api_lock,self.monitor.lock:
                if revision!=self.monitor.telegram.revision or not getattr(self.monitor,'telegram_accounts',None):
                    return None
                if not callback or position_command=='ac:menu':return self.pick_account()
                parts=position_command.split(':')
                if len(parts)==3:return self.select_account(parts[1],parts[2])
                return None
        if callback:
            parts = str(callback.get('data', '')).split(':')
            if len(parts) not in (3,4) or parts[0] != 'nw':
                return None
            _, action, code, *rest = parts
            if (action in ('r','s','t','k') and rest) or (action in ('a','f') and len(rest)!=1):
                return None
        else:
            text=str(message.get('text','')).strip()
            parts=text.split()
            reply=message.get('reply_to_message') or {}
            if len(parts)==4 and parts[0]=='/levels':
                _,code,*rest=parts
                action='edit'
            elif reply.get('from',{}).get('is_bot') is True and reply.get('text'):
                action='reply'
                code=None
                rest=[reply['text'],text]
            else:
                return None
        with self.monitor.api_lock, self.monitor.lock:
            if revision != self.monitor.telegram.revision:
                return None
            if action=='reply':
                code=next((key for key,value in self.offers.items() if (value.get('prompt') or (None,None))[1]==rest[0]),None)
                if not code:return None
            offer = self.offers.get(code)
            if not offer:
                return 'Alert expired or monitoring/account changed. No order sent.', []
            context=offer.get('review_context',offer['item'])
            if not self.valid(context):
                return 'Alert expired or monitoring/account changed. No order sent.', []
            if action == 's':
                self.offers.pop(code)
                return 'Skipped. No order sent.', []
            if action == 'r':
                if getattr(self.monitor,'telegram_accounts',None) and not offer.get('account_selected'):
                    return self.pick_account(code,offer)
                return self.review(code, offer)
            if action=='k' and getattr(self.monitor,'telegram_accounts',None):
                return self.pick_account(code,offer)
            if action == 'a':
                return self.approve(code, offer, rest[0])
            if action=='f' and rest[0] in EDIT_FIELDS:
                return self.prompt_edit(offer,rest[0])
            if action=='reply':
                return self.receive_edit(code,offer,offer['prompt'][0],rest[1])
            if action=='t':
                stop,_=offer.get('levels') or (None,None)
                offer['levels']=(stop,None)
                return self.review(code,offer)
            if action == 'edit':
                try:
                    stop = float(rest[0])
                    target = None if rest[1].lower() == 'auto' else float(rest[1])
                    if not math.isfinite(stop) or stop<=0 or (
                            target is not None and (not math.isfinite(target) or target<=0)):
                        raise ValueError
                except ValueError:
                    return f'Use /levels {code} SL TP with positive prices, or auto for TP.', []
                offer['levels'] = (stop,target)
                return self.review(code, offer)
        return None

    def poll(self):
        m = self.monitor
        if not (self.enabled() or self.positions.enabled()) or not m.telegram.status()['configured']:
            return
        revision = m.telegram.revision
        if revision != self.poll_revision:
            self.offset = None
            self.poll_revision = revision
        chat_id, updates = m.telegram.trade_updates(self.offset, revision)
        for update in updates:
            update_id = update.get('update_id')
            if type(update_id) is not int or self.offset is not None and update_id < self.offset:
                continue
            self.offset = update_id + 1
            callback = update.get('callback_query')
            result = self.handle(update, chat_id, revision)
            if result is not None:
                try:
                    if callback and isinstance(callback.get('id'),str):
                        m.telegram.trade_answer(callback['id'], revision)
                finally:
                    message,buttons,*charts=result
                    photo=None
                    force_reply=bool(charts and charts[0].get('force_reply'))
                    if charts and not force_reply:
                        try:photo=render_chart(charts[0])
                        except Exception:pass  # Keep exact prices in the text fallback.
                    m.telegram.trade_message(message,buttons,revision,photo=photo,force_reply=force_reply)
