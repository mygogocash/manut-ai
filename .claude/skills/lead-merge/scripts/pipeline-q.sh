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
# merge-held.txt with the reason and the queue goes on. A cancelled run is not a red one (item 299b: run 47293651935 spent
# the re-run on jobs that had been cancelled): the front entry gets a fresh run instead, and keeps its re-run. The CI runs
# of an entry behind the front that is not on the current alpha are cancelled, since it runs again when it reaches the
# front. Exits after IDLE_MIN minutes (default 180) with nothing queued.
#
# Since item 299b (4 Dec 2026) a push of a helper's branch starts no CI run (ci.yml runs on pushes of main and alpha
# alone), so the queue starts the runs it merges on: its front entry, once that holds the current alpha and has no run on
# its head, gets one by `gh workflow run`, once per head (merge-dispatched.txt), and once more for each run of it that was
# cancelled. An entry behind the front never gets one: alpha moves before it merges, and its run would be stale. A green
# run the helper started itself (open-pr.sh) on a head that still holds alpha merges at once, with no run of the queue's.
#
# The tests (merge-queue.test.mjs beside this file) source it with MERGE_QUEUE_SOURCED=1 and a stand-in gh and call
# entry_ci; MERGE_QUEUE_DIR points its files at a test folder.
set -u
repo=mygogocash/manut-ai
T="$HOME/.t3/worktrees/manut-ai"
lw="${LEAD_WORKTREE:-$T/lead}"   # the worktree it merges in, on alpha (the fork session used its own, fork-alpha)
scripts="$lw/.claude/skills/lead-merge/scripts"
qd=${MERGE_QUEUE_DIR:-/tmp/lead-cc}
q=$qd/merge-queue.txt; held=$qd/merge-held.txt; lock=$qd/merge-queue.lock
dispatched=$qd/merge-dispatched.txt; rerun=$qd/merge-rerun.txt
touch "$q" "$held" "$dispatched" "$rerun"
# Each entry's merge message lives here; a missing folder held #317 on 4 Dec 2026 instead of merging it.
mkdir -p -m 700 "$qd/merge-msgs"
export CI_WAIT_MINUTES=30   # finish-item is called only on a head whose run is already green
log() { echo "$(date -u +%H:%M:%S)Z $*"; }
locked() { local i; for i in $(seq 1 100); do mkdir "$lock" 2>/dev/null && { "$@"; local r=$?; rmdir "$lock"; return $r; }; sleep 0.2; done; log "queue lock stuck"; return 1; }
drop() { grep -vxF -- "$1" "$q" > "$q.tmp"; mv "$q.tmp" "$q"; }
hold() { locked drop "$1"; printf '%s\t%s\n' "$1" "$2" >> "$held"; log "HELD #$(cut -d: -f2 <<<"$1"): $2"; }

# The newest CI run (push or workflow_dispatch, as ci-wait.sh counts them) of <branch> at <sha>: "<state> <id> <attempt>",
# state one of green, red, cancelled, pending, none. A run is cancelled, not red, when it ended cancelled, or when every
# job that neither passed nor was skipped was cancelled: a run whose jobs were cancelled can end "failure" though no
# check failed (item 299b). When its jobs cannot be read it stays red, which re-runs once and then holds, as before.
ci_of() {
  local st id attempt
  read -r st id attempt <<<"$(gh run list --repo "$repo" --workflow ci.yml --branch "$1" --commit "$2" --limit 10 --json databaseId,attempt,event,status,conclusion \
    --jq '[.[] | select(.event == "push" or .event == "workflow_dispatch")][0] |
          if . == null then "none 0 0"
          elif .status != "completed" then "pending \(.databaseId) \(.attempt)"
          elif .conclusion == "success" then "green \(.databaseId) \(.attempt)"
          elif .conclusion == "cancelled" then "cancelled \(.databaseId) \(.attempt)"
          else "red \(.databaseId) \(.attempt)" end' 2>/dev/null || echo "none 0 0")"
  if [ "${st:-}" = red ]; then
    st=$(gh run view "$id" --repo "$repo" --json jobs \
      --jq '[.jobs[] | select(.conclusion != "success" and .conclusion != "skipped" and .conclusion != "neutral")] |
            if length > 0 and all(.conclusion == "cancelled") then "cancelled" else "red" end' 2>/dev/null) || st=red
    [ "$st" = cancelled ] || st=red
  fi
  echo "${st:-none} ${id:-0} ${attempt:-0}"
}

# Start a run of ci.yml on <branch> for entry #<pr> at <head>, once for <key> (merge-dispatched.txt), saying <why>. The
# entry is in flight either way: a run is being made, or one was asked for and GitHub does not list it yet.
dispatch_once() {
  local pr=$1 br=$2 head=$3 key=$4 why=$5
  inflight="#$pr"
  grep -qxF -- "$key" "$dispatched" && return 0
  if gh workflow run ci.yml --repo "$repo" --ref "$br" > /dev/null 2>&1; then
    echo "$key" >> "$dispatched"; log "#$pr: $why; started a run on ${head:0:8}"
  else
    log "#$pr: $why, and GitHub would not start a run; trying again next pass"
  fi
}

# What the queue does about the CI of entry <e> (pull request <pr>, branch <br>) at <head>, which holds the current alpha.
# <front> is 1 for the queue's front entry and 0 for one behind it. Sets ready to <e> when its run is green, or inflight
# when a run of it is going or was just started, and holds it when red after its one re-run.
entry_ci() {
  local e=$1 pr=$2 br=$3 head=$4 front=$5 st id attempt
  read -r st id attempt <<<"$(ci_of "$br" "$head")"
  case "$st" in
    green) ready="$e" ;;
    red)
      if [ "$attempt" -lt 2 ] && ! grep -qxF "$id" "$rerun"; then
        echo "$id" >> "$rerun"; gh run rerun "$id" --repo "$repo" --failed > /dev/null 2>&1 && log "#$pr: run $id red, re-running its failed jobs once"
        inflight="#$pr"
      else
        hold "$e" "CI red on ${head:0:8} (run $id, attempt $attempt): gh run view $id --repo $repo --log-failed"
      fi ;;
    # Behind the front nothing is started: by the time it is the front, alpha has moved and it takes alpha in again.
    cancelled) [ "$front" = 1 ] && dispatch_once "$pr" "$br" "$head" "$head after $id" "run $id was cancelled, not failed" ;;
    none) [ "$front" = 1 ] && dispatch_once "$pr" "$br" "$head" "$head" "no run on ${head:0:8}" ;;
    *) inflight="#$pr" ;;   # pending: a run on the current alpha is going
  esac
  return 0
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

