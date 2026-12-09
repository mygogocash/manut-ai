#!/bin/bash
# Merges one item's pull request into the lead's alpha when its own CI is green on its head and alpha has moved since
# the item's base only in files the item does not touch, so no re-merge and second CI run is needed (the lead's choice
# on the night of 2 to 3 Dec 2026, with GitHub's Actions slow from an outage and a dozen pull requests waiting; the
# owner may overrule it). Checks, in order: the pull request is open into alpha at exactly the given head; CI's push run
# of that head is green (the fixed ci-wait.sh of row 196a); the files alpha changed since the item's base and the files
# the item changed do not meet; the merge is clean; the merged tree passes the type check (and cargo check when Rust
# changed on either side). Then it commits the merge in the lead's worktree; the lead marks the plan and pushes, and
# alpha's own CI, which runs on every push since #148, checks the combination. It never pushes, never merges into main,
# never forces.
#
# Since item 299c (5 Dec 2026) the merge queue (pipeline-q.sh) calls it for its front entry when that is green on a head
# that does not hold the current alpha, and takes alpha in only when it refuses. Its logs go to MERGE_QUEUE_DIR
# (/tmp/lead-cc by default), so the queue's tests keep theirs in a folder of their own.
# Usage: merge-disjoint.sh <branch> <pull request number> <merge message file>
set -u
branch=${1:?branch}; pr=${2:?pull request number}; msg=${3:?merge message file}
logs=${MERGE_QUEUE_DIR:-/tmp/lead-cc}
mkdir -p "$logs"
L=${LEAD_WORKTREE:-$HOME/.t3/worktrees/manut-ai/lead}
waiter=$(cd "$(dirname "$0")" && pwd)/ci-wait.sh
repo=mygogocash/manut-ai
cd "$L" || exit 1
[ "$(git branch --show-current)" = "alpha" ] || { echo "the lead's worktree is not on alpha"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "the lead's worktree has changes"; exit 1; }
grep -q '^Co-Authored-By: ' "$msg" || { echo "the merge message has no Co-Authored-By line"; exit 1; }
git fetch -q origin || exit 1
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/alpha)" ] || { echo "the lead's alpha is not origin's alpha: push or fast-forward first"; exit 1; }
head=$(git rev-parse "origin/$branch") || exit 1
# The queue passes the head its CodeRabbit check passed (EXPECT_HEAD); a push since then is a head no review has covered,
# however green its run (CodeRabbit on #605).
[ -z "${EXPECT_HEAD:-}" ] || [ "$head" = "$EXPECT_HEAD" ] || { echo "$branch moved to ${head:0:8} after the queue checked ${EXPECT_HEAD:0:8}: nothing merged"; exit 75; }
info=$(gh api "repos/$repo/pulls/$pr" --jq '"\(.state) \(.base.ref) \(.head.ref) \(.head.sha)"') || exit 1
read -r state base hb hs <<< "$info"
[ "$state" = open ] && [ "$base" = alpha ] && [ "$hb" = "$branch" ] && [ "$hs" = "$head" ] || { echo "#$pr is not open into alpha from $branch at ${head:0:8} ($info)"; exit 1; }
"$waiter" "$branch" "$head" | tail -1 | grep -q '^green:' || { echo "CI is not green on ${head:0:8}: nothing merged"; exit 1; }
mb=$(git merge-base origin/alpha "$head")
# docs/plan.md and docs/backlog.md do not count as meeting. Nearly every item marks its row in the plan and nearly every
# merge into alpha changes it too, so with them counted the rule almost never held: 10 of 128 merges on 6 Dec went this
# way, and each of the rest waited for a fresh run of 10 to 25 minutes after every merge ahead of it (the owner, 6 Dec
# 2026: merges were taking hours). Neither file is read by any test or build, so the item's green run still stands for
# the merged code. The plan must still merge cleanly, row by row as git sees it; a plan conflict refuses as before and
# the queue's own take-alpha-in path settles it by rows. The backlog is written from the plan, so it is written again
# from the merged plan below rather than trusted to a text merge.
book='^docs/(plan|backlog)\.md$'
meet=$(comm -12 <(git diff --name-only "$mb" origin/alpha | sort) <(git diff --name-only "$mb" "$head" | sort) | grep -vE "$book")
if [ -n "$meet" ]; then echo "alpha and the item both changed these since ${mb:0:8}; re-merge alpha into $branch and let CI run:"; echo "$meet" | sed 's/^/  /'; exit 1; fi
if ! git merge --no-ff --no-commit "$head" > /dev/null 2>&1; then
  # A conflict in the backlog alone is no conflict of substance: alpha's copy is taken and written again just below.
  if [ "$(git diff --name-only --diff-filter=U)" = "docs/backlog.md" ]; then
    git checkout -q --ours -- docs/backlog.md && git add docs/backlog.md
  else
    git merge --abort; echo "the merge does not apply cleanly"; exit 1
  fi
