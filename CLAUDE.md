# CLAUDE.md: Manut AI

One app for anyone who works with AI, ChatGPT users and small and medium businesses of every kind, most of them not
technical: a chat with Manut, an AI team that does the work and asks before anything public, costly or irreversible,
and a code editor. Write the product name as "Manut AI".

Read `README.md` for the layout and commands, `docs/plan.md` for where things stand and the task queue,
`docs/backlog.md` for everything left, grouped by what it waits on (written from the plan by a script),
`docs/pilot-api.md` for the backend and web contract, and `docs/decisions/` for every decision so far (`archive.md` up
to 26 Nov 2026, then one file per item; its `README.md` says how to add one). The plan is the implementation plan doc
(https://claude.ai/artifact/UBrAFtxwR159AM2rxbLTMr); the screen spec is the design canvas
(https://claude.ai/artifact/Qd8PtNKK48ji7cFU4SpTsG).

## How to work here

- **Reuse first.** Lift whole modules from GoSpark (`mygogocash/gospark`), Oh My Hermes and Orca before writing
  new code. Keep each lifted module's tests. Add its source to the Credits in `README.md`.
- **Tests are the gate.** `pnpm test` and `pnpm typecheck` must pass before every commit. The backend's tests
  run in real workerd. A change with no test is not done.
- **Comments say why**, in full sentences, as the lifted backend's do.
- **Money is integer satang.** Never a float.
- **Approvals settle once.** Every path that sends, posts, pays or deletes goes through an approval that names
  the exact action, and through `packages/approval-core`'s rules. Never add a second way round.
- **Secrets** live in Wrangler secrets or the credential vault. Never in source, logs, tests or a URL.

## Skills (25 Nov 2026)

Work that repeats is written down once in `.claude/skills/`, with its scripts beside it (the owner, 25 Nov: make a
skill of anything repetitive). Read the one that fits before doing the work by hand:

- `helper`: the standing rules for building one plan item in a worktree. A helper reads it first, so a brief only
  says what to build.
- `lead-merge`: the lead's routine for an item (start a worktree, wait for CI on the helper's push, merge on green
  through the item's own pull request, mark, clean up), with `ci-wait.sh`, `open-pr.sh` (one pull request per ticket,
  the owner, 2 Dec 2026), `finish-item.sh --ci`, `delete-merged.sh`, `gate.sh` (for when CI is down), `keep-both.py`,
  `place-keys.py` (dictionary lines into their area files) and `start-item.sh`.
- `release-desktop`: cutting a desktop release and checking its files and signatures (`verify-release.mjs`).
- `ci-read`: reading the newest CI run, failed browser specs included (`ci-failures.sh`).
- `stacked-items`: building items whose branches stack on unmerged pull requests, and handing each to the merge queue
  only when its bases have merged (`launch-helper.sh`, `pending-stacks.sh`, `heartbeat.sh`, `done-check.sh`, `watch-any.sh`).
- `qa-pass`: a QA pass over what alpha has by one helper per area (iOS Simulator, the web's mobile shell, the desktop's
  redesign), each reporting to a file and fixing only clear bugs no open pull request owns (`launch-qa.sh`).
- `codex-review`: read-only reviews by Codex on the ChatGPT sign-in: the wording review and applying it, and audits of the
  spec or the plan, whose findings are checked in the code before anyone builds on them (`codex-review.sh`).
- `coderabbit-standard`: how CodeRabbit reviews here, and the rules in `.claude/rules/coderabbit-*.md` that answer what
  it flags most. Refresh them from its findings (`cr-pull.py`, `cr-stats.py`), and track the review rounds a pull
  request takes, which was a median of 3 on 6 Dec 2026.
- `ui-review`: checking a screen before handing it over, and reviewing someone else's.

Which model does what (the owner, 25 Nov): think with the strongest model, execute with a lighter one. The lead and
any item with unsettled design or a safety rule use Opus or Fable; carrying out a clear plan uses Sonnet;
mechanical edits use Haiku or a script. `lead-merge` has the table.

## Standing permissions (owner, 23 Nov 2026)

Do these without asking:

1. Push branches and open draft pull requests on `mygogocash/manut-ai`.
2. Decide product, design and technical calls that can be undone later, and add each to your item's own file in
   `docs/decisions/` (`docs/decisions/README.md`).
3. Update the design canvas and the implementation plan doc, and say afterwards what changed.
4. Deploy `apps/api` to the Cloudflare dev environment (`manut-api-dev`) only.

Always ask the owner first:

- Merging to `main`. The owner merges.
- Deploying to staging or production.
- Anything that reaches a real customer or a real shop account (a LINE message, a post, a payment).
- Spending money: a paid plan, a paid component, a paid service, a bigger machine.
- Deleting data, a repository, a branch someone else made, or an artifact.
- Anything about legal terms, launch dates or the pilot's customers.

`.claude/settings.json` denies the first two outright, so no mode can do them by accident.

## Working without the owner

Work in small commits on a branch per item, made from `alpha`, the one working branch (the owner, 2 Dec 2026: `main` is
production, and alpha goes to it through a release pull request when the owner decides; `pilot/week-1`, the working
branch before it, is frozen). Push after each green test run, and keep one draft pull request per branch, into `alpha`
and linked to its ticket, whose description lists what is done, what is left and what needs the owner. When something
needs the owner, write it under "Needs the owner" in the pull request and carry on with
everything that does not depend on the answer.
