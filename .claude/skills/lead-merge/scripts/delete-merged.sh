#!/bin/bash
# Deletes a merged item's branch on GitHub, once GitHub shows its pull request merged, unless GitHub already has.
# Usage: delete-merged.sh <pull request number>...
#
# Why: GitHub marks an item's pull request merged when the lead's push of alpha carries its head into its base
# (finish-item.sh says how), and deleting the branch of an open pull request closes it unmerged. So finish-item.sh keeps
# the item's branch on GitHub, and this deletes it after the push: run it with the numbers finish-item.sh printed.
# The lead saw both on 2 Dec 2026 with #143: finish-item.sh, which then deleted the branch before the push, had GitHub
# close the pull request unmerged; once the branch was restored, the pull request reopened and alpha pushed, GitHub
# marked it merged and deleted the branch itself.
# That last step is the usual end: the repository deletes a merged pull request's branch itself
# (delete_branch_on_merge; #131's went three seconds after its merge, docs/decisions/2026-12-02-owner-answers.md). So a
# branch already gone, or gone between this script's read and its own deletion, counts as done, and this deletes the
# branch only when GitHub has not (that setting can be turned off).
#
# For each number it reads the pull request through GitHub's REST API, up to ITEM_PR_TRIES times (20 by default,
# ITEM_PR_POLL seconds apart, 3 by default) until GitHub shows it merged. It deletes the branch only when the pull
# request was merged into the working branch item-pr.sh names (alpha), from a branch of this repository that is not
# main, alpha, a pilot/ branch or a cloud/ branch (the night build reads those), and the branch is still at the head
# that merged. Anything else keeps the branch and says why. It never forces.
set -u
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=item-pr.sh
. "$here/item-pr.sh"
[ $# -gt 0 ] || { echo "usage: delete-merged.sh <pull request number>..."; exit 2; }
repo="$HOME/Developer/manut-ai"
pr_token
code=0
for n in "$@"; do
  case "$n" in ''|*[!0-9]*|0*) echo "$n is not a pull request number: nothing deleted"; code=1; continue ;; esac
  answer=""
  for _ in $(seq 1 "${ITEM_PR_TRIES:-20}"); do
    answer=$(gh api "repos/$pr_repo/pulls/$n" --jq '[.merged, .state, .base.ref, .head.ref, .head.sha, (.head.repo.full_name // "-")] | @tsv') || { answer=""; break; }
    # Merged, or closed without merging: waiting changes neither.
    case "$answer" in true$'\t'*|false$'\t'closed$'\t'*) break ;; esac
    sleep "${ITEM_PR_POLL:-3}"
  done
  [ -n "$answer" ] || { echo "#$n could not be read from GitHub: its branch is kept"; code=1; continue; }
  IFS=$'\t' read -r merged state base branch sha from <<< "$answer"
  if [ "$merged" != "true" ]; then
    if [ "$state" = "closed" ]; then
      echo "#$n was closed without merging: its branch $branch is kept"
    else
      echo "#$n is not merged on GitHub yet: its branch $branch is kept. Push $pr_base with the merge first, then run this again; deleting the branch before would close #$n unmerged"
    fi
    code=1; continue
  fi
  if [ "$from" != "$pr_repo" ]; then echo "#$n's branch is in $from, not $pr_repo: nothing deleted"; code=1; continue; fi
  if [ "$base" != "$pr_base" ]; then echo "#$n went into $base, not $pr_base: only an item's branch is deleted here, so nothing is"; code=1; continue; fi
  case "$branch" in main|pilot/*|cloud/*|"$pr_base") echo "#$n's branch is $branch, which is never deleted here"; code=1; continue ;; esac
  pr_plain_branch "$branch" || { echo "#$n's branch $branch is not a plain name: nothing deleted"; code=1; continue; }
  now=$(git -C "$repo" ls-remote origin "refs/heads/$branch") || { echo "could not read $branch on GitHub: it is kept"; code=1; continue; }
  now=$(printf '%s' "$now" | cut -f1)
  if [ -z "$now" ]; then echo "#$n shows merged, and its branch $branch is already gone"; continue; fi
  if [ "$now" != "$sha" ]; then
    echo "$branch moved after #$n merged (it is at ${now:0:7}, ${sha:0:7} merged): it is kept, since its newer commits are in no merge"
    code=1; continue
  fi
  if err=$(git -C "$repo" push -q origin --delete "$branch" 2>&1); then
    echo "deleted $branch, #$n's branch, on GitHub; #$n shows merged"
  elif now=$(git -C "$repo" ls-remote origin "refs/heads/$branch") && [ -z "$now" ]; then
    # GitHub deletes a merged pull request's branch a few seconds after the merge, so it can go between the read above
    # and this push, which then fails for a branch that is no longer there. That is the deletion this was for.
    echo "#$n shows merged, and its branch $branch is gone: GitHub deleted it meanwhile"
  else
    printf '%s\n' "$err" >&2
    echo "could not delete $branch on GitHub: it is kept"; code=1
  fi
done
exit $code
