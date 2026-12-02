# Sourced by start-item.sh, open-pr.sh, finish-item.sh, auto-merge.sh, auto-merge-dependabot.sh and delete-merged.sh,
# never run alone: the working branch, where an item's pull request goes, and how a branch's pull requests are read.
#
# The owner, 2 Dec 2026: "next time we should not put as big PR when done 1 pr should match with 1 ticket". Each plan
# item (each GitHub issue the backlog sync keeps, with the item's [id] in its title) merges through its own pull request,
# linked to its issue, on its own green CI run, and finish-item.sh merges nothing without it.
#
# Every call here is GitHub's REST API (gh api), never GraphQL: every session and script shares the owner's hourly
# GraphQL limit, which ran out on 2 Dec 2026.

# The repository, and the working branch: where a helper's worktree starts, the base of every item's pull request, and
# where the lead pushes each merge. The lead's scripts name it here and nowhere else. The owner, 2 Dec 2026: main is
# production, and alpha replaces pilot/week-1 as the one working branch; each ticket's pull request merges into alpha on
# green CI, and alpha goes to main through a release pull request when the owner decides. pilot/week-1 is frozen at
# 2e330d38, where alpha started.
pr_repo=mygogocash/manut-ai
pr_base=alpha
# Never main, which takes alpha only through the owner's release pull request, and never a pilot/ branch, which is
# frozen: every script that sources this stops here, before anything else, if the line above says either.
case "$pr_base" in main|pilot/*) echo "item-pr.sh names $pr_base as the working branch, which is never main or a pilot/ branch: nothing done"; exit 1 ;; esac

# The account that sees the organisation, as ci-wait.sh reads it; without it, gh's own login. Call it in the script
# itself, never inside $( ), so the token it exports reaches every later gh.
pr_token() {
  local t
  if [ -z "${GH_TOKEN:-}" ]; then t=$(gh auth token --user KunanonJ 2>/dev/null) && [ -n "$t" ] && export GH_TOKEN="$t"; fi
  return 0
}

# A branch's name goes into a URL's query and into a jq string as it is, so only a plain one is taken: letters, digits,
# dots, underscores, hyphens and slashes, starting with a letter or a digit, as every item's branch is (feat/lane-diff).
# Anything else is refused rather than escaped.
pr_plain_branch() {
  case "$1" in [A-Za-z0-9]*) ;; *) return 1 ;; esac
  case "$1" in *[!A-Za-z0-9._/-]*) return 1 ;; esac
  return 0
}

# Prints one line for each open pull request whose head is <branch> in this repository: its number, base, head commit,
# whether it is a draft (true or false) and its address, separated by tabs. GitHub filters by `head`; the answer is
# filtered here again by the head's branch and repository, so a filter GitHub did not apply cannot let another branch's
# pull request through.
pr_open_for() {
  gh api "repos/$pr_repo/pulls?head=${pr_repo%%/*}:$1&state=open&per_page=100" \
    --jq ".[] | select(.head.ref == \"$1\" and .head.repo.full_name == \"$pr_repo\") | [.number, .base.ref, .head.sha, .draft, .html_url] | @tsv"
}

# Requires what finish-item.sh merges through: exactly one open pull request whose head is <branch>, into $pr_base, with
# its head at <commit>, the commit that merges. Two open for one branch are refused whatever their bases, since one
# ticket merges through one. Sets pr_number, pr_draft (true or false) and pr_url and returns 0, or prints why not and
# returns 1. GitHub shows a push on the pull request a moment after the branch moves, so a head that differs is read
# again, up to <tries> reads in all (1 by default), ITEM_PR_POLL seconds apart (3 by default), before it is refused.
pr_require() {
  local branch=$1 commit=$2 tries=${3:-1} list n base sha
  pr_number="" pr_draft="" pr_url=""
  while :; do
    list=$(pr_open_for "$branch") || { echo "could not read the pull requests of $branch from GitHub"; return 1; }
    n=$(printf '%s' "$list" | awk 'NF { c++ } END { print c + 0 }')
    if [ "$n" -eq 0 ]; then
      echo "$branch has no open pull request, and one ticket merges through one. Open it in the item's worktree:"
      echo "  .claude/skills/lead-merge/scripts/open-pr.sh $branch <issue number or -> <title> <body file>"
      return 1
    fi
    if [ "$n" -gt 1 ]; then
      echo "$branch has $n open pull requests, and one ticket merges through one: close all but the one into $pr_base"
      printf '%s\n' "$list" | awk -F'\t' 'NF { print "  #" $1 " into " $2 ": " $5 }'
      return 1
    fi
    IFS=$'\t' read -r pr_number base sha pr_draft pr_url <<< "$list"
    if [ "$base" != "$pr_base" ]; then
      echo "#$pr_number ($pr_url) goes into $base, not $pr_base: change its base on GitHub (Edit, beside its title), or close it and open one with open-pr.sh"
      return 1
    fi
    [ "$sha" = "$commit" ] && return 0
    tries=$((tries - 1))
    if [ "$tries" -le 0 ]; then
      echo "#$pr_number's head on GitHub is $sha, not $commit, the commit that merges: push that commit to $branch, or wait for GitHub to show the push, and run this again"
      return 1
    fi
    sleep "${ITEM_PR_POLL:-3}"
  done
}
