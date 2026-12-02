You are a Claude helper (Sonnet) building plan item 197 of Manut AI for the lead (Claude Opus): `CI result` fails when an area is true but its job was skipped. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item197-result-skips (branch `ci/result-skips`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Row 197 in `docs/plan.md` is your spec (issue #152), with `docs/decisions/194-ci-result.md` (how the `result` job in `.github/workflows/ci.yml` and `.github/scripts/ci-result.test.mjs` work today). Today a job that should have run and was skipped anyway, by a bug in `changed-areas` or a wrong condition, counts as passed outside runs into `main`. Make the result read each area's flag from the `changes` job (What changed) beside its job's state: a job whose area is true and that was skipped fails the result. Keep everything 194 decided (the name `CI result` only on a pull request's run into `main`, every job there, only success passing there).

Another lead session is changing the same files right now for rows 200 and 201 (the result job, `ci-result.test.mjs`, `changed-areas.mjs`): keep your hunks small and in one place, merge `origin/alpha` at the end, and resolve anything that meets by keeping both sides' intent.

## Tests

A test for each area (its job skipped while its flag is true fails the result; a job skipped with its flag false passes); mutation-check the area check and name the mutants. Run every CI script test (`node --test .github/scripts/*.test.mjs`) and the root node test list. Never call GitHub for real from a test.

## Finish

Small commits (a message file from `mktemp -d`, committed with the file option, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), a row in `docs/decisions/194-ci-result.md` or a new `docs/decisions/197-result-skips.md` (By "Claude Sonnet, for the lead"), then `git fetch origin && git merge --no-edit origin/alpha`, push with `git push -u origin ci/result-skips`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh ci/result-skips 152 "197: CI result fails when an area is true but its job was skipped" <body file>` (end the body with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh ci/result-skips "$(git rev-parse HEAD)"` (the full SHA). A red job is yours; if a macOS job is cancelled because no runner ever started, say so and stop. Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force, never skip a git hook. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 150 words): the change, the tests and mutants, the pull request's number and the CI run.
