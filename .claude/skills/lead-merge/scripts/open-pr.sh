#!/bin/bash
# Opens an item's pull request: a draft from its branch into the working branch item-pr.sh names (alpha), linked to its
# issue, and asks CodeRabbit to review it.
# Usage: open-pr.sh <branch> <issue number or -> <title> <body file>
#   Run it in the item's worktree once the branch is pushed. <issue number> is the item's GitHub issue, the one whose
#   title starts with the item's [id] (the helper's brief gives it), or - for none. <title> is usually that issue's
#   title. <body file> says what is done, what is left and what needs the owner.
#
# Why: the owner, 2 Dec 2026, "1 pr should match with 1 ticket". Each plan item merges through its own pull request,
# and finish-item.sh merges nothing without one.
#
# It refuses main, alpha and pilot/* as the branch, by any name (item-pr.sh's rule for an item's branch), a branch whose
# name is not plain, and a branch that is not on GitHub; it never opens one into main or a pilot/ branch, as item-pr.sh
# stops it first if it names either. When the branch already has an open pull request it prints that one and opens none,
# and exits 1 if finish-item.sh could not merge through it (more than one, or into another base, such as pilot/week-1 or
# main) or if, given an issue, it does not close that issue. Otherwise it opens a draft through GitHub's REST API, never
# gh pr create (every session and script shares the owner's hourly GraphQL limit, which ran out on 2 Dec 2026), comments
# `@coderabbitai review` on it (CodeRabbit does not review a draft on its own), and prints the pull request's number and
# address. It never marks a pull request ready, merges, closes or edits one: the lead does that, through finish-item.sh.
set -u
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=item-pr.sh
. "$here/item-pr.sh"
[ $# -eq 4 ] || { echo "usage: open-pr.sh <branch> <issue number or -> <title> <body file>"; exit 2; }
branch=$1 issue=$2 title=$3 body_file=$4
refuse() { echo "open-pr refused: $*: nothing opened"; exit 1; }

pr_item_branch "$branch" || refuse "$branch is not an item branch"
pr_plain_branch "$branch" || refuse "$branch is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes)"
case "$issue" in -) ;; ''|*[!0-9]*|0*) refuse "the issue is its number (34, not #34), or - for none" ;; esac
[ -n "$title" ] || refuse "the title is empty"
{ [ -f "$body_file" ] && [ -r "$body_file" ]; } || refuse "there is no body file at $body_file"
body=$(cat "$body_file")
[ -n "$body" ] || refuse "the body file is empty; say what is done, what is left and what needs the owner"
git rev-parse --git-dir > /dev/null 2>&1 || refuse "run it in the item's worktree"
# The branch on GitHub, read from this worktree's origin, as finish-item.sh reads it: its own ref, exactly (item-pr.sh).
[ -n "$(pr_remote_head . origin "$branch" 2>/dev/null)" ] || refuse "$branch is not on GitHub; push it first (git push -u origin $branch)"

pr_token
list=$(pr_open_for "$branch") || refuse "could not read the pull requests of $branch from GitHub"
if [ -n "$list" ]; then
  echo "$branch already has an open pull request, so none was opened:"
  printf '%s\n' "$list" | awk -F'\t' 'NF { print "#" $1 " " $5 " (into " $2 ($4 == "true" ? ", a draft" : "") ")" }'
  # finish-item.sh merges through exactly one open pull request into the base, so say now when this cannot be it.
  if [ "$(printf '%s' "$list" | awk 'NF { c++ } END { print c + 0 }')" -ne 1 ] || [ "$(printf '%s' "$list" | cut -f2)" != "$pr_base" ]; then
    echo "finish-item.sh merges an item only through exactly one open pull request into $pr_base: ask the lead"
    exit 1
  fi
  # It is this ticket's pull request only if it closes the issue given, as the "Closes #N" line this script writes does:
  # one that closes another issue, or none, is another ticket's or was opened by hand, and finish-item.sh would still
  # merge through it (CodeRabbit on #150, 2 Dec 2026). GitHub's closing words count, in any case. With - there is no
  # issue to compare.
  if [ "$issue" != "-" ]; then
    number=$(printf '%s' "$list" | cut -f1)
    closes='(^|[^a-z0-9_])(close[sd]?|fix(e[sd])?|resolve[sd]?):?[ \t]+#'"$issue"'([^0-9]|$)'
    linked=$(gh api "repos/$pr_repo/pulls/$number" --jq "(.body // \"\") | test(\"$closes\"; \"i\")") || { echo "could not read #$number's description from GitHub: run this again"; exit 1; }
    if [ "$linked" != "true" ]; then
      echo "#$number does not close #$issue: its description has no \"Closes #$issue\" line. If #$issue is this item's issue, add that line to #$number's description on GitHub; if not, run this again with the item's own issue"
      exit 1
    fi
  fi
  exit 0
fi

if [ "$issue" != "-" ]; then
  # GitHub acts on "Closes" (it links the pull request to the issue, and closes the issue when the pull request merges)
  # only for a pull request into the default branch, main. Into alpha the line is still a reference the issue lists,
  # and github-backlog.py closes the issue when the lead marks the plan's row done.
  body=$(printf '%s\n\nCloses #%s' "$body" "$issue")
fi
created=$(gh api -X POST "repos/$pr_repo/pulls" -f title="$title" -f head="$branch" -f base="$pr_base" -f body="$body" \
  -F draft=true --jq '[.number, .html_url] | @tsv') || refuse "GitHub did not open the pull request (its answer is above)"
IFS=$'\t' read -r number url <<< "$created"
case "$number" in ''|*[!0-9]*) echo "GitHub's answer has no pull request number: look on GitHub before running this again"; exit 1 ;; esac
echo "opened #$number, a draft from $branch into $pr_base$([ "$issue" != "-" ] && printf ' for #%s' "$issue")"
# CodeRabbit reviews a draft only when asked, as it did every pull request into pilot/week-1; the lead reads its review
# as a reviewer's.
if ! gh api -X POST "repos/$pr_repo/issues/$number/comments" -f body="@coderabbitai review" --silent; then
  echo "could not ask CodeRabbit; ask it by hand: gh api -X POST repos/$pr_repo/issues/$number/comments -f body='@coderabbitai review'"
  echo "#$number $url"
  exit 1
fi
echo "asked CodeRabbit to review it"
echo "#$number $url"
