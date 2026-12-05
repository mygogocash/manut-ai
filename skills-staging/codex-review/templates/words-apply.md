# Apply the wording review to pull request #@PR@ (item @ITEM@)

Read `.claude/skills/helper/SKILL.md` first and follow it. Your worktree is `@WT@`, branch `@BRANCH@`. Work only there.

The owner (5 Dec 2026): the words a person reads, apart from Thai, are reviewed by Codex. Its review of this branch is
`@STATE@/codex/words-@ITEM@.md` (read-only; it changed nothing). Apply it:

1. `git fetch origin`, then merge `@BASE@` and `origin/alpha` (plain merges) so you start from the newest.
2. For each suggested line: apply it when it follows the rules in its review (Manut AI and Manut, never "shop" on
   screen, plain and warm, buttons that say what happens, errors that say what failed, what is safe and what to do, one
   vocabulary, honest, sentence case) and keeps the meaning the screen needs. Skip it when it would make a sentence
   untrue, break a word already used the same way elsewhere, or change what a test protects for a reason (read the test).
   An English change goes to every language that key has (ja, ko, zh carry the new meaning); never touch Thai.
3. Update the tests and snapshots that quote the old words (`UPDATE_I18N_SNAPSHOT=1` for the desktop's snapshot as the
   i18n README says), then run the tests of what you touched, `pnpm typecheck` and `pnpm lint`.
4. Commit ("Words: apply the wording review (item @ITEM@)"), push, start a full CI run on the head
   (`gh workflow run ci.yml --ref @BRANCH@`) and wait with `.claude/skills/lead-merge/scripts/ci-wait.sh @BRANCH@`; fix
   any red. Comment `@coderabbitai review` on #@PR@. Do not merge.

Report: each suggestion applied or skipped (and why), the head sha, the CI run and result.
