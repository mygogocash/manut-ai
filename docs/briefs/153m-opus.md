You are a Claude helper (Opus) fixing a flaky test in Manut AI's terminal daemon for the lead (Claude Opus), and the cause behind it. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item153m-tombstones (branch `fix/daemon-tombstones`, made from `pilot/week-1`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

## The failure

`term_daemon::terminals::tests::tombstones_are_bounded_replay_modes_and_never_signal_an_exited_process` (`apps/desktop/src-tauri/src/term_daemon/terminals.rs`) opens `MAX_TOMBSTONES + 2` terminals one after another, each running `printf` and ending, and waits for each one's exit. Under load one of the opens answers `error` instead of opening: "open 11 answered ["error"]" on CI's macOS runner (run 46689167083, 1 Dec), "open 4" and "open 2" in other runs that day, and once in a helper's local run under load: five times on 1 Dec, in most merges' CI. It passes alone. `docs/handoff.md`, "Known flaky tests", has the entry. Item 153l (on `fix/daemon-startup`, not merged yet) changes the daemon's door and startup, not `terminals.rs`'s open: keep to the open path.

## What to do

Find why an open answers `error` under load: read what `open` can refuse with (a pty or pipe that cannot be made, a descriptor or process limit, a child that has not been reaped yet holding a slot, the 153e pool of pipes and sockets, a spawn that fails with EAGAIN), make the test print which one (the reason, never what a person typed), and reproduce it with several copies of the test side by side and something keeping every core busy. Then fix the cause. If the daemon refuses an open that a loaded but healthy machine should allow, that is a product bug: a person would see a terminal fail to start; fix it in the daemon, keeping S8 to S10 in `docs/terminal-daemon.md`. If it is the test's own setup (it opens faster than exits are reaped), fix the setup and say why that is not a product bug. Never weaken an assertion.

## Tests

The test passes at least thirty times under load before and after, with the counts; a test that fails without your fix where one can be written. Run the whole Rust suite with `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153m CARGO_BUILD_JOBS=8 cargo test --locked -- --skip keychain` (the keychain tests are CI's).

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), a row in a new `docs/decisions/153m-daemon-tombstones.md` (By "Claude Opus, for the lead"), `git fetch origin && git merge --no-edit origin/pilot/week-1`, push with `git push -u origin fix/daemon-tombstones`, and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh fix/daemon-tombstones "$(git rev-parse HEAD)"` (the full SHA; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours. Never start the app or open its window. Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 250 words): what refused the open and how you proved it, the fix, the runs under load before and after, the commands with counts, the CI run.
