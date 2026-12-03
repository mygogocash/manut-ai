You are a Claude helper (Opus) building plan item 235 of Manut AI for the lead (Claude Opus): workflows' two safety holes. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item235-workflow-holes (branch `fix/workflow-holes`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Row 235 in `docs/plan.md` is your spec (issue #215), from item 220's coverage audit. Read `docs/code-editor.md` around lines 3304-3306 and the workflows code (`apps/desktop/src/workflows/` and what it calls in `src-tauri`), then:

1. The workflow allowance (what a person allowed a workflow to do alone) is kept today in the app's web storage, which any script in the page can write. Keep it where only the app writes it: the shell's own file under the app's data folder, or the keychain, whichever the code already uses for something of the same kind (say which and why in the decisions file). An allowance found in web storage is not trusted: it is dropped, and the person is asked again; nothing a person allowed is silently lost, so tell them once in their words.
2. After git makes a lane's folder, check the project's real path again, so a folder swapped for a link between the check and the use is refused, with words a person understands.

Approvals settle once through `packages/approval-core`; add no second way round it.

## Tests

Each point with a test that fails without it (TypeScript and, if you touch Rust, Rust: a link swapped in at the moment between the check and the use, and an allowance planted in web storage). Mutation-check both points and name the mutants. Run the desktop unit suite, the type check (`pnpm --config.verify-deps-before-run=false typecheck`), `pnpm lint`, the Playwright specs you change (`MANUT_E2E_WORKERS=4`), and if you touch Rust the whole suite (`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-235 CARGO_BUILD_JOBS=6 cargo test --locked -- --skip keychain`).

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/235-workflow-holes.md` (By "Claude Opus, for the lead"), credits in `CREDITS.md` for anything lifted, then `git fetch origin && git merge --no-edit origin/alpha`, `pnpm lint` and the type check once more, push with `git push -u origin fix/workflow-holes`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh fix/workflow-holes 215 "235: workflows' two safety holes" <body file>` (a draft into alpha, `Closes #215`, CodeRabbit asked; end the body with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh fix/workflow-holes "$(git rev-parse HEAD)"` (the full SHA; it now also searches GitHub's unfiltered run listing). A red job is yours: fix it, or if it is a known flaky test (`docs/handoff.md`, "Known flaky tests") re-run that job once with `gh run rerun <run id> --failed` and say so. Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force, never skip a git hook. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 250 words): each point and its test, the mutants, the commands with counts, the pull request number, the CI run, and what the lead should read closely.
