#!/bin/bash
# Opens an item's pull request: a draft from its branch into the working branch item-pr.sh names (alpha), linked to its
# issue, and asks CodeRabbit to review it.
# Usage: open-pr.sh <branch> <issue number or -> <title> <body file> [<base branch>]
#   Run it in the item's worktree once the branch is pushed. <issue number> is the item's GitHub issue, the one whose
#   title starts with the item's [id] (the helper's brief gives it), or - for none. <title> is usually that issue's
#   title. <body file> says what is done, what is left and what needs the owner. <base branch> is alpha when left out;
#   a stacked item (item 299f, 6 Dec 2026, start-item.sh's fourth argument) names its parent's branch, which must have
#   exactly one open pull request, and the body then gets a line "Stacked on #<that pull request>". The merge queue
#   changes the base to alpha once the parent has merged (the lead-merge skill, "Stacked pull requests").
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
#
# It also starts CI once on the branch's head (item 299b, 4 Dec 2026). A push of a helper's branch starts no run (ci.yml
# runs on pushes of main and alpha alone, since 61% of a morning's CI minutes went to helpers' push runs that were later
# cancelled), and a draft's pull request run checks nothing. So the helper runs this after its last push, as it already
# does to open the pull request and again after each later push, and this starts the one run that shows the helper its
# failures (ci-wait.sh reads it). That is cheaper than a run on every push of a pull request that is not a draft, and the
# run is not wasted: when alpha has not moved by the time the item reaches the queue's front, the queue merges on it. It
# starts none when the head already has a run that was not cancelled, so running this twice on one head costs nothing.
#
# Opt-in turbo flags (both off by default; docs/decisions/2026-12-22-turbo-pipeline.md):
#   OPEN_PR_SKIP_CR=1  skip posting the `@coderabbitai review` comment while CodeRabbit is paused.
#   OPEN_PR_SKIP_CI=1  skip dispatching a per-branch CI run so the branch relies on train-only CI.
set -u
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=item-pr.sh
. "$here/item-pr.sh"
{ [ $# -eq 4 ] || [ $# -eq 5 ]; } || { echo "usage: open-pr.sh <branch> <issue number or -> <title> <body file> [<base branch>]"; exit 2; }
branch=$1 issue=$2 title=$3 body_file=$4 base=${5:-$pr_base}
refuse() { echo "open-pr refused: $*: nothing opened"; exit 1; }

pr_item_branch "$branch" || refuse "$branch is not an item branch"
pr_plain_branch "$branch" || refuse "$branch is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes)"
# A stacked pull request's base is another item's branch: never main or a pilot/ branch (by any name), and plain, as its
# name goes into GitHub's lookup of its pull request.
if [ "$base" != "$pr_base" ]; then
  pr_item_branch "$base" || refuse "$base is never a stacked pull request's base (main or a pilot/ branch, by any name)"
  pr_plain_branch "$base" || refuse "$base is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes)"
  [ "$base" != "$branch" ] || refuse "$branch cannot be its own base"
fi
case "$issue" in -) ;; ''|*[!0-9]*|0*) refuse "the issue is its number (34, not #34), or - for none" ;; esac
[ -n "$title" ] || refuse "the title is empty"
{ [ -f "$body_file" ] && [ -r "$body_file" ]; } || refuse "there is no body file at $body_file"
body=$(cat "$body_file")
[ -n "$body" ] || refuse "the body file is empty; say what is done, what is left and what needs the owner"
git rev-parse --git-dir > /dev/null 2>&1 || refuse "run it in the item's worktree"
# The branch on GitHub, read from this worktree's origin, as finish-item.sh reads it: its own ref, exactly (item-pr.sh).
remote_head=$(pr_remote_head . origin "$branch" 2>/dev/null)
[ -n "$remote_head" ] || refuse "$branch is not on GitHub; push it first (git push -u origin $branch)"
if [ "$base" != "$pr_base" ]; then
  [ -n "$(pr_remote_head . origin "$base" 2>/dev/null)" ] || refuse "$base, the base named, is not on GitHub"
fi

