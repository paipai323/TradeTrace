import tempfile
import unittest
from pathlib import Path
from journal import Journal


class SavedLevelsTests(unittest.TestCase):
    def test_persistent_scoped_latest_levels_and_removal(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'journal.db'
            journal = Journal(path)
            trade = dict(id='77', entry_order=42, symbol='EURUSD', start=1000, end=5000)
            journal.record_levels('1', 'Broker', 'EURUSD', order=42, sl=1.0, tp=1.2, stamp=1100)
            journal.record_levels('1', 'Broker', 'EURUSD', position=77, sl=1.05, tp=0, stamp=2000)
            journal.record_levels('1', 'Broker', 'EURUSD', position=77, sl=1.08, tp=1.3, stamp=6000)
            self.assertEqual(Journal(path).saved_levels('1', 'Broker', trade), {'sl': 1.05, 'tp': 0.0})
            self.assertEqual(journal.saved_levels('2', 'Broker', trade), {})
            self.assertEqual(journal.saved_levels('1', 'Other', trade), {})
            self.assertEqual(journal.saved_levels('1', 'Broker', dict(trade, symbol='GBPUSD')), {})
            self.assertEqual(journal.saved_levels('1', 'Broker', dict(trade, id='88', entry_order=99)), {})


if __name__ == '__main__':
    unittest.main()
