You are a Claude helper (Sonnet) building plan item 163i of Manut AI for the lead (Claude Opus). Read
`.claude/skills/helper/SKILL.md` (your standing rules: you commit, run the tests and specs you touch, merge
`origin/pilot/week-1` and push) and `CLAUDE.md` first. The owner asked to save Claude tokens: read what you need, not whole
folders, and keep your output short. Commit a work-in-progress checkpoint after each step, so a usage-limit stop loses nothing.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item163i-terminal-owner (branch `refactor/terminal-owner`, from the
newest `pilot/week-1`). Run every command from it; never run git in another folder.

Row 163i in `docs/plan.md` (read it whole): take the canonical ownership of a session terminal's output, credit and input out
of where the terminal is mounted (`apps/desktop/src/sessions/terminals.ts`), using 163a's matrix; no panel shell changes. The
row asks first for a finer image boundary than 163a's: today every terminal with images on (the default) counts as holding
pictures, so none could move; make it whether a picture was actually placed (and is still in the scrollback), so a default
terminal with no picture can move. Design: `docs/second-window.md`, "Terminal display transfer needs proof first";
`docs/terminal-transfer.md` (163a's matrix); `apps/desktop/src/windows/terminalTransfer.ts` (163a's stand-in). Code:
`src/sessions/terminals.ts`, `src/sessions/term/engine.ts`, `park.ts`, `engine-image.ts`.

## Build, changing nothing a person sees today

1. The image boundary: a terminal counts as holding a picture only once one was placed and while it is still in the
   scrollback; tests with images on and none placed, one placed, and one scrolled out.
2. One canonical owner per session terminal in main: the native PTY's output, each output message acknowledged exactly
   once after processing, the protocol replies, the input gates and the single writer and resize authority, with the xterm
   on screen as one display of it (163a's presentation side). Today's single window keeps working exactly as now.
3. Nothing in this item moves a terminal to another window (that is 163j).

## Tests

The existing terminal tests stay green and meaningful; fake-PTY tests: attaching or detaching a display neither starts nor
closes a process, the ack count is exact, a display replays passively (no bell twice, no link opened, no clipboard action,
no device reply sent to the PTY), one writer and one resize authority, a bounded resync on overflow. Mutation-check the
ack-once rule and the image boundary, and say which mutants. Run the terminal Playwright specs your change touches (one
file at a time, `--workers=2`); any shell stub must answer `windows_bootstrap`.

Docs: update `docs/terminal-transfer.md`'s matrix for the image boundary; rows in a new
`docs/decisions/163i-terminal-owner.md` (By "Claude Sonnet, for the lead"). Do not touch `docs/plan.md` or `docs/handoff.md`.

Done means: committed (`Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), `git fetch origin && git merge
--no-edit origin/pilot/week-1`, pushed `refactor/terminal-owner`, and `.claude/skills/lead-merge/scripts/ci-wait.sh
refactor/terminal-owner` green, waiting inside your turn. Report under 250 words: what you built, what you could not check,
the mutants, the commands and results, and what the lead should read closely.
