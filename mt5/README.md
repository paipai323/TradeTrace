# TradeTrace MT5 companion EA — v1

This companion monitors explicitly armed TradeTrace setups inside MT5. TradeTrace remains the setup builder, monitoring display and journal. Python never evaluates or sends orders for an EA-owned setup. Existing Python setups retain their current execution owner.

## Install and connect

1. In MT5 choose **File → Open Data Folder**. Extract the package files into `MQL5/Experts/TradeTrace/` together (do not separate the `.mqh` files).
2. Refresh **Navigator → Expert Advisors**. Attach **TradeTraceEA** to one chart on the intended account. One companion instance owns an account/server, across terminals on this computer.
3. Leave `InpEnableOrders=false` and `InpEnableLiveOrders=false` initially. Look in MT5's Experts log for **TradeTrace EA ready**. Its startup self-test must pass before any command is accepted.
4. Restart the TradeTrace server after updating the application. Open **Build / edit setup → Entry & risk → Execution owner → MT5 companion EA**. Confirm the account and connected status. Start with an **Alert only** setup on a demo account.
5. For automatic demo execution, enable MT5 **Algo Trading**, the EA's algorithmic-trading permission, and `InpEnableOrders=true`. LIVE accounts also require `InpEnableLiveOrders=true`. Changing EA inputs reloads it and disarms existing waiting setups; explicitly start a fresh setup afterward.

The companion uses MT5's [local common-files folder](https://www.mql5.com/en/docs/files/fileopen). It needs neither DLL imports nor WebRequest URLs. TradeTrace and MT5 must run on the same Windows machine. The folder is account/server-specific under `Terminal/Common/Files/TradeTraceEA/`. This is a local trusted-user transport, not an authenticated remote API; do not share write access with untrusted programs.

## What continues running

After native acknowledgement, MT5 owns monitoring. Closing the browser or TradeTrace server does not stop the native setup. Reopening TradeTrace reconnects to its status and imports accepted executions into the existing journal/closed-trade sync and replay flow. Journal synchronization requires TradeTrace to be running again.

MT5, its broker connection and the computer must remain running. The EA cannot trade during sleep, shutdown or loss of broker connection. An EA timer interruption over 30 seconds stops waiting setups. Stale quotes pause evaluation and orders for up to 120 seconds; recovery does not replay a missed required candle. These are native monitoring checks, not a way to bypass Windows standby.

Removing/reloading the EA, restarting MT5 or changing accounts disarms waiting setups. They appear Saved when the new instance reconnects. There is no automatic re-arm after these events. Orders already submitted remain in MT5, including pending orders with broker-managed expiry and SL/TP.

## Stop and order handling

**Stop** queues a request. Until the EA acknowledges it, the setup may still be monitoring or executing. Stop does not cancel a broker order or close a position. Check MT5 when communication is unavailable. A missing heartbeat is shown as **status unverified**; TradeTrace never assumes the native setup has stopped and never switches it to Python automatically.

Each setup makes at most one `OrderSend` call. Acceptance and submission intent are saved before execution. Unknown broker outcomes are not retried. Check the MT5 Orders/Positions/History tabs before starting another independent setup. Changing execution owner on an active setup requires Stop and native acknowledgement first.

`InpMagic` defaults to `2026110701`. Requests include a `TT:` setup identifier in the broker comment. Broker comments can be truncated; journal linkage uses the reported exact order/deal identifiers. MT5/broker contract, minimum lots, stops, margin/order checks and current account permissions still apply. Native order permissions are separate from MT5's external Python-trading permission.

## Supported scope and limits

- Independent alert-only and automatic-entry setups, ordered price/zone/closed-candle/BOS/MS conditions, cancellation, timeout and quote-gap reset.
- Manual tickets or automatic market/retest-limit plans, confirmed swing/signal-candle stops, selected equity risk, target R and entry-quality distance/minimum-RR checks.
- Review-before-entry, retest plus confirmation, and linked first-entry groups remain **Python only**. EA mode rejects them explicitly.
- Up to 20 active setups and 100 retained native bridge records. Capacity is deliberately bounded without deleting execution receipts. Automatic archive/rotation is not implemented in v1. Preserve the common-files folder and `.local/ea-bridge.json`; deleting receipts can remove duplicate protection and history. Do not manually clear these while setups or unconfirmed orders exist.
- The native engine has its own implementation and startup parity fixtures for Python structure/condition behavior. TradeTrace Backtest currently uses the Python runner; it does not execute this EA or reproduce every MT5 runtime/broker timing detail. MT5 Strategy Tester mode is disabled for the file bridge.

## Validation status

The package compiles in MetaEditor with zero errors and warnings. Automated Python tests cover transport, ownership, permissions, expiry, restart, stop acknowledgement and journal import; browser tests use synthetic native files and a fake broker. The EA has not been attached to a live or demo terminal during implementation, and no real orders were placed. Its startup self-test is embedded, but an actual terminal runtime pass has not been observed. Validate alerts first, then demo execution before relying on it with real funds.

Sources: the seven `.mq5`/`.mqh` files in this folder. Open `TradeTraceEA.mq5` in MetaEditor to rebuild; keep the includes beside it.


## Legacy native BOS/MS strategy (v1.10)

