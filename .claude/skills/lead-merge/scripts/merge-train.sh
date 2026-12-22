#!/bin/bash
# A merge train for the merge queue (item mtrain, 7 Dec 2026). Usage: TRAIN=<n> merge-train.sh
#
# Why: the queue merges one pull request at a time, each after a fresh CI run on the newest alpha (about 12 minutes), so
# 30 queued pull requests took about 6 hours. A train tests the next TRAIN entries together on one run and merges them all
# on its green, each still through its own pull request with its own merge commit, as the owner asked on 2 Dec 2026 (one
# pull request per ticket). The trains of 29 Nov to 2 Dec put several items into one pull request; this one does not.
#
# One call is one train, at most. It:
#  1. takes, in queue order, up to TRAIN entries of merge-queue.txt that are open into alpha (a stacked entry waits and
#     takes no place, as in pipeline-q.sh), green on their own heads (unless opt-in TRAIN_SKIP_HEAD_CI=1 skips only the
#     per-head check so locally gated entries share the train's full GitHub CI run), reviewed clean by CodeRabbit (unless
#     CR_GATE=off), and that merge into alpha and into each other without a conflict. An entry that conflicts with the
#     ones before it is left for a later train. The front entry must qualify, or there is no train and the queue goes on
#     as before: its own path takes alpha in and holds on a conflict, as today;
#  2. makes, in the lead's repository but in no worktree (git merge-tree and git commit-tree), alpha plus one merge commit
#     per entry, in order, each exactly the commit finish-item.sh's `git merge --no-ff <head> -F <message>` makes (the
#     message cleaned as git merge cleans it, by git stripspace), and pushes the last as train/<alpha's first 8>-<n>;
#  3. starts CI on it (gh workflow run, as pipeline-q.sh's dispatch does) and waits as entry_ci does, force-cancelling a
#     run with a job queued over STUCK_MIN minutes (pipeline-q.sh's unstick) and starting it again;
#  4. on green, and only while alpha and every entry's branch are still where the train found them, marks a draft pull
#     request ready (as finish-item.sh does) and fast-forwards alpha to the train's commit: each entry's merge commit lands
#     as it would have alone, and GitHub marks each pull request merged once alpha holds its head. Alpha moving at any
#     point drops the train and builds it again, up to TRAIN_RESTARTS times;
#  5. on red, tries the first half (rounded up) of the same merge commits, and so on; a train is never re-run, and an
#     entry is never held for the red run of a train it was not alone in. Down to one, that entry is written to
#     merge-train-single.txt, which keeps it out of every train while it is queued, and the queue's own path takes it as
#     today (a run on its head with alpha, one re-run, then held).
# Each train branch is deleted once its run has answered. Exits 0 when it merged, 1 when it merged nothing (the queue's
# pass then goes on as before), and 2 when the queue must stop (alpha's state after a push is unknown, or TRAIN is wrong).
#
# Why the merge commits are made here rather than by finish-item.sh itself: finish-item.sh merges an item only when its
# head holds the lead's branch, so the second entry of a train would need the first merged into it and a run of its own,
# which is the wait a train exists to save. The train's run checks the very commit alpha moves to instead. The rest is
# finish-item.sh's: the same merge commit, the pull request's checks (open into alpha, its head the commit that merges),
# the draft marked ready only after every check, and the item's worktree removed afterwards as pipeline-q.sh's
# merge_disjoint removes it.
#
# The functions it reuses (log, ci_of, unstick, alpha_health, cr_clear, retarget_children, locked and drop) are
# pipeline-q.sh's, sourced as its tests source it, so the queue's files and its log's style are shared. Its tests are
# merge-train.test.mjs beside it.
#
# Not set -e: the sourced functions use status 1 to mean "no", as the queue does, so each status that matters is checked.
set -uo pipefail
TRAIN=${TRAIN:-3}
# The longest train: a longer one bisects through more runs when it is red, so past eight it costs more than it saves.
TRAIN_MAX=8
case "$TRAIN" in ''|*[!0-9]*|0) echo "TRAIN must be a whole number of at least 1"; exit 2 ;; esac
[ "$TRAIN" -le "$TRAIN_MAX" ] || { echo "TRAIN must be at most $TRAIN_MAX"; exit 2; }
# TRAIN=1 turns the train off: the queue merges one entry at a time, as before.
[ "$TRAIN" -gt 1 ] || exit 1

