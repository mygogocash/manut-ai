#!/bin/bash
# Adds entries (<wt>:<pr>:<item>:<title>) to the merge queue file under its lock. Usage: q-add.sh <entry>...
# The directory is MERGE_QUEUE_DIR when set, so a sweep on a custom queue adds to that queue and takes its lock.
# <wt> is the worktree's folder name, which pipeline-q.sh looks up under the worktrees folder. A full path is cut to that
# name, because the queue held #1035 on 10 Dec 2026 when start-item.sh's printed path went in whole. An entry whose pull
# request is not a number, or with no item, is refused, and nothing is written without the lock.
set -uo pipefail
d=${MERGE_QUEUE_DIR:-/tmp/lead-cc}; q=$d/merge-queue.txt; lock=$d/merge-queue.lock
# Each entry is checked before the lock is taken, so a bad one adds nothing.
entries=()
for e in "$@"; do
  # The queue reads one entry a line, so a line break inside an argument would write a second entry that no check here
  # saw: `read` below takes only the first line, and the rest kept the others (CodeRabbit on #1045). A carriage return is
  # refused too, since it would end up inside the title the queue logs and the merge message it writes.
  case "$e" in *$'\n'* | *$'\r'*) echo "q-add.sh: an entry holds a line break, and the queue reads one entry a line: nothing added" >&2; exit 2 ;; esac
  # Only the worktree field is rewritten; the rest is kept as given, so a title's colons, a trailing one too, stay.
  wt=${e%%:*}; rest=${e#*:}
  [ "$rest" != "$e" ] || { echo "q-add.sh: want <wt>:<pr>:<item>:<title>, got: $e" >&2; exit 2; }
  IFS=: read -r pr item _ <<<"$rest"
  # Every trailing slash goes before the name is taken (`/a/w//` is `/a/w`); a root or empty path stays empty.
  while [ "${wt%/}" != "$wt" ]; do wt=${wt%/}; done
  wt=${wt##*/}
  case "$pr" in ''|*[!0-9]*) echo "q-add.sh: not a pull request number in: $e" >&2; exit 2 ;; esac
  [ -n "$wt" ] && [ -n "$item" ] || { echo "q-add.sh: want <wt>:<pr>:<item>:<title>, got: $e" >&2; exit 2; }
  entries+=("$wt:$rest")
done
got=
for i in $(seq 1 100); do mkdir "$lock" 2>/dev/null && { got=1; break; }; sleep 0.2; done
[ -n "$got" ] || { echo "q-add.sh: could not take $lock in 20 seconds; nothing added" >&2; exit 1; }
for e in ${entries[@]+"${entries[@]}"}; do grep -qxF -- "$e" "$q" 2>/dev/null || printf '%s\n' "$e" >> "$q"; done
rmdir "$lock" 2>/dev/null; cat "$q"
