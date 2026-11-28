# Watchlist groups and color flags

## Intent and chosen approach
Organize the existing Terminal watchlist into named collapsible sections with colored symbol flags, following the supplied TradingView reference. The user chose one group per symbol. Groups organize symbols; flags are independent visual marks.

## User behavior
- Existing symbols appear in Ungrouped; preserve their current order and selections.
- Create, rename, collapse and reorder groups. Deleting a group moves its symbols into Ungrouped rather than removing them from the watchlist.
- Drag symbols to reorder them or move them between groups. Provide a Move to group action and reorder controls for keyboard/touch use.
- Click the small flag beside a symbol to choose red, orange, yellow, green, blue or purple, or clear the flag. Moving a symbol preserves its flag.
- Add new symbols to Ungrouped initially. Existing chart selection, removal, search, quote updates and watchlist limits continue to work.
- Save group membership, ordering, collapsed state and flags locally per MT5 account, alongside existing watchlist settings. Account switches load their own lists.

## Alternatives
- A symbol in multiple groups was considered; the user selected one group per symbol.
- Named status labels are deferred; simple color flags match the reference and keep the narrow sidebar compact.

## Implementation constraints
Build on the existing local browser storage and Terminal styling. Keep the flat symbol list compatible with quote polling and No Wick watchlist import; add group/flag metadata separately. Put watchlist behavior in a focused module where practical. Quote refreshes must not close menus, interrupt dragging, lose focus or reset scroll. Preserve existing saved data and validate restored metadata. Group and flag changes do not place trades or start automation.

## Verification
Verify migration of the existing flat list, exclusive membership, ordering, flags, group deletion, collapse persistence, account isolation, keyboard/touch alternatives and continued chart selection. Browser checks must cover refresh persistence and quote updates while a menu is open.
