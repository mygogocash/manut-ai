#!/bin/bash
# The merge queue, version 3 (item 299c, 5 Dec 2026; version 2 was the fork session's of 3 Dec). Entries are lines of
# /tmp/lead-cc/merge-queue.txt, <worktree>:<pr>:<item>:<title>, added with q-add.sh while it runs.
#
# CI now runs on Depot (#491, about 7 minutes a run, already paid for), so a run is no longer the scarce thing: the wait
# is. Version 2 took one entry at a time, about 45 entries at 20 to 30 minutes each. Each pass now:
#  1. fast-forwards every entry's worktree to its branch on GitHub (CodeRabbit's "fix comments" commits land there), and
#     cancels a run of an entry only when the entry has a newer head than the run's;
#  2. stops merging while alpha's own CI is red, saying "alpha red after #<pr>", until a run of alpha is green again;
#  3. merges the first entry that holds the current alpha and has a green run on its exact head, with the lead's
#     finish-item.sh --ci (whose own wait then returns at once), and pushes alpha;
#  4. or, when the front entry is green on a head that does not hold the current alpha, merges it with no new run if
#     merge-disjoint.sh agrees (alpha's changes since the head's merge-base do not meet the entry's files, the merge is
#     clean, and the merged tree passes the type check, with cargo check when either side touched Rust), and otherwise
#     takes alpha into it and runs CI as before;
#  5. keeps the first LOOKAHEAD entries (3 by default: the front and the next two) merged with alpha and their CI
#     started, so their runs go on while the front merges. An entry whose run is going, or green, on an older alpha is
#     left alone: when it reaches the front it may merge with no new run, and alpha moving does not cancel its run.
# A red run is re-run once (most reds have been runner or install flakes); red again, or a conflict, holds the entry in
# merge-held.txt with the reason and the queue goes on. A conflict in docs/backlog.md alone is settled by writing it again
# (item 299d), and one in docs/plan.md (with or without the backlog) by plan rows (item 299e). An entry GitHub shows merged
# or closed is dropped when it comes within the lookahead (item 299e). A cancelled run is not a red one (item 299b: run
# 47293651935 spent the re-run on jobs that had been cancelled): the entry gets a fresh run instead, and keeps its re-run.
# Exits after IDLE_MIN minutes (default 180) with nothing queued.
#
# Stacked pull requests (item 299f, 6 Dec 2026): an entry whose pull request is based on another item's branch, not alpha,
# waits in the queue (not held; the entries behind it go first) until that base's pull request has merged and its own base
# is alpha. Right after each merge it pushes, the queue changes the base of every open pull request stacked on the merged
# branch to alpha, before anything deletes that branch, so the child then goes through CI on alpha as any entry does.
#
# Since item 299b (4 Dec 2026) a push of a helper's branch starts no CI run (ci.yml runs on pushes of main and alpha
# alone), so the queue starts the runs it merges on by `gh workflow run`, once per head (merge-dispatched.txt), and once
# more for each run of it that was cancelled. Only an entry within the lookahead gets one. A green run the helper
# started itself (open-pr.sh) merges with no run of the queue's, at once when its head holds alpha, and through the
# disjoint rule when it does not.
#
# A merge with no run of its own leaves the combination to alpha's push run. So a second one waits until that run is
# green (merge-merged.txt records how each alpha head was made), and a red one stops every merge: at most one combination
# is ever unchecked, and a bad one cannot pile up.
#
# The tests (merge-queue.test.mjs beside this file) source it with MERGE_QUEUE_SOURCED=1 and a stand-in gh and call
# entry_ci and pass; MERGE_QUEUE_DIR points its files at a test folder.
set -u
repo=mygogocash/manut-ai
T="$HOME/.t3/worktrees/manut-ai"
lw="${LEAD_WORKTREE:-$T/lead}"   # the worktree it merges in, on alpha (the fork session used its own, fork-alpha)
scripts="$lw/.claude/skills/lead-merge/scripts"
# The scripts beside this one, for merge-disjoint.sh: the lead's copy when it has one, as finish-item.sh is taken.
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# pr_based_on and pr_retarget, for the pull requests stacked on a branch the queue merged (item 299f).
# shellcheck source=item-pr.sh
. "$here/item-pr.sh"
[ -x "$scripts/merge-disjoint.sh" ] || scripts=$here
qd=${MERGE_QUEUE_DIR:-/tmp/lead-cc}
q=$qd/merge-queue.txt; held=$qd/merge-held.txt; lock=$qd/merge-queue.lock
dispatched=$qd/merge-dispatched.txt; rerun=$qd/merge-rerun.txt
# Entries waiting on CodeRabbit, in the queue's own form; cr-sweep.sh queues them again once their review is clean.
cr_wait=$qd/cr-wait.txt
# <alpha sha> <pr> <checked|disjoint> for each merge the queue pushed, so a red alpha names its pull request and a
# second merge with no run of its own waits for the first one's check.
merged_log=$qd/merge-merged.txt
# <branch> <head> for each head the queue has seen, so it lists a branch's runs to cancel only when its head moved.
seen=$qd/merge-seen-heads.txt
alpha_note=$qd/merge-alpha-red.txt
LOOKAHEAD=${LOOKAHEAD:-3}
case "$LOOKAHEAD" in ''|*[!0-9]*|0) echo "LOOKAHEAD must be a whole number of at least 1"; exit 1 ;; esac
# The clone whose worktrees the items are, as finish-item.sh names it, for removing an item's worktree after it merges.
main_clone=${MERGE_MAIN_CLONE:-$HOME/Developer/manut-ai}
touch "$q" "$held" "$dispatched" "$rerun" "$merged_log" "$seen" "$cr_wait"
# Each entry's merge message lives here; a missing folder held #317 on 4 Dec 2026 instead of merging it.
mkdir -p -m 700 "$qd/merge-msgs"
export CI_WAIT_MINUTES=30   # finish-item and merge-disjoint are called only on a head whose run is already green
log() { echo "$(date -u +%H:%M:%S)Z $*"; }
# Says a line once while alpha stays where it is, for the states a pass finds again each minute (waiting, holding).
said=""; said_alpha=""
note() { case "$said" in *"|$1|"*) return 0 ;; esac; said="$said|$1|"; log "$1"; }
locked() { local i; for i in $(seq 1 100); do mkdir "$lock" 2>/dev/null && { "$@"; local r=$?; rmdir "$lock"; return $r; }; sleep 0.2; done; log "queue lock stuck"; return 1; }
drop() { grep -vxF -- "$1" "$q" > "$q.tmp"; mv "$q.tmp" "$q"; }
# gh 2.106 (25 Nov 2026) writes a "hint: ... gh event listen" block to stderr after every read of a pull request: a
# "hint:" line and the indented lines under it. A script's output read into a log line or a hold's reason would show
# only that block, as the queue's log did on 6 Dec ("not merged without a run (hint: if you need to wait ..."), so the
# block is dropped there. Any other line is kept.
unhinted() { awk '/^hint: /{skip=1; next} skip && /^[[:space:]]/{next} {skip=0; print}'; }
# Every gh call the queue and the train make is a read or a short write, and none waits on purpose. On 9 Dec 2026 one
# `gh api` read of a pull request hung for 17 minutes on a stalled connection, and the queue stood still with it. Each
# call now ends after GH_CALL_SECONDS with timeout's status 124, which the callers already take as a failed call: a read
# that fails is "no answer" (a held or skipped entry, tried again next pass), never "nothing there".
GH_CALL_SECONDS=${GH_CALL_SECONDS:-120}
case "$GH_CALL_SECONDS" in ''|*[!0-9]*) echo "GH_CALL_SECONDS must be a whole number of seconds, at least 1"; exit 1 ;; esac
# 00 is zero too, and `timeout 0` means no limit: the value is read as a decimal number, so every spelling of zero is refused.
[ "$((10#$GH_CALL_SECONDS))" -ge 1 ] || { echo "GH_CALL_SECONDS must be a whole number of seconds, at least 1"; exit 1; }
GH_CALL_SECONDS=$((10#$GH_CALL_SECONDS))
export GH_CALL_SECONDS
# `timeout` runs the gh first on PATH, never this function, so the tests' stand-in gh is the one timed. The function is
# exported, so the bash processes the queue starts (cr-state.sh through cr_clear, finish-item.sh) run their gh calls
# under the same limit and a stall in one of them cannot stop the queue.
gh() { timeout "$GH_CALL_SECONDS" gh "$@"; }
export -f gh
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
    st=$(only_cancelled "$id")
  fi
  echo "${st:-none} ${id:-0} ${attempt:-0}"
}

# "cancelled" when every job of run <id> that neither passed nor was skipped was cancelled, else "red" (also when its jobs
# cannot be read).
only_cancelled() {
  local st
  st=$(gh run view "$1" --repo "$repo" --json jobs \
    --jq '[.jobs[] | select(.conclusion != "success" and .conclusion != "skipped" and .conclusion != "neutral")] |
          if length > 0 and all(.conclusion == "cancelled") then "cancelled" else "red" end' 2>/dev/null) || st=red
  [ "$st" = cancelled ] || st=red
  echo "$st"
}

# Sets alpha_red to why nothing may merge now, or to "" (item 299c). It reads alpha's runs (push, or started by hand) that
# finished and were not cancelled: red there means the last merges made a bad combination, and merging more on top would
# only bury it, so the queue waits until a newer run of alpha is green. A run that failed only through cancelled jobs is
# not red. When GitHub cannot be read, nothing else in the pass can be either, so it does not stop the queue on its own.
#
# Alpha can have two finished runs on one head, a push and a re-run or a dispatch, and the newest of them need not be the
# green one: on 5 Dec the queue held on a red run of 5cea5ab7 while another run of that same head was green. So it takes
# the newest finished run's head, and alpha is green when any finished run on that head succeeded (item 299e).
alpha_health() {
  local id sha st pr
  alpha_red=""
  read -r id sha st <<<"$(gh run list --repo "$repo" --workflow ci.yml --branch alpha --limit 20 --json databaseId,event,headSha,status,conclusion \
    --jq '[.[] | select((.event == "push" or .event == "workflow_dispatch") and .status == "completed"
                        and .conclusion != "cancelled" and .conclusion != "skipped")] as $r |
          if ($r | length) == 0 then "0 none none"
          else $r[0].headSha as $s |
            if any($r[] | select(.headSha == $s); .conclusion == "success") then "\($r[0].databaseId) \($s) success"
            else "\($r[0].databaseId) \($s) \($r[0].conclusion)" end
          end' 2>/dev/null || echo "0 none none")"
  case "${st:-none}" in success|none) return 0 ;; esac
  [ "$(only_cancelled "$id")" = cancelled ] && return 0
  pr=$(awk -v s="$sha" '$1 == s { p = $2 } END { print p }' "$merged_log")
  # The pull request whose merge made that commit, or the commit itself when the queue did not make it.
  if [ -n "$pr" ]; then pr="#$pr"; else pr=${sha:0:8}; fi
  alpha_red="alpha red after $pr (run $id): gh run view $id --repo $repo --log-failed"
}

