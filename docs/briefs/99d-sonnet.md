You are a Claude helper (Sonnet) building plan item 99d of Manut AI for the lead (Claude Opus): what the reviews of 99c (the Shortcuts page's points, merged as #151) left. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item99d-keys-left (branch `fix/keys-review-2`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

Two rules of the owner's, 2 Dec 2026, newer than parts of the skill files you will read: `alpha` is the one working branch (`main` is production; `pilot/week-1` is frozen), and each ticket merges through its own pull request into alpha. Where a skill or script still says `pilot/week-1`, read alpha.

Row 99d in `docs/plan.md` is your spec (its issue is #157), with `docs/decisions/99c-keys-review.md` and the reviews in `/tmp/lead-cc/reviews/r99c-findings.md` (first and second read) and CodeRabbit's on #151 (`gh api repos/mygogocash/manut-ai/pulls/151/reviews` and `.../pulls/151/comments`). The points, each with its own test:

1. ⌥ alone on a Mac for a single action too: Details on ⌥E stops é being typed in fields. Refuse ⌥ without ⌘ or ⌃ for single actions on a Mac as 99c did for the families, in the setters and on read-back, with the page's words in all four dictionaries; a refused key's fallback must not take another action's key (99c's rule).
2. Forget the worktree choices that make the app do more (`cleanMerged`, `remote`) when a folder is removed from the list, as 99c did for source control; never loosen a stricter choice.
3. CodeRabbit's three on #151: a refused rollback in Remove from list hidden from the person (`sourceControl.ts:211`: say so, and keep what is needed to recover); a removal interrupted between its two writes that a later session cannot recover (make it recoverable, or say why it cannot be and what the person sees); a request's detail falling back to a row whose snapshot still carries a checkout no longer in the repository map (it can change a proposed merge's method or credit, never authorize one: read the current map instead).

## Tests

Each point with a test that fails without it; mutation-check points 1 and 3 and name the mutants. Run the desktop unit suite, the type check (`pnpm --config.verify-deps-before-run=false typecheck`) and the Playwright specs you add or change (`MANUT_E2E_WORKERS=4`). Never start the app or open its window.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/99d-keys-left.md` (By "Claude Sonnet, for the lead"), then `git fetch origin && git merge --no-edit origin/alpha`, push with `git push -u origin fix/keys-review-2`, and open your pull request into alpha through REST (not `gh pr create`: every session shares the owner's hourly GraphQL limit): write a body file (what changed, the tests and mutants, what the lead should read closely, then a line `Closes #157`, then a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), then `gh api repos/mygogocash/manut-ai/pulls -f title="99d: ..." -f head=fix/keys-review-2 -f base=alpha -F draft=true -F body=@<file> --jq .number`, then `gh api repos/mygogocash/manut-ai/issues/<n>/comments -f body='@coderabbitai review'`. Wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh fix/keys-review-2 "$(git rev-parse HEAD)"` (the full SHA; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours; if a macOS job is cancelled because no runner ever started, say so and stop. Never push to `main`, `alpha` or `pilot/week-1`, never merge into them, never mark your pull request ready, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 250 words): each point and its test, the mutants, the commands with counts, the pull request's number, the CI run, and what the lead should read closely.
