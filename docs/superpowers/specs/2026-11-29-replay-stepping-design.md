# Replay backward and batch stepping

Add Previous and a saved integer Bars per click input (1–100) to integrated replay. The setting applies to manual forward and backward clicks; autoplay remains one candle per timer tick. Preserve horizontal and price viewport in both directions. Disable Previous at the start, allow it at the end, and clamp batches at boundaries.

User explicitly selected rewinding practice trades with candles. Save lightweight pre-step snapshots of pending entry, open position, closed-trade count and status; restore those when stepping backward. Future history is discarded so subsequent forward steps simulate from the restored state. Drawings remain available. Restore the selected start clock at index zero. No broker requests are made by navigation.

Previous is available at the selected start and can rewind through context candles. The session cursor may be negative; candles after that cursor remain hidden. Older history loads on demand at the loaded edge. Pending history navigation is cancelled by a new start selection, and reply-time viewport changes are preserved. Trade snapshots also work for entries before the original start.
