import unittest
from quote_clock import QuoteClock


class QuoteClockTests(unittest.TestCase):
    def test_offset_requires_live_progress_and_frozen_quotes_expire(self):
        clock=QuoteClock();key=('1','Broker','EURUSD')
        self.assertEqual(clock.timestamp(key,17200,10000,0),17200)
        self.assertEqual(clock.timestamp(key,17200,10002,2),17200,'A frozen future tick is never treated as fresh')
        self.assertEqual(clock.timestamp(key,17203,10003,3),10003)
        self.assertEqual(clock.timestamp(key,17203,10040,40),10003,'Stale ticks retain their original age after correction')
        self.assertEqual(clock.timestamp(key,17203,17203,7203),10003,'A frozen broker tick cannot become fresh when local time catches up')
        self.assertEqual(clock.timestamp(('2','Broker','EURUSD'),17203,10003,3),17203,'Offsets cannot leak between accounts')

    def test_utc_and_invalid_future_times_do_not_get_rebased(self):
        clock=QuoteClock()
        self.assertEqual(clock.timestamp('a',9990,10000,0),9990)
        self.assertEqual(clock.timestamp('a',11000,10000,1),11000)
        self.assertEqual(clock.timestamp('a',11001,10001,2),11001,'Arbitrary clock skew is not silently accepted')


if __name__=='__main__':unittest.main()
