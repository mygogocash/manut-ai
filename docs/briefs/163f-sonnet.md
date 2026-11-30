You are a Claude helper (Sonnet) building plan item 163f of Manut AI for the lead (Claude Opus). Read
`.claude/skills/helper/SKILL.md` (your standing rules: you commit, run the tests and specs you touch, merge
`origin/pilot/week-1` and push) and `CLAUDE.md` first. The owner asked to save Claude tokens: read what you need, not whole
folders, and keep your output short. Commit a work-in-progress checkpoint after each step, so a usage-limit stop loses nothing.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item163f-second-window (branch `feat/second-window`, from the newest
`pilot/week-1`, which holds 163a to 163e). Run every command from it; never run git in another folder.

Row 163f in `docs/plan.md` (read it whole): build the fixed second window with item 156's shared factory, extend the exact
capability labels and navigation guards, and add minimal loading, disconnected and failed views. Still no user-facing detach
action. Design: `docs/second-window.md`, "Build the window with the same protections" (the spec: follow it to the letter),
"Tauri APIs checked in the locked source", and what 163c and 163d added. Code: `apps/desktop/src-tauri/src/design_mode.rs`,
`windows.rs` (163c), `lib.rs` (`app_window_guard`, the caller guard, `preview::app_window_may_load`),
`src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json`, and `apps/desktop/src/windows/` (163d's secondary entry).
Read Tauri's API in the locked crate's own source (`~/.cargo/registry/src/`), never guessing names.

## Build

1. One shared app-window builder from item 156's factory, so main and the secondary get the same credential-free
   all-frames picker; clone the `WindowConfig` before changing the label, title, bounds and visibility. Main stays
   `create: false` and built once in setup. The secondary (label exactly `secondary`) is created only on a command path
   main calls, registered in 163c's registry before its page asks `windows_bootstrap`. Nothing a page asks for (an address,
   a window) creates a privileged window; unsolicited new-window requests are refused.
2. `capabilities/default.json`: add the exact label `secondary` beside `main`, the permission list unchanged. No `*`, no
   outpost label, no remote origin, no window creation from JavaScript, no shell or file-system grant, no new plugin grant.
3. Leave `csp`, `devCsp` and `dangerousDisableAssetCspModification` in `tauri.conf.json` exactly as they are. Apply the
   app-window navigation guard (`preview::app_window_may_load`) to both registered app windows, not only `main`; keep the
   frame sandboxing and items 155 and 156's frame and origin guards.
4. The secondary's page: minimal loading, disconnected and failed views over 163d's view client, with four-language words
   (English first, the same keys in `ja`, `ko`, `zh`). No detach button anywhere yet.

## Tests

Rust (Tauri's mock runtime): main and the secondary built by the one builder with the picker; the capability file names
exactly `main` and `secondary` with the permission list unchanged (a test that fails on any added permission); the content
policies unchanged (compare to the committed values); navigation off the app's origin refused for both windows; a page's
request for a new window refused; the secondary's caller guard still refusing raw commands. Mutation-check the label list
and the navigation guard for the secondary, and say which mutants. Run the whole locked Rust suite once
(`CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked` in
`apps/desktop/src-tauri`), the desktop tests related to your TypeScript, and the typecheck.

Docs: rows in a new `docs/decisions/163f-second-window.md` (By "Claude Sonnet, for the lead"). Do not touch `docs/plan.md` or
`docs/handoff.md`. Any Playwright shell stub must answer `windows_bootstrap`.

Done means: committed (`Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), `git fetch origin && git merge
--no-edit origin/pilot/week-1`, pushed `feat/second-window`, and `.claude/skills/lead-merge/scripts/ci-wait.sh
feat/second-window` green, waiting inside your turn. Report under 250 words: what you built, what you could not check, the
mutants, the commands and results, and what the lead should read closely (the capability file, the guard, the builder).
