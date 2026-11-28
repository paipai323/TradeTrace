# Integrated Terminal Replay Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Practice on historical candles in the existing Terminal with automatic loading and draggable position plans.
**Architecture:** Reuse Terminal rendering and drawings, with isolated replay state and the existing PracticeSession engine. Mode-aware request gating prevents historical chart actions from reaching execution endpoints.
**Tech Stack:** Plain JavaScript, Lightweight Charts, Python MT5 history, Playwright browser fixture.
**Spec:** Approved 2026-11-28-integrated-replay-design.md in the parent workspace.

## Global Constraints
Preserve the user's uncommitted changes. Native timeframes only. No new dependencies. Replay entries fill at next open; results remain temporary. Existing server monitors continue independently.

## Review Focus
- Late live/history responses must not overwrite a newer replay selection.
- Higher timeframe context must exclude candles closing after the replay clock.
- Switching modes restores live drawings and blocks broker execution during replay.
- Session resets prompt before discarding trades; cancellation restores selectors.
- Playback stops on hidden pages, errors, mode changes and the final candle.

### Task 1: Historical boundaries
**Files:** chart_practice.py, tests/test_chart_practice.py
**Interface:** load_history(terminal, body) returns completed context, future candles, digits and timeframe.
- [x] Add failing assertions for a start inside an M5 candle and a month boundary.
- [x] Run Python history tests, implement close-time filtering, rerun.

### Task 2: Integrated replay
**Files:** static/terminal.js, static/terminal.html, static/terminal.css, static/index.html, server.py, tests/test_chart_practice_browser.cjs
**Interface:** Existing PracticeSession.queue/step/exit; existing positionMetrics drawing and rendering.
- [x] Replace standalone browser test with integrated mode, automatic loads, drawing placement/drag, practice fill/exit, stale response, timeframe continuity, reset cancellation and live restoration coverage. Run to confirm missing controls.
- [x] Implement mode, playback and practice UI in Terminal; gate requests and live/future overlays; include simulator script in main page.
- [x] Run simulator/history/browser tests and existing relevant Terminal browser regressions.
- [x] Document behavior, inspect the final diff and copy changed files back to the requested project without committing the user's work.
