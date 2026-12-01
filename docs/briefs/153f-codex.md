You are a Codex helper building plan item 153f of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item153f-page-adopts (branch `feat/daemon-page`, made from 153e's branch, which
holds every daemon item so far). Run every command from it. Your sandbox keeps `.git` read-only and cannot start Playwright's
browsers or the app's window: do not commit, fetch or merge, run no Playwright spec (write the specs; CI runs them), never
open the app, and leave your work uncommitted. No new crate and no new npm dependency. Rust is installed (cargo 1.100.1): use
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153f` (writable for you) and `CARGO_BUILD_JOBS=10`. This Mac
has 18 cores and 64 GB; other helpers build at the same time.

Row 153f in `docs/plan.md` (read it whole). The design is `docs/terminal-daemon.md` (the sections the row names, "Safety
rules", "Threat model", and "What 153b built" to "What 153e built"); the daemon's code is
`apps/desktop/src-tauri/src/term_daemon/`, and the app's side `src-tauri/src/sessions.rs` and `sessions/daemon.rs`.
Everything stays behind the daemon's switch, which is off: with it off, nothing a person sees today may change.

## Build and rules

The page's side: `reset()` adopts kept terminals (`chat_close_all` stays until 153h), the resume snapshot's daemon ids, a
session the page does not know, the quit card (Ask, Keep, Stop) through `ExitRequested`, Settings, Terminal's switch and its
helper block, Stop everything behind its card, each row's "kept while closed" line, the mock host's `adopt`, and Playwright
specs. Words in all four dictionaries (English first, the same keys in `ja`, `ko`, `zh`, in the area file named after the
key's prefix as `apps/desktop/src/i18n/README.md` says), and the i18n snapshot written again (`UPDATE_I18N_SNAPSHOT=1`).
S9: ending a person's work is a press and never automatic; Stop everything, a degraded helper's restart and a foreign
helper's stop each ask first with a card that names the count; a quit with Keep ends nothing. S12: the page is given no more
than before: no path, key, frame or descriptor of the daemon reaches the webview; the page-facing command list is pinned
by a test, and it adds only a read-only status and Stop everything. Mutation-check S9's card before Stop everything and the
pinned command list; name the mutants.

Run `cargo test --locked` for the daemon and session modules and then whole once (inside your sandbox about 24 keychain and
system tests fail that pass in CI: name any other), the desktop tests you touch, and `pnpm --config.verify-deps-before-run=false
typecheck`. Docs: "What 153f built" in `docs/terminal-daemon.md`; rows in a new `docs/decisions/153f-page-adopts.md` (By "Codex,
for the lead"). Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you built (files); how each safety rule the row names is enforced and its test; the mutants;
the commands with counts; and what the lead should read closely.
