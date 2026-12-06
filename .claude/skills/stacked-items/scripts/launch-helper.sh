#!/bin/bash
# Starts one helper on an item whose branch stacks on unmerged pull requests: makes the item's worktree (start-item.sh),
# merges each base branch into it, writes the brief, and starts the helper detached on the given account and model.
# When a base's merge conflicts, the merge is aborted (the worktree stays clean) and the brief gets a "The merges" note
# naming the conflicted files, so the helper resolves them knowing what they are, instead of starting on a half-merged tree.
#
# Usage: launch-helper.sh --item <id> --name <short name> --branch <branch> --part <item's own brief file>
#          --account <claude config dir> [--model sonnet] [--title "[id] title"] [--base <branch>]... [--template <file>]
# --base is a branch on origin (feat/mobile-home), never a pull request number. The brief is the part file, then the template
# (templates/stacked-common.md by default) with its @...@ words filled in.
# Overrides, for the tests: LEAD_START_ITEM, CLAUDE_RUN, MANUT_CLONE, LAUNCH_SKIP_INSTALL=1, LEAD_STATE.
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
lead_scripts=${LEAD_MERGE_SCRIPTS:-$here/../../lead-merge/scripts}
START_ITEM=${LEAD_START_ITEM:-$lead_scripts/start-item.sh}
CLAUDE_RUN=${CLAUDE_RUN:-$lead_scripts/claude-run.sh}
clone=${MANUT_CLONE:-$HOME/Developer/manut-ai}
usage() { sed -n '/^# Usage/,/^# --base/p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
item=""; name=""; branch=""; part=""; acct=""; model=sonnet; title=""; bases=""; template="$here/../templates/stacked-common.md"
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || usage
  case "$1" in
    --item) item=$2 ;; --name) name=$2 ;; --branch) branch=$2 ;; --part) part=$2 ;; --account) acct=$2 ;;
    --model) model=$2 ;; --title) title=$2 ;; --base) bases="$bases $2" ;; --template) template=$2 ;;
    *) usage ;;
  esac
  shift 2
done
[ -n "$item" ] && [ -n "$name" ] && [ -n "$branch" ] && [ -n "$part" ] && [ -n "$acct" ] || usage
[ -r "$part" ] || { echo "launch-helper: the item's brief part $part is not readable: nothing started" >&2; exit 1; }
[ -r "$template" ] || { echo "launch-helper: the template $template is not readable: nothing started" >&2; exit 1; }
[ -n "$title" ] || title="[$item] $name"
# A title is one line: the brief's sed program cannot hold a newline, and a brief without the stacked template would
# still be started on, so stop before anything is made.
case "$title" in *$'\n'*) echo "launch-helper: the title has a newline: nothing started" >&2; exit 1 ;; esac
# A base that is not on origin yet cannot be merged: stop before a worktree is made that would sit unused.
git -C "$clone" fetch -q origin 2>/dev/null
for b in $bases; do
  git -C "$clone" rev-parse -q --verify "origin/$b" > /dev/null || { echo "launch-helper: $b is not pushed yet: nothing started" >&2; exit 1; }
done
wt=$(bash "$START_ITEM" "$item" "$name" "$branch") || { echo "$item: no worktree"; exit 1; }
wt=$(printf '%s\n' "$wt" | tail -1)
merges=""
for b in $bases; do
  if ! git -C "$wt" merge --no-edit -q "origin/$b" > /dev/null 2>&1; then
    files=$(git -C "$wt" diff --name-only --diff-filter=U | sed 's/^/- `/; s/$/`/')
    git -C "$wt" merge --abort > /dev/null 2>&1
    if [ -n "$files" ]; then what="conflicted in these files:
$files"; else what="could not be merged (run it to see why)."; fi
    merges="$merges
Merging \`origin/$b\` $what

The launcher aborted that merge, so your worktree is clean. Merge \`origin/$b\` yourself first and settle each conflict by
reading both sides: two items adding at one place keep both; anything else, read what each side meant.
"
    echo "$item: merge of $b conflicted; noted in the brief"
  fi
done
if [ "${LAUNCH_SKIP_INSTALL:-}" != 1 ]; then
  ( cd "$wt" && pnpm install --frozen-lockfile --prefer-offline > /dev/null 2>&1 ) || { echo "$item: install failed in $wt: helper not started"; exit 1; }
fi
stack=$LEAD_STATE/briefs/.stack-$item.$$
safe_dirs "$LEAD_STATE" "$LEAD_STATE/briefs" "$LEAD_STATE/shots/$item"
if [ -n "$bases" ]; then
  {
    echo "## Stacked on unmerged pull requests"
    echo
    echo "Your branch is stacked on:$bases (not merged). Those branches are already merged into your worktree. Run"
    echo "\`git fetch origin\` and merge each again (\`git merge --no-edit origin/<branch>\`) whenever one moves, and always before"
    echo "you push. Your pull request carries their commits until they merge, so it waits outside the merge queue; the lead"
    echo "moves it in once every base has merged."
    if [ -n "$merges" ]; then echo; echo "## The merges"; printf '%s' "$merges"; fi
  } > "$stack"
else : > "$stack"; fi
brief=$LEAD_STATE/briefs/$item-$name.md
{
  cat "$part"; echo
  awk -v f="$stack" '$0 == "@STACK@" { while ((getline l < f) > 0) print l; next } { print }' "$template" |
    sed -e "s|@WT@|$(sed_esc "$wt")|g; s|@BRANCH@|$(sed_esc "$branch")|g; s|@ITEM@|$(sed_esc "$item")|g" \
        -e "s|@NAME@|$(sed_esc "$name")|g; s|@TITLE@|$(sed_esc "$(shq "$title")")|g; s|@STATE@|$(sed_esc "$LEAD_STATE")|g"
} > "$brief" || { rm -f "$stack" "$brief"; echo "$item: the brief could not be written: helper not started"; exit 1; }
rm -f "$stack"; chmod 600 "$brief"
launch_detached "$LEAD_STATE/launch.log" bash "$CLAUDE_RUN" "$wt" "$brief" "item$item" "$acct" "$model"
echo "$item: started in $wt on $(basename "$acct") ($model); brief $brief"