# Bring alpha into the entry's worktree and push; 1 on a conflict (the merge is aborted). The push starts no run (item
# 299b): the next pass finds the entry, now on the current alpha, with none, and starts one.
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

if [ "${MERGE_QUEUE_SOURCED:-}" = 1 ]; then return 0; fi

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
  ready=""; front=""; front_d=""; front_br=""; front_pr=""; inflight=""; n=0
  while IFS= read -r e; do
    [ -n "$e" ] || continue
    IFS=: read -r wt pr item title <<<"$e"
    d="$T/$wt"; br=$(git -C "$d" branch --show-current 2>/dev/null)
    [ -n "$br" ] || { hold "$e" "no worktree or branch at $d"; continue; }
    sync_remote "$d" "$br" || { hold "$e" "the worktree and the branch on GitHub have diverged"; continue; }
    head=$(git -C "$d" rev-parse HEAD)
    # Its place among the entries still queued: 1 is the front, the only one the queue starts a run for.
    n=$((n+1))
    if ! git -C "$d" merge-base --is-ancestor "$alpha" "$head"; then
      if [ -z "$front" ]; then front="$e"; front_d="$d"; front_br="$br"; front_pr="$pr"
      else
        # behind the front and not on the current alpha: its runs will be made again when it reaches the front, so its CI
        # runs now only take runners from the one that counts (3 Dec 2026).
        for rid in $(gh run list --repo "$repo" --workflow ci.yml --branch "$br" --limit 10 --json databaseId,status \
                       --jq '.[] | select(.status == "queued" or .status == "in_progress" or .status == "waiting") | .databaseId' 2>/dev/null); do
          gh run cancel "$rid" --repo "$repo" > /dev/null 2>&1 && log "#$pr: cancelled stale run $rid (not on the current alpha, behind the front)"
        done
      fi
      continue
    fi
    entry_ci "$e" "$pr" "$br" "$head" "$([ "$n" -eq 1 ] && echo 1 || echo 0)"
    if [ -n "$ready" ]; then ready_d="$d"; ready_pr="$pr"; ready_item="$item"; ready_title="$title"; break; fi
  done < "$snap"
  rm -f "$snap"

  if [ -n "$ready" ]; then
    msg="$qd/merge-msgs/$ready_pr.txt"
    [ -s "$msg" ] || printf 'Merge #%s (item %s): %s\n\nMerged by the merge queue of the lead session for the owner: CI green on the merged head, the review findings\nanswered on the pull request.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' "$ready_pr" "$ready_item" "$ready_title" > "$msg"
    log "merging #$ready_pr ($ready_item): green on the current alpha"
    if ! (cd "$lw" && LEAD_WORKTREE="$lw" bash "$scripts/finish-item.sh" --ci "$ready_d" "$msg" > "$qd/finish-$ready_pr.log" 2>&1); then
      [ "$(git -C "$lw" rev-parse HEAD)" = "$(git -C "$lw" rev-parse origin/alpha)" ] || { log "the merge worktree moved off alpha after #$ready_pr was refused: stop"; exit 1; }
      hold "$ready" "not merged: $(tail -3 "$qd/finish-$ready_pr.log" | tr '\n' ' ')"; continue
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
