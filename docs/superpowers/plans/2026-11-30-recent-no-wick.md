# Recent No Wick implementation plan

**Goal:** Make recent alerts visible in both a compact list and watchlist badges.
**Architecture:** Existing No Wick status publishes a browser event. Terminal filters scoped detections with watchlist helpers, renders a stable recent list and passes latest-per-symbol metadata into watchlist rendering.
**Spec:** ../specs/2026-11-30-recent-no-wick-design.md

- Add tested account/terminal, freshness and deduplication filtering plus relative-age formatting.
- Tag detected server events with identity; poll read-only status while Terminal is visible and publish updates.
- Add recent list navigation and quote-safe per-symbol badges; hide live navigation in replay.
- Verify Python alerts, JavaScript helpers, account isolation, closed-dialog polling, chart navigation, focus stability and replay behavior in browser fixtures.

Completed: 45 Python alert tests and 10 JavaScript watchlist/filter tests pass. Browser suites pass for recent alerts, No Wick settings, and watchlist regression. Desktop rendering reviewed. Reviewer focus issue corrected and covered by a new-event reordering test.