# Starts CI on the branch's head on GitHub unless OPEN_PR_SKIP_CI=1 (opt-in for train-only CI) or a push's or a
# hand-started run of it is already there and was not cancelled. REST only, as below. Returns 1 when GitHub could not
# be read or would not start one, having said how to start it by hand.
start_ci() {
  if [ "${OPEN_PR_SKIP_CI:-0}" = "1" ]; then
    echo "skipped CI dispatch (OPEN_PR_SKIP_CI=1): train-only CI will check this branch"
    return 0
  fi
  local runs
  runs=$(gh api "repos/$pr_repo/actions/workflows/ci.yml/runs?branch=$branch&head_sha=$remote_head&per_page=20" \
    --jq '[.workflow_runs[] | select((.event == "push" or .event == "workflow_dispatch") and .conclusion != "cancelled")] | length') ||
    { echo "could not read CI's runs of $branch; start one by hand: gh workflow run ci.yml --repo $pr_repo --ref $branch"; return 1; }
  if [ "$runs" != "0" ]; then echo "CI already has a run on ${remote_head:0:8}"; return 0; fi
  if gh api -X POST "repos/$pr_repo/actions/workflows/ci.yml/dispatches" -f ref="$branch" --silent; then
    echo "started CI on ${remote_head:0:8}: .claude/skills/lead-merge/scripts/ci-wait.sh $branch waits for it"
    return 0
  fi
  echo "GitHub would not start CI; start it by hand: gh workflow run ci.yml --repo $pr_repo --ref $branch"
  return 1
}

pr_token
list=$(pr_open_for "$branch") || refuse "could not read the pull requests of $branch from GitHub"
if [ -n "$list" ]; then
  echo "$branch already has an open pull request, so none was opened:"
  printf '%s\n' "$list" | awk -F'\t' 'NF { print "#" $1 " " $5 " (into " $2 ($4 == "true" ? ", a draft" : "") ")" }'
  # finish-item.sh merges through exactly one open pull request into the base, so say now when this cannot be it. A
  # stacked one is into the base this run names, which the merge queue later changes to alpha.
  if [ "$(printf '%s' "$list" | awk 'NF { c++ } END { print c + 0 }')" -ne 1 ] || [ "$(printf '%s' "$list" | cut -f2)" != "$base" ]; then
    echo "finish-item.sh merges an item only through exactly one open pull request into $base: ask the lead"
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
  start_ci || exit 1
  exit 0
fi

if [ "$issue" != "-" ]; then
  # GitHub acts on "Closes" (it links the pull request to the issue, and closes the issue when the pull request merges)
  # only for a pull request into the default branch, main. Into alpha the line is still a reference the issue lists,
  # and github-backlog.py closes the issue when the lead marks the plan's row done.
  body=$(printf '%s\n\nCloses #%s' "$body" "$issue")
fi
if [ "$base" != "$pr_base" ]; then
  # The parent's pull request, named in the body so a reader (and the lead) sees what this one waits for. Exactly one, as
  # one ticket merges through one; none means there is nothing to stack on, and the item belongs on alpha.
  parents=$(pr_open_for "$base") || refuse "could not read the pull requests of $base from GitHub"
  [ "$(printf '%s' "$parents" | awk 'NF { c++ } END { print c + 0 }')" -eq 1 ] ||
    refuse "$base must have exactly one open pull request to stack on; with none, open this one into $pr_base"
  body=$(printf 'Stacked on #%s\n\n%s' "$(printf '%s' "$parents" | cut -f1)" "$body")
fi
created=$(gh api -X POST "repos/$pr_repo/pulls" -f title="$title" -f head="$branch" -f base="$base" -f body="$body" \
  -F draft=true --jq '[.number, .html_url] | @tsv') || refuse "GitHub did not open the pull request (its answer is above)"
IFS=$'\t' read -r number url <<< "$created"
case "$number" in ''|*[!0-9]*) echo "GitHub's answer has no pull request number: look on GitHub before running this again"; exit 1 ;; esac
echo "opened #$number, a draft from $branch into $base$([ "$issue" != "-" ] && printf ' for #%s' "$issue")"
# CodeRabbit reviews a draft only when asked, as it did every pull request into pilot/week-1; the lead reads its review
# as a reviewer's. With OPEN_PR_SKIP_CR=1 (opt-in, default off), the comment is skipped while CodeRabbit is paused.
if [ "${OPEN_PR_SKIP_CR:-0}" = "1" ]; then
  echo "skipped asking CodeRabbit to review (OPEN_PR_SKIP_CR=1)"
else
  if ! gh api -X POST "repos/$pr_repo/issues/$number/comments" -f body="@coderabbitai review" --silent; then
    echo "could not ask CodeRabbit; ask it by hand: gh api -X POST repos/$pr_repo/issues/$number/comments -f body='@coderabbitai review'"
    echo "#$number $url"
    exit 1
  fi
  echo "asked CodeRabbit to review it"
fi
start_ci || { echo "#$number $url"; exit 1; }
echo "#$number $url"
