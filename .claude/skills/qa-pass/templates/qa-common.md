
## How this QA pass works (all QA helpers)

Read `.claude/skills/helper/SKILL.md` first and follow it. Your worktree is `@WT@`, branch `@BRANCH@`, made from
today's `alpha`. Work only there.

Many changes to these screens may still be in open pull requests, not in alpha. The ones into alpha when this pass
started:

@OPEN_PRS@

Do not redo what they do; when a problem you find sits in code one of them changes, write it in your report for that
pull request and do not fix it here.

1. Exercise what alpha has, as a person would, in Practice mode (no real accounts, no network services, never a real
   customer, message, post or payment): every screen and state you can reach, light and dark, the large text size,
   narrow and wide windows, the keyboard alone, and a screen reader's names where you can read them.
2. Take screenshots into `@STATE@/shots/@AREA@/` and look at them.
3. Write `@STATE@/qa/@AREA@.md`: each problem with how to reproduce it, what you saw, what you expected (with the
   spec line when there is one: `docs/design/redesign/`, `docs/plan.md`, the decision files), its severity, and whether
   an open pull request owns it.
4. Fix only the clear bugs alpha has that no open pull request owns, each with a test, in small commits on your branch;
   leave design questions and anything large as report lines. Then `pnpm typecheck`, `pnpm lint`, the tests you touched;
   `git fetch origin && git merge --no-edit origin/alpha`; push; `.claude/skills/lead-merge/scripts/open-pr.sh @BRANCH@ - "@TITLE@" <body file>`
   (the body lists each fix and points at the report); start a full CI run, wait with `ci-wait.sh @BRANCH@`, fix any
   red, comment `@coderabbitai review`. Do not merge. If you fixed nothing, open no pull request.

Report: the problems found (counts by severity), what you fixed and the pull request, the report and screenshot paths.
