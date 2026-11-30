You are a Codex helper building plan item 153c of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item153c-screens-modes (branch `feat/daemon-modes`, made from the
lead's merge train that holds item 153b). Run every command from it. Your sandbox keeps `.git` read-only and cannot start
Playwright's browsers or the app: do not commit, fetch or merge, run no Playwright spec, and leave your work uncommitted. No
new crate and no new npm dependency. Rust is installed (cargo 1.100.1): use
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153c` (writable for you) and `CARGO_BUILD_JOBS=12`. This Mac
has 18 cores and 64 GB.

Row 153c in `docs/plan.md`. The design is `docs/terminal-daemon.md`: "Screens and modes: how a terminal is handed back",
"What was read elsewhere: Paradev's `pty-daemon`" (what `TerminalModes` does), "Safety rules", and "What 153b built", whose
ring and records in `apps/desktop/src-tauri/src/term_daemon/` you build on. On the page: `apps/desktop/src/sessions/term/
leaked-input-modes.ts` and `park.ts` (its extras).

## What to lift

Paradev's `TerminalModes` and `ControlSequenceScanner` and their tests, MIT, Copyright (c) 2025-2026 Superset Inc., from
`paradevai/paradev` at commit `3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`. The lead copied exactly those files, read-only, to
`/tmp/lead-cc/paradev-3b7eb11e/` (`packages/pty-daemon/src/TerminalModes/...` and `LICENSE.md`). Read them only: never run,
install or build anything from that folder. Port them to Rust inside `term_daemon`, keeping their behaviour, and port their
tests as Rust tests named after the originals. Credit them in `CREDITS.md` the way it credits the other lifted code (the
project, the commit, the files, the licence and its notice).

## Build

1. The modes and the scanner in Rust: every output byte seen, modes tracked as Paradev's are, a sequence split across two
   chunks handled.
2. A snapshot of the modes that matches the page's `leaked-input-modes.ts` (the same modes, the same meaning), with a test
   that pins the correspondence so a later change to either side fails it.
3. The mode preamble: the escapes that put a fresh terminal into a snapshot's modes, written before a replay.
4. The ring cut at a line: when 153b's ring drops old output, it cuts at a line boundary, never inside a line or an escape
   sequence, as the design says.
5. The page's attach, in TypeScript beside `park.ts`: the preamble, the replay and the size nudge over `park.ts`'s extras.
   Nothing calls it yet (153f does), and the daemon stays behind its switch.

Nothing in this item opens a socket, starts a process or touches the keychain (153d and later).

## Tests

The ported Paradev tests; a table of sequences split at every byte across two chunks; the snapshot's correspondence with
`leaked-input-modes.ts`; the preamble for each mode; the ring's cut; the page's attach. Mutation-check the scanner's
split-sequence handling and the ring's cut at a line, restore both, and name the mutants. Run `cargo test --locked
term_daemon`, the desktop tests you touch, and `pnpm --config.verify-deps-before-run=false typecheck`. Inside your sandbox
the whole Rust suite fails about 24 keychain and system tests that pass in CI: name any failure outside your module.

Docs: "What 153c built" in `docs/terminal-daemon.md`; rows in a new `docs/decisions/153c-screens-modes.md` in the form
`docs/decisions/README.md` gives (By "Codex, for the lead"). Do not touch `docs/plan.md`, `docs/handoff.md`,
`docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you lifted and ported (files, with the credit); what you built; the mutants; the commands with
counts; and what the lead should read closely (the scanner's split handling, the ring's cut).
