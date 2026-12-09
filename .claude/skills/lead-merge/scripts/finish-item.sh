#!/bin/bash
# Merges a checked item branch into the lead's worktree and clears the item's worktree and branches away.
# Usage: LEAD_WORKTREE=<the lead's worktree> finish-item.sh [--ci] <item worktree> <merge message file>
#
# With --ci (the usual way since item 126, 26 Nov 2026): the helper has merged the lead's branch into the item's and
# pushed it, and CI on GitHub checked that commit. This script requires the item's head here to be the branch's head on
# GitHub, waits for CI's run of exactly that commit (ci-wait.sh), and merges only when every job that ran passed. A
# commit added after the run, or a push while it waits, refuses the merge: what merges is what CI checked.
#
# Without --ci: run it only after gate.sh passed on the item's worktree, for when CI is down. It then pushes the branch
# itself.
#
# Either way the lead's branch must already be in the item's branch, so the merged tree is exactly the tree that was
# checked, and the script refuses otherwise. It does not push the lead's branch: mark the plan and the handoff first,
# then push both commits together (git push origin HEAD:alpha from the lead's worktree), so CI runs once. alpha is the
# working branch, named in item-pr.sh (the owner, 2 Dec 2026; pilot/week-1 before it is frozen).
#
# The item's pull request (the owner, 2 Dec 2026: one pull request per ticket, never a merge train). Either way it
# merges only an item whose branch has exactly one open pull request, into the working branch item-pr.sh names (alpha),
# with its head at the commit that merges, and refuses otherwise, saying how to open one (open-pr.sh). It reads that
# through GitHub's REST API with --ci before CI's wait, so a missing one is said at once, and both ways again just before
# the merge (after the gate's own push GitHub may take a few seconds to show it). A draft is marked ready for review
# (gh pr ready: GraphQL, as REST cannot) only after every check has passed, and since that is a call to GitHub that can
# take a while, the checks that can change meanwhile are made again after it, right before the merge. The pull request is
# not merged on GitHub: the lead's push of alpha with the marks carries its head into its base, and GitHub then marks it
# merged, as GitHub's own command-line merge instructions rely on. So the item's branch stays on GitHub until then, since
# deleting the branch of an open pull request closes it unmerged (#143, 2 Dec 2026, when this script still deleted it
# before the push), and delete-merged.sh deletes it once GitHub shows the pull request merged.
#
# It never merges to main, never forces, and removes only this item's own worktree and local branch, which the merge
# now holds.
set -eu
ci=0
if [ "${1:-}" = "--ci" ]; then ci=1; shift; fi
wt=${1:?usage: finish-item.sh [--ci] <item worktree> <merge message file>}
msg=${2:?merge message file}
here=$(cd "$(dirname "$0")" && pwd)
# The base of an item's pull request and the checks of it, shared with open-pr.sh, auto-merge.sh and delete-merged.sh.
# shellcheck source=item-pr.sh
. "$here/item-pr.sh"
# The lead's worktree is named each time, in LEAD_WORKTREE. Until 27 Nov 2026 it was one fixed T3 Code folder written
# here; since then each lead session works in a worktree of its own (a Paradev workspace, say), and a default such as
# "the folder this runs from" would merge into whatever branch that folder had checked out.
lead=${LEAD_WORKTREE:-}
[ -n "$lead" ] && [ -d "$lead" ] || { echo "set LEAD_WORKTREE to the lead's worktree, the one that pushes HEAD:$pr_base"; exit 1; }
repo="$HOME/Developer/manut-ai"
# This script ends by removing the item's worktree and branch, so it takes only a helper's worktree that start-item.sh
# made, and never the lead's own: two lead sessions once shared one Paradev worktree, and removing it would have taken
# the other's work with it.
items=$(cd "$HOME/.t3/worktrees/manut-ai" 2>/dev/null && pwd -P) || items=""
[ "$(cd "$wt" && pwd -P)" != "$(cd "$lead" && pwd -P)" ] || { echo "the item's worktree is the lead's: nothing merged or removed"; exit 1; }
case "$(cd "$wt" && pwd -P)" in
  "$items"/cc-item*) ;;
  *) echo "$wt is not a helper's worktree from start-item.sh (~/.t3/worktrees/manut-ai/cc-item…): nothing merged or removed"; exit 1 ;;