train_here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
export MERGE_QUEUE_SOURCED=1
# shellcheck source=pipeline-q.sh
. "$train_here/pipeline-q.sh"

# How many queue lines are looked at for a train's entries, so a long queue costs a bounded number of reads a pass.
scan=$((TRAIN * 3))
TRAIN_POLL=${TRAIN_POLL:-60}            # seconds between looks at the train's run
TRAIN_WAIT_MIN=${TRAIN_WAIT_MIN:-60}    # a full run takes about 12 minutes; past this the train is dropped
TRAIN_RESTARTS=${TRAIN_RESTARTS:-3}     # builds again after alpha moved, before the queue's own path goes on
TRAIN_REDISPATCH=2                      # fresh runs after cancelled ones, before the train is dropped
single=$qd/merge-train-single.txt
touch "$single"

# An entry that left the queue (merged or held) no longer needs its mark. Written beside the file, then moved in.
prune_single() {
  local p keep
  keep=$(mktemp "$qd/train-single.XXXXXX") || return 0
  while IFS= read -r p || [ -n "$p" ]; do
    [ -n "$p" ] || continue
    if grep -qxF -- "$p" <<<"$(cut -d: -f2 "$q")"; then printf '%s\n' "$p" >> "$keep"; fi
  done < "$single"
  mv "$keep" "$single"
}

