You are a Claude helper (Opus) building merge train 18 of Manut AI for the lead (Claude Opus): three finished items merged onto train 17, their conflicts resolved so that every item keeps all it built. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `.claude/skills/lead-merge/SKILL.md`, "merge train", for what a train is. Read only what you need after that.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-itemtrain18-merge-train (branch `chore/merge-train-18`, made from train 17's head 73b917f7: pilot, then train 16 (108g, 163g, 153e, 153g), then 163h and 153h; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

## Merge, in this order, each with its message file

0. First `git fetch origin && git merge --no-edit origin/pilot/week-1`: train 17 has merged into pilot since this branch was made, so this brings only the lead's marks (docs).
1. 153f, the page adopts kept terminals: `git merge --no-ff "$(git rev-parse origin/feat/daemon-page)" -F /tmp/lead-cc/m-153f.txt` (head 782ed163).
2. 153i, health and the machine: `git merge --no-ff "$(git rev-parse origin/feat/daemon-health)" -F /tmp/lead-cc/m-153i.txt` (head 2bc689a2).
3. 163j, a terminal in the second window: `git merge --no-ff "$(git rev-parse origin/feat/terminal-display)" -F /tmp/lead-cc/m-163j.txt` (head dc78f212).

Known conflicts (from the lead's trial on train 17): 153f meets 153h in `lib.rs`, `term_daemon/client.rs` (six places), `door.rs`, `settings.rs`, `terminals.rs`, `tests/terminal_daemon.rs`, `sessions/agents.ts` and `docs/terminal-daemon.md`; 153i meets them in `client.rs`, `door.rs`, `tests/terminal_daemon.rs` and the doc; 163j, built before 163g and 163h restructured the second window, meets them in `windows/` (`owner.ts`, `secondary.ts`, `secondary.css` and their tests, `SecondaryView.test.tsx`, `protocol.test.ts`) and the four `i18n/*/second.ts` files.

## How to resolve

Every item keeps all it built: read each side's intent before you choose (its decisions file in `docs/decisions/` — `153f-page-adopts.md`, `153h-daemon-lanes.md`, `153i-daemon-health.md`, `163g-lane-view.md`, `163h-lane-pane.md`, `163j-*.md` — its "What 153x built" section in `docs/terminal-daemon.md`, and its commits). Never drop a safety check, a test, or an assertion that kills a named mutant, from either side; where both sides changed one test, keep both sides' assertions. The daemon's safety rules (S1 to S13 in `docs/terminal-daemon.md`) and the one-owner rules of the second window (163i's `sessions/termOwner.ts`, 163g's `windows/laneOwner.ts`) must hold on the merged code exactly as on each branch. For 163j, port its behaviour onto 163g's and 163h's second window rather than restoring the older one. For the dictionaries use `.claude/skills/lead-merge/scripts/keep-both.py` where both sides only added keys. If two items' designs truly cannot both stand, stop and report the conflict instead of choosing.

## Then fix what the lead's reviews found

The lead's reviews of these items are in `/tmp/lead-cc/reviews/`: `r153f-findings.md`, and `r153i-findings.md` and `r163j-findings.md` when present. After the three merges, fix every blocker and should-fix on the train, each in a commit of its own with a test that fails without the fix (name that test in the commit message). Fix the nits that are one line and safe; list the rest in your report. For 153f:

- The blocker: what keeps running offers only programs that are not attached and that no row holds (the bottom panel's shells included), and a sink that another adopt takes over is sent an Exit, so a tab never freezes silently and Stop never ends a shell someone is typing in.
- Only `gone` falls back to a fresh start; any other adopt error (unavailable, the switch off, the refusal memo, a dead client) pauses the row and says why, so a Claude Code row never runs `--resume` on a conversation its kept copy is still writing.
- Cmd+Q and the Dock's Quit ask as the tray's Quit does when Ask is saved: the menu's Quit becomes an item that goes through the app's own quit path, so `ExitRequested` runs. If that cannot be done without a new crate, report it rather than work around it.
- Open on a program that is closing is refused in the page, and the connection is never ended for it (the helper's `Busy` on `attach`).
- A reload or a Keep quit leaves none of the bottom panel's shells running without an owner; decide how from 153f's design and write the call in `docs/decisions/153f-page-adopts.md`.

For 153h, already on pilot through train 17 (`r153h-findings.md`), all on this train, since 153f's Settings is the first thing that can turn the switch on and no person may reach these:

- The blocker: a start or Resume for a lane the daemon keeps never falls through to a local spawn when the daemon cannot be reached (a refused hand-over, two failed attempts, the switch turned off); it waits, or says the helper keeping it cannot be reached and offers Stop, so there is never a second agent beside a kept one. Test it with the stand-in agent.
- S9: Claude's idle proof counts its queued messages, as Codex's does, so a lane with messages waiting is never stopped and restarted as idle.
- One refused frame never ends every kept lane: check the stdin cap in entries and bytes before sending, never send a late ack after a detach, and let an input that races an exit be refused for that lane alone, not as the connection's error.
- Check an input's size before the adapter consumes it (`on_input`), as the tape's size is checked.
- Daemon Claude lanes keep their usage record (`UsageTap`), as local ones do. The nits: fix the design text (threat 12) and the untracked lane after a failed first write.

For 153i (`r153i-findings.md`):

- After `count_changed`, the next press carries the helper's own count (`now`), and a sink is ended on `Closed`, so the Restart button never sticks on a number the helper will always refuse; the mock compares as the shell does. 153f's Stop everything uses the same command: check it there too.
- The probe counts a child as unknown, not refused, when writing its root failed; `push.ts` waits for `toldReady()` as `askTold.ts` asks; a dead connection is not read as "the helper ended" (no `reset()` while its terminals may still run).
- The machine consent sheet gained a line: bump the consent's version so a person who agreed before sees it, keep the words as they are, and list the wording in your report for the owner.

## Gate

After all three: `pnpm --config.verify-deps-before-run=false typecheck`; the desktop unit suite (`pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run`); the whole Rust suite with `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153f CARGO_BUILD_JOBS=10 cargo test --locked -- --skip keychain` in `apps/desktop/src-tauri` (the keychain tests are CI's: run beside another cargo they put a keychain password dialog on the owner's screen), then `cargo test --locked --test terminal_daemon` three times; and the Playwright specs the three items added or changed (`MANUT_E2E_WORKERS=4`). Fix what fails on the branch, in commits of your own (message in a file from `mktemp -d`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`).

## Finish

Push with `git push -u origin chore/merge-train-18` and wait for CI on that exact commit with `.claude/skills/lead-merge/scripts/ci-wait.sh chore/merge-train-18 "$(git rev-parse HEAD)"` (the full SHA; exit 0 only when green; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours. Do not run finish-item.sh: the lead reviews your resolutions and merges the train. Never push to `main` or `pilot/week-1`, never merge into them, never force. Never start the app or open its window, never capture the screen, never trigger a macOS permission prompt. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 400 words): for each conflicted file, what each side did and what you kept (the lead reads these closely); any fix you made after the merges and why; the commands with counts; the CI run and its result.