# "<state> <base>" of pull request <pr>: state "merged" or "closed" when GitHub shows it so, "open" when it does, and
# "unknown" (base "-") when GitHub could not be read. The lead sometimes merges an entry by hand, or one is contained in
# another and closed, while it is still queued; the queue then took alpha into a branch that was already done with, or
# held it on a conflict (item 299e). The base is read in the same call, so a stacked entry costs no more reads (item
# 299f). An unread entry is left queued and looked at again next pass: guessed "open" with no base, a stacked child would
# be taken for an ordinary entry, refused by finish-item.sh and moved to merge-held.txt (CodeRabbit on #606).
pr_state() {
  local st base
  read -r st base <<<"$(gh pr view "$1" --repo "$repo" --json state,baseRefName --jq '"\(.state) \(.baseRefName)"' 2>/dev/null)"
  case "${st:-}" in
    MERGED) st=merged ;;
    CLOSED) st=closed ;;
    OPEN) st=open ;;
    *) st=unknown; base=- ;;
  esac
  echo "$st ${base:--}"
}

# 0 when entry <e>, pull request <pr>, is not to be worked on this pass: it is merged or closed on GitHub (dropped from
# the queue), its state could not be read (left queued), or it is stacked on another item's branch (it waits, saying so
# once). 1 when it is an ordinary open entry. Called before anything that can hold an entry, CI handling included, so a
# stacked child is never held for a red run on a base that is about to change (CodeRabbit on #606).
entry_skipped() {
  local e=$1 pr=$2 st base_of
  read -r st base_of <<<"$(pr_state "$pr")"
  case "$st" in
    merged|closed) locked drop "$e"; log "#$pr is already $st on GitHub: dropped"; return 0 ;;
    unknown) note "#$pr waits: GitHub cannot say what state it is in or what it is based on"; return 0 ;;
  esac
  stacked_wait "$pr" "$base_of"
}

