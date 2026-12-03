You are a Claude helper (Sonnet) building plan item 231 of Manut AI for the lead (Claude Opus): signing in where an owner looks for it. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item231-sign-in-where (branch `feat/sign-in-where`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Row 231 in `docs/plan.md` is your spec (issue #211), from item 220's coverage audit, for the pilot of 7 Dec. Read `docs/sign-in-options.md` (lines 59-89) and plan row 33 first. Today the email code sign-in lives only in Settings › Developer (`apps/desktop/src/settings/EmailSignIn.tsx`), and the first run's Welcome says signing in comes later (`src/onboarding/Onboarding.tsx`, lines 8-9).

1. The same sign-in (reuse `EmailSignIn`, do not copy it) on the first run's Welcome, as a choice beside trying the app in Practice, and in Settings › General; Settings › Developer keeps it.
2. Practice and Connected named in an owner's words wherever the person chooses (what each means for their shop, in one line each), in all the app's dictionaries (English and Thai written properly; the others as the dictionaries' own rule says).
3. `apps/desktop/README.md` (lines 43-44, "do not ship this build to an owner"): say what is now true. Item 230 is being built at the same time on another branch (the owner's link code in Settings › People); do not build that, and keep your changes out of Settings › People so the two merge cleanly.

## Tests

Each point with a test that fails without it (component tests, and the onboarding Playwright spec if it exists); a test that the Welcome sign-in and Settings' are the one component. Run the desktop unit suite, the type check (`pnpm --config.verify-deps-before-run=false typecheck`), `pnpm lint`, and the Playwright specs you change (`MANUT_E2E_WORKERS=4`). No Rust here.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/231-sign-in-where.md` (By "Claude Sonnet, for the lead"), credits in `CREDITS.md` for anything lifted, then `git fetch origin && git merge --no-edit origin/alpha`, `pnpm lint` and the type check once more, push with `git push -u origin feat/sign-in-where`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh feat/sign-in-where 211 "231: signing in where an owner looks for it" <body file>` (a draft into alpha, `Closes #211`, CodeRabbit asked; end the body with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh feat/sign-in-where "$(git rev-parse HEAD)"` (the full SHA; it now also searches GitHub's unfiltered run listing). A red job is yours: fix it, or if it is a known flaky test (`docs/handoff.md`, "Known flaky tests") re-run that job once with `gh run rerun <run id> --failed` and say so. Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force, never skip a git hook. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 200 words): each point and its test, the commands with counts, the pull request number, the CI run, and what the lead should read closely.
