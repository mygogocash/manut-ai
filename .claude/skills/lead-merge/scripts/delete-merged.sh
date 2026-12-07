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
# request was merged into the working branch item-pr.sh names (alpha), from a branch of this repository that is an
# item's by item-pr.sh's rule (never main, alpha or a pilot/ branch, by any name) and not a cloud/ branch (the night
# build reads those), opened by the account these scripts act as (gh api user; the one open-pr.sh opens with), and the
# branch is still at the head that merged. A pull request another person or a bot opened keeps its branch, since
# CLAUDE.md leaves deleting a branch someone else made to the owner. Anything else keeps the branch and says why.
# A branch that is the base of open pull requests (stacked on it, item 299f) is deleted only after each of them is based
# on alpha, which this does first; one it cannot change keeps the branch.
# It never forces: the deletion carries the merged head as its lease (--force-with-lease=<ref>:<sha>), so git refuses it
# if the branch moved after the check, and a late commit pushed in between stays (the lead's review of #150, 2 Dec 2026).
set -u
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=item-pr.sh
. "$here/item-pr.sh"
[ $# -gt 0 ] || { echo "usage: delete-merged.sh <pull request number>..."; exit 2; }
repo="$HOME/Developer/manut-ai"
pr_token
# The account these scripts act as, read once: only a branch of a pull request it opened is deleted here.
me=$(gh api user --jq .login) && [ -n "$me" ] || { echo "could not read from GitHub which account this acts as: nothing deleted"; exit 1; }
code=0
for n in "$@"; do
  case "$n" in ''|*[!0-9]*|0*) echo "$n is not a pull request number: nothing deleted"; code=1; continue ;; esac
  answer=""
  for _ in $(seq 1 "${ITEM_PR_TRIES:-20}"); do
    answer=$(gh api "repos/$pr_repo/pulls/$n" --jq '[.merged, .state, .base.ref, .head.ref, .head.sha, (.head.repo.full_name // "-"), (.user.login // "-")] | @tsv') || { answer=""; break; }
    # Merged, or closed without merging: waiting changes neither.
    case "$answer" in true$'\t'*|false$'\t'closed$'\t'*) break ;; esac
    sleep "${ITEM_PR_POLL:-3}"
  done
  [ -n "$answer" ] || { echo "#$n could not be read from GitHub: its branch is kept"; code=1; continue; }
  IFS=$'\t' read -r merged state base branch sha from author <<< "$answer"
  if [ "$merged" != "true" ]; then
    if [ "$state" = "closed" ]; then
      echo "#$n was closed without merging: its branch $branch is kept"
    else
      echo "#$n is not merged on GitHub yet: its branch $branch is kept. Push $pr_base with the merge first, then run this again; deleting the branch before would close #$n unmerged"
    fi
    code=1; continue
  fi
  if [ "$from" != "$pr_repo" ]; then echo "#$n's branch is in $from, not $pr_repo: nothing deleted"; code=1; continue; fi
  if [ "$author" != "$me" ]; then echo "#$n was opened by $author, not $me, the account these scripts act as: its branch $branch is theirs, which the owner deletes, so it is kept"; code=1; continue; fi
  if [ "$base" != "$pr_base" ]; then echo "#$n went into $base, not $pr_base: only an item's branch is deleted here, so nothing is"; code=1; continue; fi
  pr_item_branch "$branch" || { echo "#$n's branch is $branch, which is never deleted here"; code=1; continue; }
  case "$branch" in cloud/*) echo "#$n's branch is $branch, which is never deleted here"; code=1; continue ;; esac
  pr_plain_branch "$branch" || { echo "#$n's branch $branch is not a plain name: nothing deleted"; code=1; continue; }
  # Its own ref, exactly (item-pr.sh's pr_remote_head), never another whose name ends in it.
  now=$(pr_remote_head "$repo" origin "$branch") || { echo "could not read $branch on GitHub: it is kept"; code=1; continue; }
  if [ -z "$now" ]; then echo "#$n shows merged, and its branch $branch is already gone"; continue; fi
  if [ "$now" != "$sha" ]; then
    echo "$branch moved after #$n merged (it is at ${now:0:7}, ${sha:0:7} merged): it is kept, since its newer commits are in no merge"
    code=1; continue
  fi
  # A pull request stacked on this branch (item 299f) is closed by GitHub, unmerged, when its base is deleted. Its parent
  # has merged into alpha, so its base becomes alpha first, where it merges in its turn (the merge queue does the same
  # after each merge). Any that cannot be read or changed keeps the branch.
  if ! children=$(pr_based_on "$branch"); then echo "could not read which pull requests are stacked on $branch: it is kept"; code=1; continue; fi
  kept=""
  for c in $children; do
    if pr_retarget "$c"; then echo "#$c was stacked on $branch: its base is now $pr_base"; else kept="$kept #$c"; fi
  done
  if [ -n "$kept" ]; then echo "$branch is still the base of$kept, whose base GitHub would not change to $pr_base: it is kept"; code=1; continue; fi
  # The read above and this deletion are two connections, so the deletion carries the merged head as its lease: git
  # refuses it unless the branch is still there. That is a compare and delete, not a force. The full ref name keeps git
  # from reading the branch's name as any other ref.
  if err=$(git -C "$repo" push -q --force-with-lease="refs/heads/$branch:$sha" origin ":refs/heads/$branch" 2>&1); then
    echo "deleted $branch, #$n's branch, on GitHub; #$n shows merged"
  else
    now=$(pr_remote_head "$repo" origin "$branch") || now="?"
    if [ -z "$now" ]; then
      # GitHub deletes a merged pull request's branch a few seconds after the merge, so it can go between the read above
      # and this push, which then fails for a branch that is no longer there. That is the deletion this was for.
      echo "#$n shows merged, and its branch $branch is gone: GitHub deleted it meanwhile"
    elif [ "$now" != "?" ] && [ "$now" != "$sha" ]; then
      echo "$branch moved while it was being deleted (it is at ${now:0:7}, ${sha:0:7} merged): it is kept, since its newer commits are in no merge"; code=1
    else
      printf '%s\n' "$err" >&2
      echo "could not delete $branch on GitHub: it is kept"; code=1
    fi
  fi
done
exit $code
