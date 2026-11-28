# Integrated Terminal replay

## Intent
Practice historical trading in the existing Terminal chart, using familiar drawings and indicators rather than a separate browser tab and manual price entry.

## Approaches
- Improve the standalone replay page: less integration work, but duplicates Terminal controls and drawings.
- Integrate into Terminal (user selected): reuse its chart, drawing handles and indicators, with explicit separation between live and practice actions.

## Behavior
- Replace the new-tab Chart replay action with Live / Replay mode on the same Terminal chart.
- Replay exposes a historical start selector, Next candle, Play/Pause, speed, and Restart. Entering replay loads automatically. Changing symbol or start loads a fresh session; changing timeframe reloads at the current revealed time. No Load replay button.
- Reuse Long/Short drawings. Click to place a plan, drag entry/SL/TP handles, then use an explicit Practice entry action. Numeric edits remain optional. Entries fill at the next revealed candle open, as in the current simulator; the drawing entry is a planning reference, not a pending limit order.
- Show simulated exposure, close/cancel actions and session results within Terminal. Results remain temporary. Resetting a session with trades asks before discarding them.
- Recalculate indicators from revealed candles only. Suppress live chart refresh, live price overlays and future-derived analysis while replay is active. Keep replay drawings separate from live drawings.
- Hide and block broker order submission and automation-start actions in Replay. Existing background server monitors are not stopped by a chart mode switch; show that distinction in replay mode.
- Leaving Replay restores the live chart and its drawings. Playback pauses when the page is hidden or replay mode is left. Ignore stale history/live responses after selections change.

## Constraints and scope
Use the existing JavaScript chart/drawing stack, PracticeSession simulator and Python MT5 history loader. Preserve existing uncommitted work. Native MT5 timeframes only initially; explain unsupported custom intervals. Retain the current bounded history, next-open fills, stop-first ambiguity rule and price/R results. Spread, fees, lot-currency accounting, persistent journals and limit-entry simulation are outside this change.

## Implementation decisions
Reuse the Terminal rendering path and drawing selection metrics; isolate replay state/control logic in a small module where practical. Verify mode transitions, automatic loading, drawing-driven entry, hidden future data and absence of broker execution requests with the browser fixture, plus the existing simulator/history tests.
