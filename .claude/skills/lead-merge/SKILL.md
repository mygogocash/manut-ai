---
name: lead-merge
description: The lead's routine for one plan item in Manut AI - start a helper's worktree, wait for CI on its pushed branch (or gate it when CI is down), merge it through its own pull request, mark it and clean up. Use when a helper reports an item finished, when starting a new item, or when a merge conflicts in the decisions or the dictionaries.
---

# Merging an item as the lead

One item is one branch in one worktree and one pull request, built by a helper, merged by the lead into `alpha`, the
working branch. `docs/handoff.md` says what runs now and `docs/plan.md` has the items. The owner, 2 Dec 2026: `main` is
production, and alpha goes to it through a release pull request when the owner decides; `pilot/week-1`, the working
branch until then, is frozen at 2e330d38, where alpha started, and is never pushed again. The owner merges to `main`;
the lead never does. A release pull request comes from a branch made at alpha's commit, never from alpha itself: the
repository deletes a merged pull request's head branch, as merging #1 deleted `pilot/week-1` on 26 Nov
(`docs/decisions/2026-12-02-owner-answers.md`).

Scripts are in `scripts/` beside this file. Section 4 says when the lead need not review an item at all. Run them from anywhere but `open-pr.sh`, which runs in the item's worktree; they know the paths on the owner's Mac but one: the lead's own worktree, which the merging scripts take in `LEAD_WORKTREE` (since 27 Nov 2026 each lead session works in a worktree of its own, a Paradev workspace for one, rather than T3 Code's one fixed folder).

**One lead at a time.** On 27 Nov two lead sessions were started in the same Paradev worktree and merged the same pull request seconds apart, one switching the worktree's branch under the other. Before leading, look for another session there (`ListAgents`, and `lsof -d cwd | grep <worktree>`), agree by message who leads, and let the other step back before either merges or pushes.

## 1. Start an item

```bash
.claude/skills/lead-merge/scripts/start-item.sh 71 lane-diff feat/lane-diff   # prints the worktree's path
```

Then brief the helper (see the `helper` skill: its rules are one file, so a brief only says what to build), with the
number of the item's GitHub issue (the one whose title starts with the item's `[id]`) for its pull request. Pick the
model by the work, as the owner asked on 25 Nov 2026: think with the strongest model, execute with a lighter one.

| The item is | Who |
| --- | --- |
| Design that is not settled, a safety rule, native code, anything that can lose work or act for the person | Opus |
| A clear plan to carry out, a page, wiring what exists, tests, docs | Sonnet |
| Mechanical edits with no judgement (a rename, marking docs, moving text) | Haiku, or a script |

Where a helper runs: a Claude helper with `scripts/claude-run.sh <worktree> <brief> <name> <claude config dir> [model]`,
one signed-in Claude account a run, so helpers never spend the lead's own five-hour limit (since 30 Nov 2026, when one
account's limit stopped three helpers at once). On the Paradev Mac those are `sub2`, `sub3` and `info`, never Fronk's
account (the owner, 1 Dec 2026). The owner retired Codex on 1 Dec 2026 ("ok so dont need to use codex anymore"):
`scripts/codex-run.sh` stays in the repository, unused. The lead's own Agent tool runs helpers on the lead's account: keep
that for short work, or an item that blocks every merge.

When an item is large, the lead settles the design first and hands a lighter model the plan, rather than a strong model
the whole thing. The Mac was the limit while every item's gate ran on it, one at a time; since item 126 CI checks each
helper's push on GitHub, several at once (one full run is 19 jobs since item 208 added Lint, and the organisation's free plan runs 20 at a
time), so the lead's own review is the queue. Helpers still share the Mac for their own tests: keep heavy local runs to
one or two at once.

## 1a. Stacked pull requests (item 299f, 6 Dec 2026)

The owner, 6 Dec 2026: "please maximize github stack pr if it help us to speedup development and not have code
conflict". **Stack** a new item on an open pull request when it needs that pull request's code, or when the files it will
touch overlap the parent's (`gh pr diff <n> --name-only`): the helper then builds on the parent's work instead of
meeting it later as a conflict. **Everything else goes straight to `alpha`, as before**: an unrelated item gains nothing
from a stack and would wait on a merge it does not need.

