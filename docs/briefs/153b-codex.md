You are a Codex helper building plan item 153b of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item153b-daemon-protocol (branch `feat/daemon-protocol`). Run every
command from it. Your sandbox keeps `.git` read-only: do not commit, fetch or merge; leave your work uncommitted.

Row 153b in `docs/plan.md` (read it whole): the terminal daemon's protocol and pure parts, no process: frames of
`[u32 total][u32 json][JSON][tail]` (at most 1 MiB), the message set, the mutual HMAC proof (RFC 4231's vectors), the ring,
the session and manifest records with versions, golden fixtures, in `apps/desktop/src-tauri/src/term_daemon/`. The owner
answered item 153's ten questions as recommended on 30 Nov (`docs/decisions/2026-11-30-owner-answers.md`). Design:
`docs/terminal-daemon.md`: "The process" (who may connect and how it is checked, what it holds), "Screens and modes", "The
hand-over" (the manifest), "Safety rules", "Threat model", and "Spike 153a" (what the spike found). Paradev's `pty-daemon` is
described there; read the design, do not copy code from elsewhere.

## Build, pure Rust, nothing that opens a socket, starts a process or touches the keychain

1. Frames: encode and decode `[u32 total][u32 json][JSON][tail]`, refusing a frame over 1 MiB, a JSON length past the
   frame, a truncated frame, and trailing bytes; never panicking on any input.
2. The message set the design names, as typed messages with a version, decoded strictly (an unknown message or field is
   refused or kept as unknown exactly as the design says).
3. The mutual proof: HMAC-SHA256 over the existing `sha2` crate (0.10.9 in Cargo.lock; there is no `hmac` crate and you
   add no dependency), checked against RFC 4231's test vectors, compared in constant time, both directions, with the
   transcript the design names, so a replayed or reflected proof fails.
4. The ring (bounded output history) and the session and manifest records with their versions, as the design says.
5. Golden fixtures under `src-tauri/test-data/` and tests that decode them, so a later change to the layout is seen.

## Tests

Every refusal in step 1 (and a fuzz-style table of cut and grown frames); RFC 4231's vectors; a wrong key, a replayed proof
and a reflected proof refused; the ring's bounds; the records' version handling; the golden fixtures. Mutation-check the
constant-time compare's use and the frame length check and say which mutants.

Docs: a short "What 153b built" in `docs/terminal-daemon.md`, rows in a new `docs/decisions/153b-daemon-protocol.md` (By
"Codex, for the lead"). Do not touch `docs/plan.md` or `docs/handoff.md`.

Before you report: `CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked
term_daemon` in `apps/desktop/src-tauri`, `cargo clippy --locked` on your module if it runs, and
`pnpm --config.verify-deps-before-run=false typecheck`. Report under 250 words: what you built, the mutants, the commands
with results, and what the lead should read closely (the proof and the frame decoder).
