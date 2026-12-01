You are a Claude helper (Opus) finishing the lead's security fix to plan item 108j of Manut AI. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then the lead's brief for this fix, `/tmp/lead-cc/108j-opus-fix.md`, whole: it is your spec (the blocker, the fix as the lead decided it, the should-fix points, the tests, the docs and how to finish).

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108j-local-road (branch `feat/local-road`). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

## State

A Claude Opus helper began the fix and was stopped by its account's five-hour limit after 147 turns. It committed one step, 32571fa8 "Item 108j: the local road's hello carries a proof, never the door token" (not pushed), and left work uncommitted in the desktop's machine client and local road (`apps/desktop/src/machines/{client,localRoad,localSocket}.ts` and their tests), `apps/desktop/src/remote/host.ts`, the remote testkit (`localDoor.ts`, `phone.ts`, a new `localHello.ts` and its test) and `packages/machine-client/src/{pair,relay,session}.ts`.

## How to finish

Read `git log --oneline origin/feat/local-road..HEAD`, `git show 32571fa8 --stat`, `git status` and `git diff` first, and continue from that work: keep what is right, fix or replace what is not. Check against the brief which parts are done (the proof in place of the token on both ends, the door's checks, the per-peer cap, the tunnel interfaces, the bounded buffers, `road.local` to desktops only, the tests and mutants, the docs) and do the rest. Then finish as the brief says: small commits, merge `origin/pilot/week-1`, push, and wait for CI with `ci-wait.sh` on the full SHA. End with the brief's report.