- **How:** `start-item.sh 72 lane-diff-b feat/lane-diff-b feat/lane-diff` (a fourth argument, the parent's branch; the
  worktree starts from `origin/<parent>`), and the helper opens its pull request with the parent as its base:
  `open-pr.sh <branch> <issue or -> <title> <body file> feat/lane-diff`. The parent must have exactly one open pull
  request, and the body's first line says `Stacked on #<parent>`. Both arguments are positional, never an environment
  value that a shell could leave set for the next item. CodeRabbit reviews pull requests into `feat/*`, `fix/*`,
  `chore/*`, `docs/*`, `refactor/*`, `test/*` and `ci/*` as it does those into `alpha` (`.coderabbit.yaml`).
- **The queue:** queue a stacked item as any other. While its base is not `alpha`, the queue says "#N waits: stacked on
  <branch>" and leaves it in place, not held; the entries behind it go first. Right after the queue pushes a merge, it
  changes the base of every open pull request stacked on the merged branch to `alpha` (REST, `PATCH pulls/<n>`, never
  `gh pr edit`'s GraphQL) and logs it, before anything deletes that branch: deleting a pull request's base closes it
  unmerged. GitHub does the same itself when it deletes a merged branch; the queue's step covers a branch it keeps. The
  child then takes alpha in and gets its CI run like any entry.
- **By hand:** `finish-item.sh` merges only a pull request into `alpha`, and refuses a stacked one with "is stacked on
  <branch>": merged before its parent, it would carry the parent's unmerged commits into alpha. So it runs on a child
  only after the retarget. After merging a parent by hand, `delete-merged.sh <parent's number>` changes each child's base
  to `alpha` before it deletes the parent's branch, and keeps the branch when it cannot.
- **Two parents:** a pull request has one base. An item that needs two open pull requests is built the
  `stacked-items` way (from alpha with both merged in, its pull request into alpha, held in `pending-stacks.txt` until
  both merge).

## 2. When the helper reports

The order since 26 Nov 2026 (item 126): **the helper merges the lead's branch in and pushes, CI checks that commit on
GitHub, and the lead merges on green**, since 2 Dec 2026 through the item's own pull request, which the helper opens
(step 4). CI runs on every push of a `feat/`, `fix/`, `refactor/`, `test/`, `docs/`, `ci/` or `chore/` branch, measured
from the branch's own last green commit, or on its first push from the newest commit CI passed on `main` or a `pilot/`
branch that it holds (`alpha`'s too once row 195 changes `changed-areas.mjs`), so several items are checked at once in
the cloud instead of one at a time on this Mac. CI runs everything the gate does, and the browser specs the gate never ran.

Read its report for what it did NOT do or could not check, then:

1. Read the risky part of the diff yourself: anything that removes, sends, pays, runs a command, starts a program, or
   keeps a secret. Check a flag it used against the tool's own `--help`. Read CodeRabbit's review on the item's pull
   request as a reviewer's.
2. Make sure the item's branch holds the lead's newest commit. The helper merged it in before pushing; if the lead's
   branch has moved since, merge it again in the item's worktree (`git fetch origin && git merge --no-edit
   origin/alpha`, since the lead pushes each merge there) and push. Conflicts are nearly always two items adding at one place:
   ```bash
   .claude/skills/lead-merge/scripts/keep-both.py $(git diff --name-only --diff-filter=U -- apps/desktop/src/i18n)
   ```
   Since item 128 each language's words are a folder of area files, one per key prefix (`apps/desktop/src/i18n/README.md`),
   so two items meet only when both add to one area, at the end of its object, or both add an area (its import and
   spread in `<lang>.ts`); `keep-both.py` keeps both of either. A conflict in `src/i18n/snapshot/*.json` is settled by
   taking either side and writing it again once the dictionaries are merged: `UPDATE_I18N_SNAPSHOT=1 pnpm
   --filter @manut/desktop exec vitest run src/i18n/snapshot.test.ts`. A branch made before item 128 adds its keys to
   the old one-file `en.ts`, `ja.ts`, `ko.ts` and `zh.ts`: take the lead's four (`git checkout --theirs
   apps/desktop/src/i18n/{en,ja,ko,zh}.ts`), then carry the branch's keys into their areas:
   ```bash
   for l in en ja ko zh; do
     git diff <merge base> <item branch> -- apps/desktop/src/i18n/$l.ts | sed -n 's/^+\( *[/"]\)/\1/p' |
       .claude/skills/lead-merge/scripts/place-keys.py apps/desktop/src/i18n $l
   done
   ```
   It adds or replaces each key in its area and makes a new area's files; a key the branch removed is yours to remove.
   Decisions no longer conflict: since item 128 each item writes its own `docs/decisions/<item>-<short-name>.md`, and
   `docs/decisions.md` and `docs/decisions/archive.md` are frozen. A branch made before item 128 still adds rows to
   `docs/decisions.md`: keep the lead's short note there (`git checkout --theirs docs/decisions.md`, since the lead's
   branch is the one merged in), and put the branch's own rows, `git diff <merge base> <item branch> -- docs/decisions.md |
   sed -n 's/^+| /| /p'`, at the top of a new `docs/decisions/<item>-<short-name>.md` under the README's heading and
   table head.
   Read any other conflict yourself. Two functions added at one place share the closing brace after the marker; a
   sentence both sides extended is joined by hand.
3. Wait for CI on that exact commit:
   ```bash
   .claude/skills/lead-merge/scripts/ci-wait.sh feat/lane-diff      # prints each job; exits 0 only when green
   ```
   A skipped job counts as passed (it could not see the change). A red job is the item's to fix on its branch: push the
   fix and wait again. `gh run view <id> --log-failed` shows why. A browser spec that failed once and passed on its retry
   shows as flaky, not red. A test that fails only under load is in `docs/handoff.md`, "Known flaky tests".
4. Several items ready together need not wait for each other: each was checked on its own push. Merge them one after
   another; each merge moves the lead's branch, so the next item merges it in, pushes and waits once more. A full run
   takes about 10 minutes when runners are free (1 Dec, item 180: eight Playwright shards of 4.5 to 7.5 minutes, with
   `panel-max` split in four; the macOS Rust tests in two halves, 4.5 minutes on an M2 Pro runner and 9 on an M1, now the
   long pole), and a docs-only push a few. A full run is 19 jobs, so when the organisation's 20 job places are taken (a
   burst of helpers' pushes, or of Dependabot pull requests, which held one run queued for 30 minutes on 26 Nov), a run
   waits for places.

   **One pull request per ticket.** The owner, 2 Dec 2026: "next time we should not put as big PR when done 1 pr should
   match with 1 ticket". Each plan item (each GitHub issue the backlog sync keeps, `[id]` in its title) merges through
   its own pull request into `alpha`, linked to its issue, on its own green CI run. No item's branch merges without its
   pull request, and items are never sent together. The working branch is named once, in `scripts/item-pr.sh`, which
   stops every script that reads it if it ever names `main` or a `pilot/` branch, by any name (`refs/heads/main` too).
   It also holds the one rule for an item's branch that `start-item.sh`, `open-pr.sh`, `finish-item.sh`,
   `auto-merge.sh` and `delete-merged.sh` share: never `main`, `alpha` or a `pilot/` branch, by any name, and a plain
   name. `start-item.sh`, which makes the branch, refuses a `cloud/` name too, as the night build reads those. For one
   item:

   - The helper merges the lead's branch in, pushes, and opens its pull request from its worktree (the `helper` skill):
     `open-pr.sh <branch> <issue number or -> <title> <body file>` opens a draft through the REST API, with
     `Closes #N` in its body, and comments `@coderabbitai review`, since CodeRabbit does not review a draft on its own
     (nor did it any pull request into `pilot/week-1`). With one already open it prints that one and opens none.
     CodeRabbit reviews a pull request once, so the helper asks again after each later push of fixes.
   - CI runs on the push and CodeRabbit reviews; the lead reads both, as in steps 1 and 3.
   - `finish-item.sh` merges only through that one pull request, marking it ready first if it is a draft (section 3).
   - The marks and the push (section 3): GitHub marks the pull request merged once the push carries its head into its
     base, and `delete-merged.sh <number>` then deletes its branch.

   Merge trains (one branch and one CI run for several items) were used from 29 Nov to 2 Dec 2026, and stopped when the
   owner asked for one pull request per ticket instead of one big one. The queue's train since 7 Dec 2026 (section 2d)
   keeps one pull request and one merge commit per ticket, and shares only the CI run.

**When CI is down** (GitHub's status page, or runs that never start), gate on this Mac instead:
`.claude/skills/lead-merge/scripts/gate.sh <item worktree>` installs, runs every package's tests, type checks and the
whole Rust suite, one cargo at a time (a second time by itself when the first run fails), behind a lock so only one runs
at a time. It does not run the browser specs: run the Playwright specs for any menu, Settings page, chat box or lane's
life the item changed (`apps/desktop`, `pnpm exec playwright test e2e/<spec>`). Then finish without `--ci`.

## 2a. CodeRabbit reviews, the lead builds (4 Dec 2026)

The owner, 4 Dec 2026: "for code reviewer please use coderabbit to do it so we can focus on building". The lead no longer
reviews an item itself or sends a review agent. When a helper reports, the lead appends the item's queue line
(`<worktree>:<pr>:<item>:<title>`) to `/tmp/lead-cc/cr-wait.txt` and starts the next item. `scripts/cr-sweep.sh`, run
detached, takes it from there every 3 minutes:

- `scripts/cr-state.sh <pr> --ask` reads CodeRabbit's word: `none` (it asks `@coderabbitai review` once a head, since
  CodeRabbit skips drafts), `pending`, `clean`, or `open <n>` unresolved threads of CodeRabbit's. A review must cover the
  newest commit that is not a merge, and a newer merge that settled a conflict in code (`git show --remerge-diff`).
- `clean`: the entry moves to the merge queue with a merge message, and the queue merges it on green CI (2b).
- `open <n>`: one Sonnet helper starts in the item's worktree with `scripts/cr-fix-brief.md`, fixes the real findings
  with tests, answers the rest on their threads, resolves them and asks CodeRabbit again. A worktree that already has a
  helper in it is left until that helper ends.

The lead still reads the diff itself where CodeRabbit cannot judge: a change to `packages/approval-core`'s rules, to how
a secret is kept, or to what is allowed to send, post, pay or delete.

## 2b. The merge queue looks ahead (item 299c, 5 Dec 2026)

`scripts/pipeline-q.sh`, run detached, merges the entries of `/tmp/lead-cc/merge-queue.txt` (`q-add.sh` adds one while it
runs) and logs to `pipeline-q.out`. CI runs on Depot since #491, about 7 minutes a run and already paid for, so the queue
no longer takes one entry at a time. Each minute it:

- keeps the first `LOOKAHEAD` entries (3 by default) on alpha with their CI started, once per head. An entry whose run
  is going, or green, on an older alpha is left alone; a run is cancelled only when its entry has a newer head.
- merges an entry green on a head that holds the current alpha with `finish-item.sh --ci`, as before.
- merges the front entry green on an older alpha with **no new run** when `merge-disjoint.sh` agrees: the files alpha
  changed since the head's merge-base with alpha do not meet the entry's, the merge is clean, and the merged tree passes
  the type check (and `cargo check --locked` when either side touched `apps/desktop/src-tauri`). The log says "merging
  #N: green on its head, alpha's changes since are disjoint", and the item's worktree goes as finish-item.sh's would.
  Otherwise it says why ("not merged without a run (...); taking alpha in") and takes alpha in for a fresh run.
- stops merging while alpha's own push run is red ("holding #N at the front: alpha red after #P",
  `merge-alpha-red.txt`) until a newer run of alpha is green. A second merge with no run of its own also waits for
  alpha's run on the first (`merge-merged.txt` records how each alpha head was made), so at most one combination is
  ever unchecked.

A red entry is re-run once and then held in `merge-held.txt`, as before. A conflict taking alpha in holds it too, except one in `docs/backlog.md` alone, which the queue settles by writing the backlog again with `backlog.py` (item 299d), and one in `docs/plan.md` (2c). Every merge uses the entry's message file in
`merge-msgs/` (with its Co-Authored-By lines), never merges into main and never forces. Restart the queue after a change
to it; the tests are `scripts/merge-queue.test.mjs`.

Every `gh` call the queue and the train make ends after `GH_CALL_SECONDS` (120 by default; 9 Dec 2026, after one read
hung for 17 minutes and the queue stood still). A call that runs out counts as a failed call, so the entry is skipped or
held as on any failed read and asked about again next pass. A `gh` stuck before this change can be ended by hand: find it
under the queue's process (`pgrep -P <queue pid>`, then its children) and kill only the `gh` process.

## 2c. What the queue settles on its own (item 299e, 6 Dec 2026)

- **A conflict in `docs/plan.md`**, alone or with `docs/backlog.md`, is settled by rows with `scripts/plan-merge.py
  <item>` (the third field of the entry): alpha's side of each hunk, except the entry's own row, which keeps the
  branch's version, and each of the branch's rows that alpha lacks goes back after the row it followed. The backlog is
  then written again from the merged plan, and the log says "docs/plan.md merged by rows; CI again". A hunk with a line
  that is not a plan row, a marker left, a row twice, or a conflict in any other file still holds the entry, with the
  merge aborted. The lead can run the same script by hand in a held worktree: `python3
  .claude/skills/lead-merge/scripts/plan-merge.py <item>` during the merge, then `git add docs/plan.md`.
- **An entry already merged or closed on GitHub** (merged by hand, or contained in another) is dropped when it comes
  within the lookahead: "#N is already merged on GitHub: dropped". The queue asks `gh pr view N --json state` for those
  entries only, once a pass.
- **Alpha's health** reads every finished run of alpha's newest head, push or dispatch: alpha is green when any of them
  succeeded, so a red push run beside a green re-run no longer holds the queue (5 Dec, head 5cea5ab7).
- **CodeRabbit's review is read before every merge**, with `scripts/cr-state.sh <pr>`, because `requeue.sh` puts held
  entries back without asking it and CodeRabbit posts new findings on the heads the queue makes by taking alpha in. The
  queue merges only on `clean`. On `open N` the entry moves from `merge-queue.txt` to `cr-wait.txt` in the queue's folder
  ("#N has N open CodeRabbit findings: back to cr-wait"), for `cr-sweep.sh` to hand on. On anything else (`pending`,
  `none`, GitHub not readable) it stays queued and nothing merges that pass. Both ways of merging are given the head the
  pass checked (`EXPECT_HEAD`), and `merge-disjoint.sh` and `finish-item.sh` refuse any other, so a push after the check
  waits for its own review.
- **`cr-sweep.sh` keeps its state in the queue's folder** (`MERGE_QUEUE_DIR`): the wait file, the merge messages, the
  briefs, the fixer markers and the launch log. It starts only when that folder and its `briefs` and `merge-msgs` are
  this user's own, not links, and mode 700, and it writes each file beside its place and moves it in.

## 2d. The merge train (item mtrain, 7 Dec 2026)

A full run takes about 12 minutes, so one merge a run took about 6 hours for 30 entries. `scripts/merge-train.sh`, which
each pass of the queue calls first while `TRAIN` is above 1 (3 by default; `TRAIN=1` turns it off), tests several
entries on one run:

- **Who rides:** up to `TRAIN` entries, in queue order, open into alpha, green on their own heads, clean with CodeRabbit
  (unless `CR_GATE=off`), and merging into alpha and into each other without a conflict. A stacked entry waits and
  takes no place. One that conflicts with the entries before it is left for a later train ("left for a later train").
  The front must qualify and at least two must, or there is no train and the pass goes on one entry at a time.
- **The train:** alpha plus one merge commit per entry, made in the lead's repository with `git merge-tree` and
  `git commit-tree` (no worktree is touched), each exactly the commit `finish-item.sh` makes (`git merge --no-ff <head>
  -F <message>`, the same message file), pushed as `train/<alpha's first 8>-<n>` with a run started on it.
- **Green:** if alpha and every entry's branch are still where the train found them, drafts are marked ready and alpha
  is fast-forwarded to the train's commit, never forced: each pull request merges through its own merge commit. Alpha
  moving at any point drops the train and builds it again (up to `TRAIN_RESTARTS`, 3).
- **Red:** the first half (rounded up) is tried on its own run, and so on. Down to one, that entry is written to
  `merge-train-single.txt` and goes by the queue's own path (a run with alpha, one re-run, then held): no entry is held
  for the red run of a train it was not alone in.
- The train branch is deleted once its run has answered. The log says "train train/<sha>-<n>: #41 #42 #43 on alpha
  <sha>", then green or red, and "alpha now <sha>: 3 merged on one run". Tests: `scripts/merge-train.test.mjs`.

## 3. Merge, mark, push, clean up

1. Write the merge message to a file (what it does for a person, the safety rule if it has one, what the lead checked,
   what is not verified, the CI run it merged on and its pull request, `#N`; `Co-Authored-By` for the helper's model and
   for the lead).
   `git commit -F -` cannot read stdin in this shell, so always a file.
2. `LEAD_WORKTREE=<the lead's worktree> .claude/skills/lead-merge/scripts/finish-item.sh --ci <item worktree> <message file>`:
   refuses unless the item is a helper's worktree `start-item.sh` made (`~/.t3/worktrees/manut-ai/cc-item…`), never the
   lead's own or a session's shared one, since it removes the item's worktree at the end; requires the item's head to be
   the branch's head on GitHub, and the branch to have exactly one open pull request, into `alpha`, with its head
   at that commit (read through the REST API before the wait and again just before the merge; with none, it says how to
   open one); waits for CI's run of exactly that commit and refuses unless it is green; marks a draft pull request ready
   (`gh pr ready`) only after every check has passed, and since that call to GitHub can take a while, checks the pull
   request, the item's head and the lead's worktree again after it (a refusal then leaves the pull request ready but
   unmerged, and says so); merges that commit `--no-ff`, checks the merged tree is the checked
   one, and removes the worktree and the local branch. A push while it waits, a lead's branch that moved, or a pull
   request closed, moved or retargeted meanwhile refuses the merge. The lead's worktree must be on its own branch, never
   `main` or a detached head, and is checked again right before the merge: still on that branch and clean (item 173).
   Without `--ci` (when CI is down) it trusts the gate, pushes the branch itself, and requires the same pull request. The
   item's branch stays on GitHub until step 4, as deleting the branch of an open pull request closes it unmerged (#143,
   2 Dec 2026, when this script still deleted it first). It never takes `main`, `alpha` or a `pilot/` branch as an item's.
3. Mark `docs/plan.md` (the row to `done`, with one line on what merged and what is still open) and `docs/handoff.md`
   (the running list, the Merged list, anything the owner must do), then refresh the backlog:
   `python3 .claude/skills/lead-merge/scripts/backlog.py` writes `docs/backlog.md` from the plan (`--check` exits 1 when it is
   stale; never edit it by hand). Commit, then push: `git push origin HEAD:alpha` from the lead's worktree, or, since
   2 Dec 2026, open the marks as their own pull request and let the queue merge it. Once the marks are on alpha, bring
   the GitHub issues in step: `python3 .claude/skills/lead-merge/scripts/github-backlog.py --project 20` (one issue per
   item, `[id]` in its title, labelled by what it waits on and by area, on the organization's project "Manut AI backlog";
   `--dry-run` first if unsure; it reads the board once and edits only what differs, since every session shares the
   owner's hourly GraphQL limit, and `github_backlog_test.py` beside it tests that). The issues follow the plan the
   script reads, so run it from a checkout of `origin/alpha`'s newest commit that holds the marks: `git -C
   /tmp/lead-cc/alpha-sync fetch origin +refs/heads/alpha:refs/remotes/origin/alpha && git -C /tmp/lead-cc/alpha-sync
   checkout --detach origin/alpha` (made once with `git -C "$HOME/Developer/manut-ai" fetch origin
   +refs/heads/alpha:refs/remotes/origin/alpha && git -C "$HOME/Developer/manut-ai" worktree add --detach
   /tmp/lead-cc/alpha-sync origin/alpha`; the refspec names the tracking ref, since a clone whose fetch line names only `main` would otherwise
   move `FETCH_HEAD` and leave `origin/alpha` old), then that checkout's copy of the
   script. A live run refuses any other checkout, and an argument it does not know stops it (10 Dec 2026: a run from
   the main checkout, behind alpha, reopened two finished items' issues); a sync before the marks reach alpha leaves the
   merged item's issue open, and nothing runs it again. The gh token has no `read:project` scope yet, so `--project 20`
   fails at the board step until the owner grants it; leave it off until then. Until row 195 changes `ci.yml`, that push starts no CI run:
   `gh workflow run ci.yml --ref alpha` starts one, which runs every job (`changed-areas.mjs` measures only a push), and
   a newer run on `alpha` cancels the one in progress. Row 195 gives `alpha` what `main` and the `pilot/` branches have:
   a run on every push, never cancelled by the next (one runs, the newest waits, and a run already waiting is replaced by
   a newer one), so quick merges are all covered by the runs that finish, each measured from the last green commit, or
   from the merged item's green head when that leaves fewer files (`.github/scripts/changed-areas.mjs`, on the `pilot/`
   branches since 30 Nov 2026), so a merge and its marked plan run only the docs' two short jobs instead of checking the
   item again.
4. Delete each merged item's branch on GitHub, with the numbers `finish-item.sh` printed:
   `.claude/skills/lead-merge/scripts/delete-merged.sh <number>...` waits for GitHub to show each pull request merged
   (the push carried its head into its base) and only then deletes its branch. Usually GitHub has already: the
   repository deletes a merged pull request's branch itself (`delete_branch_on_merge`; #131's went three seconds after
   its merge, and #143's once alpha was pushed), and the script counts a branch already gone, or gone meanwhile, as
   done. It deletes only the branch of a pull request the account the scripts act as opened (`gh api user`; `open-pr.sh`
   opens with it), and keeps another person's or a bot's, which `CLAUDE.md` leaves to the owner. It deletes with the
   merged head as its lease (`--force-with-lease=<ref>:<sha>`), so a branch that moved since, even during the deletion,
   is kept, and it never deletes `main`, `alpha`, a `pilot/` or a `cloud/` branch, by any name. The
   item's issue is closed by `github-backlog.py` from the plan (step 3), since GitHub closes an issue from `Closes #N`
   only for a pull request into `main`.
5. Start the next item.

## 4. Low-risk work merges itself (item 130)

The owner agreed on 26 Nov 2026 that documentation, a refactor that changes nothing visible and minor and patch
dependency bumps merge on a green CI run, and that the lead keeps reviewing features and security work. GitHub's own
auto-merge and branch protection need repository settings the owner has not given, so this runs from the lead's Mac, by
hand, with two scripts and one classifier.

**The classifier** is `.github/scripts/merge-risk.mjs <base> <head> [--message <file>]`. It prints `low` or `review` and
one line a file saying why. `low` only when every changed file is documentation (`docs/**`, `*.md`, pictures under
`docs/assets/`); a dependency bump whose every version in `package.json`, `pnpm-lock.yaml`, `Cargo.toml` and
`Cargo.lock` is a minor or patch step (a 0.x minor counts as major, and a package added or removed, a version that went
down or a lockfile entry that changed without a new version is `review`); or source changed by a refactor the merge
message declares with a `Risk: refactor` trailer (last paragraph), touching no dictionary, stylesheet, e2e spec,
tauri capability, entitlement, Info plist or tauri config, deleting no test file and lowering no test count. Anything
else, any file it cannot read, and anything under `.github/` or `.claude/`, `CLAUDE.md`, a security document or the
classifier itself is `review`. The merge message's trailer is the lead's word: only a message file counts, never a
commit message on the branch.

**A `low` answer never skips CI.** It says the change is of a kind CI can judge alone; both scripts still need a green
run of the exact head, read by `ci-wait.sh`.

Which to use:

| When | Run |
| --- | --- |
| A helper reports a docs item, or a refactor the lead has read and means to merge on CI alone (write `Risk: refactor` as the last paragraph of the merge message); either way through its own pull request | `LEAD_WORKTREE=<the lead's worktree> auto-merge.sh [--dry-run] [--no-push] <item worktree> <message file>` instead of `finish-item.sh --ci` |
| Dependabot's pull requests into `alpha` are waiting | `LEAD_WORKTREE=<the lead's worktree> auto-merge-dependabot.sh` (a dry run: lists what it would merge and what is left for the lead), then the same with `--yes` |
| A feature, anything that touches security, a Settings page, words, a permission, CI or these rules | `finish-item.sh --ci` after the lead's own review and CodeRabbit's, as in section 3 |

Dependabot reads `.github/dependabot.yml` from `main`, the default branch, which still sends its version updates to the
frozen `pilot/week-1`. `auto-merge-dependabot.sh` lists only pull requests into `alpha`, so until row 195's target of
`alpha` reaches `main` it finds none, and those into `pilot/week-1` wait: nothing merges into the frozen branch.

`auto-merge.sh` refuses, and prints why, unless both worktrees are clean, the lead's branch is in the item's, the message
has a `Co-Authored-By` line, the LEAD's copy of the classifier (never the branch's) answers `low`, the item's branch has
its one open pull request into `alpha` at the head (read before CI's wait), and `ci-wait.sh` reports a green run of the
exact head. It then runs `finish-item.sh --ci`, pushes the lead's branch to `alpha` (a fast-forward) and
runs `delete-merged.sh` for the pull request `finish-item.sh` says it merged through (read after CI's wait, so a pull
request replaced meanwhile is not mistaken for it); `--no-push` leaves the push, and the branch, for when the lead has marked
the plan and handoff. `--dry-run` prints the classifier's decision and stops, with no read of the pull request, no wait
for CI and no merge.

`auto-merge-dependabot.sh` lists Dependabot's open pull requests into `alpha`, fetches each head, and merges
only those the classifier calls `low` with a green pull request run on that head, using `gh pr merge --merge
--match-head-commit <sha>`. Dependabot's branches are not ones CI runs on a push of, so it reads the pull request's own
run (`CI_WAIT_EVENTS` in `ci-wait.sh`). A run still going is listed as waiting: run it again, or pass `--wait`. If
`gh pr merge` is refused (GitHub refuses the synchronous endpoint for a stacked pull request, as it did for #1) it uses the
asynchronous one, never `PUT .../pulls/N/merge`:

```bash
gh api -X PUT repos/mygogocash/manut-ai/pulls/N/merge-async -f merge_method=merge -f merge_action=direct_merge -f sha=<checked head>
# 202 {status: "pending", details: {uuid}}; 200 already merged; 409 returns the pending request's uuid; 400 draft or closed
gh api repos/mygogocash/manut-ai/pulls/N/merge-async/<uuid> --jq .status   # poll until "merged" (details.sha is the merge commit) or "failed" (details.message)
```

A failed or refused merge lists the pull request for the lead. It never closes, comments on or touches a pull request that
is not Dependabot's. Dependabot's major bumps, new
packages and 0.x minors come back as `review`: read them like any other item.

## Testing these scripts

Their tests run against local repositories and a stand-in `gh` (`scripts/stand-in-gh.mjs`), never GitHub. The pull
request's rules (`open-pr.sh`, the check in `finish-item.sh`, `delete-merged.sh`) are tested beside the scripts:
`node --test .claude/skills/lead-merge/scripts/item-pr.test.mjs`. The rest are in `.github/scripts/lead-merge.test.mjs`
(which imports the first, so the root `pnpm test`, CI's Desktop tests job and `gate.sh` run both) and
`.github/scripts/auto-merge.test.mjs`. Run all three after changing a script here, and
`python3 .claude/skills/lead-merge/scripts/github_backlog_test.py` after changing the backlog sync.

## When the Mac or the account stops

- Gates that time out after about 925 seconds mean the Mac slept (`pmset -g log`): it sleeps fifteen minutes in
  seventeen once the owner is away. `caffeinate -i -s -t <seconds>` holds it awake without changing a setting.
- A helper that ends with a usage-limit error keeps its work: when the limit resets, send it on in its own thread
  (SendMessage) rather than starting a new one.

## Never

- Merge to `main`, deploy beyond dev, publish a release, or delete a remote `cloud/*` branch (the night build reads
  those to know which tasks are done).
- Force anything, or remove a worktree with uncommitted or unmerged work.
- Merge an item's branch without its own pull request, or several items through one (the owner, 2 Dec 2026).

## Moving to another Mac, and the lead's own scripts (4 Dec 2026)

`docs/moving-to-another-mac.md` is the move of 4 Dec, from the Mac Studio to the MacBook Pro, and the move back of 10 Dec,
and `new-mac.sh` sets a Mac up (tools checked, the clone, the lead's worktree, one worktree per item in flight, the helper
accounts' folders). On a Mac that already holds an old clone it falls short: that document's last section says what was
done by hand on 10 Dec (a lead folder whose git link was gone, `alpha` held by the clone's own checkout, item worktrees
that `finish-item.sh` would refuse by their names).
The scripts the lead kept in `/tmp/lead-cc` until then are here now: `claude-resume.sh`, `merge-disjoint.sh`,
`merge-queue.sh`, `day-scheduler.py` and `watch-helpers.sh`; that document says what each does.
The other lead session's queue of 3 Dec is here too: `pipeline-q.sh` (the merge queue, looking ahead since item 299c:
section 2b; `LEAD_WORKTREE` is the worktree it merges in, the lead's by default), `q-add.sh` (adds an entry
while it runs), `pr-state.sh`, `resolve.sh`, `cr-events2.sh` (CodeRabbit's events on a pull request) and
`watch-done.sh`; `docs/handoff.md`, "The other lead session's state at the move", says how it was run.