The Terminal toolbar's **Strategies** window now starts strategies on the TradeTrace server, with no EA attachment required. This section documents the older native implementation retained for existing EA-owned runs. Such runs remain labelled and stoppable in the strategy window; they are never silently migrated to the server. The execution-owner selector in the custom setup builder is unchanged. The same companion hosts legacy native setups/strategies; do not attach duplicate instances.

Defaults: M15 BOS and MS signals, H1 structure trend filter, two swing candles each side, retest-limit entry at the broken level, 30-minute pending expiry, 0.5% modeled equity risk, 2R TP, 10 broker-tick swing buffer, one-candle minimum interval between attempts, and 10 signal attempts per run. Execution defaults to **Alert only**. These are editable implementation defaults, not evidence of profitability or optimized parameters.

The engine warms up from completed candles and ignores historical signals at Start. A bullish BOS/MS signal qualifies only with bullish higher-timeframe structure, and a bearish signal only with bearish structure; unclear structure skips it. The trend frame must exceed the signal frame. Both directions, Buy only, Sell only, BOS only, MS only and market entry are available as inputs. These are the existing TradeTrace confirmed-pivot/protected-structure definitions, not the separate BOSSwingLevels indicator's simplified BOS definition.

For a qualifying fresh signal, an automatic run calculates a confirmed swing stop on the signal timeframe, adds the configured buffer, calculates lots using the selected equity-risk budget with the existing market slippage reserve, and sets the R target. Retest orders use the broken structure level. An entry that has already retested, has no usable swing, violates broker rules, or cannot obtain a specified pending expiry is skipped; there is no stop-order or market fallback. Market entry requires the breakout to remain holding at submission. Costs and unexpected execution slippage can make actual loss exceed modeled risk.

Any position or pending order on the symbol blocks a new attempt, including manual trades and other EAs. Signals continue being tracked while exposure exists; skipped signals are consumed, never replayed after closure. At most one attempt is made for each eligible signal. The configured maximum counts signal attempts, including alert-only signals and attempts skipped during plan/broker checks, not only filled trades. Trend-filter, exposure and cooldown skips before claiming an attempt do not consume the attempt limit. After the limit, the strategy finishes; it does not cancel or close existing broker trades. There is no martingale or automatic risk increase. Stop affects future entries only. Unconfirmed broker outcomes disarm the strategy and block another same-symbol start until the outcome is resolved; v1.10 provides no automatic uncertainty override.

Each execution has its own immutable native receipt, strategy inputs, observed signal and broker identifiers. TradeTrace discovers new native receipts while running and on reconnect to that account, imports accepted orders into Monitoring/Journal, and uses the existing closed-trade sync/replay flow. A strategy's last submission is not itself proof that an order is still pending or a trade has closed; inspect its matched trade outcome. Signals that only alert are recorded in the strategy event list, without creating journal trades.

Native strategy Start requires the new package's `strategy_version=1` heartbeat. Old companions cannot accept strategy commands. Updates/reattachment disarm waiting custom setups and strategy runs. The app never re-arms them on refresh or reconnect. There are up to 20 active strategy slots, 100 retained strategy runs in the bridge, and 100 retained native execution command receipts across custom setups and strategy attempts. Limits stop new activity with a message; automatic archival is not implemented. Do not delete execution receipts to make room while orders or uncertain outcomes exist.

While TradeTrace is open, native strategy runs contribute to its existing keep-awake request. After the server closes, that Windows request is released; the EA does not independently prevent sleep. Keep MT5 and the computer awake and connected. Native gaps, stale quotes, revised candles, missed required candle closes, disabled permissions, account changes and reloads can stop or disarm a strategy. No historical entry is replayed after a gap.

Strategy-specific tests use a synthetic file transport and fake broker; the native code compiles without errors or warnings. No real order or native strategy runtime test was performed. Validate alerts and demo execution first. The strategy backtest now exercises the complete built-in Python/server strategy, including trend/exposure lifecycle; it does not execute native EX5 code or arbitrary imported EAs.


## External EA chart controller (v1.20)

The External EAs window now supports file import, Copy to MT5, saved .tpl presets, and explicit Start/Stop/Restart for imported programs. The controller uses new dedicated chart IDs and MT5 chart-template operations. Set `InpManageExternalEAs=true` and `InpEnableOrders=true`; LIVE additionally requires `InpEnableLiveOrders=true`. These default OFF. Actual EA trading permission remains limited by MT5, the controller's algorithmic-trading permission and the saved template's own permission. No permission is elevated automatically. See the project's EXTERNAL_EAS.md for the full workflow.

Controller reload/removal does not unload imported programs on their own charts. TradeTrace reports unavailable/stale ownership as unverified and never restarts programs from polling/reconnects. MT5 itself may restore EA charts on terminal startup. Dedicated chart ownership uses durable command receipts, exact chart IDs and a best-effort hidden marker; EAs that delete chart objects may require manual reconciliation after a controller reload. The app will refuse to close an unverified foreign chart. Stop requests chart closure and waits for it to disappear; external EA OnDeinit code can perform its own trading operations. The controller sends no close/cancel orders as part of Stop. Never clear native/common receipt files while a managed program or unconfirmed outcome exists.

Imported EX5 runtime and controller chart operations have not been exercised on an actual terminal by automated verification. Compilation is checked, and lifecycle/GUI tests use fake controller receipts. Validate with a harmless/demo EA first.
