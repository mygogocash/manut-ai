#!/bin/bash
# Moves each stacked pull request into the merge queue's waiting list once every base it stacks on has merged.
# Reads $LEAD_STATE/pending-stacks.txt, lines `<base>,<base>|<cr-wait line>` (bases are pull request numbers), and
# appends a line's second half to $LEAD_STATE/cr-wait.txt when every base shows MERGED, once. The other lines stay.
# A pull request carries its bases' commits until they merge, so it must not enter the queue before: the queue would
# build and test commits that are not on alpha yet.
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
f=$LEAD_STATE/pending-stacks.txt; [ -s "$f" ] || exit 0
wait_file=$LEAD_STATE/cr-wait.txt
keep=$(mktemp); merged=" "
while IFS='|' read -r bases line; do
  [ -n "$line" ] || continue
  ok=1
  for b in $(echo "$bases" | tr ',' ' '); do
    b=${b#\#}
    case "$merged" in *" $b "*) continue ;; esac
    # Anything but a plain MERGED, a failed read included, keeps the line waiting: a wrong "merged" costs a broken run.
    if [ "$(gh pr view "$b" --repo "$REPO" --json state --jq .state 2>/dev/null)" = MERGED ]; then merged="$merged$b "; else ok=0; fi
  done
  if [ $ok = 1 ]; then
    grep -qxF -- "$line" "$wait_file" 2>/dev/null || printf '%s\n' "$line" >> "$wait_file"
    echo "queued: $line"
  else
    printf '%s|%s\n' "$bases" "$line" >> "$keep"
  fi
done < "$f"
mv "$keep" "$f"; chmod 600 "$f"
