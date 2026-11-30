You are a Codex helper building plan item 153d of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item153d-daemon-door (branch `feat/daemon-door`, made from the
lead's merge train that holds item 153b). Run every command from it. Your sandbox keeps `.git` read-only and cannot start
Playwright's browsers or the app's window: do not commit, fetch or merge, run no Playwright spec, never open the app, and
leave your work uncommitted. No new crate and no new npm dependency. Rust is installed (cargo 1.100.1): use
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153d` (writable for you) and `CARGO_BUILD_JOBS=12`. This Mac
has 18 cores and 64 GB.

Row 153d in `docs/plan.md`. The design is `docs/terminal-daemon.md`: "The process" (name, start and stop; where it lives;
who may connect and how that is checked; what it holds), "Safety rules", "Threat model", the spike 153a's note (start the
daemon with `posix_spawn`, never a fork during AppKit's start; a child in its own session survives the app), and "What 153b
built" (the frames, messages and mutual proof this item puts on a socket). The owner's answers of 30 Nov 2026
(`docs/decisions/2026-11-30-owner-answers.md`): built behind a switch that stays off until the first signed release; the
helper is named `manut`; the key stays in the keychain (the app hands it over; the daemon never reads the keychain).

## The rules this item proves

S1 (the daemon decides and answers nothing; the whole frame list pinned; a peer that fails its proof sends `input` and
nothing is written), S4 (nothing listens on a network: only its Unix socket, checked from its own descriptors and by a
source test that finds no TCP, UDP or network bind in its modules), S5 (a stale, foreign or newer helper is refused; a socket
with no lock holder is replaced only after a failed connect; a lock held with no answering socket is waited on, never
replaced), S6 (secrets only in memory: a canary in the environment, arguments and output appears nowhere on disk, in the log
or on standard error) and S11 (the limits: connections, frame size, 3 seconds to prove; a claimed length is never allocated
past them). Read each rule's whole row in the design's table.

## Build

`--terminal-daemon` in `main.rs`; the folder, lock and socket checks; the umask bind; the path rule and its fallback; the
peer's user and audit token read through `computer::hub`'s `Peers`; the key from the app on standard input only (never the
keychain, a file, an argument or an environment variable); the mutual proof within 3 seconds; the limits; a log of events
only; the idle exit; `daemon_status` read only; the switch file, off by default. No sessions yet (153e), and nothing in the
app starts the daemon yet.

## Tests

Real-binary tests in `apps/desktop/src-tauri/tests/terminal_daemon.rs` for S1, S4, S5, S6 and S11 as the design's table
says, with sockets under a temporary folder your sandbox can write. Mutation-check each rule's guard (remove it, show its test
fails, restore it) and name the mutants. Run `cargo test --locked` for your tests and modules and once whole, and `pnpm
--config.verify-deps-before-run=false typecheck`. Inside your sandbox the whole Rust suite fails about 24 keychain and system
tests that pass in CI: name any failure outside your work.

Docs: "What 153d built" in `docs/terminal-daemon.md`; rows in a new `docs/decisions/153d-daemon-door.md` in the form
`docs/decisions/README.md` gives (By "Codex, for the lead"). Do not touch `docs/plan.md`, `docs/handoff.md`,
`docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you built (files); how each of S1, S4, S5, S6 and S11 is enforced and its test; the mutants;
the commands with counts; anything your sandbox stopped you checking; and what the lead should read closely (the peer check,
the key on standard input, the bind).
