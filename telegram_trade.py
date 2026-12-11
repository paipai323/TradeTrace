"""Single-use Telegram approvals for No Wick market entries."""
import math
import secrets
import time

from condition_engine import Structure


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
                pivot = next((p for p in reversed(pivots) if p['time'] > event['swing_time']), None)
                if pivot:
                    result = pivot['price']
    return result


def order_plan(terminal, offer, buffer_pips, levels=None):
    mt, account = terminal.connection(trading=True)
    symbol, side = offer['symbol'], offer['side']
    info, tick = mt.symbol_info(symbol), mt.symbol_info_tick(symbol)
    if info is None or tick is None or not terminal.fresh_quote(tick, symbol, account):
        raise ValueError('Fresh broker quotes are unavailable. Try Review trade again.')
    entry = tick.ask if side == 'BUY' else tick.bid
    sign = 1 if side == 'BUY' else -1
    unit, point = info.trade_tick_size, info.point
    if not all(math.isfinite(x) and x > 0 for x in
               (tick.bid, tick.ask, unit, point, info.volume_min, info.volume_max, info.volume_step, account.equity)) or tick.bid > tick.ask:
        raise ValueError('Broker quote, contract or equity is unavailable.')
    pip = point * (10 if info.digits in (3, 5) else 1)

    def rounded(value, upward):
        ticks = value / unit
        return round((math.ceil(ticks - 1e-8) if upward else math.floor(ticks + 1e-8)) * unit, info.digits)

    if levels is None:
        anchor = offer.get('swing')
        if not anchor:
            raise ValueError('No matching BOS-confirmed swing. Enter a stop manually.')
        stop = rounded(anchor - sign * buffer_pips * pip, sign < 0)
        target = None
    else:
        stop, target = levels
    if not math.isfinite(stop) or stop <= 0 or sign * (entry - stop) <= 0:
        raise ValueError('The stop must be on the loss side of the current quote.')
    if target is None:
        target = rounded(entry + (entry - stop), sign > 0)
    if not math.isfinite(target) or target <= 0 or sign * (target - entry) <= 0:
        raise ValueError('The target must be on the profit side of the current quote.')
    budget = account.equity * .025
    action = mt.ORDER_TYPE_BUY if side == 'BUY' else mt.ORDER_TYPE_SELL
    adverse = entry + sign * 20 * point

    def loss(volume, from_price):
        value = mt.order_calc_profit(action, symbol, volume, from_price, stop)
        if value is None or not math.isfinite(value) or value >= 0:
            raise ValueError('MT5 could not estimate the loss at the stop.')
        return -value

    minimum_loss = loss(info.volume_min, adverse)
    raw = min(info.volume_max, budget * info.volume_min / minimum_loss)
    volume = round(math.floor(raw / info.volume_step + 1e-9) * info.volume_step, 8)
    if volume < info.volume_min or loss(volume, adverse) > budget + 1e-8:
        raise ValueError('The minimum broker lot exceeds the 2.5% equity budget.')
    risk = loss(volume, entry)
    reward = mt.order_calc_profit(action, symbol, volume, entry, target)
    if reward is None or not math.isfinite(reward) or reward <= 0:
        raise ValueError('MT5 could not estimate the reward at the target.')
    body = dict(symbol=symbol, side=side, order_kind='MARKET', volume=volume, sl=stop, tp=target)
    return body, dict(price=entry, risk=risk, reward=reward, adverse_loss=loss(volume, adverse), budget=budget,
                      currency=account.currency, equity=account.equity)