# 0 when <base>, the branch entry #<pr> is based on, is another item's (a stacked pull request, item 299f): the entry waits
# for its parent to merge and for its own base to become alpha, saying so once while alpha stays where it is. Merged
# before, it would carry the parent's unmerged commits into alpha, and finish-item.sh would refuse it anyway.
stacked_wait() {
  local pr=$1 base=$2
  # Only another item's branch: alpha is no stack, and a pull request into main or a pilot/ branch goes on to finish-item.sh,
  # which holds it with the reason.
  { [ "$base" != - ] && pr_item_branch "$base"; } || return 1
  note "#$pr waits: stacked on $base, it merges once that branch's pull request has merged and its base is alpha"
  return 0
}

# Right after the queue pushed a merge of <branch>: every open pull request stacked on it is based on alpha from now on,
# before GitHub or delete-merged.sh deletes the branch, which would close them unmerged. GitHub also does this itself
# when it deletes a merged branch; doing it here covers a branch it keeps, and says so in the log. A child then takes
# alpha in and gets its CI run as any entry does. A failure is logged and changes nothing else: the child waits on.
retarget_children() {
  local br=$1 kids c
  kids=$(pr_based_on "$br" 2>/dev/null) || { log "could not read which pull requests are stacked on $br: change their base to alpha by hand"; return 0; }
  for c in $kids; do
    if pr_retarget "$c" 2>/dev/null; then
      log "#$c was stacked on $br: its base is now alpha; it takes alpha in and runs CI as any entry"
    else
      log "#$c is stacked on $br, and GitHub would not change its base to alpha: change it by hand (gh api -X PATCH repos/$repo/pulls/$c -f base=alpha)"
    fi
  done
  return 0
}