fi
if { git diff --name-only "$mb" origin/alpha; git diff --name-only "$mb" "$head"; } | grep -qE "$book"; then
  if ! python3 .claude/skills/lead-merge/scripts/backlog.py > "$logs/merge-disjoint-backlog.log" 2>&1 || ! git add docs/backlog.md; then
    # A backlog written after the merge staged the item's copy differs from the index, and `git merge --abort` refuses such
    # a file ("not uptodate"), leaving the whole merge staged (CodeRabbit on #618). So the file goes back to the index's
    # copy first, and the abort then restores alpha's; the checkout from HEAD after it covers a backlog the merge did not
    # stage, which the abort would keep as a local change. The worktree was clean when this started, so it ends clean.
    git checkout -q -- docs/backlog.md; git merge --abort; git checkout -q HEAD -- docs/backlog.md
    echo "the backlog could not be written from the merged plan ($logs/merge-disjoint-backlog.log): nothing merged"; exit 1
  fi
fi
# A merge that changes the workspace's packages (a new app, a dependency, the lockfile) needs them installed before the
# type check can read them: item 240's apps/phone failed here on 3 Dec with "tsc: command not found", its own branch
# being green. The install only fills node_modules; a lockfile that does not match fails it, as CI's frozen install would.
if git diff --cached --name-only | grep -qE '(^|/)package\.json$|^pnpm-lock\.yaml$|^pnpm-workspace\.yaml$'; then
  pnpm install --frozen-lockfile > "$logs/merge-disjoint-install.log" 2>&1 \
    || { git merge --abort; echo "the merged tree's install fails ($logs/merge-disjoint-install.log): nothing merged"; exit 1; }
fi
if ! pnpm --config.verify-deps-before-run=false typecheck > "$logs/merge-disjoint-typecheck.log" 2>&1; then
  git merge --abort; echo "the merged tree fails the type check ($logs/merge-disjoint-typecheck.log): nothing merged"; exit 1
fi
# Rust is checked when either side touched it since the item's base: the item's own Rust was compiled by its run against
# the old alpha, and alpha's new Rust was never compiled beside the item's other changes (item 299c).
if { git diff --cached --name-only; git diff --name-only "$mb" HEAD; } | grep -q '^apps/desktop/src-tauri/'; then
  ( cd apps/desktop/src-tauri && CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target cargo check --locked --tests ) > "$logs/merge-disjoint-cargo.log" 2>&1 \
    || { git merge --abort; echo "the merged tree fails cargo check ($logs/merge-disjoint-cargo.log): nothing merged"; exit 1; }
fi
# The pull request is marked ready before the commit, and a failure (the queue's gh limit ends a stalled call with 124) stops
# the merge here: the commit would otherwise be pushed to alpha and the entry dropped with its pull request still a draft
# (CodeRabbit on #934). The merge is aborted, as every other refusal above is, so the worktree ends clean.
gh pr ready "$pr" --repo "$repo" > /dev/null 2>&1 \
  || { git merge --abort; echo "could not mark #$pr ready on GitHub: nothing merged"; exit 1; }
git commit -q -F "$msg" && echo "merged $branch (#$pr, ${head:0:8}) into alpha at $(git rev-parse --short=12 HEAD); alpha had moved since ${mb:0:8} only in files it does not touch, the plan and the backlog aside"