class TelegramTradeApprovals:
    def __init__(self, monitor, terminal):
        self.monitor = monitor
        self.terminal = terminal
        self.offers = {}
        self.offset = None
        self.poll_revision = None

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
            return same_identity(context, offer['context']) and context.get('broker_connected', True)
        except Exception:
            return False

    def offer(self, item, signal):
        m = self.monitor
        with m.api_lock, m.lock:
            if not self.valid(item):
                return
            now = m.clock()
            self.offers = {key: value for key, value in self.offers.items() if 0 <= now - value['at'] <= 300}
            if len(self.offers) >= 100:
                return
            code = secrets.token_urlsafe(9)
            side = 'BUY' if signal['direction'] == 'BULL' else 'SELL'
            chart = signal.get('chart') or {}
            swing = confirmed_swing(chart.get('bars', []), side)
            self.offers[code] = dict(item={key: item[key] for key in ('generation','revision','at','context')},
                                     at=item['at'], symbol=signal['symbol'], side=side, timeframe=signal['timeframe'],
                                     swing=swing)
            message = f"{signal['symbol']} {signal['timeframe']} · {side}\nReview a market order within 5 minutes."
        m.telegram.trade_message(message, [[('Review trade', 'nw:r:'+code), ('Skip', 'nw:s:'+code)]], item['revision'])

    def review(self, code, offer):
        config = self.monitor.active_config['telegram_orders']
        commands = f"To edit, send /levels {code} SL TP (use auto for a 1:1 TP)."
        offer.pop('approval', None)
        try:
            body, plan = order_plan(self.terminal, offer, config['buffer_pips'], offer.get('levels'))
            preview = self.terminal.preview(body)
            request = preview['request']
            if request['price'] != plan['price']:
                return 'Quote changed while building the order. Tap Review trade again.', [[('Review trade', 'nw:r:'+code)]]
        except ValueError as error:
            return f"{offer['symbol']} {offer['side']} · {error}\n{commands}", [[('Review trade', 'nw:r:'+code), ('Skip', 'nw:s:'+code)]]
        approval = secrets.token_urlsafe(12)
        offer['approval'] = (approval, preview, plan, time.monotonic()+60)
        text = (f"{'DEMO' if preview['demo'] else 'LIVE'} · {preview['account']} · {preview['server']}\n"
                f"{offer['side']} {offer['symbol']} · {offer['timeframe']} No Wick · Market\n"
                f"Quote {request['price']:g} · {request['volume']:g} lots\n"
                f"SL {request['sl']:g} · TP {request['tp']:g}\n"
                f"Estimated loss {plan['risk']:.2f} / reward {plan['reward']:.2f} {plan['currency']} (1:{plan['reward']/plan['risk']:.2f})\n"
                f"Risk budget: 2.5% of equity ({plan['budget']:.2f} {plan['currency']}). Estimates exclude fees and gaps.\n"
                f"{commands}\nApproval expires in 60 seconds.")
        return text, [[('Approve & send', 'nw:a:'+code+':'+approval), ('Skip', 'nw:s:'+code)]]

    def approve(self, code, offer, approval_id):
        approval = offer.get('approval')
        if not approval or approval[0] != approval_id:
            return 'This preview was replaced or already used.', []
        del offer['approval']
        _, preview, plan, expires = approval
        if time.monotonic() >= expires:
            return 'Preview expired. Review the current order.', [[('Review trade', 'nw:r:'+code)]]
        consumed = False

        def before_send(request, account):
            nonlocal consumed
            if not self.valid(offer['item']):
                raise ValueError('The alert or MT5 connection changed.')
            if request != preview['request']:
                raise ValueError('Quote or order details changed.')
            mt = self.terminal.bridge.mt
            if getattr(account, 'margin_mode', None) != getattr(mt, 'ACCOUNT_MARGIN_MODE_RETAIL_HEDGING', 2):
                positions = mt.positions_get(symbol=request['symbol'])
                if positions is None or len(positions):
                    raise ValueError('An existing position on this netting account could be changed by this order.')
            info = mt.symbol_info(request['symbol'])
            sign = 1 if offer['side'] == 'BUY' else -1
            adverse = request['price'] + sign * request['deviation'] * info.point
            loss = mt.order_calc_profit(request['type'],request['symbol'],request['volume'],adverse,request['sl'])
            if (not math.isfinite(account.equity) or loss is None or not math.isfinite(loss) or loss >= 0
                    or -loss > min(plan['budget'], account.equity*.025) + 1e-8):
                raise ValueError('The reviewed volume exceeds the current risk budget.')
            self.offers.pop(code, None)
            consumed = True

        try:
            result = self.terminal.submit({'preview':preview['preview']}, reviewed_guard=before_send)
        except Exception:
            if consumed:
                return 'Execution result could not be confirmed. Check MT5 before placing another order.', []
            return 'Order review expired or the quote, account or risk changed. No order sent.', [[('Review trade', 'nw:r:'+code)]]
        result_text = (f"MT5 result {result['retcode']}: {result['comment']}\n"
                       f"Order {result['order']} · deal {result['deal']} · {result['volume']:g} lots at {result['price']:g}")
        return result_text, []

    def handle(self, update, chat_id, revision):
        callback = update.get('callback_query')
        message = callback.get('message', {}) if isinstance(callback, dict) else update.get('message', {})
        sender = callback.get('from', {}) if isinstance(callback, dict) else message.get('from', {})
        chat = message.get('chat', {})
        if chat.get('type') != 'private' or str(chat.get('id')) != chat_id or str(sender.get('id')) != chat_id:
            return None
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
            if not offer or not self.valid(offer['item']):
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
        if not self.enabled() or not m.telegram.status()['configured']:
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
                    m.telegram.trade_message(*result, revision)
