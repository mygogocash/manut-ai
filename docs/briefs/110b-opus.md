You are a Claude helper (Opus) building plan item 110b of Manut AI for the lead (Claude Opus): what 110a's reviews left in phone simulators and views. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item110b-sims-left (branch `fix/sims-review-2`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Row 110b in `docs/plan.md` is your spec (issue #159), with `docs/decisions/110a-sims-review.md`, the reviews in `/tmp/lead-cc/reviews/r110a-findings.md` (two reads) and CodeRabbit's on #154 (`gh api repos/mygogocash/manut-ai/pulls/154/reviews` and `.../pulls/154/comments`). The points, each with a test that fails without it:

1. The Mac keeps one preview window at a time (`preview_view.rs`); a second port's opening answered `busy` reaches the phone as `not_taken` through `#work`'s catch (`apps/desktop/src/remote/serve.ts`, about line 515), while a second opening of the same view gets `in_use`. The phone must hear the real reason, with words a shop owner understands.
2. The `in_use` words also cover a session opening its own view twice: say which case it is.
3. One paired device can start up to four listings at once from one stream (against one before 110a): bring it back to one listing in flight per device and session, without making a listing wait behind a power act (110a's choice), and keep pictures out of the simulator queue.
4. A request decrypted in the same turn its session ends is still started (it cannot act without its own passkey): drop it.

Never start a simulator, Simulator.app, Xcode's tools or adb for real, and never open the app's window; test with the fakes 110 and 110a use.

## Tests

Each point with its test; mutation-check points 1 and 3 and name the mutants. Run the desktop unit suite, the machine-client and web tests, the type check (`pnpm --config.verify-deps-before-run=false typecheck`), the Playwright specs you change (`MANUAL_E2E_WORKERS` is not a thing: use `MANUT_E2E_WORKERS=4`), and the whole Rust suite if you touch Rust (`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-110 CARGO_BUILD_JOBS=8 cargo test --locked -- --skip keychain`).

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/110b-sims-left.md` (By "Claude Opus, for the lead"), then `git fetch origin && git merge --no-edit origin/alpha`, push with `git push -u origin fix/sims-review-2`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh fix/sims-review-2 159 "110b: ..." <body file>` (a draft into alpha through REST, `Closes #159`, CodeRabbit asked; end the body with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh fix/sims-review-2 "$(git rev-parse HEAD)"` (the full SHA). A red job is yours; if a macOS job is cancelled because no runner ever started, say so and stop. Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 250 words): each point and its test, the mutants, the commands with counts, the pull request's number, the CI run, and what the lead should read closely.
