You are a Claude helper (Sonnet) finishing plan item 163f of Manut AI for the lead (Claude Opus). Read
`.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, and read only what you need
after that.

Your spec is `163f-sonnet.md` beside this brief (follow `docs/second-window.md`'s "Build the window with the same
protections" to the letter, as it says). What changed since it was written:
- The worktree is /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item163f-second-window (branch `feat/second-window`, tracking
  origin). Run every command from it, with absolute paths or `git -C`; never run git in another folder.
- The first Sonnet helper was stopped mid-way when work moved to the new Mac, after six checkpoints. Its decisions file,
  `docs/decisions/163f-second-window.md`, records the whole Rust suite on its merged tree as "1419 passed, 19 ignored, 21
  failed"; nobody had resolved those 21.

The new Mac has 18 cores and 64 GB. Rust is installed (cargo 1.100.1). Use
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-163f` (its own folder: other helpers build Rust at the same time)
and `CARGO_BUILD_JOBS=12`.

## Finish

1. Read the branch's work against the brief: the capability file, the one app-window builder, the navigation guard on both
   windows, the refusal of new windows, the secondary's screens.
2. The whole `cargo test --locked`. For each failure, find whether this branch caused it: the same tests on
   `origin/pilot/week-1` (a temporary worktree with its own target folder, removed afterwards), or the "Desktop Rust" job of
   pilot/week-1's newest green CI run. Fix every failure this branch caused; name every one that is the same on pilot/week-1,
   with its reason if you can see it.
3. The desktop tests in `src/windows` and `src/i18n` (the i18n snapshot again with `UPDATE_I18N_SNAPSHOT=1` if the
   dictionaries changed), the desktop type check, and the Playwright specs the brief names, with
   `MANUT_E2E_WORKERS=4 pnpm exec playwright test <files>` from `apps/desktop`.
4. The brief's mutation checks if the first helper's decisions do not already name them.
5. Commit (`Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), `git fetch origin && git merge --no-edit
   origin/pilot/week-1`, run again what the merge touched, push `feat/second-window`, and wait for CI on that exact commit with
   `.claude/skills/lead-merge/scripts/ci-wait.sh feat/second-window "$(git rev-parse HEAD)"` (the full SHA). A red job is yours.

Rows at the top of `docs/decisions/163f-second-window.md` (By "Claude Sonnet, for the lead"). Do not touch `docs/plan.md`,
`docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you finished; each of the 21 Rust failures (yours and fixed, or not yours and why); the
commands with counts; the CI run and its result; and what the lead should read closely (the capability file, the guard, the
builder).