esac
branch=$(git -C "$wt" branch --show-current)
lead_branch=$(git -C "$lead" branch --show-current)
# The branch is deleted at the end (here, and on GitHub by delete-merged.sh), so it must be an item's own: never main,
# the working branch or a pilot branch (the sixth security read, 27 Nov 2026, L6; auto-merge.sh has the same guard).
[ -n "$branch" ] || { echo "the item's worktree is not on a branch: nothing merged or removed"; exit 1; }
pr_item_branch "$branch" || { echo "$branch is not an item branch: nothing merged or removed"; exit 1; }
# Its name goes into the pull request's lookup as it is (item-pr.sh).
pr_plain_branch "$branch" || { echo "$branch is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes): nothing merged or removed"; exit 1; }
# The merge lands on whatever the lead's worktree has checked out, so that must be the lead's own branch: never main,
# which only the owner merges to, and never a detached head, where the merge would belong to no branch and the push
# afterwards would send it all the same (the seventh security read, 28 Nov 2026, item 173; auto-merge.sh checks too).
[ -n "$lead_branch" ] || { echo "the lead's worktree is not on a branch (a detached head): nothing merged or removed"; exit 1; }
[ "$lead_branch" != "main" ] || { echo "the lead's worktree is on main, which only the owner merges to: nothing merged or removed"; exit 1; }

[ -z "$(git -C "$wt" status --porcelain)" ] || { echo "the item's worktree has uncommitted files"; exit 1; }
[ -z "$(git -C "$lead" status --porcelain)" ] || { echo "the lead's worktree has uncommitted files"; exit 1; }
git -C "$wt" merge-base --is-ancestor "$lead_branch" HEAD || { echo "merge $lead_branch into $branch, push, and let CI (or the gate) check it again first"; exit 1; }
grep -q "^Co-Authored-By: " "$msg" || { echo "the merge message has no Co-Authored-By line"; exit 1; }
head=$(git -C "$wt" rev-parse HEAD)
# The merge queue passes the head its CodeRabbit check passed (EXPECT_HEAD); a commit since then is one no review has
# covered, however green its run (CodeRabbit on #605).
[ -z "${EXPECT_HEAD:-}" ] || [ "$head" = "$EXPECT_HEAD" ] || { echo "$branch moved to ${head:0:7} after the queue checked ${EXPECT_HEAD:0:7}: nothing merged"; exit 75; }
pr_token

if [ $ci -eq 1 ]; then
  # Each read of the branch on GitHub takes its own ref exactly (item-pr.sh's pr_remote_head).
  remote=$(pr_remote_head "$wt" origin "$branch") || remote=""
  [ "$remote" = "$head" ] || { echo "GitHub has $branch at ${remote:-nothing}, the worktree at $head: push it, so CI checks the commit that merges"; exit 1; }
  # The item's pull request, before CI's wait, so a missing or wrong one is said now rather than after it.
  pr_require "$branch" "$head" || { echo "nothing merged"; exit 1; }
  "$here/ci-wait.sh" "$branch" "$head" || { echo "CI is not green on ${head:0:7}: nothing merged"; exit 1; }
  # Nothing may have moved while it waited.
  [ "$(git -C "$wt" rev-parse HEAD)" = "$head" ] || { echo "$branch moved here while CI ran: nothing merged"; exit 75; }
  [ "$(pr_remote_head "$wt" origin "$branch")" = "$head" ] || { echo "$branch moved on GitHub while CI ran: nothing merged"; exit 75; }
  git -C "$lead" merge-base --is-ancestor "$lead_branch" "$head" || { echo "$lead_branch moved while CI ran: merge it into $branch again"; exit 1; }
else
  git -C "$wt" push -q -u origin "$branch"
fi

