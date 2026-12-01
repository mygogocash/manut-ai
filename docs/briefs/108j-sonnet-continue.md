You are a Claude helper (Sonnet) finishing plan item 108j of Manut AI for the lead (Claude Opus). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108j-local-road (branch `feat/local-road`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

Your spec is the lead's brief `/tmp/lead-cc/108j-codex.md` (read it whole; its sandbox limits do not apply to you: you commit, run Playwright and push).

## State

A Codex helper started it and ran out of credits; a Claude Sonnet helper continued and was stopped by a usage limit before its first commit. All their work is uncommitted in the worktree (about 42 files: the shell's door in `remote_door.rs` and `lib.rs`, the desktop's client and Settings, the four dictionaries).

## How to finish

Read `git status`, `git diff` and `git log --oneline origin/pilot/week-1..HEAD` first, and continue from that work: keep what
is right, fix or replace what is not. Then do everything the brief's Tests and Docs sections ask, and finish as your standing
rules say: commit (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Codex
gpt-6.1-sol <noreply@openai.com>` and `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), `git fetch origin && git
merge --no-edit origin/pilot/week-1`, run again what the merge touched, push with `git push -u origin feat/local-road`, and wait for
CI on that exact commit with `.claude/skills/lead-merge/scripts/ci-wait.sh feat/local-road "$(git rev-parse HEAD)"` (the full SHA;
exit 0 only when green; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours.

This Mac has 18 cores and 64 GB. Rust is installed (cargo 1.100.1; `source "$HOME/.cargo/env"` if cargo is not on PATH): use
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-108j` and `CARGO_BUILD_JOBS=8` (other helpers build Rust at
the same time). Never start the app or open its window, never capture the screen, never trigger a macOS permission prompt.
Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`, `docs/handoff.md`,
`docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): what you built (files); how each rule is enforced and its test; the mutants; the
commands with counts; the CI run and its result; and what the lead should read closely.
