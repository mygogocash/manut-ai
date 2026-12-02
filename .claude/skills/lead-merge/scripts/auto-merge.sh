#!/bin/bash
# Merges an item the classifier calls low-risk, once CI is green on its exact head, without the lead's review.
# Usage: LEAD_WORKTREE=<the lead's worktree> auto-merge.sh [--dry-run] [--no-push] <item worktree> <merge message file>
#
# Why: the owner agreed on 26 Nov 2026 that low-risk work (documentation, a refactor that changes nothing visible, minor
# and patch dependency bumps) merges on a green CI run, and the lead keeps reviewing features and security work. GitHub's
# own auto-merge and branch protection need repository settings the owner has not given, so this runs from the lead's Mac.
#
# It refuses, and says why, unless every one of these holds:
#   - both worktrees are clean, the lead's branch is in the item's branch, and the message has a Co-Authored-By line;
#   - .github/scripts/merge-risk.mjs, read from the LEAD's worktree (never the item's copy: a branch could carry a
#     loosened classifier), answers `low` for the lead's branch against the item's head, given the message file (it reads
#     the `Risk: refactor` trailer there);
#   - the item's head is on GitHub, and ci-wait.sh reports a green run of exactly that commit;
#   - the item's branch has exactly one open pull request, into the working branch item-pr.sh names (alpha), with its head
#     at that commit: one pull request per ticket (the owner, 2 Dec 2026). finish-item.sh requires the same before it
#     merges, so this works only with the pull request open; it reads it before CI's wait too, so a missing one is said
#     at once.
# Then finish-item.sh --ci merges that commit and removes the item's worktree (marking a draft pull request ready
# first), and the lead's branch is pushed to alpha (a fast-forward, never forced). GitHub then marks the pull
# request merged, and delete-merged.sh deletes the item's branch on GitHub once it shows so: the pull request
# finish-item.sh says it merged through, which it reads after CI's wait. A `low` answer never skips CI: the green run is
# always required.
#
# --dry-run prints the classifier's decision and stops: no pull request read, no waiting for CI, no merge, no push.
# --no-push merges but leaves the lead's branch for the lead to mark the plan and handoff and push with them, and then
# to run delete-merged.sh.
set -u
dry=0
push=1
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry=1; shift ;;
    --no-push) push=0; shift ;;
    --*) echo "unknown flag $1"; exit 2 ;;
    *) break ;;
  esac
done
wt=${1:?usage: auto-merge.sh [--dry-run] [--no-push] <item worktree> <merge message file>}
msg=${2:?merge message file}
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=item-pr.sh
. "$here/item-pr.sh"
refuse() { echo "auto-merge refused: $*"; exit 1; }
# The lead's worktree, named each time (finish-item.sh says why), and handed on to finish-item.sh in the environment.
lead=${LEAD_WORKTREE:-}
[ -n "$lead" ] && [ -d "$lead" ] || refuse "set LEAD_WORKTREE to the lead's worktree, the one that pushes HEAD:$pr_base"

[ -d "$wt" ] || refuse "no worktree at $wt"
[ -f "$msg" ] || refuse "no merge message file at $msg"
branch=$(git -C "$wt" branch --show-current)
lead_branch=$(git -C "$lead" branch --show-current)
[ -n "$branch" ] || refuse "the item's worktree is not on a branch"
pr_item_branch "$branch" || refuse "$branch is not an item branch"
pr_plain_branch "$branch" || refuse "$branch is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes)"
# As finish-item.sh: the merge lands on the lead's checked-out branch, so never main and never a detached head (item 173).
[ -n "$lead_branch" ] || refuse "the lead's worktree is not on a branch (a detached head)"
[ "$lead_branch" != "main" ] || refuse "the lead's worktree is on main, which only the owner merges to"
[ -z "$(git -C "$wt" status --porcelain)" ] || refuse "the item's worktree has uncommitted files"
[ -z "$(git -C "$lead" status --porcelain)" ] || refuse "the lead's worktree has uncommitted files"
git -C "$wt" merge-base --is-ancestor "$lead_branch" HEAD || refuse "$lead_branch is not in $branch: merge it in, push, and ask again"
grep -q "^Co-Authored-By: " "$msg" || refuse "the merge message has no Co-Authored-By line"
head=$(git -C "$wt" rev-parse HEAD)

classifier="$lead/.github/scripts/merge-risk.mjs"
[ -f "$classifier" ] || refuse "the lead's worktree has no .github/scripts/merge-risk.mjs"
verdict=$(node "$classifier" "$lead_branch" "$head" --repo "$wt" --message "$msg"); code=$?
echo "$verdict"
[ "$code" -eq 0 ] && [ "$(printf '%s\n' "$verdict" | head -1)" = "low" ] || refuse "the classifier says review, not low: the lead reviews this one"
if [ $dry -eq 1 ]; then echo "dry run: low risk; CI was not waited for and nothing was merged"; exit 0; fi

# The item's one pull request, before CI's wait; finish-item.sh reads it again before it merges.
pr_token
pr_require "$branch" "$head" || refuse "no pull request finish-item.sh would merge $branch through (above)"
# A low answer never skips CI.
"$here/ci-wait.sh" "$branch" "$head" || refuse "CI is not green on ${head:0:7}"
# The branch that goes on GitHub is that of the pull request finish-item.sh merged through, as it says ("through #N"):
# it reads the pull request again after CI's wait, and the number read above, before it, is another's if the pull
# request was replaced meanwhile (the lead's review of #150, 2 Dec 2026). Its output shows as it runs.
log=$(mktemp "${TMPDIR:-/tmp}/auto-merge.XXXXXX") || refuse "could not make a temporary file for finish-item.sh's output"
"$here/finish-item.sh" --ci "$wt" "$msg" | tee "$log"
finished=${PIPESTATUS[0]}
merged=$(sed -n 's/^merged .*, through #\([0-9][0-9]*\)$/\1/p' "$log" | tail -n 1)
rm -f "$log"
[ "$finished" -eq 0 ] || refuse "finish-item.sh did not merge"

if [ $push -eq 1 ]; then
  # HEAD is what goes to the working branch, so it must still be the branch that took the merge.
  [ "$(git -C "$lead" branch --show-current)" = "$lead_branch" ] || { echo "the merge is done on $lead_branch, but the lead's worktree has left it: nothing pushed"; exit 1; }
  git -C "$lead" push origin "HEAD:$pr_base" || { echo "the merge is done here, but the push to $pr_base failed: push it yourself"; exit 1; }
  echo "pushed $lead_branch to $pr_base"
  # GitHub marks the pull request merged now that its head is in its base, and its branch goes only once it shows so.
  # The merge and the push are done either way, so a branch left for later is said, not counted a failure.
  if [ -z "$merged" ]; then
    echo "finish-item.sh did not say which pull request it merged through: the branch $branch stays on GitHub; once that pull request shows merged, run $here/delete-merged.sh <its number>"
  else
    "$here/delete-merged.sh" "$merged" || echo "the branch $branch stays on GitHub for now: once #$merged shows merged, run $here/delete-merged.sh $merged"
  fi
else
  echo "merged; not pushed (--no-push): mark the plan and handoff, then: git -C $lead push origin HEAD:$pr_base"
  echo "then, once #${merged:-<number>} shows merged, delete its branch on GitHub: $here/delete-merged.sh ${merged:-<number>}"
fi