# Adds entry <e> to the train (the c_* arrays) on top of $tip, and moves tip to its merge commit. Otherwise sets why and
# returns 1 (it does not qualify), 2 (stacked: it waits and takes no place) or 3 (it conflicts with the train so far but
# merges into alpha alone: a later train takes it).
eligible() {
  local e=$1 wt pr item title d br head info st base hb hs dr msg tree m clean head_ci_note
  IFS=: read -r wt pr item title <<<"$e"
  why=""
  info=$(gh api "repos/$repo/pulls/$pr" --jq '"\(.state) \(.base.ref) \(.head.ref) \(.head.sha) \(.draft)"' 2>/dev/null) || info=""
  read -r st base hb hs dr <<<"$info"
  [ "${st:-}" = open ] || { why="#$pr is not open on GitHub (${st:-not readable})"; return 1; }
  if [ "$base" != "$pr_base" ]; then
    pr_item_branch "$base" && { why=stacked; return 2; }
    why="#$pr goes into $base, not $pr_base"; return 1
  fi
  d="$T/$wt"
  # The branch's name is read from the item's worktree, and nothing in it is changed: the train is built in the lead's
  # repository from the branch on GitHub.
  br=$(git -C "$d" branch --show-current 2>/dev/null) || br=""
  { [ -n "$br" ] && pr_item_branch "$br" && pr_plain_branch "$br" && [ "$hb" = "$br" ]; } ||
    { why="#$pr's worktree $wt is not on its pull request's branch (${hb:-none})"; return 1; }
  git -C "$lw" fetch -q origin "+refs/heads/$br:refs/remotes/origin/$br" 2>/dev/null || { why="could not fetch $br"; return 1; }
  head=$(git -C "$lw" rev-parse -q --verify "refs/remotes/origin/$br") || { why="$br is not on GitHub"; return 1; }
  [ "$hs" = "$head" ] || { why="#$pr's head on GitHub is ${hs:0:8}, its branch ${head:0:8}"; return 1; }
  # With TRAIN_SKIP_HEAD_CI=1 (opt-in, default off), locally gated pull requests skip the individual-head CI check and
  # share the train's full GitHub CI run; the train still requires green CI on train/<sha>-<k> and bisects on red.
  if [ "${TRAIN_SKIP_HEAD_CI:-0}" != "1" ]; then
    [ "$(ci_of "$br" "$head" | cut -d' ' -f1)" = green ] || { why="#$pr is not green on its head ${head:0:8}"; return 1; }
  fi
  if git -C "$lw" merge-base --is-ancestor "$head" "$tip"; then why="#$pr's head is already in alpha"; return 1; fi
  # The message: the lead's, or the queue's own once written (pipeline-q.sh's msg_for), else one that names the train. A
  # train's own is not kept in merge-msgs/, since a later merge of the entry alone would then name a train it was not in.
  msg="$qd/merge-msgs/$pr.txt"
  if [ ! -s "$msg" ]; then
    msg="$work/$pr.txt"
    head_ci_note=""
    if [ "${TRAIN_SKIP_HEAD_CI:-0}" = "1" ]; then
      head_ci_note=" (individual head CI skipped via TRAIN_SKIP_HEAD_CI=1)"
    fi
    # review_words (pipeline-q.sh) says what was known of CodeRabbit's review, which CR_GATE=off does not wait for.
    printf 'Merge #%s (item %s): %s\n\nMerged by the merge queue of the lead session for the owner: CI green on a merge train from\nalpha %s that held this merge and those before it in the same push%s, %s.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' \
      "$pr" "$item" "$title" "${alpha:0:8}" "$head_ci_note" "$(review_words)" > "$msg" || { why="could not write #$pr's merge message"; return 1; }
  fi
  grep -q '^Co-Authored-By: ' "$msg" || { why="#$pr's merge message has no Co-Authored-By line"; return 1; }
  # merge-tree exits 1 on a conflict; with pipefail the assignment carries that status. A clean merge prints the tree alone.
  if { ! tree=$(git -C "$lw" merge-tree --write-tree "$tip" "$head" 2>/dev/null | head -1) || [ -z "$tree" ]; } &&
     ! tree=$(docs_tree "$tip" "$head"); then
    # A conflict with the train so far is left for a later train; one with alpha itself is the queue's own path's, which
    # holds the entry on it, as today.
    if [ "$tip" != "$alpha" ] && git -C "$lw" merge-tree --write-tree "$alpha" "$head" > /dev/null 2>&1; then
      why="#$pr conflicts with the train's entries before it: left for a later train"; return 3
    fi
    why="#$pr does not merge into alpha ${alpha:0:8} without a conflict"; return 1
  fi
  # CodeRabbit last, since cr_clear asks it for a review once a head and moves an entry with findings to cr-wait.txt.
  # cr_clear, from pipeline-q.sh sourced above, reads these three; ready_head pins the review to the head checked here.
  # shellcheck disable=SC2034
  ready=$e ready_pr=$pr ready_head=$head
  cr_clear || { why="#$pr is not clean with CodeRabbit"; return 1; }
  clean="$work/$pr.clean"
  git stripspace < "$msg" > "$clean" || { why="could not read #$pr's merge message"; return 1; }
  m=$(git -C "$lw" commit-tree "$tree" -p "$tip" -p "$head" -F "$clean") || { why="could not make #$pr's merge commit"; return 1; }
  c_e+=("$e"); c_pr+=("$pr"); c_br+=("$br"); c_head+=("$head"); c_d+=("$d"); c_draft+=("${dr:-false}"); c_merge+=("$m")
  tip=$m
  return 0
}

