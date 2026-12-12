"""Read-only MT5 history reconstruction. No trading operations."""
from collections import defaultdict
from datetime import datetime, timezone, timedelta
import ctypes
import json
import os
import subprocess
import re
import math
import time
from native_history import NativeHistory, objects
from credentials import KeyStore
from journal import Journal


def recorded_levels(trade, closing_orders, entry_orders, exit_deals):
    """Recover explicit recorded levels, never substitute an execution price."""
    result = {}
    for level in ('sl', 'tp'):
        result[level] = 0
        result[level + '_source'] = 'not recorded'
        for records, source in [(exit_deals, 'exit deal'), (closing_orders, 'closing order')]:
            for record in records:
                value = float(getattr(record, level, 0) or 0)
                if value > 0 and math.isfinite(value):
                    result[level], result[level + '_source'] = value, source
                    break
            if result[level]:
                break
        # Brokers may preserve the trigger in an explicit [sl 123.45] / [tp 123.45]
        # comment even when the Python order SL/TP fields are zero.
        reason = trade.get('reason_code')
        if not result[level] and reason == (4 if level == 'sl' else 5):
            for record in list(exit_deals) + list(closing_orders):
                comment = getattr(record, 'comment', '') or ''
                match = re.fullmatch(r'\s*\[' + level + r'\s+([0-9]+(?:\.[0-9]+)?)\]\s*', comment, re.I)
                if match:
                    value = float(match[1])
                    if value > 0 and math.isfinite(value):
                        result[level], result[level + '_source'] = value, 'broker exit comment'
                        break
        if not result[level]:
            for record in entry_orders:
                value = float(getattr(record, level, 0) or 0)
                if value > 0 and math.isfinite(value):
                    result[level], result[level + '_source'] = value, 'entry order reference'
                    break
        if not result[level] and trade.get('reason_code') == (4 if level == 'sl' else 5):
            result[level + '_source'] = 'trigger confirmed; exact price unavailable'
    return result


def running_terminals():
    """Do not let initialize auto-select an installation that isn't running."""
    if os.name != 'nt':
        raise ValueError('Live MT5 connections require Windows.')
    from ctypes import wintypes
    token = wintypes.HANDLE()
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    security = ctypes.WinDLL('advapi32', use_last_error=True)
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    security.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    security.IsTokenRestricted.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    if not security.OpenProcessToken(kernel.GetCurrentProcess(), 8, ctypes.byref(token)):
        raise ValueError('Cannot verify Windows permissions. Start the replay using Start.cmd in File Explorer.')
    try:
        if security.IsTokenRestricted(token):
            raise ValueError('Replay is running with restricted Windows permissions. Close its console and double-click Start.cmd in File Explorer before connecting.')
    finally:
        kernel.CloseHandle(token)
    command = "@(Get-Process -Name terminal64 -ErrorAction SilentlyContinue | ForEach-Object { $_.Path } | Where-Object { $_ } | Select-Object -Unique) | ConvertTo-Json -Compress"
    try:
        result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command],
            capture_output=True, text=True, timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode:
            raise ValueError('Cannot inspect running MT5 terminals. Run MT5 and replay as the same Windows user.')
        paths = json.loads(result.stdout.strip() or '[]')
        if isinstance(paths, str):
            paths = [paths]
    except (subprocess.SubprocessError, OSError, json.JSONDecodeError):
        raise ValueError('Cannot inspect running MT5 terminals. Open MT5 normally, then run Start.cmd yourself.')
    return paths


def running_terminal_path(requested=''):
    paths = running_terminals()
    requested = requested.strip().strip('"')
    if requested:
        matches = [p for p in paths if os.path.normcase(os.path.abspath(p)) == os.path.normcase(os.path.abspath(requested))]
        if not matches:
            raise ValueError('That terminal is not visible as a running MT5. In Task Manager, right-click the signed-in terminal64.exe and choose Open file location to confirm its executable path. Run both apps as the same Windows user.')
        return matches[0]
    if len(paths) != 1:
        raise ValueError('Open exactly one MT5 installation and sign in, or enter the executable path of the running terminal.')
    return paths[0]