# 0 when the current alpha may take a merge that has no CI run of its own: its head was not itself such a merge, or that
# merge's push run is now green.
alpha_checked() {
  local how
  how=$(awk -v s="$alpha" '$1 == s { h = $3 } END { print h }' "$merged_log")
  [ "$how" = disjoint ] || return 0
  [ "$(ci_of alpha "$alpha" | cut -d' ' -f1)" = green ]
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

# Cancels the runs of <branch> still going on a commit other than <head>, entry #<pr>'s head now: that entry has moved
# on, so the run can no longer merge it. A run on its current head is never cancelled, whatever alpha has done since
# (item 299c). GitHub is asked only when the head is one this queue has not seen, so a pass does not list every entry's
# runs every minute.
cancel_older() {
  local pr=$1 br=$2 head=$3 rid sha
  grep -qxF -- "$br $head" "$seen" && return 0
  while read -r rid sha; do
    [ -n "$rid" ] || continue
    gh run cancel "$rid" --repo "$repo" > /dev/null 2>&1 && log "#$pr: cancelled run $rid on ${sha:0:8}, an older head than its ${head:0:8}"
  done <<<"$(MQ_HEAD="$head" gh run list --repo "$repo" --workflow ci.yml --branch "$br" --limit 10 --json databaseId,headSha,status \
    --jq '.[] | select((.status == "queued" or .status == "in_progress" or .status == "waiting" or .status == "pending" or .status == "requested") and .headSha != env.MQ_HEAD) | "\(.databaseId) \(.headSha)"' 2>/dev/null)"
  echo "$br $head" >> "$seen"
}

# What the queue does about the CI of entry <e> (pull request <pr>, branch <br>) at <head>. <window> is 1 for an entry
# within the lookahead and 0 for one behind it; <onalpha> (1 by default) whether <head> holds the current alpha; <front>
# (as <window> by default) whether it is the queue's front entry. Sets ready to <e> and ready_how to checked when its
# run is green on the current alpha, or to disjoint when the front is green on an older one; inflight when a run of it
# is going or was just started; want_refresh when it should take alpha in. Holds it when red after its one re-run.
entry_ci() {
  local e=$1 pr=$2 br=$3 head=$4 window=$5 onalpha=${6:-1} front=${7:-$5} st id attempt
  read -r st id attempt <<<"$(ci_of "$br" "$head")"
  if [ "$onalpha" != 1 ]; then
    case "$st" in
      # Green on an older alpha: the front may merge with no new run (merge-disjoint.sh decides); one behind it waits
      # for its turn rather than spend a run that may not be needed.
      green) if [ "$front" = 1 ]; then ready="$e"; ready_how=disjoint; else inflight="#$pr"; fi ;;
      pending) inflight="#$pr"; unstick "$pr" "$id" ;;
      # No run, a cancelled one, or a red one on an older alpha: take alpha in and run it there, where a red counts.
      *) [ "$window" = 1 ] && want_refresh=1 ;;
    esac
    return 0
  fi
  case "$st" in
    green) ready="$e"; ready_how=checked ;;
    red)
      if [ "$attempt" -lt 2 ] && ! grep -qxF "$id" "$rerun"; then
        echo "$id" >> "$rerun"; gh run rerun "$id" --repo "$repo" --failed > /dev/null 2>&1 && log "#$pr: run $id red, re-running its failed jobs once"
        inflight="#$pr"
      else
        hold "$e" "CI red on ${head:0:8} (run $id, attempt $attempt): gh run view $id --repo $repo --log-failed"
      fi ;;
    # Behind the lookahead nothing is started: by the time it is near the front, alpha has moved.
    cancelled) [ "$window" = 1 ] && dispatch_once "$pr" "$br" "$head" "$head after $id" "run $id was cancelled, not failed" ;;
    none) [ "$window" = 1 ] && dispatch_once "$pr" "$br" "$head" "$head" "no run on ${head:0:8}" ;;
    *) inflight="#$pr"; unstick "$pr" "$id" ;;   # pending: a run on the current alpha is going
  esac
  return 0
}