# The tree of <tip> with <head> merged in when the only conflicts are docs/plan.md and docs/backlog.md, which nearly every
# item edits (its own plan row, and the backlog written again from the plan): plan.md is settled row by row, three ways
# (plan-merge3.py; alpha's side is the one checked out here, so --swap), and backlog.md is written again from the result.
# Any other conflict fails, so the entry is left for a later train as before. Without this no train formed: two queued
# items always met in those two files. Done in a scratch worktree of the lead's repository, removed afterwards.
docs_tree() {
  local t out rc
  t=$(mktemp -d "${TMPDIR:-/tmp}/train-docs.XXXXXX") || return 1
  git -C "$lw" worktree add -q --detach "$t/w" "$1" > /dev/null 2>&1 || { rm -rf "$t"; return 1; }
  out=$(cd "$t/w" || exit 1
    git merge -q --no-ff --no-commit "$2" > /dev/null 2>&1
    files=$(git diff --name-only --diff-filter=U)
    [ -n "$files" ] || exit 1
    if printf '%s\n' "$files" | grep -qvxE 'docs/plan\.md|docs/backlog\.md'; then exit 1; fi
    if printf '%s\n' "$files" | grep -qx docs/plan.md; then python3 "$train_here/plan-merge3.py" --swap > /dev/null || exit 1; fi
    if [ -f .claude/skills/lead-merge/scripts/backlog.py ]; then
      git checkout -q --ours docs/backlog.md 2> /dev/null
      python3 .claude/skills/lead-merge/scripts/backlog.py > /dev/null || exit 1
    elif printf '%s\n' "$files" | grep -qx docs/backlog.md; then exit 1
    fi
    if grep -qE '^(<<<<<<<|>>>>>>>)' docs/plan.md 2> /dev/null; then exit 1; fi
    git add -A docs > /dev/null && git write-tree); rc=$?
  git -C "$lw" worktree remove --force "$t/w" > /dev/null 2>&1; rm -rf "$t"
  [ "$rc" = 0 ] && [ -n "$out" ] && printf '%s\n' "$out"
}

# Fills c_* with this train's entries on the current alpha, and left with the notes on entries left for a later train.
# 1 when there is no train: the front does not qualify, or fewer than two entries do.
collect() {
  local snap e pr n=0 front=1 r
  c_e=(); c_pr=(); c_br=(); c_head=(); c_d=(); c_draft=(); c_merge=(); left=()
  tip=$alpha
  snap="$work/snap"
  cp "$q" "$snap" || return 1
  while IFS= read -r e || [ -n "$e" ]; do
    [ -n "$e" ] || continue
    [ "${#c_e[@]}" -lt "$TRAIN" ] || break
    n=$((n + 1)); [ "$n" -le "$scan" ] || break
    pr=$(cut -d: -f2 <<<"$e")
    if grep -qxF -- "$pr" "$single"; then
      [ "$front" = 1 ] && return 1
      continue
    fi
    eligible "$e"; r=$?
    case "$r" in
      0) front=0 ;;
      2) ;;
      3) left+=("$why") ;;
      *) [ "$front" = 1 ] && return 1 ;;
    esac
  done < "$snap"
  [ "${#c_e[@]}" -ge 2 ]
}

