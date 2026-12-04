#!/bin/bash
# The merge queue, version 2 (3 Dec 2026, the fork session for the owner). Entries are lines of
# /tmp/lead-cc/merge-queue.txt, <worktree>:<pr>:<item>:<title>, added with q-add.sh while it runs.
#
# GitHub's Free plan runs about one full CI run at a time, so a run is the scarce thing, and every merge into alpha makes
# the other entries' runs stale. Each pass therefore:
#  1. fast-forwards every entry's worktree to its branch on GitHub (CodeRabbit's "fix comments" commits land there);
#  2. merges the first entry that already holds the current alpha and has a green run on its exact head, with the lead's
#     finish-item.sh --ci (whose own wait then returns at once), and pushes alpha;
#  3. if none is ready, brings alpha into the front entry only, so one run is in flight, and sleeps a minute.
# A red run is re-run once (most reds today were runner or install flakes); red again, or a conflict, holds the entry in
# merge-held.txt with the reason and the queue goes on. A branch CI does not run on by itself (Dependabot's) gets a run
# started by hand once. The CI runs of an entry behind the front that is not on the current alpha are cancelled,
# since it runs again when it reaches the front. Exits after IDLE_MIN minutes (default 180) with nothing queued.
set -u
repo=mygogocash/manut-ai
T="$HOME/.t3/worktrees/manut-ai"
lw="${LEAD_WORKTREE:-$T/lead}"   # the worktree it merges in, on alpha (the fork session used its own, fork-alpha)
scripts="$lw/.claude/skills/lead-merge/scripts"
q=/tmp/lead-cc/merge-queue.txt; held=/tmp/lead-cc/merge-held.txt; lock=/tmp/lead-cc/merge-queue.lock
dispatched=/tmp/lead-cc/merge-dispatched.txt; rerun=/tmp/lead-cc/merge-rerun.txt
touch "$q" "$held" "$dispatched" "$rerun"
# Each entry's merge message lives here; a missing folder held #317 on 4 Dec 2026 instead of merging it.
mkdir -p -m 700 /tmp/lead-cc/merge-msgs
export CI_WAIT_MINUTES=30   # finish-item is called only on a head whose run is already green
log() { echo "$(date -u +%H:%M:%S)Z $*"; }
locked() { local i; for i in $(seq 1 100); do mkdir "$lock" 2>/dev/null && { "$@"; local r=$?; rmdir "$lock"; return $r; }; sleep 0.2; done; log "queue lock stuck"; return 1; }
drop() { grep -vxF -- "$1" "$q" > "$q.tmp"; mv "$q.tmp" "$q"; }
hold() { locked drop "$1"; printf '%s\t%s\n' "$1" "$2" >> "$held"; log "HELD #$(cut -d: -f2 <<<"$1"): $2"; }

# The newest CI run (push or workflow_dispatch, as ci-wait.sh counts them) of <branch> at <sha>: "<state> <id> <attempt>",
# state one of green, red, pending, none.
ci_of() {
  gh run list --repo "$repo" --workflow ci.yml --branch "$1" --commit "$2" --limit 10 --json databaseId,attempt,event,status,conclusion \
    --jq '[.[] | select(.event == "push" or .event == "workflow_dispatch")][0] |
          if . == null then "none 0 0"
          elif .status != "completed" then "pending \(.databaseId) \(.attempt)"
          elif .conclusion == "success" then "green \(.databaseId) \(.attempt)"
          else "red \(.databaseId) \(.attempt)" end' 2>/dev/null || echo "none 0 0"
}

# Fast-forward worktree <dir> on <branch> to GitHub's copy. Fails only when the two have diverged.
sync_remote() {
  local d=$1 br=$2 r h
  git -C "$d" fetch -q origin "$br" 2>/dev/null || return 0
  r=$(git -C "$d" rev-parse -q --verify "refs/remotes/origin/$br" 2>/dev/null) || return 0
  h=$(git -C "$d" rev-parse HEAD)
  [ "$h" = "$r" ] && return 0
  if git -C "$d" merge-base --is-ancestor "$h" "$r"; then
    git -C "$d" merge -q --ff-only "$r" && log "$(basename "$d") took GitHub's newer commits (${r:0:8})"; return $?
  fi
  if git -C "$d" merge-base --is-ancestor "$r" "$h"; then   # ahead (a refresh whose push failed): push it now
    git -C "$d" push -q origin "HEAD:$br" 2>/dev/null && log "$(basename "$d") pushed ${h:0:8}, which GitHub did not have"; return 0
  fi
  return 1
}

# Bring alpha into the entry's worktree and push; 1 on a conflict (the merge is aborted).
refresh() {
  local d=$1 br=$2 files
  git -C "$d" merge-base --is-ancestor "$alpha" HEAD && return 0
  if git -C "$d" merge --no-edit -q "$alpha" > /dev/null 2>&1; then
    git -C "$d" push -q origin "HEAD:$br" 2>/dev/null && log "#$3 took alpha ${alpha:0:8} ($(git -C "$d" rev-parse --short HEAD)); CI again"
    return 0
  fi
  files=$(git -C "$d" diff --name-only --diff-filter=U | tr '\n' ' ')
  git -C "$d" merge --abort 2>/dev/null
  REASON="conflict taking alpha in: ${files:-the merge would not start (local changes?)}"
  return 1
}

