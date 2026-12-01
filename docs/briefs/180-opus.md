You are a Claude helper (Opus) building plan item 180 of Manut AI for the lead (Claude Opus): CI's run time, the loop the owner picked to make faster. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item180-ci-speed (branch `ci/faster-runs`, made from `pilot/week-1`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

Row 180 in `docs/plan.md` and the 180 section of `docs/backlog-notes.md` are your spec. The workflow is `.github/workflows/ci.yml`; its scripts and their tests are in `.github/scripts/` (`changed-areas.mjs`, `e2e-shards.mjs`, `e2e-timings.mjs`, `playwright-summary.mjs`, each with a `.test.mjs`); `docs/decisions/2026-11-30-ci-green-trees.md` says why a push to main or a pilot branch is measured from its nearest green commit; `.claude/skills/ci-read/` reads a run.

## The goal

From push to green takes about 20 minutes; the four desktop Playwright shards (9 to 13 minutes each) are the long pole, then Rust on macOS (7.5 minutes). Make the run faster without checking less:

1. Measure first: time each step of one Playwright shard and of the Rust macOS job from a recent run's logs (`gh run view <id> --log`, run 46574221489 is train 17's), and say where the minutes go (install, browsers, building the app, starting servers, the specs themselves, waiting for a runner).
2. Then cut what repeats: build what every shard builds once and share it (an artifact, or the cache), cache what is installed every time (pnpm's store, Playwright's browsers, cargo), balance the shards by the measured timings (`e2e-timings`), and add shards on free runners if the measurement says it pays. The repository is public, so GitHub's standard runners are free; a paid or larger runner needs the owner: do not add one.
3. Every push must still run every spec and test it runs today, the green-trees rule must still hold, and `Desktop Playwright (all shards)` must still fail when any shard fails. If a change would check less, leave it out and say so in your report.

## Tests

Every script you change keeps or gains its tests (`node --test .github/scripts/<name>.test.mjs`); a new script comes with one. Run the whole `.github/scripts/*.test.mjs` set. The workflow itself is tested by its runs: push, and read each run with `.claude/skills/ci-read/scripts/ci-failures.sh` when one fails.

## Measure after

Three runs of the changed workflow on your branch (push, then `gh run rerun <id>` twice, or three small pushes), with the time from start to green and each Playwright shard's time, beside the three runs before (from `gh run list --branch pilot/week-1` and the train branches of 1 Dec). Write both into a row of `docs/decisions/180-ci-speed.md` (By "Claude Opus, for the lead").

## Finish

As your standing rules say: small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), `git fetch origin && git merge --no-edit origin/pilot/week-1`, push with `git push -u origin ci/faster-runs`, and wait for CI on that exact commit with `.claude/skills/lead-merge/scripts/ci-wait.sh ci/faster-runs "$(git rev-parse HEAD)"` (the full SHA; exit 0 only when green; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). Never change a repository setting, a branch protection rule, an Actions permission or a secret; never cancel or rerun another branch's run. Never push to `main` or `pilot/week-1`, never merge into them, never force. Never start the app or open its window. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): where the minutes went; what you changed (files) and what each saved; what you left out and why; the before and after times over three runs each; the script tests with counts; and what the lead should read closely.
