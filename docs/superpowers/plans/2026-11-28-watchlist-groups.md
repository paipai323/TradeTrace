# Watchlist groups and flags implementation plan

> **For agentic workers:** Use superpowers:executing-plans to implement directly in this session.

**Goal:** Add exclusive watchlist groups, ordering and independent colored flags without interrupting live chart use.
**Architecture:** A focused browser module supplies validated data operations and a DOM controller. Terminal retains the existing flat watch array and account-scoped persistence; group and flag metadata are additive. Quote-only renders update existing nodes.
**Tech stack:** Existing plain JavaScript, browser localStorage, Python static routes, Node tests and Playwright fixture.
**Spec:** docs/superpowers/specs/2026-11-28-watchlist-groups-design.md (approved).

## Constraints and review focus
- One group per symbol, Ungrouped fallback, flag preserved when moving.
- Preserve current symbol ordering, chart selection, 20-symbol limit and flat-list alert import compatibility.
- Deleting a group preserves its symbols; metadata is validated and isolated by account.
- Menus, drag state, focus and scroll must survive quote polling.
- Provide keyboard/touch move and reorder actions alongside desktop dragging.

### Task 1: Data model
Files: static/terminal-watchlist.js; tests/test_watchlist.cjs.
- [x] Write failing tests for flat-list migration, exclusive membership, flags, ordering, group deletion and invalid restored data.
- [x] Implement pure operations and run Node tests.

### Task 2: Watchlist controller and integration
Files: static/terminal-watchlist.js, static/terminal.js, static/terminal.css, static/index.html, server.py.
- [x] Add browser test for groups, flags, drag/move, account persistence and quote-safe menus; observe missing functionality.
- [x] Implement group editor, collapse, drag/drop, accessible menus and color palette; integrate account metadata and static route.
- [x] Run new browser checks plus relevant existing replay/alert/chart regressions.

### Task 3: Review and delivery
- [x] Review failure modes and inspect desktop/mobile screenshots.
- [x] Document usage and copy only verified changed files into the requested checkout after checking for concurrent edits. Leave uncommitted unless requested.

## Execution ledger
Worktree: codex/watchlist-groups. Ruling: implement directly following the user's design approval; no extra execution-method approval round. Preserve the user's current checkout until validated files are ready.

Validation: 9 watchlist model tests pass. Watchlist browser test covers row and group drag, keyboard reordering and focus, accessible flag colors, quote-safe menus, legacy migration, collapse/reload persistence, account isolation, group deletion and compact Move menu. Existing integrated replay and No Wick alert browser tests pass. Independent reviewer found focus and screen-reader label issues; regression tests reproduced them before fixes. Reviewer verified the fixes and reported no remaining important issues. Desktop/mobile screenshots inspected. New metadata leaves the flat watch array intact for alert imports. No trading actions occurred in watchlist testing.
