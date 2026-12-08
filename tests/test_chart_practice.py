import unittest
from types import SimpleNamespace
from unittest.mock import Mock
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chart_practice import load_history, load_earlier, load_next


def bar(t):
    return dict(time=t, open=1.2, high=1.3, low=1.1, close=1.2)


class PracticeHistoryTests(unittest.TestCase):
    def test_next_batch_excludes_cursor_and_reports_end(self):
        result = load_next(self.terminal, dict(symbol='EURUSD', timeframe='M5', after=900))
        self.assertEqual([b['time'] for b in result['candles']], [1200])
        self.assertTrue(result['exhausted'])
        self.assertEqual(result['next'], 1200)
        self.mt.order_send.assert_not_called()

    def test_next_batch_is_bounded_and_cursor_does_not_skip_remaining_bars(self):
        self.mt.copy_rates_from_pos.return_value = [bar(1000000)]
        self.mt.copy_rates_range.return_value = [bar(900+i*300) for i in range(302)]
        result = load_next(self.terminal, dict(symbol='EURUSD', timeframe='M5', after=900))
        self.assertEqual(len(result['candles']), 300)
        self.assertFalse(result['exhausted'])
        self.assertEqual(result['next'], result['candles'][-1]['time'])
        self.assertEqual(result['candles'][0]['time'], 1200)

    def test_next_empty_history_gap_can_continue_and_unavailable_is_retryable(self):
        self.mt.copy_rates_from_pos.return_value = [bar(10000000)]
        self.mt.copy_rates_range.return_value = []
        result = load_next(self.terminal, dict(symbol='EURUSD', timeframe='M5', after=900))
        self.assertFalse(result['exhausted'])
        self.assertGreater(result['next'], 900)
        self.mt.copy_rates_range.return_value = None
        with self.assertRaisesRegex(ValueError, 'unavailable'):
            load_next(self.terminal, dict(symbol='EURUSD', timeframe='M5', after=900))

    def setUp(self):
        self.mt = Mock(TIMEFRAME_M5=5)
        self.mt.symbol_info.return_value = SimpleNamespace(digits=5)
        self.mt.copy_rates_from_pos.return_value = [bar(1200)]
        self.mt.copy_rates_range.return_value = [bar(900), bar(1200)]
        self.mt.copy_rates_from.return_value = [bar(300), bar(600)]
        self.terminal = Mock()
        self.terminal.connection.return_value = (self.mt, None)
        self.request = dict(symbol='EURUSD', timeframe='M5', start=735)

    def test_context_and_practice_are_disjoint_and_only_closed_bars_requested(self):
        result = load_history(self.terminal, self.request)
        self.assertEqual([b['time'] for b in result['context']], [300])
        self.assertEqual([b['time'] for b in result['candles']], [900, 1200])
        self.assertEqual(self.mt.copy_rates_from.call_args.args[2].timestamp(), 734)
        self.mt.copy_rates_from_pos.assert_called_once_with('EURUSD', 5, 1, 1)
        self.assertEqual(self.mt.copy_rates_range.call_args.args[3].timestamp(), 1200)
        self.terminal.bridge.check.assert_called_once()
        self.mt.order_send.assert_not_called()

    def test_empty_or_unavailable_range(self):
        for missing in ([], None):
            self.mt.copy_rates_range.return_value = missing
            with self.assertRaisesRegex(ValueError, 'No MT5 history'):
                load_history(self.terminal, self.request)

    def test_month_context_excludes_month_containing_start(self):
        from datetime import datetime, timezone
        stamp = lambda month, day: int(datetime(2025, month, day, tzinfo=timezone.utc).timestamp())
        self.mt.TIMEFRAME_MN1 = 49153
        self.mt.copy_rates_from_pos.return_value = [bar(stamp(4, 1))]
        self.mt.copy_rates_from.return_value = [bar(stamp(1, 1)), bar(stamp(2, 1))]
        self.mt.copy_rates_range.return_value = [bar(stamp(3, 1))]
        result = load_history(self.terminal, dict(self.request, timeframe='MN1', start=stamp(2, 15)))
        self.assertEqual([b['time'] for b in result['context']], [stamp(1, 1)])

    def test_point_after_last_closed_bar(self):
        with self.assertRaisesRegex(ValueError, 'earlier start'):
            load_history(self.terminal, dict(self.request, start=1500))
        self.mt.copy_rates_range.assert_not_called()

    def test_unsupported_frame_and_future_date(self):
        for values in [dict(timeframe='S1'), dict(start=10**12)]:
            with self.assertRaises(ValueError):
                load_history(self.terminal, dict(self.request, **values))
        self.terminal.connection.assert_not_called()

    def test_earlier_page_is_sorted_unique_and_strictly_before_cursor(self):
        self.mt.copy_rates_from.return_value = [bar(600), bar(300), bar(600), bar(900)]
        result = load_earlier(self.terminal, dict(symbol='EURUSD', timeframe='M5', before=900))
        self.assertEqual([b['time'] for b in result['candles']], [300, 600])
        self.assertFalse(result['exhausted'])
        self.assertEqual(self.mt.copy_rates_from.call_args.args[2].timestamp(), 899)
        self.assertLessEqual(self.mt.copy_rates_from.call_args.args[3], 301)
        self.mt.copy_rates_range.assert_not_called()
        self.mt.copy_rates_from_pos.assert_not_called()
        self.mt.order_send.assert_not_called()
        self.terminal.bridge.check.assert_called_once()

    def test_earlier_page_distinguishes_archive_end_from_read_failure(self):
        self.mt.copy_rates_from.return_value = []
        result = load_earlier(self.terminal, dict(symbol='EURUSD', timeframe='M5', before=900))
        self.assertTrue(result['exhausted'])
        self.mt.copy_rates_from.return_value = None
        with self.assertRaisesRegex(ValueError, 'unavailable'):
            load_earlier(self.terminal, dict(symbol='EURUSD', timeframe='M5', before=900))

    def test_earlier_page_validates_cursor_and_native_timeframe(self):
        for body in [dict(before=True), dict(before=-1), dict(before=10**12), dict(timeframe='S5')]:
            with self.assertRaises(ValueError):
                load_earlier(self.terminal, dict(dict(symbol='EURUSD', timeframe='M5', before=900), **body))
        self.terminal.connection.assert_not_called()


if __name__ == '__main__':
    unittest.main()
