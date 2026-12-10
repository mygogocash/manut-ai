#!/bin/bash
# Takes finished items from CodeRabbit's review to the merge queue, so the lead builds instead of reviewing (the owner,
# 4 Dec 2026). Entries wait in /tmp/lead-cc/cr-wait.txt as `<worktree>:<pr>:<item>:<title>`, the queue's own form.
# Every 3 minutes, for each: no review yet asks CodeRabbit (drafts are skipped otherwise); a clean review moves the entry
# to the merge queue; open threads start one Sonnet helper on the item's worktree to fix or answer them (once per head),
# then CodeRabbit is asked again. Helpers alternate between the config folders in CR_ACCOUNTS.
# Usage: cr-sweep.sh [rounds]     (run it detached; it logs to /tmp/lead-cc/cr-sweep.log)
here=$(cd "$(dirname "$0")" && pwd)
qd=${MERGE_QUEUE_DIR:-/tmp/lead-cc}
# A trailing slash would make `[ -L ]` follow a link ("/tmp/q-link/" is the folder it points at), so chmod would change
# the target's mode; the slashes go first, and a path of slashes only is "/" (CodeRabbit on #605).
qd=${qd%"${qd##*[!/]}"}; [ -n "$qd" ] || qd=/
T="$HOME/.t3/worktrees/manut-ai"; W=$qd/cr-wait.txt; lock=$qd/merge-queue.lock
# The folders are made private here, as claude-run.sh makes /tmp/lead-cc, and checked before the first round. A link is
# refused first, since chmod would change the mode of whatever it points at.
for d in "$qd" "$qd/briefs" "$qd/merge-msgs"; do [ ! -L "$d" ] || { echo "$d is a link: not starting" >&2; exit 1; }; done
mkdir -p "$qd/merge-msgs" "$qd/briefs" && chmod 700 "$qd" "$qd/merge-msgs" "$qd/briefs"
touch "$W"
read -r -a accounts <<< "${CR_ACCOUNTS:-$HOME/.claude-sub2 $HOME/.claude-sub0}"
turn=0
# Takes an entry out of the wait file under the merge queue's own lock (the one pipeline-q.sh's `locked` and q-add.sh
# take), because to_cr_wait appends to this file under it: an append between this read and the rename would be lost, and
# the entry is already off the merge queue, so nothing would handle it again. Call it after q-add.sh returns, never
# inside the lock, as q-add.sh takes the lock too. When the lock stays busy the entry stays here; q-add.sh adds an entry
# only once, so the next round queues it again with no harm.
unwait() { local got=""
  for _ in $(seq 1 100); do guarded take_lock && { got=1; break; }; sleep 0.2; done
  [ -n "$got" ] || return 1
  E="$1" awk 'BEGIN { e = ENVIRON["E"] } !done && $0 == e { done = 1; next } { print }' "$W" > "$W.tmp"; mv "$W.tmp" "$W"
  release_lock
}
# A sweep stopped while it holds the lock would leave it behind, and q-add.sh and pipeline-q.sh's `locked` would then wait
# on it for ever ("queue lock stuck"), so the lock is released on exit and on a stop signal. Only a lock this sweep took
# is removed, never the queue's own (CodeRabbit on #605).
# Taking and releasing change the lock and `held` in two steps. A stop between them would remove a lock the queue took
# just after this sweep's release, or leave behind one this sweep had just taken (CodeRabbit on #605), so a stop that
# arrives inside either is held back until both have changed, and then handled.
held=""; crit=""; stop=""
take_lock() { mkdir "$lock" 2>/dev/null && held=1; }
drop_lock() { [ -z "$held" ] || rmdir "$lock" 2>/dev/null; held=""; }
guarded() { local rc
  crit=1; "$@"; rc=$?; crit=""
  [ -z "$stop" ] || { drop_lock; exit "$stop"; }
  return "$rc"
}
release_lock() { guarded drop_lock; }
on_stop() { stop=$1; [ -n "$crit" ] && return; drop_lock; exit "$1"; }
trap 'crit=""; drop_lock' EXIT
trap 'on_stop 129' HUP
trap 'on_stop 130' INT
trap 'on_stop 143' TERM
log() { echo "$(date -u +%H:%M:%S)Z $*"; }
# A helper already in the worktree (claude-run.sh execs claude there, so its working folder names it) is left to finish.
fixing() { local p; for p in $(pgrep -f "claude -p"); do
  lsof -a -p "$p" -d cwd -Fn 2>/dev/null | grep -qxF "n$T/$1" && return 0; done; return 1; }