# Starts CI on train branch <tb> at <tip> and waits for it. Sets train_res to green, red, moved (alpha moved meanwhile),
# timeout or unstarted, and train_run to the run's id.
train_wait() {
  local tb=$1 tip=$2 st id attempt start now a again=0 last_cancelled=""
  train_res=""; train_run=""
  # GitHub answers a dispatch on a branch pushed a moment before with 422 "No ref found" until it has seen the push (the
  # first train, 7 Dec 2026, was dropped that way), so a refused dispatch is tried again a few times before giving up.
  local tries=0
  until gh workflow run ci.yml --repo "$repo" --ref "$tb" > /dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -ge "${TRAIN_DISPATCH_TRIES:-6}" ]; then log "$tb: GitHub would not start a run"; train_res=unstarted; return 0; fi
    sleep "${TRAIN_DISPATCH_WAIT:-5}"
  done
  log "$tb: started a run on ${tip:0:8}"
  start=$(date +%s)
  while :; do
    read -r st id attempt <<<"$(ci_of "$tb" "$tip")"
    train_run=$id
    case "$st" in
      green|red) train_res=$st; return 0 ;;
      cancelled)
        if [ "$id" != "$last_cancelled" ]; then
          again=$((again + 1)); last_cancelled=$id
          if [ "$again" -gt "$TRAIN_REDISPATCH" ]; then
            log "$tb: run $id was cancelled, after $TRAIN_REDISPATCH fresh runs"; train_res=unstarted; return 0
          fi
          gh workflow run ci.yml --repo "$repo" --ref "$tb" > /dev/null 2>&1 && log "$tb: run $id was cancelled, not failed; started another"
        fi ;;
      pending) unstick "$tb" "$id" ;;
    esac
    a=$(pr_remote_head "$lw" origin "$pr_base") || a=""
    if [ -n "$a" ] && [ "$a" != "$alpha" ]; then
      [ "$st" = pending ] && gh run cancel "$id" --repo "$repo" > /dev/null 2>&1
      train_res=moved; return 0
    fi
    now=$(date +%s)
    if [ $((now - start)) -ge $((TRAIN_WAIT_MIN * 60)) ]; then
      [ "$st" = pending ] && gh run cancel "$id" --repo "$repo" > /dev/null 2>&1
      log "$tb: no answer in $TRAIN_WAIT_MIN minutes"; train_res="timeout"; return 0
    fi
    sleep "$TRAIN_POLL"
  done
}

# Deletes train branch <tb>, with <tip> as its lease, so a branch that moved since is kept.
train_delete() {
  git -C "$lw" push -q --force-with-lease="refs/heads/$1:$2" origin ":refs/heads/$1" 2>/dev/null ||
    log "could not delete $1 on GitHub: delete it by hand (git push origin :refs/heads/$1)"
}

# 0 when alpha and the first <k> entries' branches on GitHub are where the train found them; says what moved otherwise.
still() {
  local k=$1 i h
  h=$(pr_remote_head "$lw" origin "$pr_base") || h=""
  [ "$h" = "$alpha" ] || { log "alpha moved from ${alpha:0:8} during the train: building it again"; return 1; }
  for ((i = 0; i < k; i++)); do
    h=$(pr_remote_head "$lw" origin "${c_br[$i]}") || h=""
    [ "$h" = "${c_head[$i]}" ] || { log "#${c_pr[$i]} moved to ${h:0:8} during the train: building it again"; return 1; }
  done
}

# The item's worktree and local branch go, as finish-item.sh removes them: only a helper's (cc-item...), and only when it
# holds nothing the merge does not. Its branch on GitHub stays until delete-merged.sh sees the pull request merged.
remove_worktree() {
  local d=$1 br=$2 head=$3 pr=$4
  case "$(cd "$d" 2>/dev/null && pwd -P)" in
    "$(cd "$T" && pwd -P)"/cc-item*) ;;
    *) return 0 ;;
  esac
  { [ -z "$(git -C "$d" status --porcelain)" ] && [ "$(git -C "$d" rev-parse HEAD)" = "$head" ]; } || return 0
  if [ -x "$d/.paradev/ports.sh" ]; then "$d/.paradev/ports.sh" release > /dev/null 2>&1 || true; fi
  if git -C "$main_clone" worktree remove "$d" 2>/dev/null && git -C "$main_clone" branch -q -D "$br" 2>/dev/null; then
    log "removed $(basename "$d") and its local branch; delete $br on GitHub with delete-merged.sh $pr"
  else
    log "could not remove $(basename "$d"); its commits are merged, so remove it by hand"
  fi
}

