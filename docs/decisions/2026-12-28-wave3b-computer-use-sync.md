# Wave 3b: Computer use integration sync

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 28 Dec 2026 | Combine `feat/computer-shortcuts` (items 407, 408, and 414) onto `alpha` with a `--no-ff` merge, keeping both sides in `CREDITS.md`, `docs/plan.md`, and `docs/backlog.md`, and keeping `apps/desktop/src-tauri/src/computer/**` verbatim. | Preserves both the desktop UI and motion updates on `alpha` and the full computer use stack (stop, take-over, redirect, capture, privacy masking, settle, outcome reporting, menu-matched shortcuts, active-app key delivery, and unified refusals) with clear merge history. | Maintainer | Revert the merge commit on `feat/wave3b-computer-use-sync`. |
| 28 Dec 2026 | Remove the stray `.local/state/gh/device-id` file and add `.local/` to `.gitignore`. | Prevents local CLI state files from being committed into the repository while leaving all product code untouched. | Maintainer | Remove `.local/` from `.gitignore`. |