def closed_positions(deals):
    groups = defaultdict(list)
    for d in deals:
        if d.type in (0, 1) and d.position_id:
            groups[d.position_id].append(d)
    result, skipped = [], 0
    for pid, rows in groups.items():
        rows.sort(key=lambda d: (d.time_msc, d.ticket))
        ins = [d for d in rows if d.entry == 0]
        outs = [d for d in rows if d.entry in (1, 3)]
        # V1 deliberately excludes scale-ins, partial closes and reversals.
        if (len(ins) != 1 or len(outs) != 1 or len(rows) != 2
                or abs(ins[0].volume - outs[0].volume) > 1e-8
                or ins[0].type == outs[0].type):
            skipped += 1
            continue
        a, b = ins[0], outs[0]
        result.append(dict(id=str(pid), symbol=a.symbol, side='BUY' if a.type == 0 else 'SELL',
            volume=a.volume, start=a.time_msc, end=b.time_msc, entry=a.price, exit=b.price,
            reason={0: 'Desktop terminal closure', 1: 'Mobile app closure', 2: 'Web platform closure',
                3: 'EA / script closure', 4: 'Stop loss', 5: 'Take profit', 6: 'Stop out',
                7: 'Rollover', 8: 'Variation margin', 9: 'Instrument split',
                10: 'Corporate action'}.get(b.reason, f'Unknown exit reason (code {b.reason})'),
            reason_code=b.reason,
            net=round(sum(d.profit + d.commission + d.swap + getattr(d, 'fee', 0) for d in rows), 2),
            magic=str(getattr(a,'magic',0)),entry_comment=str(getattr(a,'comment','')),order=b.order, entry_order=a.order, entry_deal=str(a.ticket), exit_ticket=str(b.ticket)))
    return sorted(result, key=lambda p: p['end'], reverse=True), skipped


def utc(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc)


