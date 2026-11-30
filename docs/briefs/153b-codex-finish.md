You are a Codex helper finishing plan item 153b of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Your spec is the lead's brief for this item: `git show origin/pilot/week-1:docs/briefs/153b-codex.md` (read it whole). Two things
changed since it was written. The worktree is now /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item153b-daemon-protocol
(branch `feat/daemon-protocol`); run every command from it. And the first run was stopped mid-way when work moved to this
Mac: its work is the WIP commit 33fcef36 on this branch (`apps/desktop/src-tauri/src/term_daemon/`, the fixtures under
`apps/desktop/src-tauri/test-data/term-daemon/`, "What 153b built" in `docs/terminal-daemon.md`, and
`docs/decisions/153b-daemon-protocol.md`). None of it has been compiled on this Mac yet, and the decisions file says the
mutation results and the final gate were still to run.

Your sandbox keeps `.git` read-only and cannot start Playwright's browsers: do not commit, fetch or merge, and leave your
work uncommitted. No new crate. Rust is installed (cargo 1.100.1). Use `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153b`
(writable for you; another helper builds Rust at the same time in its own target folder) and `CARGO_BUILD_JOBS=12`. This
Mac has 18 cores and 64 GB.

## Finish

1. Read what is there against the brief and the design sections it names in `docs/terminal-daemon.md`; complete anything
   the brief asks for that is missing.
2. `cargo test --locked term_daemon` in `apps/desktop/src-tauri` until it is green. Then run the whole `cargo test --locked`
   once and say whether any failure is outside `term_daemon` (not yours: name each).
3. `cargo clippy --locked --all-targets`: no warning in `term_daemon`.
4. The brief's mutation checks (the constant-time compare's use and the frame length check), plus the proof's role labels
   and its single use (a replayed or reflected proof); restore the source after each. Record each mutant, the command and
   the result in the decisions file's "Verification and mutation recipe" section.
5. `pnpm --config.verify-deps-before-run=false typecheck`.

Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you completed or changed since the WIP; the mutants; the commands with counts; any failure
outside `term_daemon`; and what the lead should read closely (the proof and the frame decoder).
