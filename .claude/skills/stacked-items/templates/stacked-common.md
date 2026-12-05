Read `.claude/skills/helper/SKILL.md` first and follow it. Your worktree is `@WT@`, branch `@BRANCH@`. Work only
there.

@STACK@

## Rules that do not bend

- Anything public, costly or irreversible asks the person first through `packages/approval-core`; there is no second way.
- Words a person reads never say "shop" (the owner, 4 Dec 2026: the audience is anyone who works with AI, and small
  businesses of every kind); say "workspace". Every string goes where the app's words live, in every language that area has.
- Show only what works now. A control whose item is not built yet is left out, never shown disabled or pretending; say in
  your report what you left out and for which item.
- Stay inside your item's files. Where you must touch a shared file (a shell, strings, dictionaries), add rather than
  rewrite, so branches built beside yours meet as little as possible.

## Tests

Tests for what you build, as the helper skill says, with counts before and after for the suites you touch. Save
screenshots of anything a person sees in `@STATE@/shots/@ITEM@/` and list them in your report. Then `pnpm typecheck` and
`pnpm lint`.

`docs/decisions/@ITEM@-@NAME@.md` for each reversible call you make.

## Pushing and the pull request

Commit and push as you go (a usage limit may stop you; pushed work is kept). Before the pull request, merge every branch
you are stacked on again, then `origin/alpha`. From the worktree:
`.claude/skills/lead-merge/scripts/open-pr.sh @BRANCH@ <issue number> "@TITLE@" <body file>`
(the issue number is in your brief; pass `-` only when the brief names none, and say so in your report); the body says what it is stacked on and
lists what is done, what is left and what needs the owner. Then wait for CI with
`.claude/skills/lead-merge/scripts/ci-wait.sh @BRANCH@` and ask CodeRabbit again after later pushes. Do not merge.

Report as the helper skill says: what you did, the test counts, the screenshots, the pull request number, what you left
out and for which item, and what you did not do or could not check.