# Force-cancels run <id> when one of its jobs has waited for a runner longer than STUCK_MIN minutes (default 30), and
# says so; the next pass then sees a cancelled run and starts a fresh one. On 6 Dec a run's last job sat queued on a
# Depot runner for seven and a half hours with every other job done, and the queue waited on it all night; a plain
# `gh run cancel` did not land on a job no runner had taken, so this uses force-cancel.
unstick() {
  local pr=$1 id=$2 n
  n=$(gh run view "$id" --repo "$repo" --json jobs \
    --jq "[.jobs[] | select(.status == \"queued\" and .startedAt != null and (now - (.startedAt | fromdateiso8601)) > ${STUCK_MIN:-30} * 60)] | length" 2>/dev/null) || return 0
  [ "${n:-0}" -gt 0 ] 2>/dev/null || return 0
  gh api -X POST "repos/$repo/actions/runs/$id/force-cancel" > /dev/null 2>&1 &&
    log "#$pr: run $id had a job waiting for a runner over ${STUCK_MIN:-30} minutes; force-cancelled it, a fresh run follows"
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

# Finishes a merge stopped on docs/backlog.md alone: alpha's copy, written again by the entry's own backlog.py from the
# merged plan, then the merge commit. 1, with the merge left for refresh() to abort, when any step fails.
backlog_rebuilt() {
  local d=$1
  git -C "$d" checkout -q "$alpha" -- docs/backlog.md 2>/dev/null &&
    (cd "$d" && python3 .claude/skills/lead-merge/scripts/backlog.py > /dev/null 2>&1) &&
    git -C "$d" add docs/backlog.md && git -C "$d" commit -q --no-edit > /dev/null 2>&1
}

# Finishes a merge stopped on docs/plan.md (and perhaps docs/backlog.md): plan-merge.py settles the plan by rows for item
# <item>, then the backlog is written again from it and the merge committed, as backlog_rebuilt does. The conflict is
# written again in the plain style first, whatever merge.conflictStyle says, because plan-merge.py reads that one alone.
# plan-merge.py is the queue's own copy, beside this script, so an entry branched before item 299e is settled too. 1, with
# the merge left for refresh() to abort, when any step fails; plan-merge.py writes nothing when it fails.
plan_merged() {
  local d=$1 item=$2
  git -C "$d" checkout -q --conflict=merge -- docs/plan.md 2>/dev/null &&
    (cd "$d" && python3 "$here/plan-merge.py" "$item" docs/plan.md > /dev/null 2>&1) &&
    git -C "$d" add docs/plan.md && backlog_rebuilt "$d"
}

# Bring alpha into the entry's worktree and push; 1 on a conflict (the merge is aborted). The push starts no run (item
# 299b): the next pass finds the entry, now on the current alpha, with none, and starts one. <item> is the entry's item id,
# whose own plan row the branch's version wins.
refresh() {
  local d=$1 br=$2 pr=$3 item=${4:-} files
  git -C "$d" merge-base --is-ancestor "$alpha" HEAD && return 0
  if git -C "$d" merge --no-edit -q "$alpha" > /dev/null 2>&1; then
    git -C "$d" push -q origin "HEAD:$br" 2>/dev/null && log "#$pr took alpha ${alpha:0:8} ($(git -C "$d" rev-parse --short HEAD)); CI again"
    return 0
  fi
  files=$(git -C "$d" diff --name-only --diff-filter=U | tr '\n' ' ')
  # docs/backlog.md is written from docs/plan.md by backlog.py, so almost every merge into alpha changes it, and a conflict
  # in it alone is settled by writing it again from the merged plan (item 299d).
  if [ "$files" = "docs/backlog.md " ] && backlog_rebuilt "$d"; then
    git -C "$d" push -q origin "HEAD:$br" 2>/dev/null &&
      log "#$pr took alpha ${alpha:0:8} ($(git -C "$d" rev-parse --short HEAD)); docs/backlog.md rebuilt; CI again"
    return 0
  fi
  # A conflict in docs/plan.md comes from rows whose status changed on both sides, and the lead settled every one by hand
  # with plan-merge.py's rule (alpha's rows, the item's own row as the branch has it, the branch's new rows kept), so the
  # queue runs it (item 299e). A conflict in any other file still holds: that needs a person's judgement.
  # An unstaged edit to docs/backlog.md that the merge did not touch would be overwritten by the rebuild, and by the restore
  # below, so the entry is held with the edit left in place (CodeRabbit on #595).
  local edited=
  case "$files" in *docs/backlog.md*) ;; *) git -C "$d" diff --quiet -- docs/backlog.md 2>/dev/null || edited=1 ;; esac
  case "$files" in
    "docs/plan.md "|"docs/backlog.md docs/plan.md ")
      if [ -z "$edited" ] && [ -n "$item" ] && plan_merged "$d" "$item"; then
        git -C "$d" push -q origin "HEAD:$br" 2>/dev/null &&
          log "#$pr took alpha ${alpha:0:8} ($(git -C "$d" rev-parse --short HEAD)); docs/plan.md merged by rows; CI again"
        return 0
      fi ;;
  esac
  # A step that failed after writing a file leaves it unlike the index, and the abort would then refuse: put the index's
  # copy back first (a no-op when nothing was written, and refused harmlessly for a path still unmerged), and say so if the
  # merge is still going (CodeRabbit on #568). Only the backlog is restored: plan_merged's plan is either still unmerged (git
  # refuses) or staged (a no-op), and restoring it would destroy an unstaged plan edit in the worktree (CodeRabbit on #595).
  case "$files" in
    *docs/backlog.md*|*docs/plan.md*)
      [ -n "$edited" ] || git -C "$d" checkout -q -- docs/backlog.md 2>/dev/null ;;
  esac
  REASON="conflict taking alpha in: ${files:-the merge would not start (local changes?)}"
  git -C "$d" merge --abort 2>/dev/null || {
    git -C "$d" rev-parse -q --verify MERGE_HEAD > /dev/null && REASON="$REASON; the merge is still in progress in $d (abort it by hand)"
  }
  return 1
}

