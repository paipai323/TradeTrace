# Execution ledger — plan: 2026-11-28-integrated-replay.md

Ruling: Work in a separate filesystem snapshot including tracked and untracked files, rather than a clean Git worktree, because the input is the user's unfinished implementation. Original checkout remains untouched until verified changes are copied back. No commits or branch changes to the user's checkout.
Ruling: Execute directly following the user's instruction to start; do not add another approval round for implementation mechanics.
Pre-flight: History loader and Terminal agree on seconds-based OHLC candles; Terminal's existing market response uses milliseconds and requires an adapter for history data.

Task 1: complete — 5 Python history tests pass, including start-inside-bar and monthly lookahead regressions, both observed failing before the fix. Tick volume retained for replay indicators.
Task 2: integrated browser flow passes — same tab, automatic loads, actual SL handle dragging, paper fills and closes, one-candle reveal, paused live polling, cancelled reset restoration, preserved timeframe clock, stale responses, mobile chart and live restoration.
Review: independent reviewer found live No Wick starts bypassed the main Terminal request gate; all standalone automation modules now reject starts in replay, launchers hide, and No Wick browser regression passes.
Review: independent reviewer found pending date loads reused the prior clock on timeframe changes. New browser assertion reproduced the wrong timestamp, then passed after recording intended clock at load start.
Ruling: Mobile replay uses page scrolling to keep a 360px chart and practice sidebar accessible instead of shrinking the chart to fit the desktop viewport layout.
Ruling: Replay drawings and views are excluded from persisted workspaces; live drawings remain durable. Replay historical data continues to use the existing in-memory simulator.

Validation: 5 simulator tests, 5 history tests, integrated replay browser, compact live position-plan browser, strategy browser and No Wick alert browser pass. JavaScript syntax checks pass for all changed scripts. Desktop and mobile screenshots inspected.
Baseline limitations: test_terminal_browser.cjs times out on the hidden Watchlist launcher at line 88 on both modified and untouched copies. test_drawing_convenience_browser.cjs cannot complete route.fetch in this environment (ECONNREFUSED on untouched baseline; initial chart timeout on modified copy). Neither failure is introduced by replay. Strategy and No Wick tests had intermittent startup/polling timeouts during parallel runs and passed when rerun.
Delivery: Copy only the listed production, test and documentation files to the requested checkout after verifying each destination still matches its baseline. Preserve the original files in work/originals. Do not restart the user's running server or alter its monitors.
