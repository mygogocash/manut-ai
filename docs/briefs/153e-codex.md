You are a Codex helper building plan item 153e of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item153e-daemon-terminals (branch `feat/daemon-terminals`, made from
the lead's merge train that holds 153b, 153c and 153d). Run every command from it. Your sandbox keeps `.git` read-only and
cannot start Playwright's browsers or the app's window: do not commit, fetch or merge, run no Playwright spec, never open the
app, and leave your work uncommitted. No new crate and no new npm dependency. Rust is installed (cargo 1.100.1): use
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153e` (writable for you) and `CARGO_BUILD_JOBS=10`. This Mac
has 18 cores and 64 GB; other helpers build at the same time.

Row 153e in `docs/plan.md` (read it whole): terminals in the daemon. The `kqueue` loop; a backend of `Sessions` for it;
`open`, `input`, `resize`, `close`, `attach`, `detach`, `ack`, `foreground` (what `fg.rs` and `codex_conversation` read from
the master the app no longer holds); tombstones; `keep`; end-to-end credit; the 30-second rule; `running.rs` roots from the
list; the fall back to the local backend; the existing allow-list tests run against both backends (rules S7, S8, S10).

Design: `docs/terminal-daemon.md`: "The process", "What it holds", "Screens and modes", "Safety rules" (S1 to S13, above all
S2, S7, S8, S9, S10), "Threat model", and "What 153b built", "What 153c built" and "What 153d built". The daemon's code is
`apps/desktop/src-tauri/src/term_daemon/` (frames, messages and proof from 153b; modes, scanner and the line-cut ring from
153c; the door, the peer check and the key on standard input from 153d); the app's sessions are `src/sessions*` and `fg.rs`.

## The rules

- The daemon decides nothing and answers nothing (S1): no adapter, dial, approval or card; input reaches a session only as
  bytes an authenticated, attached app sent. While no app is attached, nothing is written to any session (S2).
- Nothing starts that the allow-list does not name (S7): the app builds each launch plan exactly as today; the existing
  allow-list and Providers tests run against both backends.
- A close signals only that session's own process group, after its pid and start time are checked, never a pid the daemon did
  not start, never a sweep by terminal or name (S8). Nothing automatic ends a person's session (S9).
- A program gets only its own terminal or pipes: every other descriptor close-on-exec (S10).
- 153d's open condition, from its decisions file: Darwin's pipe and close-on-exec setup window. Before the daemon spawns
  sessions while the app makes processes at the same time, coordinate it (one spawn path at a time, or an equivalent the
  design accepts) and test it; say what you chose.
- Still behind the switch that is off; nothing in the app moves to the daemon by default (153f does the page).

## Tests

Each rule's test as the design's table says (S2's detach-and-wait with a stand-in agent, S8's recycled pid left alone, S10's
descriptor count after a spawn), the commands each against a fake or real pty, credit end to end, tombstones and `keep`, the
30-second rule, the fall back to the local backend, and the allow-list tests on both backends. Mutation-check S8's pid and
start-time check and S10's close-on-exec; name the mutants. Run `cargo test --locked` for `term_daemon` and the session
modules, then whole once (inside your sandbox about 24 keychain and system tests fail that pass in CI: name any other), and
`pnpm --config.verify-deps-before-run=false typecheck`.

Docs: "What 153e built" in `docs/terminal-daemon.md`; rows in a new `docs/decisions/153e-daemon-terminals.md` (By "Codex, for
the lead"). Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you built (files); how S2, S7, S8, S9 and S10 are enforced and their tests; what you chose for
the pipe window; the mutants; the commands with counts; and what the lead should read closely.
