# Quick chart price alerts

User approved right-clicking at a chart price to add an alert, dragging its visible line to adjust, and cancellation. Reuse account-local price alerts and quote freshness checks. Default above/below is inferred from the current Bid. A chart label includes a cancel ×; right-click near the line offers Cancel alert, and sidebar removal remains accessible. No orders, monitoring starts, background promises or external messages are added. Replay hides live alerts and prevents creation.

Render lightweight canvas lines and labels in the drawing primitive. Capture label drags before chart panning; preview price updates, persist on release, restore on Escape/cancel. Skip checks while dragging so an unfinished edit cannot trigger. Preserve drawing context actions and chart viewport. Validate context scope/symbol before actions to reject stale menus.
