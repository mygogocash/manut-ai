You are a Claude helper (Opus) building item 108m of Manut AI for the lead (Claude Opus): three hardening points that the lead's reviews of 108j and 108l left, in the code that lets another machine's preview and the local network road reach the desktop. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108m-network-hardening (branch `feat/network-hardening`, made from `pilot/week-1`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. Read the 108g, 108j and 108l rows in `docs/decisions/108-multi-machine.md` first, and the preview and local-road parts of `docs/multi-machine.md`. Item 108l (the preview window's own hardening) merges in train 19 tonight; if `origin/pilot/week-1` has it when you start, merge it in first (`git fetch origin && git merge --no-edit origin/pilot/week-1`).

## The three points

1. A preview that listens on every address (`::`, as Next.js and Express do) loads at `[::1]`, and another program run by the same user can bind `::1:<port>` exactly (Node's libuv sets SO_REUSEADDR) and take every connection, while each look and navigation still passes, since only the preview's own sockets are read (`apps/desktop/src-tauri/src/preview_view.rs`, `listens_at`; `running.rs`). Close it with one read of every listening socket on the machine (`net.inet.tcp.pcblist_n` on macOS, `/proc/net/tcp6` and `tcp` on Linux if the code already reads those): refuse when any socket that is not the preview's holds the exact loaded address and port. Keep the read off the main thread, bounded, and failing closed.
2. Any unanswered asking request can fill the 16 shared passkey challenges (`packages/remote-channel/src/decision.ts`), so one device that asks and never answers locks out every other device's Allow and Start for a minute. Cap the challenges one device may hold at once, so a full share refuses that device and no other.
3. On the local road, a device holding seven or more addresses can still evict the desktop's waiting socket (`apps/desktop/src-tauri/src/remote_door.rs`, `Unauth::admit` and `source_group`; the local door counts a peer by its own address since 108j's second round). Make one device's addresses unable to push out another's waiting socket, without letting one address hold more than it does today.

## Tests

Each point with a test that fails without it, and mutation-checked (name the mutants). Run whole Rust suites with `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-108m CARGO_BUILD_JOBS=8 cargo test --locked -- --skip keychain` in `apps/desktop/src-tauri` (the keychain tests are CI's), the TypeScript tests you touch, and `pnpm --config.verify-deps-before-run=false typecheck`. Tests use loopback only; never open a port on the real network.

## Docs

Rows in `docs/decisions/108-multi-machine.md` (By "Claude Opus, for the lead") and what changed in `docs/multi-machine.md`.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), `git fetch origin && git merge --no-edit origin/pilot/week-1`, push with `git push -u origin feat/network-hardening`, and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh feat/network-hardening "$(git rev-parse HEAD)"` (the full SHA; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours. Never start the app or open its window, never capture the screen, never trigger a macOS permission prompt. Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): each point, what you changed and its test; the mutants; the commands with counts; the CI run; and what the lead should read closely.
