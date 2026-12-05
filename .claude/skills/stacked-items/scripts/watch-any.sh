#!/bin/bash
# Waits until any of the named helper processes ends, then prints each ended helper's report: the final message
# claude-run.sh left in $LEAD_STATE/claude/<name>.json (ERROR first when the account refused, with its session id, which
# claude-resume.sh needs to carry on after a usage limit). A helper that wrote no report is said so, with its stderr tail.
# Usage: watch-any.sh <pid>:<name> ...      WATCH_TICK=<seconds between looks, default 60>
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
[ $# -gt 0 ] || { echo "usage: watch-any.sh <pid>:<name> ..." >&2; exit 2; }
for pair in "$@"; do
  case "$pair" in
    [0-9]*:?*) ;;
    *) echo "watch-any.sh: '$pair' is not <pid>:<name>" >&2; exit 2 ;;
  esac
done
tick=${WATCH_TICK:-60}
while :; do
  ended=""
  for pair in "$@"; do kill -0 "${pair%%:*}" 2>/dev/null || ended="$ended${pair#*:}
"; done
  [ -n "$ended" ] && break
  sleep "$tick"
done
printf '%s' "$ended" | while read -r name; do
  [ -n "$name" ] || continue
  f=$LEAD_STATE/claude/$name.json
  echo "===== $name"
  if [ -s "$f" ]; then
    python3 -c "
import json, sys
j = json.load(open(sys.argv[1]))
print('ERROR' if j.get('is_error') else 'ok')
if j.get('session_id'): print('session: ' + j['session_id'])
print(j.get('result', '')[:7000])" "$f"
  else
    echo "no report (ended without writing one)"; tail -3 "$LEAD_STATE/claude/$name.stderr" 2>/dev/null
  fi
done
exit 0
