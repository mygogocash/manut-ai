#!/bin/bash
# The orchestrator's heartbeat. Waits up to <minutes> (default 30), runs pending-stacks.sh every 5, and ends early when
# one of the orchestrator's pull requests ($LEAD_STATE/mine.txt) shows up newly held by the merge queue
# ($LEAD_STATE/merge-held.txt): a held entry is the merge lead's to fix, and the orchestrator should send its diagnosis
# at once rather than at the end of the wait. Then prints the holds, the states of its pull requests, the helpers by
# account and the queue's head, so one call is the whole picture.
# Usage: heartbeat.sh [minutes]       HEARTBEAT_TICK=<seconds a minute lasts, default 60> is for the tests.
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
mins=${1:-30}; tick=${HEARTBEAT_TICK:-60}
mine=$LEAD_STATE/mine.txt; held_file=$LEAD_STATE/merge-held.txt
# The held lines of my pull requests (`<worktree>:<pr>:<item>:<reason>`), none when I list none: an empty list would
# otherwise make the pattern `::` and match every line.
held() {
  local ids
  ids=$(sed 's/^#//' "$mine" 2>/dev/null | grep -E '^[0-9]+$' | paste -sd'|' -)
  [ -n "$ids" ] || return 0
  # Only the second field is the pull request: the item id (the third) may be the same number as another pull request's.
  awk -F: -v ids="$ids" 'BEGIN { n = split(ids, a, "|"); for (i = 1; i <= n; i++) want[a[i]] = 1 } $2 in want' "$held_file" 2>/dev/null
  return 0
}
# The held pull requests by identity, so a hold cleared and another set between two polls still shows as new.
held_ids() { held | awk -F: '{ print $2 }' | sort -u; }
# Each poll is compared with the poll before it, and then becomes that poll: a pull request held at the start, cleared
# at one poll and held again at the next is new at the second, and one held all along never ends the wait.
before=$(held_ids)
new_held() {
  local now new
  now=$(held_ids)
  new=$(comm -13 <(printf '%s\n' "$before") <(printf '%s\n' "$now"))
  before=$now
  [ -n "$new" ]
}
i=1
while [ "$i" -le "$mins" ]; do
  sleep "$tick"
  [ $((i % 5)) = 0 ] && bash "$here/pending-stacks.sh"
  new_held && { echo "(ended early: a pull request of mine is newly held)"; break; }
  i=$((i + 1))
done
bash "$here/pending-stacks.sh"
echo "== held (mine)"; held | cut -c1-220
echo "== my PRs"
# `|| [ -n "$p" ]` keeps a last line with no newline, as done-check.sh does.
while read -r p || [ -n "$p" ]; do
  p=${p#\#}; [ -n "$p" ] || continue
  s=$(gh pr view "$p" --repo "$REPO" --json state,title --jq '"\(.state) \(.title)"' 2>/dev/null)
  echo "#$p $s" | cut -c1-110
done < "$mine"
echo "== helpers by account"
for p in $(helper_pids); do echo "$(proc_account "$p") $(basename "$(proc_cwd "$p")")"; done | sort
echo "== queue head"; head -5 "$LEAD_STATE/merge-queue.txt" 2>/dev/null | cut -d: -f2,3,4 | cut -c1-90
exit 0