class Bridge:
    def __init__(self):
        self.mt = None
        self.trades = {}
        self.stage = 'terminal'
        self.native_levels = {}
        self.direct = None
        self.direct_synced = 0
        self.key_store = KeyStore()
        self.journal = Journal()
        self.journal_account = None

    def connect(self, path=''):
        self.stage = 'terminal'
        path = running_terminal_path(path)
        self.stage = 'connector'
        try:
            import MetaTrader5 as mt
        except ImportError:
            raise ValueError('MT5 connector is missing. Run Install.cmd, then restart the app.')
        if self.mt:
            self.mt.shutdown()
        self.mt = None
        self.trades = {}
        self.native_levels = {}
        self.direct = None
        self.direct_synced = 0
        ok = mt.initialize(path, timeout=15000)
        if not ok:
            raise ValueError(f'Cannot connect to MT5: {mt.last_error()}. Open MT5 and sign in first.')
        self.stage = 'account'
        account = mt.account_info()
        terminal = mt.terminal_info()
        if account is None or not account.login or terminal is None or not terminal.connected:
            mt.shutdown()
            raise ValueError('MT5 has no signed-in account.')
        self.mt = mt
        self.account = account.login
        self.server = account.server
        return dict(currency=account.currency, server=account.server, account=str(account.login), path=path)

    def check(self):
        if not self.mt:
            raise ValueError('Connect to MT5 first.')
        info = self.mt.account_info()
        if info is None or info.login != self.account or (hasattr(self, 'server') and getattr(info, 'server', self.server) != self.server):
            self.trades = {}
            raise ValueError('MT5 account changed or disconnected. Reconnect and load trades again.')

    def switch_saved_account(self, login, server, mode, terminal_path):
        """Switch the already connected MT5 installation using its remembered login."""
        from telegram_accounts import terminal_key
        self.check()
        mt=self.mt
        terminal=mt.terminal_info()
        if terminal is None or terminal_key(terminal.data_path)!=terminal_key(terminal_path):
            raise ValueError('The registered MT5 terminal has changed.')
        try:
            connected=mt.login(int(login),server=server,timeout=8000)
        except Exception:
            connected=False
        account=mt.account_info()
        terminal=mt.terminal_info()
        if (not connected or account is None or terminal is None or not terminal.connected or
                (str(account.login),account.server,account.trade_mode)!=(str(login),server,mode) or
                terminal_key(terminal.data_path)!=terminal_key(terminal_path)):
            raise ValueError('MT5 could not verify the selected account. Sign in to it in MT5 with the password saved.')
        self.account,self.server=account.login,account.server
        self.trades={}
        self.native_levels={}
        self.direct=None
        self.direct_synced=0
        self.journal_account=None

    def history(self, start, end):
        self.stage = 'account'
        self.check()
        self.stage = 'history'
        # Query all available entries so a position opened before the selected period is retained.
        rows = self.mt.history_deals_get(datetime(2000, 1, 1, tzinfo=timezone.utc), end)
        if rows is None:
            raise ValueError(f'History unavailable: {self.mt.last_error()}')
        trades, skipped = closed_positions(rows)
        trades = [t for t in trades if start.timestamp()*1000 <= t['end'] < end.timestamp()*1000]
        self.trades = {t['id']: t for t in trades}
        self.direct_synced = 0
        self.sync_levels()
        for trade in trades:
            native = self.native_levels.get((trade['id'], str(trade['order']), str(trade['end'])))
            if native:
                trade.update(native)
        self.journal_account = self.journal.sync(self.account, self.server, self.mt.account_info().currency, trades)
        return dict(trades=trades, skipped=skipped)

    def sync_condition_trades(self, limit=5):
        """Import closed setup positions without changing date filters or reviews."""
        self.check();account=self.mt.account_info()
        rows=self.journal.unsynced_condition_entries(account.login,account.server)
        if not rows:return dict(imported=0,waiting=0,unsupported=0)
        cursor=getattr(self,'_condition_sync_cursor',0)%len(rows)
        batch=(rows[cursor:]+rows[:cursor])[:limit];self._condition_sync_cursor=(cursor+len(batch))%len(rows)
        imported=waiting=unsupported=0
        for item in batch:
            result=item.get('result') or {}
            if result.get('retcode') not in (10008,10009,10010):continue
            order=int(result.get('order') or 0);deal=int(result.get('deal') or 0);pid=int(item.get('position') or 0)
            if not pid:
                orders=self.mt.history_orders_get(ticket=order) if order else ()
                deals=self.mt.history_deals_get(ticket=deal) if deal else ()
                if orders is None or deals is None:raise ValueError('Setup journal sync: MT5 history unavailable.')
                ids={int(row.position_id) for row in (*orders,*deals) if getattr(row,'position_id',0)}
                if len(ids)!=1:waiting+=1;continue
                pid=ids.pop();self.check();self.journal.link_condition_position(item['id'],account.login,account.server,pid)
            opened=self.mt.positions_get()
            if opened is None:raise ValueError('Setup journal sync: open positions unavailable.')
            if any(int(getattr(row,'identifier',row.ticket))==pid for row in opened):waiting+=1;continue
            deals=self.mt.history_deals_get(position=pid)
            if deals is None:raise ValueError('Setup journal sync: closing history unavailable.')
            trades,_=closed_positions(deals)
            trade=next((trade for trade in trades if trade['id']==str(pid) and int(trade.get('entry_order',0))==order),None)
            if trade is None:unsupported+=1;continue
            self.check()
            current=self.mt.account_info()
            if (current.login,current.server)!=(account.login,account.server):raise ValueError('Account changed during setup journal sync.')
            # Snapshot upsert preserves review text, drafts and screenshots.
            self.journal.sync(account.login,account.server,account.currency,[trade],select_account=False)
            self.trades[trade['id']]=trade;imported+=1
        return dict(imported=imported,waiting=waiting,unsupported=unsupported)

    def replay(self, pid, context_minutes='auto', candle_timeframe='M1', after_minutes=60):
        self.stage = 'account'
        self.check()
        self.stage = 'ticks'
        automatic=context_minutes=='auto'
        if not automatic and context_minutes not in (15, 30, 60, 240, 480, 720, 1440, 4320, 10080):
            raise ValueError('Choose a history period between 15 minutes and 1 week from the menu.')
        durations={'M1':60,'M5':300,'M15':900,'M30':1800,'H1':3600,'H4':14400}
        if candle_timeframe not in durations:
            raise ValueError('Choose M1, M5, M15, M30, H1 or H4 candles.')
        candle_ms=durations[candle_timeframe]*1000
        if after_minutes not in (0, 15, 60, 240, 1440):
            raise ValueError('Choose an after-exit period from the menu.')
        if pid not in self.trades:
            if not pid.isdigit():
                raise ValueError('Invalid position ID.')
            rows = self.mt.history_deals_get(position=int(pid))
            positions, _ = closed_positions(rows or ())
            selected = next((position for position in positions if position['id'] == pid), None)
            if selected is None:
                raise ValueError('This saved position is not available in the connected account history.')
            self.trades[pid] = selected
            self.direct_synced = 0
        trade = self.trades[pid].copy()
        mt = self.mt
        if trade['end'] - trade['start'] > 7 * 86400000:
            raise ValueError('This version supports positions lasting up to 7 days.')
        if not mt.symbol_select(trade['symbol'], True):
            raise ValueError('Symbol is unavailable in this terminal.')
        orders = mt.history_orders_get(ticket=trade['order']) or ()
        entry_orders = ()
        if trade.get('entry_order'):
            entry_orders = mt.history_orders_get(ticket=trade['entry_order']) or ()
        deals = mt.history_deals_get(position=int(pid)) or ()
        exits = [d for d in deals if d.entry in (1, 3) and d.order == trade['order']]
        trade.update(recorded_levels(trade, orders, entry_orders, exits))
        self.sync_levels()
        native = self.native_levels.get((pid, str(trade['order']), str(trade['end'])))
        if native:
            for level in native:
                trade[level] = native[level]
                trade[level + '_source'] = 'direct MT5 position history' if native[level] else 'not set at close (direct MT5)'
        saved = self.journal.saved_levels(self.account, self.server, trade)
        for level, value in saved.items():
            source = trade.get(level + '_source')
            if level not in (native or {}) and (source in ('not recorded', 'entry order reference') or (value and source == 'trigger confirmed; exact price unavailable')):
                trade[level] = value
                trade[level + '_source'] = 'saved TradeTrace reference' if value else 'removed in saved TradeTrace reference'
        points = []
        replay_end = max(trade['end'], min(trade['end'] + after_minutes * 60000, int(time.time() * 1000)))
        cursor, end = utc(trade['start']), utc(replay_end)
        while cursor <= end:
            stop = min(cursor + timedelta(hours=1), end)
            ticks = mt.copy_ticks_range(trade['symbol'], cursor, stop, mt.COPY_TICKS_ALL)
            if ticks is not None:
                for t in ticks:
                    ts = int(t['time_msc'])
                    bid, ask = float(t['bid']), float(t['ask'])
                    if max(trade['start'], int(cursor.timestamp()*1000)) <= ts <= min(replay_end, int(stop.timestamp()*1000)) and bid > 0 and ask > 0:
                        point = [ts, bid, ask]
                        if not points or point != points[-1]:
                            points.append(point)
            if len(points) > 500000:
                raise ValueError('More than 500,000 ticks. This position is too large for this version.')
            if stop == end:
                break
            cursor = stop
        points.sort(key=lambda p: p[0])
        if not points or not any(p[0] <= trade['end'] for p in points):
            raise ValueError('No historical bid/ask ticks available. Replay cannot be reconstructed from this broker.')
        warnings = ['SL/TP lines prefer direct native MT5 position levels, then explicit Python fields, recognized broker trigger comments, or entry-order references. Sources are labeled above. Historical changes cannot be reconstructed, so these are reference lines throughout replay. Floating movement is in price units, not account currency.']
        position_points = [p for p in points if p[0] <= trade['end']]
        if points[0][0] - trade['start'] > 5000 or trade['end'] - position_points[-1][0] > 5000:
            warnings.append('Tick coverage does not reach within 5 seconds of entry or exit.')
        if after_minutes and not any(p[0] > trade['end'] for p in points):
            warnings.append('No after-exit quotes available in this window; the market may be closed or broker history unavailable.')
        elif after_minutes and replay_end - points[-1][0] > 60000:
            warnings.append('After-exit quote coverage ends earlier than requested.')
        gaps = sum(b[0] - a[0] > 60000 for a, b in zip(points, points[1:]))
        if gaps:
            warnings.append(f'{gaps} gaps over 60 seconds; these may include closed market hours or missing ticks.')
        lookback_minutes=(durations[candle_timeframe]//60)*120+4320 if automatic else context_minutes
        context_start = max(0, trade['start'] - lookback_minutes * 60000)
        context = []
        rates = mt.copy_rates_range(trade['symbol'], getattr(mt,'TIMEFRAME_'+candle_timeframe), utc(context_start), utc(trade['start']))
        if rates is not None:
            for bar in rates:
                ms = int(bar['time']) * 1000
                # Only completed pre-entry candles: never reveal post-entry OHLC.
                if context_start <= ms and ms + candle_ms <= trade['start']:
                    context.append([ms, float(bar['open']), float(bar['high']), float(bar['low']), float(bar['close'])])
        context.sort(key=lambda b: b[0])
        if automatic and context:
            context=context[-80:]
            context_start=context[0][0]
        if not context:
            warnings.append(f'No completed {candle_timeframe} candles in this history window. Choose a longer History before entry period or a smaller candle timeframe.')
        elif not automatic and context[0][0] - context_start > candle_ms:
            warnings.append('Pre-entry candle coverage starts later than requested; market hours or missing history may explain the gap.')
        if automatic and context and len(context)<80:
            warnings.append(f'Loaded {len(context)} completed candles; fewer than the automatic 80-candle target were available.')
        return dict(trade=trade, points=points, replay_end=max(trade['end'], points[-1][0]), after_minutes=after_minutes, context=context, context_start=context_start,candle_timeframe=candle_timeframe,candle_ms=candle_ms,context_mode='auto' if automatic else 'manual',
            warnings=warnings, source=f'Broker historical ticks + pre-entry {candle_timeframe} candles; coverage not guaranteed')

    def replay_history(self, pid, account, server, timeframe, direction, boundary):
        self.stage = 'account'
        self.check()
        if str(self.account) != account or self.server != server:
            raise ValueError('Reconnect the replay account to load more history.')
        self.stage = 'ticks'
        periods = {'M1': 60000, 'M5': 300000, 'M15': 900000, 'M30': 1800000, 'H1': 3600000, 'H4': 14400000}
        if timeframe not in periods or direction not in ('earlier', 'later') or type(boundary) is not int:
            raise ValueError('Invalid replay history request.')
        trade = self.trades.get(pid)
        if trade is None:
            raise ValueError('Reopen the closed position to load more history.')
        period = periods[timeframe]
        now = int(time.time() * 1000) // period * period
        symbol = trade['symbol']
        native = getattr(self.mt, 'TIMEFRAME_' + timeframe)
        if direction == 'earlier':
            end = min(boundary, trade['start'])
            if end < period:
                return dict(bars=[], next=None)
            start = 0
            rows = self.mt.copy_rates_from(symbol, native, utc(end - period), 240)
        else:
            start = max(boundary + period - 1, trade['end'] + period - 1) // period * period
            end = min(now, start + max(7 * 86400000, 240 * period))
            if end <= start:
                return dict(bars=[], next=None)
            rows = self.mt.copy_rates_range(symbol, native, utc(start), utc(end - period))
        if rows is None:
            # MT5 reports an out-of-range request as history not found.
            if self.mt.last_error()[0] != -4:
                raise ValueError('MT5 could not load more replay candles. Try panning again.')
            rows = ()
        bars = {}
        for row in rows:
            timestamp = int(row['time']) * 1000
            if start <= timestamp and timestamp + period <= end:
                bars[timestamp] = [timestamp, *(float(row[key]) for key in ('open', 'high', 'low', 'close'))]
        if direction == 'earlier':
            next_boundary = min(bars) if bars else None
        else:
            next_boundary = end if end < now else None
        self.stage = 'account'
        self.check()
        return dict(bars=[bars[key] for key in sorted(bars)], next=next_boundary)

    def connect_native(self, url, key):
        self.stage = 'account'
        self.check()
        self.stage = 'levels'
        client = NativeHistory(url, key)
        client.verify_account(self.account, self.server)
        self.direct = client
        self.direct_synced = 0
        result = self.sync_levels(force=True)
        try:
            self.key_store.save(url, key)
            result['key_saved'] = True
        except (ValueError, OSError):
            result['key_saved'] = False
            result['message'] += ' Connected, but the key could not be saved with Windows encryption.'
        return result

    def connect_all(self, path='', url='http://127.0.0.1:22346/mcp', key=''):
        previous = self.direct
        account = self.connect(path)
        try:
            if key.strip():
                native = self.connect_native(url, key)
            elif previous:
                previous.verify_account(self.account, self.server)
                self.direct = previous
                native = self.sync_levels(force=True)
            else:
                saved = self.key_store.load()
                if saved and saved['url'] == url:
                    native = self.connect_native(saved['url'], saved['key'])
                else:
                    native = dict(state='setup', message='Paste your MT5 API key in Connection settings once. It will be saved with Windows encryption for future starts.', levels=[])
        except ValueError as error:
            native = dict(state='waiting', message=str(error), levels=[])
        return dict(**account, native=native)

    def session_status(self):
        settings = dict(key_saved=False)
        try:
            saved = self.key_store.load()
            if saved:
                settings = dict(key_saved=True, native_url=saved['url'])
        except ValueError as error:
            settings['key_error'] = str(error)
        if not self.mt:
            return dict(connected=False, **settings)
        try:
            self.check()
        except ValueError:
            return dict(connected=False, **settings)
        info = self.mt.account_info()
        return dict(connected=True, currency=info.currency, server=info.server, account=str(info.login), direct=bool(self.direct), **settings)

    def sync_levels(self, force=False):
        if not self.direct:
            return dict(state='setup', message='Connect the built-in MT5 local API for historical SL/TP. No EA, script or export is needed.', levels=[])
        if not self.trades:
            return dict(state='connected', message='Direct MT5 API connected. Load trade history to retrieve SL/TP.', levels=[])
        if force or time.monotonic() - self.direct_synced > 30:
            try:
                self.direct.verify_account(self.account, self.server)
                start = utc(min(t['start'] for t in self.trades.values())) - timedelta(days=1)
                end = utc(max(t['end'] for t in self.trades.values())) + timedelta(days=1)
                payload = self.direct.positions(start, end)
                pending = {}
                for row in objects(payload):
                    pid = row.get('position_id', row.get('position', row.get('identifier', row.get('ticket'))))
                    trade = self.trades.get(str(pid))
                    if not trade or row.get('symbol') != trade['symbol']:
                        continue
                    opening = row.get('price_open', row.get('open_price', row.get('entry_price')))
                    if opening is None or abs(float(opening) - trade['entry']) > max(1e-7, abs(trade['entry'])*1e-9):
                        continue
                    levels = {}
                    for key, aliases in [('sl', ('sl','stop_loss','stoploss')), ('tp', ('tp','take_profit','takeprofit'))]:
                        field = next((alias for alias in aliases if alias in row), None)
                        if field is not None and row[field] is not None:
                            value = float(row[field])
                            if not math.isfinite(value) or value < 0:
                                raise ValueError('MT5 returned an invalid historical level.')
                            levels[key] = value
                    if levels:
                        identity = (str(pid), str(trade['order']), str(trade['end']))
                        if identity in pending and pending[identity] != levels:
                            raise ValueError('MT5 returned conflicting position levels. No levels changed.')
                        pending[identity] = levels
                if not pending:
                    raise ValueError('The direct API returned no matching positions with SL/TP fields. This response format needs verification; no levels were invented or changed.')
                self.native_levels = pending
                self.direct_synced = time.monotonic()
            except (ValueError, OSError, TypeError) as error:
                return dict(state='waiting', message=str(error), levels=[])
        levels = []
        for pid, trade in self.trades.items():
            native = self.native_levels.get((pid, str(trade['order']), str(trade['end'])))
            if native is not None:
                levels.append(dict(id=pid, **native))
        return dict(state='active', levels=levels, message=f'Direct MT5 history: {len(levels)} positions matched. No EA or export.')

    def verify(self, pid):
        self.stage = 'account'
        self.check()
        self.stage = 'verification'
        if pid not in self.trades:
            raise ValueError('Reload history and select a position first.')
        rows = self.mt.history_deals_get(position=int(pid))
        if rows is None:
            raise ValueError('Cannot read the position’s execution records from MT5.')
        reconstructed, _ = closed_positions(rows)
        if len(reconstructed) != 1:
            raise ValueError('Position history has changed or is no longer supported. Reload history.')
        actual = reconstructed[0]
        fields = ['symbol', 'side', 'volume', 'start', 'end', 'entry', 'exit', 'reason', 'net']
        differences = [k for k in fields if actual[k] != self.trades[pid][k]]
        return dict(matches=not differences, differences=differences, position=actual,
            deals=[dict(ticket=str(d.ticket), time=d.time_msc, entry=d.entry, price=d.price,
                volume=d.volume, profit=d.profit, commission=d.commission, swap=d.swap,
                fee=getattr(d, 'fee', 0)) for d in sorted(rows, key=lambda d: (d.time_msc, d.ticket))
                if d.type in (0, 1)],
            note='Compared with a fresh read of MT5 execution history. This checks import consistency; compare the records below with MT5 History for independent confirmation.')
