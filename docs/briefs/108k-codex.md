You are a Codex helper building plan item 108k of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108k-web-terminal (branch `feat/web-terminal`). Run every command
from it. Your sandbox keeps `.git` read-only and cannot start Playwright's browsers: do not commit, fetch or merge, run no
Playwright spec (CI runs them), and leave your work uncommitted.

Row 108k in `docs/plan.md`: the browser page's terminal from a machine. The owner allowed `@xterm/xterm` in `apps/web` on 30
Nov (`docs/decisions/2026-11-30-owner-answers.md`). 108f built the machine's side, the shared client
(`packages/machine-client`) and the desktop's card (`apps/desktop/src/machines/Terminal.tsx`, `terminalIo.ts`): read those,
`docs/multi-machine.md` part 6, and the web page's machines code in `apps/web/src/app/mac/`.

## Build

1. Add `@xterm/xterm` to `apps/web` at exactly the desktop's version (`apps/desktop/package.json`), and `@xterm/addon-fit`
   at the desktop's version only if sizing needs it; nothing else. Update the lockfile with the repository's pnpm.
2. The terminal on the browser page, with 108f's rules: only with Work and the Terminal permission, a passkey answered at
   each opening (the page's existing passkey flow), the scrollback in memory only, no program may write to the clipboard
   (refuse OSC 52), printed links are not opened by a click, a paste is capped as the desktop caps it, and it closes when
   the machine closes it. Reuse the desktop card's input and output handling through the shared client where you can.
3. The web app's content policy (`apps/api/src/app-policy.ts`) already allows the inline styles xterm adds; change no
   policy. If xterm needs anything more, stop and say exactly what instead of changing it.
4. Every button a thumb presses is 44px on a phone: add `OWNER_TAP` from `apps/web/src/ui/owner` as `MachineWork.tsx` does
   (the phone pass failed 108h for a 34px button). English first, the same words in `ja`, `ko`, `zh` if the web app keeps them.

## Tests

The rules in step 2 (no Terminal permission, no passkey, the clipboard sequence refused, the paste cap, the close), the
scrollback kept in memory and gone with the terminal, and the existing web tests green. Add the terminal's states to the
web app's phone specs in `apps/web/e2e/` (CI runs them; you cannot). Mutation-check the clipboard refusal and the permission
check and say which mutants.

Docs: what 108k built in `docs/multi-machine.md` part 6, rows at the top of `docs/decisions/108-multi-machine.md` (By "Codex,
for the lead"). Do not touch `docs/plan.md` or `docs/handoff.md`.

Before you report: `pnpm --filter @manut/web test`, `pnpm --filter @manut/machine-client test`, and
`pnpm --config.verify-deps-before-run=false typecheck`. Report under 250 words: what you built, the dependency and version,
the mutants, the commands with results, and what the lead should read closely.
