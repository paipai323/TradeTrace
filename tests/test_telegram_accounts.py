import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import Mock

from core import Bridge
from no_wick_alerts import MT5NoWickFeed, NoWickAlerts
from telegram_accounts import TelegramAccounts


class AccountPickerTests(unittest.TestCase):
    def test_registered_accounts_are_local_and_terminal_scoped(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'accounts.json'
            registry=TelegramAccounts(path)
            current=dict(account='12',server='Demo',terminal_data_path='C:/MT5',password='fixture-secret')
            registry.save(current,0)
            registry.save(dict(current,account='13',server='Live'),2)
            restored=TelegramAccounts(path)
            self.assertEqual({row['account'] for row in restored.public(current)},{'12','13'})
            self.assertEqual(restored.public(dict(current,terminal_data_path='C:/Other')),[])
            self.assertNotIn('fixture-secret',path.read_text())
            restored.remove(restored.public(current)[0]['id'],current)
            self.assertEqual(len(TelegramAccounts(path).public(current)),1)

    def test_bridge_switch_uses_the_registered_login_and_verifies_identity(self):
        bridge=Bridge.__new__(Bridge)
        bridge.account,bridge.server=12,'Demo'
        mt=bridge.mt=Mock()
        mt.terminal_info.return_value=Row(connected=True,data_path='C:/MT5')
        mt.account_info.side_effect=[Row(login=12,server='Demo'),Row(login=13,server='Live',trade_mode=2)]
        bridge.direct=object()
        bridge.switch_saved_account('13','Live',2,'c:/mt5')
        mt.login.assert_called_once_with(13,server='Live',timeout=8000)
        self.assertEqual((bridge.account,bridge.server),(13,'Live'))
        self.assertIsNone(bridge.direct)
        mt.account_info.side_effect=[Row(login=13,server='Live'),Row(login=99,server='Wrong',trade_mode=2)]
        with self.assertRaisesRegex(ValueError,'could not verify'):
            bridge.switch_saved_account('12','Demo',0,'C:/MT5')
        self.assertEqual((bridge.account,bridge.server),(13,'Live'))

    def test_switch_resumes_active_no_wick_with_fresh_baseline_on_destination(self):
        with tempfile.TemporaryDirectory() as folder:
            original=dict(account='12',server='Demo',terminal_data_path='C:/MT5',broker_connected=True,
                          symbols=['EURUSD'],tradable_symbols=['EURUSD'])
            target=dict(original,account='13',server='Live',symbols=['EURUSDm'],tradable_symbols=['EURUSDm'])
            feed=Mock()
            feed.context.return_value=original
            telegram=Mock()
            telegram.status.return_value=dict(configured=True)
            manager=NoWickAlerts(feed,Path(folder)/'alerts.json',threading.RLock(),notifier=Mock(),telegram=telegram)
            config=dict(shared=dict(timeframes=['M15'],direction='BOTH'),symbols=[dict(symbol='EURUSD',mode='shared')],
                        channels=dict(desktop=False,sound=False,telegram=True),
                        telegram_orders=dict(enabled=True,buffer_pips=2))
            manager.start(dict(expected_account='12',expected_server='Demo',expected_terminal_data_path='C:/MT5',config=config))
            manager.pairs[0]['closed']=100
            manager.phone_queue.append(dict(old=True))
            old_generation=manager.generation
            def switch(*_):
                feed.context.return_value=target
            feed.terminal.bridge.switch_saved_account.side_effect=switch
            manager.switch_telegram_account(dict(account='13',server='Live',mode=2,terminal_data_path='C:/MT5'))
            self.assertEqual(manager.phase,'running')
            self.assertEqual(manager.run_context['account'],'13')
            self.assertEqual(manager.pairs[0]['symbol'],'EURUSDm')
            self.assertEqual(manager.pairs[0]['closed'],0)
            self.assertGreater(manager.generation,old_generation)
            self.assertFalse(manager.phone_queue)

    def test_destination_uses_same_utc_candle_from_its_own_broker_feed(self):
        terminal=Mock()
        mt,account=Mock(TIMEFRAME_M15=15),Row(login=13,server='Live')
        terminal.connection.return_value=(mt,account)
        terminal.fresh_quote.return_value=True
        terminal.broker_offset.return_value=7200
        mt.symbols_get.return_value=[Row(name='EURUSDm',trade_mode=4)]
        mt.account_info.return_value=account
        mt.terminal_info.return_value=Row(connected=True,data_path='C:/MT5')
        mt.copy_rates_from_pos.return_value=[
            dict(time=8100,open=1.10,low=1.10,high=1.12,close=1.11),
            dict(time=9000,open=1.11,low=1.10,high=1.12,close=1.105),
        ]
        terminal.bridge.mt=mt
        signal=dict(symbol='EURUSD',timeframe='M15',direction='BULL',entry=1.2,candle_utc=900)
        result=MT5NoWickFeed(terminal).review_signal_on_account(signal)
        self.assertEqual(result['symbol'],'EURUSDm')
        self.assertEqual(result['entry'],1.10)
        self.assertEqual(len(result['chart']['bars']),1)
        with self.assertRaisesRegex(ValueError,'not a matching No Wick'):
            MT5NoWickFeed(terminal).review_signal_on_account(dict(signal,direction='BEAR'))
