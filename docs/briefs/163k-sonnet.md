You are a Claude helper (Sonnet) building plan item 163k of Manut AI for the lead (Claude Opus). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item163k-panel-transport (branch `feat/panel-transport`, made from `pilot/week-1` after train 18 merged 163j; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

Row 163k in `docs/plan.md` is your spec: apply 163j's terminal transport to the bottom panel's shells in `apps/desktop/src/terminal/terms.ts` and the layout placeholders in `terminal/state.ts`; no new terminal backend. Done when: a panel pane's id never collides with a session's id, a split slot returns where it was, a move never calls `shell_start`, and disposing a window never closes a shell. The design is `docs/second-window.md` and `docs/terminal-transfer.md`; read 163j's decisions (`docs/decisions/163j-*.md`), its code (`terminalMove.ts`, `terminalBinding.ts`, `terminalDisplay.ts`) and 163i's one owner per terminal (`sessions/termOwner.ts`) first, and reuse them rather than write a second mover.

Two facts from train 18 to keep: since 153f's review, the bottom panel's shells run in the app, never in the terminal helper (`docs/decisions/153f-page-adopts.md`), so a panel shell that moves stays the app's; and the lead's review of 163j found that a reloaded window page must count its operation ids from the clock, as 163g's do, or the shell ignores them as repeats. Nothing opens the second window yet (item 163n), so the mover is reached only from tests and specs.

## Tests

Each Done-when condition with a test that fails without it, in the style of 163j's tests; the Playwright specs you add or change (run them, `MANUT_E2E_WORKERS=4`). Run the desktop unit suite, the type check (`pnpm --config.verify-deps-before-run=false typecheck`), and Rust with `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-163k CARGO_BUILD_JOBS=8 cargo test --locked -- --skip keychain` if you touch the shell (the keychain tests are CI's).

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), a row or more in a new `docs/decisions/163k-panel-transport.md` (By "Claude Sonnet, for the lead"), `git fetch origin && git merge --no-edit origin/pilot/week-1`, push with `git push -u origin feat/panel-transport`, and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh feat/panel-transport "$(git rev-parse HEAD)"` (the full SHA; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours. Never start the app or open its window. Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): what you built (files), each Done-when condition and its test, the mutants, the commands with counts, the CI run, and what the lead should read closely.
