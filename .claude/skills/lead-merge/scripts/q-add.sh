#!/bin/bash
# Adds entries (<wt>:<pr>:<item>:<title>) to the merge queue file under its lock. Usage: q-add.sh <entry>...
# The directory is MERGE_QUEUE_DIR when set, so a sweep on a custom queue adds to that queue and takes its lock.
d=${MERGE_QUEUE_DIR:-/tmp/lead-cc}; q=$d/merge-queue.txt; lock=$d/merge-queue.lock
for i in $(seq 1 100); do mkdir "$lock" 2>/dev/null && break; sleep 0.2; done
for e in "$@"; do grep -qxF -- "$e" "$q" 2>/dev/null || printf '%s\n' "$e" >> "$q"; done
rmdir "$lock" 2>/dev/null; cat "$q"