# What a merge message the queue writes may say of CodeRabbit's review. With the gate on, the queue merges only on
# cr-state.sh's "clean", so the findings were answered. With CR_GATE=off (the owner, 6 Dec 2026) the queue does not wait
# for the review at all, and a message that said its findings were answered would say what nobody checked (CodeRabbit on
# #1063): it says instead that the review was not waited for, and where its findings go.
review_words() {
  if [ "${CR_GATE:-on}" = off ]; then
    printf "CodeRabbit's review not waited for (CR_GATE=off), its findings fixed in\nfollow-up pull requests"
  else
    printf 'the review findings\nanswered on the pull request'
  fi
}

# The merge message of entry #<pr> (item <item>, <title>), written once unless the lead wrote one; <how> says what checked
# it. Prints its path.
msg_for() {
  local pr=$1 item=$2 title=$3 how=$4 m="$qd/merge-msgs/$1.txt" why
  if [ ! -s "$m" ]; then
    if [ "$how" = disjoint ]; then
      why="CI green on its own head, alpha's changes since its base disjoint from its files, the merged tree type-checked"
    else
      why="CI green on the merged head"
    fi
    printf 'Merge #%s (item %s): %s\n\nMerged by the merge queue of the lead session for the owner: %s, %s.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' "$pr" "$item" "$title" "$why" "$(review_words)" > "$m"
  fi
  echo "$m"
}

# After a merge the queue pushed: alpha's new head and how it was made, the entry out of the queue.
merged_as() {
  local how=$1 sha
  sha=$(git -C "$lw" rev-parse HEAD)
  echo "$sha $ready_pr $how" >> "$merged_log"
  locked drop "$ready"; merged=$((merged+1)); merged_now=1
  log "#$ready_pr merged; alpha now ${sha:0:8}"
  retarget_children "$ready_br"
}

# 0 when CodeRabbit's review of the ready entry is clean, read with cr-state.sh beside this script. Both ways of merging
# are then given the head this pass picked (EXPECT_HEAD) and refuse any other, so a push after the check never merges
# unreviewed (CodeRabbit on #605). requeue.sh puts held
# entries back without asking it, and CodeRabbit posts new findings on the heads the queue makes by taking alpha in, so
# an entry can reach the front with findings open (item 299e). Findings open: it goes back to cr-wait.txt, where
# cr-sweep.sh hands it on when they are settled. Anything else (still reviewing, not reviewed, GitHub not readable): it
# stays queued, and nothing merges this pass. A real commit CodeRabbit has not reviewed reads "none", and --ask asks it
# once a head with "@coderabbitai review": with its automatic review of each push turned off, to save its hourly
# allowance, nothing else would, and the entry would wait at the front for ever.
to_cr_wait() { drop "$1"; printf '%s\n' "$1" >> "$cr_wait"; }
cr_clear() {
  local st
  # CR_GATE=off (the owner, 6 Dec 2026: "for pending pr if ci pass merge it"): green CI alone merges; CodeRabbit's
  # findings are still fixed afterwards, in follow-up pull requests.
  [ "${CR_GATE:-on}" = off ] && return 0
  # The verdict is bound to the head this pass picked: cr-state.sh answers "moved" unless GitHub still says the head is
  # that commit, in the same read, so a branch that went to a reviewed B and back to A is not passed on B's review
  # (CodeRabbit on #605).
  local headarg=()
  [ -z "${ready_head:-}" ] || headarg=(--head "$ready_head")
  st=$(bash "$here/cr-state.sh" "$ready_pr" --ask ${headarg[@]+"${headarg[@]}"} 2>/dev/null) || st=""
  case "$st" in
    clean) return 0 ;;
    "open "*)
      locked to_cr_wait "$ready" && log "#$ready_pr has ${st#open } open CodeRabbit findings: back to cr-wait" ;;
    *) note "#$ready_pr: green, but CodeRabbit's review reads \"${st:-not readable}\": not merging it this pass" ;;
  esac
  return 1
}

# Merges the ready entry, whose head holds the current alpha and is green, with finish-item.sh --ci. 2 to stop the queue.
merge_checked() {
  local msg
  cr_clear || return 0
  msg=$(msg_for "$ready_pr" "$ready_item" "$ready_title" checked)
  log "merging #$ready_pr ($ready_item): green on the current alpha"
  local rc=0
  (cd "$lw" && LEAD_WORKTREE="$lw" EXPECT_HEAD="$ready_head" bash "$scripts/finish-item.sh" --ci "$ready_d" "$msg" > "$qd/finish-$ready_pr.log" 2>&1) || rc=$?
  if [ "$rc" -ne 0 ]; then
    [ "$(git -C "$lw" rev-parse HEAD)" = "$(git -C "$lw" rev-parse origin/alpha)" ] || { log "the merge worktree moved off alpha after #$ready_pr was refused: stop"; return 2; }
    # Status 75 is finish-item.sh saying the branch moved after this pass picked its head: the entry stays queued, and the
    # next pass checks the new head, instead of holding it (CodeRabbit on #605).
    [ "$rc" -ne 75 ] || { log "#$ready_pr: its branch moved after this pass picked ${ready_head:0:8}; staying queued"; return 0; }
    hold "$ready" "not merged: $(unhinted < "$qd/finish-$ready_pr.log" | tail -3 | tr '\n' ' ')"; return 0
  fi
  git -C "$lw" push -q origin HEAD:alpha || { log "push of alpha failed after #$ready_pr: stop"; return 2; }
  merged_as checked
}

