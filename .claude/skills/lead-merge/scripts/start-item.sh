#!/bin/bash
# Makes a helper's worktree and branch for one item, from the newest working branch on the remote (alpha, which
# item-pr.sh names), with dependencies in.
# Usage: start-item.sh <item number> <short name> <branch> [<parent branch>]
#   for example: start-item.sh 71 lane-diff feat/lane-diff
#   or, stacked:  start-item.sh 72 lane-diff-b feat/lane-diff-b feat/lane-diff
# With a parent (item 299f, 6 Dec 2026: the owner asked to stack pull requests where it speeds work and avoids
# conflicts), the worktree starts from origin/<parent>, an open pull request's branch the new item depends on or shares
# files with, and the item's pull request is then opened on that base (open-pr.sh's fifth argument). A positional
# argument rather than a BASE variable, as every other input here is one, and an environment value left set in a shell
# would quietly stack every later item. Naming alpha is the same as naming none.
# Prints the worktree's path. The clone that holds the worktrees is ~/Developer/manut-ai; they live beside T3 Code's own.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=item-pr.sh
. "$here/item-pr.sh"
item=${1:?usage: start-item.sh <item number> <short name> <branch> [<parent branch>]}
name=${2:?short name}
branch=${3:?branch}
parent=${4:-$pr_base}
# The new branch is an item's own, by the rule every script here takes an item's branch by (item-pr.sh), and is refused
# before anything is fetched or made. `-b alpha` on a clone with no local alpha makes one that tracks origin/alpha, and
# the helper's usual `git push -u origin <branch>` then puts the work straight on alpha, with no pull request, CI wait or
# review (the lead's review of #150, 2 Dec 2026). Nor is it a cloud/ name: the night build reads those branches to know
# which tasks are done, and delete-merged.sh keeps them for that reason. Its name also goes into GitHub's lookups later,
# so it must be plain.
pr_item_branch "$branch" || { echo "$branch is never an item's branch (main, $pr_base or a pilot/ branch, by any name): no worktree made"; exit 1; }
case "$branch" in cloud/*) echo "$branch is a cloud/ branch, which the night build reads to know which tasks are done: no worktree made"; exit 1 ;; esac
pr_plain_branch "$branch" || { echo "$branch is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes): no worktree made"; exit 1; }
# The parent is another item's branch (never main or a pilot/ branch, by any name), plain, and different from the new one.
if [ "$parent" != "$pr_base" ]; then
  pr_item_branch "$parent" || { echo "$parent is never a parent to stack on (main or a pilot/ branch, by any name): no worktree made"; exit 1; }
  pr_plain_branch "$parent" || { echo "$parent is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes): no worktree made"; exit 1; }
  [ "$parent" != "$branch" ] || { echo "$branch cannot stack on itself: no worktree made"; exit 1; }
fi
repo="$HOME/Developer/manut-ai"
wt="$HOME/.t3/worktrees/manut-ai/cc-item$item-$name"
cd "$repo"
git fetch -q origin
# The parent must be on GitHub now, as its pull request is, so the stacked pull request has a base to name. The live
# remote is asked, not origin/<parent>: a fetch that does not prune keeps the tracking ref of a branch GitHub deleted when
# its pull request merged, and the worktree would start from that stale commit (CodeRabbit on #606).
if [ "$parent" != "$pr_base" ]; then
  on_remote=$(pr_remote_head "$repo" origin "$parent") || { echo "GitHub cannot be read: no worktree made"; exit 1; }
  [ -n "$on_remote" ] || { echo "$parent is not on GitHub (origin/$parent): no worktree made"; exit 1; }
fi
git worktree add -q "$wt" -b "$branch" "origin/$parent"
( cd "$wt" && pnpm install --frozen-lockfile --prefer-offline > /dev/null 2>&1 )
# The same setup a Paradev workspace gets (.paradev/config.toml): the main checkout's ignored env files, so `wrangler
# dev` has apps/api/.dev.vars, and a block of ports of its own, so the helper's browser tests and dev servers never meet
# another worktree's. A branch from before those scripts has neither, and goes without. Only the path is printed, as
# before, since the lead's routine reads it.
if [ -x "$wt/.paradev/setup.sh" ]; then SUPERSET_ROOT_PATH="$repo" "$wt/.paradev/setup.sh" > /dev/null; fi
if [ -x "$wt/.paradev/ports.sh" ]; then "$wt/.paradev/ports.sh" claim > /dev/null; fi
echo "$wt"
