# Click-to-start replay

Approved flow: Replay enters chart selection; move to preview a vertical candle/time marker, click to load from that candle, hiding it and later candles until stepping. Keep date input and toggle. Select start chooses another revealed candle; Escape cancels. Confirm before discarding session trades. Pan and price-axis clicks must not start replay. No new dependencies or backend changes.

- [x] Extend integrated browser regression and observe failure before implementation.
- [x] Add selection state, marker, chart event handling, cancellation and same-toggle cleanup.
- [x] Verify hidden-future boundary, pan/axis exclusions, reselection confirmation/cancel, mobile and normal paper-trading flow.
- [x] Review and copy changed files back after comparing destination hashes with the current project snapshot.

Validation: integrated browser flow passes including exact candle timestamps, preserved browsing viewport, price-axis exclusion, ordinary pan and pan-back gestures, no future reveal during reselection, cancelled trade reset, initial Escape-to-Live, same-button toggle, touch selection and narrow marker-label bounds. Existing compact live position-plan browser test and all 5 simulator tests pass; JavaScript syntax check passes. Desktop and mobile marker screenshots inspected.

Review: independent reviewer identified a pan returning to its origin being interpreted as a click. Fixed by retaining a dragged flag after any pointer movement exceeds the threshold. Replay now also preserves the currently browsed chart area instead of jumping to the latest candles when entering selection.
