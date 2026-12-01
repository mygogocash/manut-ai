You are a Claude helper (Opus) fixing plan item 108j of Manut AI for the lead (Claude Opus), after the lead's review found a blocker. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108j-local-road (branch `feat/local-road`, head eab8abb2, CI green; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. The item's spec is `/tmp/lead-cc/108j-codex.md`; the road's design is in `docs/multi-machine.md`, the hello in `docs/relay-protocol-v1.md` (section 4, RT-4) and `docs/security/remote-relay-threat-model.md`.

## The blocker (verified by the lead)

The local road sends the device's long-lived door token in the clear. `apps/desktop/src-tauri/src/local_socket.rs` dials plain `ws://`, `packages/machine-client/src/relay.ts` sends `{t:"hello", device, token}` as the first message, and `apps/desktop/src-tauri/src/remote_door.rs` (`hello_ok`) accepts any hello whose token hashes to the device's stored SHA-256. On the tailnet and the relay that hello travels inside TLS (RT-4); on a home or shop Wi-Fi anyone listening, or anyone posing as the machine by ARP, takes the token and replays it: to the door, where a newer hello replaces the device's live socket, and to the cloud relay, which checks the same hash. The 27 Nov row in `docs/decisions/108-multi-machine.md` assumed the end-to-end channel covered the hello; it does not.

## The fix, as the lead decided it

The token never leaves the desktop on the local road. The local hello carries a proof in its place:
`proof = HMAC-SHA256(key = SHA-256(token), "manut local hello v1" | host | device | ts | nonce)`, where `host` is the door's host id from the URL, `ts` the desktop's clock in whole seconds and `nonce` 32 random bytes, each field length-prefixed so no two inputs share bytes. The door keeps silent before the hello as now (no challenge of its own, so a probe still learns nothing), checks `ts` within 120 seconds of its clock, refuses a nonce it has seen for that device within that window (a bounded cache that forgets what is older than the window), recomputes the proof from the stored hash and compares in constant time. Only the local listener takes the proof form, and it refuses a hello that carries a token; the tailnet listener and the relay are unchanged. Use what the lock already holds (`ring`'s HMAC or `sha2`, and the system's random source as the code does today): no new crate, and if you find you need one, stop and report.

## Also fix (the review's should-fix points)

- No peer check: accept a local socket only from a private peer address (the rules of `local_door::local_address`), cap waiting sockets per peer address (at most 4, as RT-2 caps a source group) so one device cannot evict the desktop's socket, and bind no tunnel interface (`utun*`, `ipsec*`, `ppp*`; Tailscale's ranges are refused already).
- Unbounded buffers: the `mpsc::channel` in `remote_door.rs` (about line 521) becomes bounded, and both `WebSocketConfig`s (`remote_door.rs`, `local_socket.rs`) set `max_write_buffer_size`, so a peer that stops reading cannot grow either.
- Nits: `road.local` reaches phones (`apps/desktop/src/remote/host.ts`), though `docs/multi-machine.md` says a paired desktop: send it to desktops only. The consent version the shell checks is a number the page supplies; say so in the docs.

## Tests

A capture test: every byte the desktop sends on the local road, for a whole connection, never contains the token (nor its hex or base64). A replayed hello is refused; a proof for another host or device is refused; a stale or future `ts` is refused; a hello with a token on the local listener is refused; the per-peer cap; a peer that stops reading does not grow memory past the cap. Mutation-check the capture test (send the token as before) and the replay test (skip the nonce cache); name the mutants. Run whole Rust suites with `cargo test --locked -- --skip keychain` (the keychain tests are CI's: run beside another cargo, they put a keychain password dialog on the owner's screen), the TypeScript tests you touch, and `pnpm --config.verify-deps-before-run=false typecheck`.

## Docs

The local road's hello in `docs/relay-protocol-v1.md` and `docs/multi-machine.md`; a row in `docs/decisions/108-multi-machine.md` (By "Claude Opus, for the lead") that names what the 27 Nov row assumed and what replaced it.

## Finish

As your standing rules say: commit in small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), `git fetch origin && git merge --no-edit origin/pilot/week-1`, run again what the merge touched, push with `git push -u origin feat/local-road`, and wait for CI on that exact commit with `.claude/skills/lead-merge/scripts/ci-wait.sh feat/local-road "$(git rev-parse HEAD)"` (the full SHA; exit 0 only when green; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours.

This Mac has 18 cores and 64 GB. Rust is installed (cargo 1.100.1; `source "$HOME/.cargo/env"` if cargo is not on PATH): use `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-108j` and `CARGO_BUILD_JOBS=8`. Never start the app or open its window, never capture the screen, never trigger a macOS permission prompt, never open a port on the real network (tests use loopback, as the existing ones do). Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): what you changed (files); how the token stays off the wire and its tests; the other fixes and their tests; the mutants; the commands with counts; the CI run and its result; and what the lead should read closely.
