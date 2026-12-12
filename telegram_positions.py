"""Review open MT5 positions and pending orders from the private Telegram chat."""
from datetime import datetime, timezone
import math
import secrets
import time

WINDOW_SECONDS = 300
PAGE_SIZE = 6
OPEN_POSITIONS = ('Open positions', 'pt:list:0')
PENDING_ORDERS = ('Pending orders', 'pt:orders:0')
ACCOUNT_MENU = [OPEN_POSITIONS,PENDING_ORDERS,('Accounts','ac:menu')]
ORDER_TYPES = {2:'Buy Limit',3:'Sell Limit',4:'Buy Stop',5:'Sell Stop',6:'Buy Stop Limit',7:'Sell Stop Limit'}


class TelegramPositions:
    def __init__(self, monitor, terminal):
        self.monitor = monitor
        self.terminal = terminal
        self.selections = {}
        self.reviews = {}
        self.order_selections = {}
        self.cancellations = {}

    def enabled(self):
        monitor = self.monitor
        config = getattr(monitor, 'shared_config', None) or monitor.active_config or {}
        return bool(not monitor.shutdown.is_set() and config.get('telegram_orders', {}).get('enabled')
                    and config.get('channels', {}).get('telegram'))

    def account(self):
        mt, account = self.terminal.connection()
        context = self.monitor.feed.context(False)
        if (context.get('account'), context.get('server')) != (str(account.login), account.server) or not context.get('broker_connected', True):
            raise ValueError('TradeTrace is waiting for the connected MT5 account.')
        identity = (str(account.login), account.server, context['terminal_data_path'], account.trade_mode)
        return mt, account, identity

    @staticmethod
    def account_title(mt, account):
        mode = 'DEMO' if account.trade_mode == mt.ACCOUNT_TRADE_MODE_DEMO else 'LIVE'
        return f'{mode} · {account.login} · {account.server}'

    @staticmethod
    def position_key(position):
        return (position.ticket, getattr(position, 'identifier', position.ticket),
                position.symbol, position.type, position.volume)

    @staticmethod
    def side(mt, position):
        return 'BUY' if position.type == mt.POSITION_TYPE_BUY else 'SELL'

    def list_positions(self, page):
        mt, account, identity = self.account()
        positions = mt.positions_get()
        if positions is None:
            raise ValueError('MT5 could not load open positions.')
        self.terminal.bridge.check()
        positions = sorted(positions, key=lambda row: (row.symbol, row.ticket))
        last = max(0, (len(positions)-1)//PAGE_SIZE)
        page = min(last, page)
        start = page*PAGE_SIZE
        title = self.account_title(mt, account)
        if not positions:
            return f'{title}\nNo open positions.', [[('Refresh','pt:list:0'),PENDING_ORDERS]]
        lines = [title, f'Open positions · {len(positions)} · Page {page+1}/{last+1}']
        buttons = []
        now = time.monotonic()
        for position in positions[start:start+PAGE_SIZE]:
            side = self.side(mt, position)
            lines.append(f'{position.symbol} {side} · {position.volume:g} lots · {position.profit:+,.2f} {account.currency} · #{position.ticket}')
            code = secrets.token_urlsafe(9)
            if len(self.selections)>=100:self.selections.pop(next(iter(self.selections)))
            self.selections[code] = (now+WINDOW_SECONDS, identity, self.position_key(position), self.monitor.telegram.revision)
            buttons.append([(f'Close {position.symbol} #{position.ticket}', 'pt:review:'+code)])
        navigation = [('Refresh',f'pt:list:{page}')]
        if page: navigation.insert(0,('Previous',f'pt:list:{page-1}'))
        if page<last: navigation.append(('Next',f'pt:list:{page+1}'))
        return '\n'.join(lines), buttons+[navigation,[PENDING_ORDERS]]

    def review_close(self, code):
        selection = self.selections.get(code)
        if not selection:
            raise ValueError('Position list expired. Open a fresh list.')
        expires, identity, key, revision = selection
        mt, account, current_identity = self.account()
        if time.monotonic()>=expires or current_identity!=identity or revision!=self.monitor.telegram.revision:
            raise ValueError('Position list expired or the MT5 account changed. Open a fresh list.')
        positions = mt.positions_get(ticket=key[0])
        row = next((position for position in positions or () if self.position_key(position)==key),None)
        if not row:
            raise ValueError('This position closed or changed. Open a fresh list.')
        preview = self.terminal.close_preview({'position':str(row.ticket)},valid_for=WINDOW_SECONDS)
        request = preview['request']
        expected_type = mt.ORDER_TYPE_SELL if row.type == mt.POSITION_TYPE_BUY else mt.ORDER_TYPE_BUY
        if ((preview['account'],preview['server'])!=identity[:2] or
                (request['position'],request['symbol'],request['type'],request['volume'])!=(row.ticket,row.symbol,expected_type,row.volume)):
            raise ValueError('The position or account changed during review. Open a fresh list.')
        self.reviews = {token:value for token,value in self.reviews.items() if value[1:3]!=(identity,key)}
        token = secrets.token_urlsafe(12)
        if len(self.reviews)>=100:self.reviews.pop(next(iter(self.reviews)))
        self.reviews[token] = (time.monotonic()+WINDOW_SECONDS, identity, key, revision, preview['preview'])
        text = (f'{self.account_title(mt,account)}\nClose whole position #{row.ticket}\n'
                f'{row.symbol} {self.side(mt,row)} · {row.volume:g} lots\n'
                f'Current floating P/L {row.profit:+,.2f} {account.currency} · Close quote {request["price"]}\n'
                'Market close. The fill price can change. Confirm within 5 minutes.')
        return text, [[('Confirm close','pt:confirm:'+token,'danger'),('Cancel','pt:cancel:'+token)],[OPEN_POSITIONS]]

    def confirm_close(self, code):
        review = self.reviews.pop(code,None)
        if not review:
            raise ValueError('This close review expired, was replaced, or was already used.')
        expires, identity, key, revision, preview = review
        if time.monotonic()>=expires:
            raise ValueError('This close review expired.')
        sending = False

        def final_check(request, account):
            nonlocal sending
            mt,_,current_identity = self.account()
            if not self.enabled() or time.monotonic()>=expires or current_identity!=identity or revision!=self.monitor.telegram.revision:
                raise ValueError('The close review, Telegram connection, or MT5 account changed.')
            position = mt.positions_get(ticket=key[0])
            if not position or not any(self.position_key(row)==key for row in position):
                raise ValueError('The position or its volume changed since review.')
            sending = True

        try:
            result = self.terminal.submit({'preview':preview},reviewed_guard=final_check)
        except Exception as error:
            if sending:
                return 'MT5 did not confirm the outcome. Refresh Open positions before trying again.', [[OPEN_POSITIONS]]
            if isinstance(error,ValueError):
                raise
            raise ValueError('MT5 could not validate this close.') from None
        remaining = result.get('remaining_volume')
        broker = f"MT5 {result['retcode']}: {result['comment']}"
        if result['retcode'] not in (10008,10009,10010):
            message = f'Close rejected for #{key[0]}.'
        elif remaining == 0:
            message = f'Position #{key[0]} closed.'
        elif remaining is None:
            message = f'Close submitted for #{key[0]}. Refresh to verify the result.'
        else:
            message = f'Close submitted for #{key[0]}. {remaining:g} lots remain.'
        return f'{message}\n{broker}', [[OPEN_POSITIONS]]

    @staticmethod
    def order_key(order):
        return (order.ticket,order.symbol,order.type,order.volume_current,order.price_open,
                order.sl,order.tp,order.type_time,order.time_expiration,getattr(order,'price_stoplimit',0),
                getattr(order,'time_setup_msc',0))

    @staticmethod
    def order_details(mt,account,order):
        kind=ORDER_TYPES.get(order.type,'Pending')
        expiry='Good till cancelled' if order.type_time==0 else 'End of broker trading day'
        if order.time_expiration:
            expiry=datetime.fromtimestamp(order.time_expiration,timezone.utc).strftime('%d %b %H:%M')+' broker time'
        stop_limit=order.type in (6,7)
        entry=getattr(order,'price_stoplimit',0) if stop_limit else order.price_open
        entry_text=f'Trigger {order.price_open} → Limit {entry or "—"}' if stop_limit else f'Entry {entry}'
        side=mt.ORDER_TYPE_BUY if order.type in (2,4,6) else mt.ORDER_TYPE_SELL

        def estimate(price):
            if not price:
                return '—'
            if not entry:
                return 'Unavailable'
            try:
                amount=mt.order_calc_profit(side,order.symbol,order.volume_current,entry,price)
                if amount is not None and math.isfinite(amount):
                    return f'{amount:+,.2f} {account.currency}'
            except (TypeError,ValueError,RuntimeError):
                pass
            return 'Unavailable'

        return (f'{order.symbol} {kind} · {order.volume_current:g} lots · #{order.ticket}\n'
                f'{entry_text} · SL {order.sl or "—"} · TP {order.tp or "—"} · {expiry}\n'
                f'🔴 Est. loss at SL {estimate(order.sl)} · 🟢 Est. gain at TP {estimate(order.tp)}')

    def list_orders(self, page):
        mt,account,identity=self.account()
        orders=mt.orders_get()
        if orders is None:
            raise ValueError('MT5 could not load pending orders.')
        self.terminal.bridge.check()
        orders=sorted((order for order in orders if order.type in ORDER_TYPES),key=lambda row:(row.symbol,row.ticket))
        title=self.account_title(mt,account)
        if not orders:
            return f'{title}\nNo pending orders.', [[('Refresh','pt:orders:0'),OPEN_POSITIONS]]
        last=(len(orders)-1)//PAGE_SIZE
        page=min(last,page)
        start=PAGE_SIZE*page
        lines=[title,f'Pending orders · {len(orders)} · Page {page+1}/{last+1}']
        buttons=[]
        now=time.monotonic()
        for order in orders[start:start+PAGE_SIZE]:
            lines.append(self.order_details(mt,account,order))
            token=secrets.token_urlsafe(9)
            if len(self.order_selections)>=100:self.order_selections.pop(next(iter(self.order_selections)))
            self.order_selections[token]=(now+WINDOW_SECONDS,identity,self.order_key(order),self.monitor.telegram.revision)
            buttons.append([(f'Cancel {order.symbol} #{order.ticket}','pt:order-review:'+token)])
        navigation=[('Refresh',f'pt:orders:{page}')]
        if page:navigation.insert(0,('Previous',f'pt:orders:{page-1}'))
        if page<last:navigation.append(('Next',f'pt:orders:{page+1}'))
        lines.append('Estimates before fees and slippage.')
        return '\n\n'.join(lines),buttons+[navigation,[OPEN_POSITIONS]]

    def unchanged_order(self,mt,key):
        orders=mt.orders_get(ticket=key[0])
        order=next((row for row in orders or () if self.order_key(row)==key),None)
        if order is None:
            raise ValueError('The order changed or is no longer pending. If it filled, check Open positions.')
        return order

    def review_cancellation(self,code):
        selection=self.order_selections.get(code)
        if not selection:
            raise ValueError('Pending order list expired. Open a fresh list.')
        expires,identity,key,revision=selection
        mt,account,current_identity=self.account()
        if time.monotonic()>=expires or current_identity!=identity or revision!=self.monitor.telegram.revision:
            raise ValueError('Pending order list expired or the MT5 account changed. Open a fresh list.')
        order=self.unchanged_order(mt,key)
        preview=self.terminal.cancel_preview({'order':str(order.ticket)},valid_for=WINDOW_SECONDS)
        request=preview['request']
        if (preview['account'],preview['server'])!=identity[:2] or (request['order'],request['symbol'])!=(order.ticket,order.symbol):
            raise ValueError('The order or account changed during review.')
        self.cancellations={token:value for token,value in self.cancellations.items() if value[1:3]!=(identity,key)}
        token=secrets.token_urlsafe(12)
        if len(self.cancellations)>=100:self.cancellations.pop(next(iter(self.cancellations)))
        self.cancellations[token]=(time.monotonic()+WINDOW_SECONDS,identity,key,revision,preview['preview'])
        message=(f'{self.account_title(mt,account)}\nCancel pending order\n{self.order_details(mt,account,order)}\n'
                 'Estimates before fees and slippage. Confirm within 5 minutes.')
        return message,[[('Confirm cancellation','pt:order-confirm:'+token,'danger'),('Keep order','pt:order-back:'+token)],ACCOUNT_MENU]

    def confirm_cancellation(self,code):
        review=self.cancellations.pop(code,None)
        if not review:
            raise ValueError('This cancellation review expired, was replaced, or was already used.')
        expires,identity,key,revision,preview=review
        if time.monotonic()>=expires:
            raise ValueError('This cancellation review expired.')
        sending=False

        def final_check(request,account):
            nonlocal sending
            mt,_,current_identity=self.account()
            if not self.enabled() or time.monotonic()>=expires or identity!=current_identity or revision!=self.monitor.telegram.revision:
                raise ValueError('The cancellation review, Telegram connection, or MT5 account changed.')
            if (request.get('order'),request.get('symbol'),request.get('action'))!=(key[0],key[1],mt.TRADE_ACTION_REMOVE):
                raise ValueError('The pending order no longer matches the cancellation review.')
            self.unchanged_order(mt,key)
            sending=True

        try:
            result=self.terminal.submit({'preview':preview},reviewed_guard=final_check)
        except Exception as error:
            if sending:
                return 'MT5 did not confirm the outcome. Refresh Pending orders and Open positions before retrying.',[ACCOUNT_MENU]
            if isinstance(error,ValueError):
                raise
            raise ValueError('MT5 could not validate this cancellation.') from None
        broker=f"MT5 {result['retcode']}: {result['comment']}"
        message=(f'Pending order #{key[0]} cancelled.' if result['retcode']==10009 else
                 f'MT5 did not confirm cancellation for #{key[0]}. Check Pending orders and Open positions.')
        return f'{message}\n{broker}',[ACCOUNT_MENU]

    def handle(self, command):
        if not self.enabled():
            return 'Enable Telegram order approvals in TradeTrace to use Open positions.', []
        parts = command.split(':')
        if len(parts)!=3 or parts[0]!='pt':
            return None
        _, action, code = parts
        if action=='cancel':
            self.reviews.pop(code,None)
            return 'Close cancelled.', [[OPEN_POSITIONS]]
        if action=='order-back':
            self.cancellations.pop(code,None)
            return 'Pending order kept.',[ACCOUNT_MENU]
        try:
            if action=='list' and code.isascii() and code.isdigit() and len(code)<=6:
                return self.list_positions(int(code))
            if action=='review':
                return self.review_close(code)
            if action=='confirm':
                return self.confirm_close(code)
            if action=='orders' and code.isascii() and code.isdigit() and len(code)<=6:
                return self.list_orders(int(code))
            if action=='order-review':
                return self.review_cancellation(code)
            if action=='order-confirm':
                return self.confirm_cancellation(code)
        except ValueError as error:
            if action.startswith('order'):
                return f'{error} No cancellation sent.',[ACCOUNT_MENU]
            return f'{error} No close order sent.', [[OPEN_POSITIONS]]
        return None
