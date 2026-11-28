import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from terminal import Terminal


def bar(t):
    return dict(time=t, open=1.1, high=1.2, low=1, close=1.15, tick_volume=1)


class TerminalHistoryTests(unittest.TestCase):
    def setUp(self):
        self.mt = Mock(TIMEFRAME_M5=5, TIMEFRAME_M1=1, COPY_TICKS_INFO=0)
        self.mt.symbol_info.return_value = SimpleNamespace(digits=5)
        self.terminal = Terminal(SimpleNamespace(check=Mock()))
        self.terminal.connection = Mock(return_value=(self.mt, SimpleNamespace(login=123, server='Demo')))

    def test_native_page_is_account_bound_and_read_only(self):
        self.mt.copy_rates_from.return_value = [bar(300), bar(600)]
        result = self.terminal.earlier(dict(symbol='EURUSD', timeframe='M5', before=900))
        self.assertEqual([b['time'] for b in result['candles']], [300, 600])
        self.assertEqual((result['account'], result['server']), ('123', 'Demo'))
        self.mt.order_send.assert_not_called()
        self.mt.positions_get.assert_not_called()

    def test_custom_interval_aggregates_complete_older_buckets(self):
        self.mt.copy_rates_from.return_value = [bar(t) for t in range(0, 1260, 60)]
        result = self.terminal.earlier(dict(symbol='EURUSD', timeframe='M7', before=1260))
        self.assertEqual([b['time'] for b in result['candles']], [0, 420, 840])
        self.assertEqual([b['volume'] for b in result['candles']], [7, 7, 7])
        self.assertLessEqual(self.mt.copy_rates_from.call_args.args[3], 60000)
        self.assertEqual(self.mt.copy_rates_from.call_args.args[1], 1)
        self.mt.order_send.assert_not_called()

    def test_seconds_use_older_tick_window(self):
        self.mt.copy_ticks_range.return_value = [dict(time_msc=t * 1000, bid=1.1) for t in range(1300, 1310)]
        result = self.terminal.earlier(dict(symbol='EURUSD', timeframe='S5', before=1310))
        self.assertEqual([b['time'] for b in result['candles']], [1300, 1305])
        self.assertLess(self.mt.copy_ticks_range.call_args.args[2].timestamp(), 1310)
        self.mt.order_send.assert_not_called()

    def test_empty_seconds_window_can_continue_across_a_trading_gap(self):
        self.mt.copy_ticks_range.return_value = []
        result = self.terminal.earlier(dict(symbol='EURUSD', timeframe='S5', before=1310))
        self.assertFalse(result['exhausted'])
        self.assertEqual(result['next_before'], 110)

    def test_invalid_cursor_or_interval_is_rejected_before_connection(self):
        for body in [dict(before=True), dict(before=10**12), dict(timeframe='bad')]:
            with self.assertRaises(ValueError):
                self.terminal.earlier(dict(dict(symbol='EURUSD', timeframe='M5', before=900), **body))
        self.terminal.connection.assert_not_called()


if __name__ == '__main__':
    unittest.main()
