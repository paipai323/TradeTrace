import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from no_wick_history import NoWickHistory

class HistoryTests(unittest.TestCase):
 def event(self,i=1):return dict(type='detected',direction='BULL',at=1000000+i,candle=900+i,symbol='USDJPY',timeframe='M15',account='123',server='Demo',terminal_data_path='C:/MT5',message='USDJPY No Wick')
 def test_bounded_deduplicated_history_survives_restart(self):
  with tempfile.TemporaryDirectory() as folder:
   path=Path(folder)/'history.json';history=NoWickHistory(path)
   # Skip repeated disk writes when verifying only the in-memory cap.
   with patch('no_wick_history.atomic'):
    for i in range(501):history.record(self.event(i))
   history.record(self.event(502));history.record(self.event(502))
   other=NoWickHistory(path);self.assertEqual(len(other.rows),500);self.assertEqual(other.rows[-1]['candle'],1402);self.assertEqual(len(other.recent(1001)),500);self.assertEqual(other.recent(1001+86401),[])
 def test_invalid_file_and_write_failure_do_not_block_monitoring(self):
  with tempfile.TemporaryDirectory() as folder:
   path=Path(folder)/'history.json';path.write_text('invalid');history=NoWickHistory(path);self.assertTrue(history.warning)
   with patch('no_wick_history.atomic',side_effect=OSError('full')):history.record(self.event())
   self.assertEqual(len(history.rows),1);self.assertIn('could not be saved',history.warning)
