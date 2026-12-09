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

# The names that are never the working branch, nor an item's branch: main, which takes alpha only through the owner's
# release pull request, and the frozen pilot/ branches, also as git reads a name written as a ref (git push takes
# refs/heads/main and heads/main for main, and refs/heads/alpha for alpha), and an empty name.
pr_reserved() {
  case "$1" in ''|main|pilot/*|refs/*|heads/*) return 0 ;; esac
  return 1
}
# Every script that sources this stops here, before anything else, if the line above names one of those.
if pr_reserved "$pr_base"; then
  echo "item-pr.sh names '$pr_base' as the working branch, which is never main or a pilot/ branch, by any name: nothing done"
  exit 1
fi

# An item's own branch: never a name above, and never the working branch itself. start-item.sh, open-pr.sh,
# finish-item.sh, auto-merge.sh and delete-merged.sh all take an item's branch by this one rule, so a helper's usual push
# never lands on main or alpha without a pull request. Without it, start-item.sh made an item's worktree on alpha itself
# on a clone with no local alpha (the lead's review of #150, 2 Dec 2026).
pr_item_branch() {
  ! pr_reserved "$1" && [ "$1" != "$pr_base" ]
}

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

# The commit <branch> is at on <remote>, read through the repository at <dir>: nothing when the branch is not there, and
# status 1 when the remote cannot be read. git ls-remote matches its pattern against the end of every ref, so
# refs/heads/feat/x also matches refs/heads/archive/refs/heads/feat/x, and with feat/x gone that one answered for it
# (CodeRabbit on #150, 2 Dec 2026): only the line that names exactly the branch's ref counts.
# Usage: pr_remote_head <dir> <remote> <branch>
pr_remote_head() {
  local out sha ref
  out=$(git -C "$1" ls-remote "$2" "refs/heads/$3") || return 1
  while IFS=$'\t' read -r sha ref; do
    if [ "$ref" = "refs/heads/$3" ]; then printf '%s\n' "$sha"; fi
  done <<< "$out"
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

# Prints the number of each open pull request in this repository whose base is <branch>, one a line: the pull requests
# stacked on it (item 299f, 6 Dec 2026). Every page is read: a child past the first hundred would keep the deleted base and
# be closed unmerged (CodeRabbit on #606; its rule 6, every limit is named). Status 1 when GitHub cannot be read, so a
# caller about to delete <branch> keeps it.
pr_based_on() {
  gh api --paginate "repos/$pr_repo/pulls?base=$1&state=open&per_page=100" --jq ".[] | select(.base.ref == \"$1\") | .number"
}

# Changes the base of pull request <n> to the working branch, through REST (never gh pr edit, which is GraphQL). A stacked
# pull request is based on its parent's branch until the parent merges; then its base becomes alpha, where it merges, and
# its parent's branch can go. Deleting a branch that is still some open pull request's base closes that pull request.
pr_retarget() {
  gh api -X PATCH "repos/$pr_repo/pulls/$1" -f base="$pr_base" --silent
}

# Requires what finish-item.sh merges through: exactly one open pull request whose head is <branch>, into $pr_base, with
# its head at <commit>, the commit that merges. Two open for one branch are refused whatever their bases, since one
# ticket merges through one. Sets pr_number, pr_draft (true or false) and pr_url and returns 0, or prints why not and
# returns 1. GitHub shows a push on the pull request a moment after the branch moves, so a head that differs is read
# again, up to <tries> reads in all (1 by default), ITEM_PR_POLL seconds apart (3 by default), before it is refused.
pr_require() {
  local branch=$1 commit=$2 tries=${3:-1} list n base sha
  pr_number="" pr_draft="" pr_url="" pr_head=""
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
      # A stacked pull request (item 299f) is based on its parent's branch, an item's own, and merges only once the
      # parent has merged and its base is alpha: merged before, it would carry the parent's unmerged commits into alpha.
      if pr_item_branch "$base"; then
        echo "#$pr_number ($pr_url) is stacked on $base, not into $pr_base: it merges after $base's pull request does and its base is $pr_base (the merge queue changes it; by hand, delete-merged.sh <parent's number> does)"
        return 1
      fi
      echo "#$pr_number ($pr_url) goes into $base, not $pr_base: change its base on GitHub (Edit, beside its title), or close it and open one with open-pr.sh"
      return 1
    fi
    pr_head=$sha
    [ "$sha" = "$commit" ] && return 0
    tries=$((tries - 1))
    if [ "$tries" -le 0 ]; then
      echo "#$pr_number's head on GitHub is $sha, not $commit, the commit that merges: push that commit to $branch, or wait for GitHub to show the push, and run this again"
      return 1
    fi
    sleep "${ITEM_PR_POLL:-3}"
  done
}
