"""Load a bounded practice session from closed MT5 candles."""
from datetime import datetime, timezone

from timeframes import NATIVE, SECONDS, interval

CONTEXT_BARS = 150
SESSION_BARS = 300


def _candle(row):
    try:
        volume = int(row['tick_volume'])
    except (KeyError, ValueError, IndexError):
        volume = 0
    return dict(time=int(row['time']), volume=volume,
                **{key: float(row[key]) for key in ('open', 'high', 'low', 'close')})


def _closed_at(row, frame):
    unit, count = interval(frame)
    opened = int(row['time'])
    if unit == 'MN':
        date = datetime.fromtimestamp(opened, timezone.utc)
        month = date.year * 12 + date.month - 1 + count
        return int(datetime(month // 12, month % 12 + 1, 1, tzinfo=timezone.utc).timestamp())
    return opened + int(SECONDS[unit] * count)


def load_earlier(terminal, body):
    symbol, frame, before = body.get('symbol'), body.get('timeframe'), body.get('before')
    if not isinstance(symbol, str) or not 0 < len(symbol) <= 128:
        raise ValueError('Choose a broker symbol.')
    if not isinstance(frame, str) or frame not in NATIVE:
        raise ValueError('Choose a native MT5 timeframe for practice.')
    if type(before) is not int or not 0 < before < int(datetime.now(timezone.utc).timestamp()):
        raise ValueError('Choose a valid history cursor in the past.')
    mt, _ = terminal.connection()
    if mt.symbol_info(symbol) is None or not mt.symbol_select(symbol, True):
        raise ValueError('This broker symbol is unavailable.')
    rows = mt.copy_rates_from(symbol, getattr(mt, 'TIMEFRAME_' + frame),
                              datetime.fromtimestamp(before - 1, timezone.utc), CONTEXT_BARS + 1)
    if rows is None:
        raise ValueError('Earlier MT5 history is unavailable. Load history in MT5 or try again.')
    terminal.bridge.check()
    candles = {int(row['time']): _candle(row) for row in rows
               if int(row['time']) < before and _closed_at(row, frame) <= before}
    values = [candles[time] for time in sorted(candles)][-CONTEXT_BARS:]
    return dict(candles=values, exhausted=not values, symbol=symbol, timeframe=frame, before=before)


def load_history(terminal, body):
    symbol = body.get('symbol')
    frame = body.get('timeframe')
    start = body.get('start')
    now = int(datetime.now(timezone.utc).timestamp())
    if not isinstance(symbol, str) or not 0 < len(symbol) <= 128:
        raise ValueError('Choose a broker symbol.')
    if not isinstance(frame, str) or frame not in NATIVE:
        raise ValueError('Choose a native MT5 timeframe for practice.')
    if type(start) is not int or not 0 < start < now:
        raise ValueError('Choose a start time in the past.')

    mt, _ = terminal.connection()
    info = mt.symbol_info(symbol)
    if info is None or not mt.symbol_select(symbol, True):
        raise ValueError('This broker symbol is unavailable.')
    timeframe = getattr(mt, 'TIMEFRAME_' + frame)
    latest = mt.copy_rates_from_pos(symbol, timeframe, 1, 1)
    if latest is None or not len(latest):
        raise ValueError('MT5 has no closed candles for this symbol and timeframe.')
    unit, count = interval(frame)
    # Allow for weekends and holidays while bounding the size of any one MT5 read.
    horizon = int(SECONDS[unit] * count * SESSION_BARS * 2) + 7 * 86400
    end = min(int(latest[0]['time']), start + horizon)
    utc = lambda seconds: datetime.fromtimestamp(seconds, timezone.utc)
    if end < start:
        raise ValueError('Choose an earlier start time. No closed candles follow this point.')
    future = mt.copy_rates_range(symbol, timeframe, utc(start), utc(end))
    if future is None or not len(future):
        raise ValueError('No MT5 history near this date. Load the symbol history in MT5 or choose another date.')
    context = mt.copy_rates_from(symbol, timeframe, utc(start - 1), CONTEXT_BARS)
    if context is None or not len(context):
        raise ValueError('No earlier candles available for context. Try a later date.')
    # A bar opening before the replay clock can still reveal future OHLC.
    context = [row for row in context if _closed_at(row, frame) <= start]
    if not context:
        raise ValueError('No earlier completed candles available. Try a later date.')
    terminal.bridge.check()

    return dict(context=[_candle(row) for row in context], candles=[_candle(row) for row in future[:SESSION_BARS]],
                symbol=symbol, timeframe=frame, digits=int(info.digits))
