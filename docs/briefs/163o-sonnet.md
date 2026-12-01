You are a Claude helper (Sonnet) building plan item 163o of Manut AI for the lead (Claude Opus). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item163o-window-review-fixes (branch `feat/window-review-fixes`, made from `pilot/week-1`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

Row 163o in `docs/plan.md` and the 163n section of `docs/backlog-notes.md` are your spec: the points the lead's reviews of 163g and 163h left, to fix before anything opens the second window (163n). Each with a test that fails without it:

1. Narrow the `secondary` window's capabilities (`apps/desktop/src-tauri/capabilities/`): no event emit from it, so a script bug there cannot emit a forged `threads-mcp-call` that main's handler (`src/threadsMcp/shell.ts`) takes as real; the window's hints to main go by command (main-only commands are in `windows.rs`). Pin the capability list in a test.
2. `windows/laneOwner.ts` tells the shell once after `stop()`: if that `windows_complete` fails, the Rust slot stays active and every later open is refused until a restart. Retry it, bounded (train 18 did the same for 163j's second tell: follow that).
3. Typing in the window's box pushes the whole box back to main, mask included (`laneProjection.ts` masks the draft, `laneActions.ts` pushes it), so a secret in main's draft is replaced by its mask and Send sends the masked words: push only what was typed, never the masked copy.
4. A return lands main on Files when the window had a file open (`owner.ts` calls `showFile` without setting the tab), and main's `file-reload` (`paneOwner.ts`) refuses to drop unsaved words without its own conflict check.
5. The smaller ones: close and discard reach main, a failed bind releases its listener and subscription, `releaseBuffer` is called, the receipt poll stops at dispose, and a stale list is refused as `stale_sequence`.

`respond.ts` lets the paired phone and Kit's auto-decide settle an ask the window holds: that stays (the lead's call; settlement is single through the per-ask reservation, and an owner away from the Mac must still be able to answer). Write that in your decisions file. 163l (menus and focus) and 163k (panel shells) are being built beside you: keep to the files these points name.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), rows in `docs/decisions/163o-window-review-fixes.md` (By "Claude Sonnet, for the lead"), `git fetch origin && git merge --no-edit origin/pilot/week-1`, push with `git push -u origin feat/window-review-fixes`, and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh feat/window-review-fixes "$(git rev-parse HEAD)"` (the full SHA; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours. Run whole Rust suites with `cargo test --locked -- --skip keychain` and `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-163o CARGO_BUILD_JOBS=8` (the keychain tests are CI's), and `pnpm --config.verify-deps-before-run=false typecheck`. Never start the app or open its window, never capture the screen, never trigger a macOS permission prompt. Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): what you built (files), each Done-when point and its test, the mutants, the commands with counts, the CI run and its result, and what the lead should read closely.
