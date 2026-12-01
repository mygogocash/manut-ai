You are a Claude helper (Sonnet) building plan item 163j of Manut AI for the lead (Claude Opus). Read
`.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item163j-terminal-display (branch `feat/terminal-display`, from the
lead's train 14, which holds 163f and 163i; dependencies installed). Run every command from it, with absolute paths or
`git -C`; never run git in another folder. This Mac has 18 cores and 64 GB. Rust is installed (cargo 1.100.1;
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-163j`, `CARGO_BUILD_JOBS=12`) if you touch the shell. Never start
the app or open its window, and never trigger a macOS permission prompt.

Row 163j in `docs/plan.md` (read it whole): show one session terminal in the second window and move it back on failure or
close, keeping its identity and its supported screen state. Done when: the transfer, close, crash and ended cases, the paste
and key gates, the explanation of a state that cannot move, and one program before and after (nothing started, nothing
closed). Not enabled for a person yet (163n's gate).

Design: `docs/second-window.md`, "Terminal display transfer needs proof first", "Focus, keys, menus and closing", "Threat
model and evidence required"; `docs/terminal-transfer.md` (163a's matrix and both "Item 163i" sections); the owner of a
session terminal, `apps/desktop/src/sessions/termOwner.ts` (163i), and its presentation side,
`apps/desktop/src/windows/terminalTransfer.ts`; `docs/decisions/163i-terminal-owner.md`, whose rows name what 163i left to
this item.

## The rules (163i built them; this item must keep them in a real display)

- The display only shows. It never acknowledges output, never answers a terminal query, never starts, closes or signals a
  program. The canonical owner in main does all of that, once per message.
- One writer and one resize authority: only the display holding the keys types or resizes, at its current generation; a
  stale or second display is refused. Main's page does not fit the terminal while the display holds the size.
- A terminal holding a picture, or in a state the matrix refuses, does not move, and the person is told why in words (four
  languages, English first). A picture placed while shown elsewhere brings it back to main.
- Left by 163i for this item, decide and record each in your decisions file: keep a terminal with a connected display from
  parking in main (or refuse such a display); mark the row used from a display's typing through the owner's `input` hook;
  what a display does when its program enters a refused state after connecting; and whether a dropped file's path (the
  owner's `write`) should still reach the program while the keys are in the other window.

## Tests

Unit tests over a fake host and real unopened xterms, as `termOwner.test.ts` does, for the transfer, close, crash and ended
cases and the paste and key gates; the program counted before and after each (no start, no close); a browser spec for the
secondary's terminal against the stand-in shell (its stub must answer `windows_bootstrap`), and any terminal spec your change
touches, from `apps/desktop` with `MANUT_E2E_WORKERS=4 pnpm exec playwright test <files>`. Mutation-check the one-writer
gate and the no-close-on-display-gone rule; name the mutants. Then the desktop unit suite, the type check, and the i18n
snapshot written again (`UPDATE_I18N_SNAPSHOT=1`).

Commit (message in a file from `mktemp -d`, `git commit -F <file>`; end it with `Co-Authored-By: Claude Sonnet 5.5
<noreply@anthropic.com>`), `git fetch origin && git merge --no-edit origin/pilot/week-1`, run again what the merge touched,
push with `git push -u origin feat/terminal-display`, and wait for CI on that exact commit:
`.claude/skills/lead-merge/scripts/ci-wait.sh feat/terminal-display "$(git rev-parse HEAD)"` (the full SHA; exit 0 only when
green; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours.

Docs: what 163j built in `docs/terminal-transfer.md`; rows in a new `docs/decisions/163j-terminal-display.md` (By "Claude
Sonnet, for the lead"). Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch
`docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what you built (files); each of the four calls 163i left, and why; how each rule is enforced and its
test; the mutants; the commands with counts; the CI run and its result; and what the lead should read closely.