# Merges the front entry, green on a head that does not hold the current alpha, with no new run when merge-disjoint.sh
# agrees. 1 when it does not (the caller takes alpha in), 2 to stop the queue.
merge_disjoint() {
  local msg out first
  msg=$(msg_for "$ready_pr" "$ready_item" "$ready_title" disjoint)
  local rc=0
  out=$(cd "$lw" && LEAD_WORKTREE="$lw" MERGE_QUEUE_DIR="$qd" EXPECT_HEAD="$ready_head" bash "$scripts/merge-disjoint.sh" "$ready_br" "$ready_pr" "$msg" 2>&1) || rc=$?
  if [ "$rc" -ne 0 ]; then
    [ "$(git -C "$lw" rev-parse HEAD)" = "$(git -C "$lw" rev-parse origin/alpha)" ] && [ -z "$(git -C "$lw" status --porcelain)" ] \
      || { log "the merge worktree is not clean on alpha after #$ready_pr was not merged: stop"; return 2; }
    # Status 75: the branch moved after this pass picked its head, so it stays queued for the next pass.
    [ "$rc" -ne 75 ] || { log "#$ready_pr: its branch moved after this pass picked ${ready_head:0:8}; staying queued"; return 0; }
    first=$(printf '%s\n' "$out" | unhinted | tr '\n' ' ' | tr -s ' ' | cut -c1-300)
    log "#$ready_pr: green on its head ${ready_head:0:8} but not merged without a run (${first% }); taking alpha in"
    return 1
  fi
  log "merging #$ready_pr ($ready_item): green on its head ${ready_head:0:8}, alpha's changes since are disjoint"
  git -C "$lw" push -q origin HEAD:alpha || { log "push of alpha failed after #$ready_pr: stop"; return 2; }
  merged_as disjoint
  # The item's worktree and local branch go, as finish-item.sh removes them: only a helper's (cc-item...), and only when
  # it holds nothing the merge does not. Its branch on GitHub stays until delete-merged.sh sees the pull request merged.
  case "$(cd "$ready_d" && pwd -P)" in
    "$(cd "$T" && pwd -P)"/cc-item*)
      if [ -z "$(git -C "$ready_d" status --porcelain)" ] && [ "$(git -C "$ready_d" rev-parse HEAD)" = "$ready_head" ]; then
        if [ -x "$ready_d/.paradev/ports.sh" ]; then "$ready_d/.paradev/ports.sh" release > /dev/null 2>&1 || true; fi
        if git -C "$main_clone" worktree remove "$ready_d" 2>/dev/null && git -C "$main_clone" branch -q -D "$ready_br" 2>/dev/null; then
          log "removed $(basename "$ready_d") and its local branch; delete $ready_br on GitHub with delete-merged.sh $ready_pr"
        else
          log "could not remove $(basename "$ready_d"); its commits are merged, so remove it by hand"
        fi
      fi ;;
  esac
  return 0
}

