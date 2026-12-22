# UX E06 (#1120): Flag shared paths across parallel lanes before integration

| Decision | Choice | Reason |
| --- | --- | --- |
| Repository & auth scope | Compare strictly within one authorized `repoRoot` (`pathKey` exact match) and optional `authorize` predicate | Ensures identical relative paths in different repositories never cross-compare and unauthorized lanes never leak |
| Comparable base grouping | Group unmerged lanes by `base` branch; surface missing paths, truncated/incomplete file lists, and moved/unknown bases in `unknownLanes` | Prevents false "no overlap" assumptions when data is missing or bases differ |
| Rename detection | Index both `path` and `from` (`DiffFile.from`) per lane and tag rename-linked matches with `viaRename: true` | Catches rename-vs-edit overlaps before integration |
| Advisory-only boundary | Mark every report and overlap `advisoryOnly: true, provenConflict: false`, place `LaneOverlapPanelView` below the lane List/Board without modifying lane ordering or merge actions | Clearly distinguishes a suggested inspection order from a proven git conflict and never blocks merges, mutates branches, or reorders work |
| State bounds & cleanup | Bound panel open state to `MAX_OVERLAP_REPOS = 30` and clear on `onDraftGen` and `onShopMoved` | Prevents cross-session or cross-workspace UI state leaks and unbounded memory growth |
