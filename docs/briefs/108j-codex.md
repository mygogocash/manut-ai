You are a Codex helper building plan item 108j of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108j-local-road (branch `feat/local-road`, from the newest
`pilot/week-1`). Run every command from it. Your sandbox keeps `.git` read-only and cannot start Playwright's browsers or the
app: do not commit, fetch or merge, run no Playwright spec, never start the app or open a window, and leave your work
uncommitted. No new crate and no new npm dependency. Rust is installed (cargo 1.100.1): use
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-108j` (writable for you; other helpers build Rust in their own
folders) and `CARGO_BUILD_JOBS=12`. This Mac has 18 cores and 64 GB.

Row 108j in `docs/plan.md`. The design is `docs/multi-machine.md`: "3. Roads: relay, Tailscale, and the local network" (the
local network, revisited), rules R9 and R10 under "The rules", the threat model's row for someone on the same Wi-Fi, open
question 1 (the owner said yes on 30 Nov 2026: `docs/decisions/2026-11-30-owner-answers.md`), and "What 108e built" (the
desktop as a client). The road copies 78f's door: `apps/desktop/src-tauri/src/remote_door.rs` and `docs/remote-access.md`,
"The second road", and the road order of 78f-2c.

## The one rule

This road opens a port on a network customers may share, so R9 is the spec, word for word: the local door exists only while
its own switch is on for that machine, after its consent sheet (the design gives the words); it binds only to the machine's
private addresses (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fd00::/8 and link-local), on one fixed port; it answers nothing
but the relay protocol's hello within 10 seconds; it holds at most 8 sockets before a hello; it closes a silent device after
three minutes; it is never announced on the network (no Bonjour or mDNS, no broadcast). Turning the switch off closes every
socket. The browser page never uses it, and neither content policy names anything wider (R10). A client learns the address
only inside the channel, sends nothing but the hello before the machine proves K, and drops a road whose machine proves
another host id. A road never changes a connection's level. It adds no new way to answer an ask.

## Build

1. The machine's side in the shell: the door on the private addresses, its switch kept where the shell keeps the other
   roads' switches, and its address told to paired clients only inside the channel.
2. The desktop's side: the local road tried first, then the tailnet, then the relay after 1.5 seconds (78f-2c's order),
   for the desktop only.
3. Settings: the switch and its consent sheet. Every word through `apps/desktop/src/i18n/` in all four dictionaries
   (English first, the same keys in `ja`, `ko`, `zh`, in the area file named after the key's prefix as
   `apps/desktop/src/i18n/README.md` says), then the snapshot written again with `UPDATE_I18N_SNAPSHOT=1`.

## Tests

R9's and R10's tests as the design lists them: with the switch off no local door is made (a stand-in listener factory sees no
call); the door refuses to bind to `0.0.0.0`, `::` or a public address (a table, IPv4 and IPv6); turning the switch off closes
every socket; the pre-hello cap and timeout; a door that answers as another host is refused before any request; one device's
level holds on the relay and on the door alike. Then the client's road order. Mutation-check the private-address filter and
the pre-hello refusal, restore them, and name the mutants. Run `cargo test --locked` for your modules and once whole, the
desktop tests you touch, `pnpm --config.verify-deps-before-run=false typecheck`. The whole Rust suite inside your sandbox fails
about 24 keychain and system tests that pass in CI: name any failure outside your modules and move on.

Docs: "What 108j built" in `docs/multi-machine.md` part 3; rows at the top of `docs/decisions/108-multi-machine.md` (By
"Codex, for the lead"). Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you built (files); how each part of R9 and R10 is enforced and its test; the mutants; the
commands with counts; and what the lead should read closely (the bind filter, the pre-hello path, the switch's off).
