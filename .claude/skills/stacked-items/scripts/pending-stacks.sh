#!/bin/bash
# Moves each stacked pull request into the merge queue's waiting list once every base it stacks on has merged.
# Reads $LEAD_STATE/pending-stacks.txt, lines `<base>,<base>|<cr-wait line>` (bases are pull request numbers), and
# appends a line's second half to $LEAD_STATE/cr-wait.txt when every base shows MERGED, once. The other lines stay.
# A pull request carries its bases' commits until they merge, so it must not enter the queue before: the queue would
# build and test commits that are not on alpha yet.
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
# The state folder must be this user's own, mode 700, and neither file a link: another account that made /tmp/lead-cc
# first, or a link in it, could otherwise turn the append below into a write to any file this user can write.
safe_dirs "$LEAD_STATE"
f=$LEAD_STATE/pending-stacks.txt; wait_file=$LEAD_STATE/cr-wait.txt
for x in "$f" "$wait_file"; do [ ! -L "$x" ] || { echo "pending-stacks: $x is a link: nothing changed" >&2; exit 1; }; done
[ -s "$f" ] || exit 0
keep=$(mktemp "$LEAD_STATE/.pending.XXXXXX") || exit 1; merged=" "
# A record that cannot be kept stops the run before the file is replaced, so an OPEN base never loses its line; a line
# already queued may stay in the old file, and the next run's duplicate check passes over it.
retain() { printf '%s|%s\n' "$1" "$2" >> "$keep" || { rm -f "$keep"; echo "pending-stacks: could not keep a line: nothing changed" >&2; exit 1; }; }
# `|| [ -n "$line" ]` keeps a last record with no newline: read fails on it but has still filled the variables.
while IFS='|' read -r bases line || [ -n "$line" ]; do
  [ -n "$line" ] || continue
  ok=1
  for b in $(echo "$bases" | tr ',' ' '); do
    b=${b#\#}
    case "$merged" in *" $b "*) continue ;; esac
    # Anything but a plain MERGED, a failed read included, keeps the line waiting: a wrong "merged" costs a broken run.
    if [ "$(gh pr view "$b" --repo "$REPO" --json state --jq .state 2>/dev/null)" = MERGED ]; then merged="$merged$b "; else ok=0; fi
  done
  if [ $ok = 1 ]; then
    # A failed append keeps the line waiting, and "queued" is said only once it is in the file.
    if grep -qxF -- "$line" "$wait_file" 2>/dev/null || printf '%s\n' "$line" >> "$wait_file"; then echo "queued: $line"
    else retain "$bases" "$line"; echo "could not queue: $line" >&2; fi
  else
    retain "$bases" "$line"
  fi
done < "$f"
mv "$keep" "$f"; chmod 600 "$f"
