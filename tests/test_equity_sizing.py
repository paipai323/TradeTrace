import copy
import threading
import unittest
from tests import test_condition_monitor
from condition_monitor import ConditionMonitor

class EquityPresetTests(unittest.TestCase):
 def test_custom_percent_validation(self):
  from condition_engine import equity_risk_percent
  for value in ['PERCENT:', 'PERCENT:NaN', 'PERCENT:inf', 'PERCENT:0', 'PERCENT:-1', 'PERCENT:100.01', None, {}]:self.assertEqual(equity_risk_percent(value),0)
  self.assertEqual(equity_risk_percent('PERCENT:0.01'),.01)
  self.assertEqual(equity_risk_percent('PERCENT:100'),100)
 def test_selected_percent_reaches_condition_execution_and_frozen_snapshot(self):
  for mode,percent,lots in [('PERCENT:3.25',3.25,.32),('AUTO_25',2.5,.25),('AUTO',2,.2),('AUTO_1',1,.1),('AUTO_05',.5,.05)]:
   with self.subTest(mode=mode):
    now=1000.;terminal=test_condition_monitor.FakeTerminal(lambda:now);monitor=ConditionMonitor(terminal,threading.RLock(),lambda:now)
    body=dict(request_id='preset-'+mode,symbol='TEST',expected_account='123',expected_server='Demo',rows=[dict(rule='TRADED_ABOVE',mode='LIVE',timeframe='M1',level=100)],settings=dict(action='AUTO',sizing=mode,timeout=0,gap=300,autoPlan=dict(enabled=False),ticket=dict(side='BUY',**{'order-kind':'MARKET','order-price':''},volume=.01,sl=90,tp=120)))
    monitor.start(body);now+=2;terminal.bid=101;monitor.tick();request=terminal.prepared[0]
    self.assertEqual(request['volume'],lots);self.assertEqual(request['condition_risk_percent'],percent);self.assertEqual(request['condition_setup']['settings']['sizing'],mode)
 def test_estimates_use_selected_percentage(self):
  import test_condition_estimate
  for mode,percent in [('PERCENT:1.75',1.75),('AUTO_25',2.5),('AUTO_1',1),('AUTO_05',.5)]:
   with self.subTest(mode=mode):
    fixture=test_condition_estimate.MonitorEstimateTests();fixture.setUp();fixture.start['settings']['sizing']=mode;result=fixture.estimate()
    self.assertEqual(result['status'],'would_pass');self.assertLessEqual(result['risk'],10000*percent/100);self.assertGreater(result['risk'],10000*percent/100-15)
if __name__=='__main__':unittest.main()

