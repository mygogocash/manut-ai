You are a Claude helper (Opus) building plan item 109b of Manut AI for the lead (Claude Opus): what the reviews of 109a (merged as #149) left, all before row 192 turns threads started by a webhook on. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item109b-hooks-left (branch `fix/hooks-review-2`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

Two rules of the owner's, 2 Dec 2026, newer than parts of the skill files you will read: `alpha` is the one working branch (`main` is production; `pilot/week-1` is frozen), and each ticket merges through its own pull request into alpha. Where a skill or script still says `pilot/week-1`, read alpha.

Row 109b in `docs/plan.md` is your spec (its issue is #158), with `docs/decisions/109a-hooks-review.md`, the reviews in `/tmp/lead-cc/reviews/r109a-findings.md` (three reads) and CodeRabbit's on #149 (`gh api repos/mygogocash/manut-ai/pulls/149/reviews` and `.../pulls/149/comments`), and `docs/remote-access.md`'s part on threads started by a webhook. Nothing here may be reachable while `HOOKS_ENABLED` is off. The points, each with its own test:

1. The rotation walk racing a claim (the reviewer's later point; inside an address's object, waiting on another object or on sealing lets other requests run before the code resumes).
2. A re-key whose claim times out (the reviewer's case 3(d)), and a first claim slower than the 30-second deadline written after its release, leaving a stray claim with no daily alarm: neither may leave an address that answers deliveries with no claim the Mac knows of, or a claim with no daily check.
3. What a free host id can create (RT-1: a host id needs no account): orphaned addresses waking daily for ever, and a burst of 1,000 payments blocking an address for three days. Bound both, and say the numbers and why.
4. Telling the Mac when an address's seal cannot be opened, so the card does not say Ready while every delivery gets 503.
5. An audit event for the walk (who ran it, when, what it found), in the API's existing audit log, never with a secret in it.
6. The third read's nits: the "half a minute" comment, reseal before reindex, and "next hour" in the refusal's words.

## Tests

Each point with a test that fails without it (the API's tests run in real workerd); mutation-check points 1 to 3 and name the mutants. Run the API suite, the desktop unit suite and the type check (`pnpm --config.verify-deps-before-run=false typecheck`). Never deploy, never set a Wrangler secret, never turn `HOOKS_ENABLED` on anywhere, never start the app.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/109b-hooks-left.md` (By "Claude Opus, for the lead") and the changed lines of `docs/remote-access.md` and `docs/pilot-api.md`, then `git fetch origin && git merge --no-edit origin/alpha`, push with `git push -u origin fix/hooks-review-2`, and open your pull request into alpha through REST (not `gh pr create`: every session shares the owner's hourly GraphQL limit): write a body file (what changed, the tests and mutants, what the lead should read closely, then a line `Closes #158`, then a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), then `gh api repos/mygogocash/manut-ai/pulls -f title="109b: ..." -f head=fix/hooks-review-2 -f base=alpha -F draft=true -F body=@<file> --jq .number`, then `gh api repos/mygogocash/manut-ai/issues/<n>/comments -f body='@coderabbitai review'`. Wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh fix/hooks-review-2 "$(git rev-parse HEAD)"` (the full SHA; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours; if a macOS job is cancelled because no runner ever started, say so and stop. Never push to `main`, `alpha` or `pilot/week-1`, never merge into them, never mark your pull request ready, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): each point and its test, the mutants, the commands with counts, the pull request's number, the CI run, and what the lead should read closely.
