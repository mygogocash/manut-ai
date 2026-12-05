#!/bin/bash
# Codex reads a branch and reports; it changes nothing. The sandbox is always read-only and approvals are never asked, so
# the review can only write its one report file. Runs on the ChatGPT sign-in in $CODEX_HOME (default ~/.codex) with that
# sign-in's default model: no -m is passed, because a ChatGPT account refuses `gpt-6.1-sol`, the model codex-run.sh names
# for the API sign-in it was written for.
# Usage: codex-review.sh <worktree> <brief file> <name> [base ref, default origin/alpha]
# Writes $LEAD_STATE/codex/<name>.md (the report) and <name>.log. `@BASE@` in the brief becomes the base ref; any other
# `@UPPER_CASE@` word left in it means it was never rendered (render-brief.sh), and the review is refused. Exits with Codex's own status.
# Overrides, for the tests: CODEX (the binary), CODEX_HOME, LEAD_STATE.
set -u
LEAD_STATE=${LEAD_STATE:-/tmp/lead-cc}
wt=${1:-}; brief=${2:-}; name=${3:-}; base=${4:-origin/alpha}
[ -n "$wt" ] && [ -n "$brief" ] && [ -n "$name" ] || { echo "usage: codex-review.sh <worktree> <brief file> <name> [base ref]" >&2; exit 2; }
[ -d "$wt" ] || { echo "codex-review: no worktree at $wt: nothing started" >&2; exit 2; }
[ -r "$brief" ] || { echo "codex-review: no brief at $brief: nothing started" >&2; exit 2; }
case "$name" in */*|"") echo "codex-review: the name is a file name, not a path: $name" >&2; exit 2 ;; esac
home=${CODEX_HOME:-$HOME/.codex}
[ -d "$home" ] || { echo "codex-review: no Codex sign-in at $home: nothing started" >&2; exit 2; }
codex=${CODEX:-$(command -v codex || true)}
for candidate in "$HOME/.paradev/bin/codex" /opt/homebrew/bin/codex; do
  [ -n "$codex" ] || { [ -x "$candidate" ] && codex=$candidate; }
done
[ -n "$codex" ] || { echo "codex-review: no codex on this machine" >&2; exit 2; }
# Makes each folder this user's own, mode 700, or stops the script: `mkdir -p -m 700` sets the mode only on folders it
# creates, and /tmp is shared, so a folder another account made first (with a symlink in it pointing at one of this
# user's files) would otherwise be written through. claude-run.sh makes the same check before it reads a brief.
safe_dirs() {
  local d mode
  for d in "$@"; do
    mkdir -p -m 700 "$d" 2>/dev/null; [ -L "$d" ] || chmod 700 "$d" 2>/dev/null
    mode=$(stat -c %a "$d" 2>/dev/null || stat -f %Lp "$d" 2>/dev/null)
    [ -d "$d" ] && [ -O "$d" ] && [ ! -L "$d" ] && [ "$mode" = 700 ] || { echo "$(basename "$0"): $d is not this user's own, mode 700: nothing started" >&2; exit 1; }
  done
}
out=$LEAD_STATE/codex; safe_dirs "$LEAD_STATE" "$out"
rendered=$(mktemp "$out/brief-$name.XXXXXX")
sed "s|@BASE@|$(printf '%s' "$base" | sed 's/[&|\\]/\\&/g')|g" "$brief" > "$rendered"
left=$(grep -oE '@[A-Z][A-Z_]*@' "$rendered" | sort -u | tr '\n' ' ')
if [ -n "$left" ]; then rm -f "$rendered"; echo "codex-review: the brief still has $left(render it with render-brief.sh): nothing started" >&2; exit 2; fi
git -C "$wt" fetch -q origin 2>/dev/null
CODEX_HOME="$home" "$codex" exec --ignore-user-config -s read-only -C "$wt" \
  -c approval_policy='"never"' -o "$out/$name.md" - < "$rendered" > "$out/$name.log" 2>&1
rc=$?
rm -f "$rendered"
echo "codex-review $name exit $rc -> $out/$name.md"
exit $rc
