# Build one gap an audit found (item @ITEM@)

Read `.claude/skills/helper/SKILL.md` first and follow it. Your worktree is `@WT@`, branch `@BRANCH@`. Work only there.

An audit by Codex (`@STATE@/codex/@AUDIT@.md`) listed this as a gap: @GAP@

**Confirm the gap first.** The audits of 5 Dec 2026 leaned on the plan's stale statuses and several of their claims were
false. Before you write anything, find the code that would do this (search `apps/` and `packages/`, read what you find, and
run what exists) and decide whether the gap is real: absent, partly built, or already done. If it is already done or the
spec differs on purpose (a decision file in `docs/decisions/` says so), stop, build nothing, and report with the evidence
(file and line). If it is partly built, build only the missing part.

Then build it as the helper skill says, with tests, and report what you confirmed and what you built.