# Fast-forwards alpha to the merge commit of the first <k> entries, whose run was green. Sets land_res to merged, moved
# (build again), refused (nothing merged; the queue goes on) or unknown (stop).
land() {
  local k=$1 tip=${c_merge[$(($1 - 1))]} i a
  land_res=refused
  still "$k" || { land_res=moved; return 0; }
  # A draft is marked ready only now, after every check, as finish-item.sh does; then the checks again, since GitHub can
  # take a while to answer.
  for ((i = 0; i < k; i++)); do
    [ "${c_draft[$i]}" = true ] || continue
    gh pr ready "${c_pr[$i]}" --repo "$repo" > /dev/null 2>&1 ||
      { log "could not mark #${c_pr[$i]} ready for review: nothing merged; the queue goes on"; return 0; }
  done
  still "$k" || { land_res=moved; return 0; }
  # Never forced: a push that is not a fast-forward is refused, so alpha is then where it was, moved by someone else, or
  # (when only the answer was lost) the train's commit. Which one is read back, never guessed.
  if ! git -C "$lw" push -q origin "$tip:refs/heads/$pr_base" 2>/dev/null; then
    a=$(pr_remote_head "$lw" origin "$pr_base") || a=""
    if [ "$a" = "$alpha" ]; then log "the push of alpha was refused: nothing merged; the queue goes on"; return 0; fi
    if [ "$a" != "$tip" ]; then
      if [ -n "$a" ]; then log "alpha moved to ${a:0:8} as the train pushed: building it again"; land_res=moved; return 0; fi
      log "the push of alpha failed and GitHub cannot say where alpha is: stop"; land_res=unknown; return 0
    fi
  fi
  land_res=merged
  for ((i = 0; i < k; i++)); do
    echo "${c_merge[$i]} ${c_pr[$i]} train" >> "$merged_log"
    locked drop "${c_e[$i]}"
    log "#${c_pr[$i]} merged by the train as ${c_merge[$i]:0:8}"
    retarget_children "${c_br[$i]}"
    remove_worktree "${c_d[$i]}" "${c_br[$i]}" "${c_head[$i]}" "${c_pr[$i]}"
  done
  merged=$((merged + k))
  log "alpha now ${tip:0:8}: $k merged on one run"
}

work=$(mktemp -d "${TMPDIR:-/tmp}/merge-train.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
prune_single
builds=0
while :; do
  builds=$((builds + 1))
  [ "$builds" -le $((TRAIN_RESTARTS + 1)) ] || { log "alpha kept moving: no train after $builds builds; the queue goes on"; exit 1; }
  git -C "$lw" fetch -q origin "+refs/heads/$pr_base:refs/remotes/origin/$pr_base" || exit 1
  alpha=$(git -C "$lw" rev-parse "refs/remotes/origin/$pr_base") || exit 1
  alpha_health
  [ -z "$alpha_red" ] || exit 1
  collect || exit 1
  for w in ${left[@]+"${left[@]}"}; do log "$w"; done
  k=${#c_e[@]}
  while :; do
    tb="train/${alpha:0:8}-$k"
    names=$(printf '#%s ' "${c_pr[@]:0:$k}")
    tip=${c_merge[$((k - 1))]}
    if ! git -C "$lw" push -q origin "$tip:refs/heads/$tb" 2>/dev/null; then
      log "could not push $tb (left from an earlier train? delete it by hand): no train; the queue goes on"; exit 1
    fi
    log "train $tb: ${names% } on alpha ${alpha:0:8}"
    train_wait "$tb" "$tip"
    train_delete "$tb" "$tip"
    case "$train_res" in
      green)
        log "$tb: green (run $train_run)"
        land "$k"
        case "$land_res" in
          merged) exit 0 ;;
          moved) continue 2 ;;
          unknown) exit 2 ;;
          *) exit 1 ;;
        esac ;;
      red)
        if [ "$k" -le 2 ]; then
          # Down to one: it goes alone, by the queue's own path, and no train takes it again while it is queued.
          printf '%s\n' "${c_pr[0]}" >> "$single"
          log "$tb: red (run $train_run); #${c_pr[0]} goes alone, by the queue's own path"
          exit 1
        fi
        log "$tb: red (run $train_run); trying the first $((k - k / 2))"
        k=$((k - k / 2)) ;;
      moved) log "$tb: alpha moved during its run: building it again"; continue 2 ;;
      *) exit 1 ;;
    esac
  done
done
