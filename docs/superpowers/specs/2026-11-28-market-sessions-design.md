# Market session shading

User selected background shading. Show Sydney, Tokyo, London and New York behind price candles, with subtle overlapping colors and labels in separate rows. Use conventional local forex hours: Sydney 07–16, Tokyo 09–18, London 08–17, New York 08–17; resolve each date using its IANA timezone, including independent DST changes. These are session guides, not exchange calendars or prop-firm restrictions.

Use the existing chart primitive's bottom layer rather than an HTML overlay or candle color changes. An Analysis checkbox, initially enabled, persists with chart layouts. Toggling redraws without rebuilding the chart or changing its viewport. Render only loaded intraday data, including replay; daily and higher charts show a brief explanatory note. Weekend dates have no sessions. No new data provider is required.

Individual Sydney, Tokyo, London and New York checkboxes under Analysis select the visible sessions. All default to selected for older settings. Choices persist in indicator layout settings, apply to live/replay, and redraw without chart reconstruction. The master toggle retains the individual choices.
