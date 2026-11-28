# Market Sessions Implementation Plan

**Goal:** Add DST-aware background session shading to the Terminal chart.
**Architecture:** A standalone calculation/rendering module supplies session windows and paints in the existing primitive's bottom pane view. Controls reuse persisted indicator preferences.
**Tech stack:** JavaScript, Intl.DateTimeFormat, Lightweight Charts 5, Node tests, browser fixture.
**Spec:** ../specs/2026-11-28-market-sessions-design.md

- [x] Test session boundaries, independent DST changes, weekends, compressed gaps and intraday-only rendering.
- [x] Implement cached local-date session windows and clipped background rendering.
- [x] Add script route/build fingerprint, Analysis toggle and labels; preserve viewport when toggled.
- [x] Run numerical and browser checks, review the changes, and apply the verified files to the user's checkout.

Validation: 6 session tests and existing indicator calculations passed; session browser checks passed (canvas shading, viewport, saved toggle); integrated replay browser suite passed; JavaScript and server syntax passed. Visual capture reviewed. Independent review found no important issues.