# One pass of the queue. Returns 2 when the queue must stop; sets merged_now=1 when it merged an entry.
pass() {
  local snap e wt pr item title d br head n window onalpha front i r asked base_of
  merged_now=0
  git -C "$lw" fetch -q origin alpha
  if [ "$(git -C "$lw" rev-parse HEAD)" != "$(git -C "$lw" rev-parse origin/alpha)" ]; then
    git -C "$lw" merge -q --ff-only origin/alpha || { log "the merge worktree cannot fast-forward to alpha: stop"; return 2; }
  fi
  alpha=$(git -C "$lw" rev-parse origin/alpha)
  [ "$alpha" = "$said_alpha" ] || { said=""; said_alpha=$alpha; }

  alpha_health
  if [ -n "$alpha_red" ]; then
    front=$(grep -m1 . "$q")
    note "holding #$(cut -d: -f2 <<<"$front") at the front: $alpha_red"
    printf '%s\n' "$alpha_red" > "$alpha_note"
    return 0
  fi
  if [ -s "$alpha_note" ]; then log "alpha is green again at ${alpha:0:8}: merging goes on"; rm -f "$alpha_note"; fi
  # A merge train (merge-train.sh, item mtrain): with TRAIN above 1 (3 by default) the front entries green on their own
  # heads are tested together on one run and merged on its green, each through its own pull request. It merged: the pass
  # is done. 2: stop. Anything else (no train, or nothing merged): the pass goes on as before, one entry at a time.
  if [ "${TRAIN:-3}" != 1 ]; then
    bash "$here/merge-train.sh"; r=$?
    [ "$r" = 2 ] && return 2
    if [ "$r" = 0 ]; then merged_now=1; return 0; fi
  fi

  snap=$(mktemp); cp "$q" "$snap"
  ready=""; ready_how=""; inflight=""; n=0
  local refresh_e=() refresh_d=() refresh_br=() refresh_pr=() refresh_item=() done_as
  while IFS= read -r e; do
    [ -n "$e" ] || continue
    IFS=: read -r wt pr item title <<<"$e"
    # An entry GitHub shows merged or closed leaves the queue before anything is done to its worktree (item 299e). Only
    # those that would enter the lookahead are asked about, once each pass, so a long queue costs three reads a minute.
    # The same read gives its base: a stacked entry waits without taking a place in the lookahead, so the entries behind
    # it go first (item 299f).
    asked=0
    if [ $((n+1)) -le "$LOOKAHEAD" ]; then
      asked=1; entry_skipped "$e" "$pr" && continue
    fi
    d="$T/$wt"; br=$(git -C "$d" branch --show-current 2>/dev/null)
    [ -n "$br" ] || { hold "$e" "no worktree or branch at $d"; continue; }
    sync_remote "$d" "$br" || { hold "$e" "the worktree and the branch on GitHub have diverged"; continue; }
    head=$(git -C "$d" rev-parse HEAD)
    cancel_older "$pr" "$br" "$head"
    # Its place among the entries still queued: 1 is the front; up to LOOKAHEAD are kept on alpha with a run going.
    n=$((n+1))
    window=0; [ "$n" -le "$LOOKAHEAD" ] && window=1
    front=0; [ "$n" -eq 1 ] && front=1
    onalpha=0; git -C "$d" merge-base --is-ancestor "$alpha" "$head" && onalpha=1
    # Behind the lookahead and not on alpha: nothing to do until it moves up.
    [ "$onalpha" = 1 ] || [ "$window" = 1 ] || continue
    want_refresh=0
    # One behind the lookahead is read here, before entry_ci, which can hold it on a red run: a stacked head holds alpha
    # whenever its parent does, and would merge green too. Read only when it is on alpha, so a long queue still costs
    # the lookahead's reads a pass.
    if [ "$asked" = 0 ]; then entry_skipped "$e" "$pr" && continue; fi
    entry_ci "$e" "$pr" "$br" "$head" "$window" "$onalpha" "$front"
    if [ "$want_refresh" = 1 ]; then refresh_e+=("$e"); refresh_d+=("$d"); refresh_br+=("$br"); refresh_pr+=("$pr"); refresh_item+=("$item"); fi
    if [ -n "$ready" ]; then
      ready_d="$d"; ready_pr="$pr"; ready_item="$item"; ready_title="$title"; ready_br="$br"; ready_head="$head"; break
    fi
  done < "$snap"
  rm -f "$snap"

  if [ -n "$ready" ] && [ "$ready_how" = checked ]; then
    merge_checked; return $?
  fi
  if [ -n "$ready" ]; then
    if ! alpha_checked; then
      note "#$ready_pr: green on its head ${ready_head:0:8}; waiting for alpha's own run on ${alpha:0:8}, itself merged with no run of its own, before merging another that way"
    elif cr_clear; then
      merge_disjoint; r=$?
      [ "$r" = 2 ] && return 2
      [ "$r" = 0 ] && return 0
      refresh_e=("$ready" ${refresh_e[@]+"${refresh_e[@]}"}); refresh_d=("$ready_d" ${refresh_d[@]+"${refresh_d[@]}"})
      refresh_br=("$ready_br" ${refresh_br[@]+"${refresh_br[@]}"}); refresh_pr=("$ready_pr" ${refresh_pr[@]+"${refresh_pr[@]}"})
      refresh_item=("$ready_item" ${refresh_item[@]+"${refresh_item[@]}"})
    fi
  fi

  for i in ${refresh_e[@]+"${!refresh_e[@]}"}; do
    REASON=""; refresh "${refresh_d[$i]}" "${refresh_br[$i]}" "${refresh_pr[$i]}" "${refresh_item[$i]}" || hold "${refresh_e[$i]}" "$REASON"
  done
  return 0
}

idle=0; merged=0; merged_now=0
if [ "${MERGE_QUEUE_SOURCED:-}" = 1 ]; then return 0; fi

while pgrep -f 'lead-cc/(pipeline|pipeline-b|chain-b)\.sh' > /dev/null; do sleep 30; done
log "queue v3 up ($(grep -c . "$q") queued, looking $LOOKAHEAD ahead)"
while :; do
  if ! grep -q . "$q"; then
    idle=$((idle+1)); [ "$idle" -ge "${IDLE_MIN:-180}" ] && { log "nothing queued for ${IDLE_MIN:-180} minutes: $merged merged"; exit 0; }
    sleep 60; continue
  fi
  idle=0
  pass; [ $? = 2 ] && exit 1
  [ "$merged_now" = 1 ] && continue
  sleep 60
done
