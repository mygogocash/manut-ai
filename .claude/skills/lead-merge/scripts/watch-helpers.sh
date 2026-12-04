#!/bin/bash
# Prints one line each time a helper run finishes (its report written and its process gone), for the lead's Monitor.
# Runs already finished when it starts are not printed again; a run still going when it starts is printed when it ends.
cd /tmp/lead-cc/claude || exit 1
seen=/tmp/lead-cc/watch-helpers.seen
done_now() { local f=$1 b=${1%.json} p; p=$(cat "$b.pid" 2>/dev/null); { [ -n "$p" ] && kill -0 "$p" 2>/dev/null; } && return 1; [ -s "$f" ]; }
: > $seen; for f in *.json; do done_now "$f" && echo "$f" >> $seen; done
while true; do
  for f in $(ls -t *.json 2>/dev/null | head -60); do
    grep -qxF "$f" $seen && continue
    done_now "$f" || continue
    r=$(node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write((j.is_error?"ERROR ":"")+String(j.result||"").replace(/\s+/g," ").slice(0,160))}catch(e){process.stdout.write("unreadable report")}' "$f")
    echo "${f%.json} finished: $r"; echo "$f" >> $seen
  done
  sleep 60
done
