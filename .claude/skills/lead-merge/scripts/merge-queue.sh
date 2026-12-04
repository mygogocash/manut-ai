#!/bin/bash
# The lead's queue for the night of 2 to 3 Dec: merge each item in turn when merge-disjoint.sh says yes, pushing alpha
# after each. Logs to /tmp/lead-cc/merge-queue.log. Stops at the first item that cannot merge.
L=${LEAD_WORKTREE:-$HOME/.t3/worktrees/manut-ai/lead}
here=$(cd "$(dirname "$0")" && pwd)
log() { echo "$(date -u +%H:%M:%SZ) $*" >> /tmp/lead-cc/merge-queue.log; }
cd "$L" || exit 1
for spec in "$@"; do
  read -r br pr key <<< "${spec//:/ }"
  log "waiting on $key ($br #$pr)"
  for try in 1 2 3; do
    out=$(timeout 3600 "$here/merge-disjoint.sh" "$br" "$pr" "/tmp/lead-cc/merge-$key.txt" 2>&1 | tail -6)
    if echo "$out" | grep -q '^merged '; then
      git push -q origin alpha 2>&1 | grep -v '^remote:' >> /tmp/lead-cc/merge-queue.log
      log "MERGED $key: $(echo "$out" | grep '^merged ') pushed $(git rev-parse --short HEAD)"; continue 2
    fi
    log "$key try $try: $out"
    echo "$out" | grep -q 'CI is not green' || break
    sleep 120
  done
  log "STOP at $key"; exit 1
done
log "queue done"
