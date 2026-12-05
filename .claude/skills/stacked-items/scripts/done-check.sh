#!/bin/bash
# Prints DONE (exit 0) when all three hold, else what is left (exit 1):
#   1. every pull request in $LEAD_STATE/mine.txt (one number a line) is merged;
#   2. nothing waits in $LEAD_STATE/pending-stacks.txt;
#   3. no helper runs in a worktree listed in $LEAD_STATE/mine-worktrees.txt (one folder name or path a line). A helper
#      is any `claude -p`, so one resumed with --resume counts as much as one just started.
# An empty or missing mine.txt is never DONE: it would mean the orchestrator forgot to list its pull requests.
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
mine=$LEAD_STATE/mine.txt
if ! grep -q '[0-9]' "$mine" 2>/dev/null; then echo "no pull requests listed in $mine: not DONE"; exit 1; fi
left=""
# `|| [ -n "$p" ]` keeps a last line with no newline: read fails on it but has still filled the variable.
while read -r p || [ -n "$p" ]; do
  p=${p#\#}; [ -n "$p" ] || continue
  s=$(gh pr view "$p" --repo "$REPO" --json state --jq .state 2>/dev/null)
  [ "$s" = MERGED ] || left="$left #$p"
done < "$mine"
pend=$(grep -c . "$LEAD_STATE/pending-stacks.txt" 2>/dev/null); pend=${pend:-0}
run=""
list=$LEAD_STATE/mine-worktrees.txt
if [ -s "$list" ]; then
  for p in $(helper_pids); do
    cwd=$(proc_cwd "$p"); [ -n "$cwd" ] || continue
    while read -r w || [ -n "$w" ]; do
      w=${w%/}; [ -n "$w" ] || continue; w=${w##*/}
      if in_worktree "$cwd" "$w"; then run="$run $w"; fi
    done < "$list"
  done
fi
run=$(printf '%s\n' $run | grep . | sort -u | tr '\n' ' ')
if [ -z "$left" ] && [ "$pend" = 0 ] && [ -z "$run" ]; then echo DONE; exit 0; fi
echo "open:${left:- none} | pending stacks: $pend | running: ${run:-none}"; exit 1
