You are a Claude helper (Sonnet) building plan item 108l of Manut AI for the lead (Claude Opus). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108l-preview-hardening (branch `feat/preview-hardening`, made from `pilot/week-1` after train 16, which merged 108g; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

Row 108l in `docs/plan.md` and the 108l section of `docs/backlog-notes.md` are your spec: the preview window from another machine (item 108g), hardened after the lead's review. The window is `apps/desktop/src-tauri/src/preview_view.rs` (and `preview_view/mac.rs`), the port decision `running.rs`, the machine side `apps/desktop/src/remote/serve.ts` and `remote/views.ts`, the shared challenges `packages/remote-channel/src/decision.ts`, the client `packages/machine-client/src/preview.ts`. Read 108g's rows in `docs/decisions/108-multi-machine.md` first: they say why each piece is as it is.

## What to change

1. The port gate holds the preview's own address, not only its port: a preview listening on `::1` and another program on `127.0.0.1` with the same port must never let the window load the other program. Load the exact address the preview this app started listens on, and re-check it on every navigation as the port is checked now.
2. Reading a picture, letting go of control and closing the view never ask for a passkey, so a client that keeps polling after the 15 minutes of grace cannot fill the shared 16 challenges and lock out Allow and Start; a refused release must not leave the native hold up for its lease.
3. `mac.rs` checks the picture's pixel count against the cap before it builds the TIFF.
4. The process walk in `preview_view.rs` runs off the main thread, and `prepare` checks busy before it walks.
5. `views.ts` reports input sent without a hold as refused, and `preview.ts` treats it so.
6. The window refuses downloads by name (`on_download` returning false).
7. `Cargo.toml` names the `NSImage` feature it uses rather than lean on tao's.

Take control's approval stays as the lead decided (the 1 Dec row in the 108 decisions file): do not add a per-click approval.

## Tests

Each change with a test that fails without it; mutation-check 1 and 2 and name the mutants. Run whole Rust suites with `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-108l CARGO_BUILD_JOBS=8 cargo test --locked -- --skip keychain` in `apps/desktop/src-tauri` (the keychain tests are CI's: run beside another cargo, they put a keychain password dialog on the owner's screen), the TypeScript tests you touch, and `pnpm --config.verify-deps-before-run=false typecheck`.

## Docs

Rows in `docs/decisions/108-multi-machine.md` (By "Claude Sonnet, for the lead"), and what changed in the preview part of `docs/multi-machine.md`.

## Finish

As your standing rules say: small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), `git fetch origin && git merge --no-edit origin/pilot/week-1`, run again what the merge touched, push with `git push -u origin feat/preview-hardening`, and wait for CI on that exact commit with `.claude/skills/lead-merge/scripts/ci-wait.sh feat/preview-hardening "$(git rev-parse HEAD)"` (the full SHA; exit 0 only when green; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours. Never start the app or open its window, never capture the screen, never trigger a macOS permission prompt. Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): what you changed (files); each change's test; the mutants; the commands with counts; the CI run and its result; and what the lead should read closely.
