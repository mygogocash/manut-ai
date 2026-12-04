#!/bin/bash
# Takes finished items from CodeRabbit's review to the merge queue, so the lead builds instead of reviewing (the owner,
# 4 Dec 2026). Entries wait in /tmp/lead-cc/cr-wait.txt as `<worktree>:<pr>:<item>:<title>`, the queue's own form.
# Every 3 minutes, for each: no review yet asks CodeRabbit (drafts are skipped otherwise); a clean review moves the entry
# to the merge queue; open threads start one Sonnet helper on the item's worktree to fix or answer them (once per head),
# then CodeRabbit is asked again. Helpers alternate between the config folders in CR_ACCOUNTS.
# Usage: cr-sweep.sh [rounds]     (run it detached; it logs to /tmp/lead-cc/cr-sweep.log)
here=$(cd "$(dirname "$0")" && pwd)
T="$HOME/.t3/worktrees/manut-ai"; W=/tmp/lead-cc/cr-wait.txt; touch "$W"
mkdir -p -m 700 /tmp/lead-cc/merge-msgs /tmp/lead-cc/briefs
read -r -a accounts <<< "${CR_ACCOUNTS:-$HOME/.claude-sub2 $HOME/.claude-sub0}"
turn=0
log() { echo "$(date -u +%H:%M:%S)Z $*"; }
# A helper already in the worktree (claude-run.sh execs claude there, so its working folder names it) is left to finish.
fixing() { local p; for p in $(pgrep -f "claude -p"); do
  lsof -a -p "$p" -d cwd -Fn 2>/dev/null | grep -qxF "n$T/$1" && return 0; done; return 1; }
for _ in $(seq 1 "${1:-400}"); do
  while IFS=: read -r wt pr item title; do
    [ -n "$pr" ] || continue
    fixing "$wt" && continue
    state=$(bash "$here/cr-state.sh" "$pr" --ask 2>/dev/null) || continue
    case "$state" in
      clean)
        msg="/tmp/lead-cc/merge-msgs/$pr.txt"
        [ -s "$msg" ] || printf 'Merge #%s (item %s): %s\n\nReviewed by CodeRabbit, its threads answered; CI green on the merged head.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' "$pr" "$item" "$title" > "$msg"
        bash "$here/q-add.sh" "$wt:$pr:$item:$title" > /dev/null && grep -vxF "$wt:$pr:$item:$title" "$W" > "$W.tmp"; mv "$W.tmp" "$W"
        log "#$pr ($item): CodeRabbit clean, queued" ;;
      open*)
        head=$(git -C "$T/$wt" rev-parse HEAD 2>/dev/null) || continue
        mark="/tmp/lead-cc/cr-fixed-$pr-$head"
        if [ -e "$mark" ]; then continue; fi
        touch "$mark"
        brief="/tmp/lead-cc/briefs/cr-$pr.md"
        sed "s/@PR@/$pr/g; s/@ITEM@/$item/g" "$here/cr-fix-brief.md" > "$brief"
        acct=${accounts[$((turn % ${#accounts[@]}))]}; turn=$((turn + 1))
        perl -MPOSIX=setsid -e 'fork and exit; setsid; open STDIN,"<","/dev/null"; open STDOUT,">>","/tmp/lead-cc/launch-cr.log"; open STDERR,">>&STDOUT"; exec @ARGV' \
          bash "$here/claude-run.sh" "$T/$wt" "$brief" "cr-$pr-${head:0:8}" "$acct" sonnet
        log "#$pr ($item): CodeRabbit ${state}, helper started on $(basename "$acct")" ;;
    esac
  done < "$W"
  sleep 180
done
