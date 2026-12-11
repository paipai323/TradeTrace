"""Single-use Telegram approvals for No Wick limit entries."""
import math
import secrets
import time

from condition_engine import Structure
from no_wick_chart import render_chart
from telegram_positions import ACCOUNT_MENU, TelegramPositions

APPROVAL_SECONDS=300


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

    if levels is None:
        anchor = offer.get('swing')
        if not anchor:
            raise ValueError('No matching BOS-confirmed swing. Enter a stop manually.')
        stop = rounded(anchor - sign * buffer_pips * pip, sign < 0)
        target = None
    else:
        stop, target = levels
    if not math.isfinite(stop) or stop <= 0 or sign * (entry - stop) <= 0:
        raise ValueError('The stop must be on the loss side of the limit entry.')
    if target is None:
        target = rounded(entry + (entry - stop), sign > 0)
    if not math.isfinite(target) or target <= 0 or sign * (target - entry) <= 0:
        raise ValueError('The target must be on the profit side of the limit entry.')
    budget = account.equity * .025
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
        raise ValueError('The minimum broker lot exceeds the 2.5% equity budget.')
    risk = loss(volume)
    if risk > budget + 1e-8:
        raise ValueError('The rounded lots exceed the 2.5% equity budget.')
    reward = mt.order_calc_profit(action, symbol, volume, entry, target)
    if reward is None or not math.isfinite(reward) or reward <= 0:
        raise ValueError('MT5 could not estimate the reward at the target.')
    body = dict(symbol=symbol, side=side, order_kind='LIMIT', price=entry, volume=volume, sl=stop, tp=target)
    return body, dict(price=entry, risk=risk, reward=reward, budget=budget,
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
            monotonic_now=time.monotonic()
            self.offers = {key: value for key, value in self.offers.items()
                           if 0 <= now - value['at'] <= 300 or
                           (value.get('approval') and monotonic_now < value['approval'][3])}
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
                                     swing=swing, entry=signal.get('entry'), chart=chart)
            title = 'DEMO TEST · historical No Wick\n' if context['demo_test'] else ''
            message = f"{title}{signal['symbol']} {signal['timeframe']} · {side} LIMIT\nReview a pending order within 5 minutes."
        photo=None
        if context['demo_test'] and chart:
            try:photo=render_chart(chart)
            except Exception:pass
        m.telegram.trade_message(message, [[('Review trade', 'nw:r:'+code), ('Skip', 'nw:s:'+code)],ACCOUNT_MENU], item['revision'],photo=photo)
        return True

    def review(self, code, offer):
        config = self.monitor.active_config['telegram_orders']
        commands = f"To edit, send /levels {code} SL TP (use auto for a 1:1 TP)."
        offer.pop('approval', None)
        try:
            body, plan = order_plan(self.terminal, offer, config['buffer_pips'], offer.get('levels'))
            preview = self.terminal.preview(body,valid_for=APPROVAL_SECONDS)
            if offer['item'].get('demo_test') and not preview['demo']:
                return 'Demo test cancelled. The current account is live.', []
            request = preview['request']
            if request['price'] != plan['price']:
                return 'The broker preview did not preserve the fixed entry. No order sent.', []
        except ValueError as error:
            return f"{offer['symbol']} {offer['side']} · {error}\n{commands}", [[('Review trade', 'nw:r:'+code), ('Skip', 'nw:s:'+code)]]
        approval = secrets.token_urlsafe(12)
        reviewed_context=dict(offer['item'],at=self.monitor.clock())
        offer['approval'] = (approval, preview, plan, time.monotonic()+APPROVAL_SECONDS,reviewed_context)
        purpose = ('DEMO TEST · historical ' if offer['item'].get('demo_test') else '')+offer['timeframe']+' No Wick'
        title = (f"{'DEMO' if preview['demo'] else 'LIVE'} · {preview['account']} · {preview['server']}\n"
                 f"{offer['side']} LIMIT {offer['symbol']} · {purpose} · {request['volume']:g} lots\n")
        prices = f"Fixed entry {request['price']:g} · SL {request['sl']:g} · TP {request['tp']:g}\n"
        details = (f"🔴 Est. loss {plan['risk']:.2f} {plan['currency']} · 🟢 Est. gain {plan['reward']:.2f} {plan['currency']} "
                   f"(1:{plan['reward']/plan['risk']:.2f}, 2.5% equity budget). Fees and gaps excluded.\n"
                   f"{commands}\nOrder stays open until filled or cancelled. Approval expires in 5 minutes.")
        buttons = [[('Approve & send', 'nw:a:'+code+':'+approval), ('Skip', 'nw:s:'+code)],ACCOUNT_MENU]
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
                    or -loss > min(plan['budget'], account.equity*.025) + 1e-8):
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
        if callback:
            parts = str(callback.get('data', '')).split(':')
            if len(parts) not in (3,4) or parts[0] != 'nw':
                return None
            _, action, code, *rest = parts
            if (action in ('r','s') and rest) or (action=='a' and len(rest)!=1):
                return None
        else:
            parts = str(message.get('text', '')).split()
            if len(parts) != 4 or parts[0] != '/levels':
                return None
            _, code, *rest = parts
            action = 'edit'
        with self.monitor.api_lock, self.monitor.lock:
            if revision != self.monitor.telegram.revision:
                return None
            offer = self.offers.get(code)
            if not offer:
                return 'Alert expired or monitoring/account changed. No order sent.', []
            approval=offer.get('approval')
            context=approval[4] if action in ('a','s') and approval else offer['item']
            if not self.valid(context):
                return 'Alert expired or monitoring/account changed. No order sent.', []
            if action == 's':
                self.offers.pop(code)
                return 'Skipped. No order sent.', []
            if action == 'r':
                return self.review(code, offer)
            if action == 'a':
                return self.approve(code, offer, rest[0])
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
                    if charts:
                        try:photo=render_chart(charts[0])
                        except Exception:pass  # Keep exact prices in the text fallback.
                    m.telegram.trade_message(message,buttons,revision,photo=photo)