# The item's pull request again, after CI's wait or the gate's push: still open, still the only one, still into the
# base, its head still the commit that merges. After the gate's own push GitHub may take a few seconds to show it on the
# pull request, so that way it is read up to ITEM_PR_TRIES times (10 by default).
tries=1
[ $ci -eq 1 ] || tries=${ITEM_PR_TRIES:-10}
pr_require "$branch" "$head" "$tries" || { echo "nothing merged"; exit 1; }
# Checked right before merging, as CI's wait can be long and two sessions once shared one worktree: the item's head, here
# and on GitHub, is still the commit that merges, and the lead's worktree is still on the branch it was on, still clean,
# and what it has checked out is still in the checked commit. The lead's worktree comes last, as the merge lands on
# whatever it has checked out. <after> ends each refusal. The item's own branch moving returns 75, as the queue's first
# guard does, so the queue keeps the entry for the next pass; the lead's worktree refusals return 1 and are held.
recheck() {
  local after=$1
  [ "$(git -C "$wt" rev-parse HEAD)" = "$head" ] || { echo "$branch moved here: nothing merged$after"; return 75; }
  [ "$(pr_remote_head "$wt" origin "$branch")" = "$head" ] || { echo "$branch moved on GitHub: nothing merged$after"; return 75; }
  [ "$(git -C "$lead" branch --show-current)" = "$lead_branch" ] || { echo "the lead's worktree is no longer on $lead_branch: nothing merged$after"; return 1; }
  [ -z "$(git -C "$lead" status --porcelain)" ] || { echo "the lead's worktree has uncommitted files: nothing merged$after"; return 1; }
  git -C "$lead" merge-base --is-ancestor HEAD "$head" || { echo "$lead_branch moved: merge it into $branch again$after"; return 1; }
}
recheck "" || exit $?
# Every check has passed, so a draft is marked ready for review now and never earlier: a refusal above leaves it a draft,
# and if GitHub refuses, nothing is merged. gh pr ready is a call to GitHub that can take a while, and in the lead's
# review of #150 (2 Dec 2026) a lead's worktree switched to another branch during it took the merge, while this said it
# merged into the first. So after it the three are checked again, right before the merge, with nothing slow between the
# last of them and the merge: the pull request (still the one just marked), the item's head, and the lead's worktree. A
# refusal then leaves the pull request ready but unmerged, and says so.
if [ "$pr_draft" = "true" ]; then
  gh pr ready "$pr_number" --repo "$pr_repo" || { echo "could not mark #$pr_number ready for review: nothing merged. Mark it ready on GitHub, or wait for GitHub's GraphQL limit, and run this again"; exit 1; }
  readied=$pr_number
  after=", though #$readied is now marked ready for review"
  # A pull request whose head is no longer the checked commit means the item's branch moved during gh pr ready: 75, as recheck
  # returns for the same cause, so the queue keeps the entry for its next pass (CodeRabbit on #727). Any other refusal is 1.
  if ! pr_require "$branch" "$head"; then
    rc=1
    [ -n "$pr_head" ] && [ "$pr_head" != "$head" ] && rc=75
    echo "nothing merged$after"
    exit "$rc"
  fi
  [ "$pr_number" = "$readied" ] || { echo "$branch's open pull request is now #$pr_number, not #$readied: nothing merged$after"; exit 1; }
  recheck "$after" || exit $?
fi
# The commit itself, not the branch's name, so the merge is of the commit that was checked.
git -C "$lead" merge -q --no-ff "$head" -F "$msg"
[ -z "$(git -C "$lead" diff --stat HEAD "$head")" ] || { echo "the merged tree is not the checked tree"; exit 1; }
echo "merged $branch (${head:0:7}) into $lead_branch at $(git -C "$lead" rev-parse --short HEAD), through #$pr_number"

# The worktree's port slot (start-item.sh claimed it) goes back first. ports.sh never fails, and a slot left behind is
# taken again as stale anyway, so this only keeps the slots tidy.
if [ -x "$wt/.paradev/ports.sh" ]; then "$wt/.paradev/ports.sh" release > /dev/null 2>&1 || true; fi
git -C "$repo" worktree remove "$wt"
git -C "$repo" branch -q -D "$branch"
# The branch stays on GitHub: deleting the branch of an open pull request closes it unmerged, and GitHub marks the pull
# request merged only once the lead's push carries its head into its base. delete-merged.sh deletes it after that.
echo "removed the worktree and the local branch $branch; its commits are in the merge, and the branch stays on GitHub until #$pr_number shows merged"
echo "next: mark the plan and the handoff, commit, then: git -C $lead push origin HEAD:$pr_base"
echo "then, once #$pr_number shows merged, delete its branch on GitHub: $here/delete-merged.sh $pr_number"
