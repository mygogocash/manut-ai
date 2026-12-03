You are a Claude helper (Sonnet) building plan item 208 of Manut AI for the lead (Claude Opus): oxlint as a CI gate. The owner, 2 Dec 2026: "please maximize Bun, oxlint, orbstack for our project". Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item208-lint-gate (branch `ci/lint-gate`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Row 208 in `docs/plan.md` is your spec (issue #169). The project's linter is oxlint (`pnpm lint`: `oxlint --type-aware` with `.oxlintrc.json`), and CI does not run it. Add a lint job to `.github/workflows/ci.yml` that the `result` job needs (CI result), in the same style as the other jobs: it is fast, so say whether it runs on every run or only when code changed, and why; keep `changed-areas.mjs`'s job list and `ci-result.test.mjs`'s check that the result needs every job in step.

Two things move under you: another lead session is changing `ci.yml`'s result job, `ci-result.test.mjs` and `changed-areas.mjs` for rows 200 and 201, so keep your hunks small, merge `origin/alpha` at the end and keep both sides' intent; and row 211 (#172, `fix/oxlint-clean`) is making `pnpm lint` pass, so until it is in alpha your lint job fails on the errors it fixes (for example in `useLaneFolder.test.ts`). Build and test the job, push, and if CI's only red job is your lint job failing on those known errors, stop and say so in your report: the lead resumes you once 211 is merged, to merge alpha and finish.

## Tests

The CI script tests (`node --test .github/scripts/*.test.mjs`) and the root node test list pass; a test that the result needs the lint job. Never call GitHub for real from a test.

## Finish

Small commits (a message file from `mktemp -d`, committed with the file option, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), a row in a new `docs/decisions/208-lint-gate.md` (By "Claude Sonnet, for the lead"), then `git fetch origin && git merge --no-edit origin/alpha`, push with `git push -u origin ci/lint-gate`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh ci/lint-gate 169 "208: oxlint as a CI gate" <body file>` (end the body with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh ci/lint-gate "$(git rev-parse HEAD)"` (the full SHA). Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force, never skip a git hook. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 150 words): the job, the tests, the pull request's number, the CI run, and whether it waits for 211.
