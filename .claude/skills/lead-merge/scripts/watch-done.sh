#!/bin/bash
# Like watch-reports.sh, but a report that only says an account's limit was hit counts as seen (the lead's day
# scheduler resumes those): it waits until a helper report for one of the named bases is written (/tmp/lead-cc/claude/<base>.json or <base>-*.json,
# whoever started the run: this session or the lead's day-scheduler), ignoring reports already written when it starts, and
# prints it. Usage: watch-reports.sh <base>...
R=/tmp/lead-cc/claude
end=$(( $(date -u +%s) + 7000 ))
seen=$(mktemp); for b in "$@"; do for f in "$R/$b.json" "$R/$b"-*.json; do [ -s "$f" ] && echo "$f"; done; done | sort -u > "$seen"
echo "watching from $(date -u +%H:%M:%S)Z: $*"
while [ "$(date -u +%s)" -lt "$end" ]; do
  for b in "$@"; do
    for f in "$R/$b.json" "$R/$b"-*.json; do
      [ -s "$f" ] || continue
      grep -qxF "$f" "$seen" && continue
      if python3 -I -c 'import json,sys,re; d=json.load(open(sys.argv[1])); sys.exit(0 if d.get("is_error") and re.search(r"hit your .*limit", str(d.get("result",""))) else 1)' "$f" 2>/dev/null; then
        echo "$f" >> "$seen"; echo "$(date -u +%H:%M:%S)Z $(basename "$f" .json): limit (the scheduler resumes it)"; continue
      fi
      sleep 2
      python3 -I -c 'import json,sys,os; d=json.load(open(sys.argv[1])); r=str(d.get("result","")); print(os.path.basename(sys.argv[1])[:-5], "reported: is_error", d.get("is_error"), "| turns", d.get("num_turns"), "|", r[-400:].replace("\n"," "))' "$f"
      rm -f "$seen"; exit 0
    done
  done
  sleep 45
done
rm -f "$seen"; echo "no report within the window"
