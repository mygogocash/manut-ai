You are a Claude helper (Sonnet) building plan item 230 of Manut AI for the lead (Claude Opus): the owner's link code in the app. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item230-owner-code (branch `feat/owner-link-code`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Row 230 in `docs/plan.md` is your spec (issue #210), from item 220's coverage audit (`docs/desktop-coverage.md`, "Gaps in build order"). Today an owner who signs in by email never reaches their shop, because the app never shows the link code. Read `docs/several-shops.md` (around line 113), `docs/turning-on.md` (around 170-172), `docs/sign-in-options.md` (around 83-86) and the API's `POST /v1/shops/owner-code` in `apps/api/src/shops.ts` with its tests, then:

1. A signed-in owner asks for the code from Settings › People, and from the shop switcher if it fits there, and the app shows its eight characters, when it ends, and the one way to send it to the operator the documents describe. Words a Thai shop owner understands, in all the app's dictionaries (English and Thai written properly; the others as the dictionaries' own rule says).
2. A person signed in by email who is in no shop is told why they see no shop and offered the code.
3. The code is shown, never logged, never put in a URL, and gone from the screen when it ends.

Use the API client the desktop already has; add no second way to call the API. Check the API's real answer shapes in its tests, not from memory.

## Tests

Each point with a test that fails without it (component tests, and a Playwright spec if the page has them), mutation-check point 3 and the expiry, and name the mutants. Run the desktop unit suite, the type check (`pnpm --config.verify-deps-before-run=false typecheck`), `pnpm lint`, and the Playwright specs you change (`MANUT_E2E_WORKERS=4`). No Rust here.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/230-owner-link-code.md` (By "Claude Sonnet, for the lead"), credits in `CREDITS.md` for anything lifted, then `git fetch origin && git merge --no-edit origin/alpha`, `pnpm lint` and the type check once more, push with `git push -u origin feat/owner-link-code`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh feat/owner-link-code 210 "230: the owner's link code in the app" <body file>` (a draft into alpha, `Closes #210`, CodeRabbit asked; end the body with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh feat/owner-link-code "$(git rev-parse HEAD)"` (the full SHA; it now also searches GitHub's unfiltered run listing). A red job is yours: fix it, or if it is a known flaky test (`docs/handoff.md`, "Known flaky tests") re-run that job once with `gh run rerun <run id> --failed` and say so. Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force, never skip a git hook. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 250 words): each point and its test, the mutants, the commands with counts, the pull request number, the CI run, and what the lead should read closely.
