#!/bin/bash
# Adds entries (<wt>:<pr>:<item>:<title>) to the merge queue file under its lock. Usage: q-add.sh <entry>...
q=/tmp/lead-cc/merge-queue.txt; lock=/tmp/lead-cc/merge-queue.lock
for i in $(seq 1 100); do mkdir "$lock" 2>/dev/null && break; sleep 0.2; done
for e in "$@"; do grep -qxF -- "$e" "$q" 2>/dev/null || printf '%s\n' "$e" >> "$q"; done
rmdir "$lock" 2>/dev/null; cat "$q"
