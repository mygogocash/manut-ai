You are a Codex helper building plan item 108g of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108g-preview-pictures (branch `feat/preview-pictures`, from the
newest `pilot/week-1`). Run every command from it. Your sandbox keeps `.git` read-only and cannot start Playwright's browsers
or the app: do not commit, fetch or merge, run no Playwright spec, never start the app or open a window (Tauri's mock runtime
in tests), and leave your work uncommitted. No new crate, no new crate feature and no new npm dependency. Rust is installed
(cargo 1.100.1): use `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-108g` (writable for you) and
`CARGO_BUILD_JOBS=12`. This Mac has 18 cores and 64 GB.

Row 108g in `docs/plan.md`. The design is `docs/multi-machine.md`: "7. The browser and pictures from that machine", rule R13
under "The rules" and every other line marked [108g], "11. Permissions for each connection" (View preview needs Work), the
phases table's 108g row, and "What this design did not check" ("How the shell takes a picture of a webview window; read in
108g"). Read what 108d, 108e and 108f built (their "What 108x built" sections) and the outpost's window, which this window
copies (`docs/browser-control.md`; the outpost's label, capability test and navigation guard in `apps/desktop/src-tauri/`).

## The rules

- The preview window is built as the outpost's is: no capability names it, the shell's caller guard refuses its commands,
  its navigation stays on the preview's origin, pop-ups and new windows are refused. It opens only addresses on ports that
  machine's own previews started (`preview.rs`, `running.rs`), so it cannot be pointed at the shop's network or the internet.
- The picture is the preview webview's own snapshot (on macOS, WKWebView's snapshot of its own content), never a capture of
  the screen, so it needs no Screen Recording permission and can never raise a permission prompt. Find the call in the
  locked crates' own source under `~/.cargo/registry/src/` (tauri's and wry's webview handles, and whatever objc2 crates and
  features `Cargo.lock` already has); never guess a name. If the snapshot cannot be made with what `Cargo.lock` already
  holds, build everything else behind a small trait with a stand-in, and say exactly which crate or feature it needs.
- A picture goes at most once a second while a client shows it, and when it changes; PNG, JPEG or WebP of at most 4 MiB,
  scaled down by the machine when larger; SVG never.
- Clicks and typing reach that window only while the person holds Take control, and the window shows that someone is in
  control. Input without Take control is dropped. View preview needs the connection's Work level.
- The client shows pictures from memory and keeps none; nothing of the page runs in the client's origin.

## Tests

R13's tests: `view_open` naming a port the machine's previews did not open is refused; the preview window has no capability
(extend the outpost's capability test); input without Take control is dropped; an SVG picture is refused. Then the rate (no
second picture within a second, one when the page changes), the size cap and scaling, the Work level, and closing when the
client leaves. Mutation-check the port check and the Take control gate, restore them, and name the mutants. Run
`cargo test --locked` for your modules and once whole, the desktop and web tests you touch, and
`pnpm --config.verify-deps-before-run=false typecheck`. Inside your sandbox the whole Rust suite fails about 24 keychain and
system tests that pass in CI: name any failure outside your modules and move on. New words go through each app's dictionaries
in all their languages, English first.

Docs: "What 108g built" in `docs/multi-machine.md` part 7, including how the picture is taken and whether it needs any
permission; rows at the top of `docs/decisions/108-multi-machine.md` (By "Codex, for the lead"). Do not touch
`docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you built (files); how the picture is taken and why it needs no permission (or what is missing);
how each rule is enforced and its test; the mutants; the commands with counts; and what the lead should read closely.
