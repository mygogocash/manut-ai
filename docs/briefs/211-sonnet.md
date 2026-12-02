You are a Claude helper (Sonnet) building plan item 211 of Manut AI for the lead (Claude Opus): oxlint clean. The owner, 2 Dec 2026: "please maximize Bun, oxlint, orbstack for our project". Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item211-oxlint (branch `fix/oxlint-clean`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Your spec (issue #172): the project's linter is oxlint: `pnpm lint` runs `oxlint --type-aware apps/desktop/src apps/web/src apps/api/src packages` with `.oxlintrc.json`. It fails today (at least four errors in `useLaneFolder.test.ts`, from item 167h), and CI does not run it.

1. Make `pnpm lint` pass everywhere: fix each error in the code, never by weakening a test's assertion; turn a rule off only where it is wrong for this codebase, with the reason in `.oxlintrc.json` (oxlint's config takes comments) and in the decisions file.
2. Turn on oxlint's correctness category fully, and its suspicious and perf categories where they fit: run each, count the findings per rule, fix the real ones, and turn off (with the reason) a rule whose findings are mostly noise here. Keep the type-aware run.
3. Add `pnpm lint` to the helper skill's checks before a push (`.claude/skills/helper/SKILL.md`), and say how long it takes. Do not change anything in `.github/` (row 208 adds the CI job after rows 195 and 201, which change `ci.yml`).

## Tests

`pnpm lint` exits 0; every test file you touch passes; the desktop, web and API unit suites and the package tests pass with the same counts as before your change; the type check (`pnpm --config.verify-deps-before-run=false typecheck`) passes. Never start the app.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/211-oxlint-clean.md` (By "Claude Sonnet, for the lead": each rule turned on or off and why, the counts before and after), then `git fetch origin && git merge --no-edit origin/alpha`, push with `git push -u origin fix/oxlint-clean`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh fix/oxlint-clean 172 "211: oxlint clean, more categories on" <body file>` (end the body with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh fix/oxlint-clean "$(git rev-parse HEAD)"` (the full SHA). A red job is yours; if a macOS job is cancelled because no runner ever started, say so and stop. Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 200 words): the rules and counts, what you fixed, the commands with counts, the pull request's number and the CI run.