# A brief is a helper's instructions, run with Bash, and a merge message goes into alpha, so the queue folder and both
# folders under it must be this user's own, not links, and mode 700, as claude-run.sh requires of /tmp/lead-cc. A custom
# MERGE_QUEUE_DIR is held to the same (CodeRabbit on #605). find's exact -perm reads the mode the same way on macOS and
# Linux, where stat's flags differ.
private() { [ -O "$1" ] && [ ! -L "$1" ] && [ -n "$(find "$1" -maxdepth 0 -perm 700 2>/dev/null)" ]; }
# Writes stdin to a file beside <path> and moves it into place, so a link planted at that name is replaced, never
# written through.
write_into() { local tmp; tmp=$(mktemp "$(dirname "$1")/.cr-XXXXXX") && cat > "$tmp" && mv -f "$tmp" "$1"; }
# The test sources this file for unwait alone.
[ -n "$CR_SWEEP_SOURCED" ] && return 0
for d in "$qd" "$qd/briefs" "$qd/merge-msgs"; do
  private "$d" || { log "$d is not this user's own, not a link, mode 700: not starting"; exit 1; }
done
for _ in $(seq 1 "${1:-400}"); do
  while IFS=: read -r wt pr item title; do
    [ -n "$pr" ] || continue
    fixing "$wt" && continue
    state=$(bash "$here/cr-state.sh" "$pr" --ask 2>/dev/null) || continue
    case "$state" in
      clean)
        msg="$qd/merge-msgs/$pr.txt"
        [ -s "$msg" ] || printf 'Merge #%s (item %s): %s\n\nReviewed by CodeRabbit, its threads answered; CI green on the merged head.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' "$pr" "$item" "$title" | write_into "$msg"
        # Queued only once q-add.sh took the entry: a refusal (a line break in the entry, a malformed field, the lock not
        # got) leaves it waiting here and says so, never "queued" for an entry that is not in the queue (CodeRabbit on #1062).
        if MERGE_QUEUE_DIR="$qd" bash "$here/q-add.sh" "$wt:$pr:$item:$title" > /dev/null; then
          unwait "$wt:$pr:$item:$title"
          log "#$pr ($item): CodeRabbit clean, queued"
        else
          log "#$pr ($item): CodeRabbit clean, but q-add.sh refused the entry (exit $?): left in cr-wait.txt"
        fi ;;
      open*)
        head=$(git -C "$T/$wt" rev-parse HEAD 2>/dev/null) || continue
        mark="$qd/cr-fixed-$pr-$head"
        if [ -e "$mark" ]; then continue; fi
        brief="$qd/briefs/cr-$pr.md"
        sed "s/@PR@/$pr/g; s/@ITEM@/$item/g" "$here/cr-fix-brief.md" | write_into "$brief" || continue
        # The marker comes after the brief is written, so a write that failed leaves the head to be tried again.
        touch "$mark" || continue
        acct=${accounts[$((turn % ${#accounts[@]}))]}; turn=$((turn + 1))
        # CR_SWEEP_RUNNER stands in for claude-run.sh in the tests.
        LAUNCH_LOG="$qd/launch-cr.log" perl -MPOSIX=setsid -e 'fork and exit; setsid; open STDIN,"<","/dev/null"; open STDOUT,">>",$ENV{LAUNCH_LOG}; open STDERR,">>&STDOUT"; exec @ARGV' \
          bash "${CR_SWEEP_RUNNER:-$here/claude-run.sh}" "$T/$wt" "$brief" "cr-$pr-${head:0:8}" "$acct" sonnet
        log "#$pr ($item): CodeRabbit ${state}, helper started on $(basename "$acct")" ;;
    esac
  done < "$W"
  sleep "${CR_SWEEP_PAUSE:-180}"
done