while pgrep -f 'lead-cc/(pipeline|pipeline-b|chain-b)\.sh' > /dev/null; do sleep 30; done
log "queue v2 up ($(grep -c . "$q") queued)"
idle=0; merged=0
while :; do
  if ! grep -q . "$q"; then
    idle=$((idle+1)); [ "$idle" -ge "${IDLE_MIN:-180}" ] && { log "nothing queued for ${IDLE_MIN:-180} minutes: $merged merged"; exit 0; }
    sleep 60; continue
  fi
  idle=0
  git -C "$lw" fetch -q origin alpha
  if [ "$(git -C "$lw" rev-parse HEAD)" != "$(git -C "$lw" rev-parse origin/alpha)" ]; then
    git -C "$lw" merge -q --ff-only origin/alpha || { log "the merge worktree cannot fast-forward to alpha: stop"; exit 1; }
  fi
  alpha=$(git -C "$lw" rev-parse origin/alpha)
  snap=$(mktemp); cp "$q" "$snap"
  ready=""; front=""; front_d=""; front_br=""; front_pr=""; inflight=""
  while IFS= read -r e; do
    [ -n "$e" ] || continue
    IFS=: read -r wt pr item title <<<"$e"
    d="$T/$wt"; br=$(git -C "$d" branch --show-current 2>/dev/null)
    [ -n "$br" ] || { hold "$e" "no worktree or branch at $d"; continue; }
    sync_remote "$d" "$br" || { hold "$e" "the worktree and the branch on GitHub have diverged"; continue; }
    head=$(git -C "$d" rev-parse HEAD)
    if ! git -C "$d" merge-base --is-ancestor "$alpha" "$head"; then
      if [ -z "$front" ]; then front="$e"; front_d="$d"; front_br="$br"; front_pr="$pr"
      else
        # behind the front and not on the current alpha: its runs will be made again when it reaches the front, so its CI
        # runs now only take runners from the one that counts (3 Dec 2026). CodeQL is left alone.
        for rid in $(gh run list --repo "$repo" --workflow ci.yml --branch "$br" --limit 10 --json databaseId,status \
                       --jq '.[] | select(.status == "queued" or .status == "in_progress" or .status == "waiting") | .databaseId' 2>/dev/null); do
          gh run cancel "$rid" --repo "$repo" > /dev/null 2>&1 && log "#$pr: cancelled stale run $rid (not on the current alpha, behind the front)"
        done
      fi
      continue
    fi
    read -r st id attempt <<<"$(ci_of "$br" "$head")"
    case "$st" in
      green) ready="$e"; ready_d="$d"; ready_pr="$pr"; ready_item="$item"; ready_title="$title"; ready_wt="$wt"; break ;;
      red)
        if [ "$attempt" -lt 2 ] && ! grep -qxF "$id" "$rerun"; then
          echo "$id" >> "$rerun"; gh run rerun "$id" --repo "$repo" --failed > /dev/null 2>&1 && log "#$pr: run $id red, re-running its failed jobs once"
          inflight="#$pr"
        else
          hold "$e" "CI red on ${head:0:8} (run $id, attempt $attempt): gh run view $id --repo $repo --log-failed"
        fi ;;
      none)
        case "$br" in dependabot/*) ;; *) inflight="#$pr"; continue ;; esac   # our branches: GitHub is still making the run
        if ! grep -qxF "$head" "$dispatched"; then
          # a push to a branch ci.yml does not list starts no run; start one on this head once
          if gh workflow run ci.yml --repo "$repo" --ref "$br" > /dev/null 2>&1; then echo "$head" >> "$dispatched"; log "#$pr: no run on ${head:0:8}; started one"; fi
        fi
        inflight="#$pr" ;;
      *) inflight="#$pr" ;;   # pending: a run on the current alpha is going
    esac
  done < "$snap"
  rm -f "$snap"

  if [ -n "$ready" ]; then
    msg="/tmp/lead-cc/merge-msgs/$ready_pr.txt"
    [ -s "$msg" ] || printf 'Merge #%s (item %s): %s\n\nMerged by the merge queue of the lead session for the owner: CI green on the merged head, the review findings\nanswered on the pull request.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' "$ready_pr" "$ready_item" "$ready_title" > "$msg"
    log "merging #$ready_pr ($ready_item): green on the current alpha"
    if ! (cd "$lw" && LEAD_WORKTREE="$lw" bash "$scripts/finish-item.sh" --ci "$ready_d" "$msg" > "/tmp/lead-cc/finish-$ready_pr.log" 2>&1); then
      [ "$(git -C "$lw" rev-parse HEAD)" = "$(git -C "$lw" rev-parse origin/alpha)" ] || { log "the merge worktree moved off alpha after #$ready_pr was refused: stop"; exit 1; }
      hold "$ready" "not merged: $(tail -3 "/tmp/lead-cc/finish-$ready_pr.log" | tr '\n' ' ')"; continue
    fi
    git -C "$lw" push -q origin HEAD:alpha || { log "push of alpha failed after #$ready_pr: stop"; exit 1; }
    locked drop "$ready"; merged=$((merged+1))
    log "#$ready_pr merged; alpha now $(git -C "$lw" rev-parse --short HEAD)"
    continue
  fi

  if [ -n "$front" ] && [ -z "$inflight" ] && ! git -C "$front_d" merge-base --is-ancestor "$alpha" HEAD; then
    REASON=""; refresh "$front_d" "$front_br" "$front_pr" || hold "$front" "$REASON"
  fi
  sleep 60
done
