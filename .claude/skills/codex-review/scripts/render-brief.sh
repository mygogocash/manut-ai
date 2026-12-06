#!/bin/bash
# Fills the @UPPER_CASE@ words of a template: prints the template with each KEY=value given replaced. Words left over
# are an error (exit 1, named on standard error), so a brief is never sent half rendered.
# Usage: render-brief.sh <template> [KEY=value]...      Use it for the apply and audit templates (STATE defaults to $LEAD_STATE).
LEAD_STATE=${LEAD_STATE:-/tmp/lead-cc}
tpl=${1:-}; [ -r "$tpl" ] || { echo "usage: render-brief.sh <template> [KEY=value]..." >&2; exit 2; }
shift
# The words given come first and the STATE default last, so a STATE=... given wins over $LEAD_STATE.
args=()
for kv in "$@"; do
  case "$kv" in [A-Z]*=*) ;; *) echo "render-brief: '$kv' is not KEY=value" >&2; exit 2 ;; esac
  k=${kv%%=*}; v=${kv#*=}
  args+=(-e "s|@$k@|$(printf '%s' "$v" | sed 's/[&|\\]/\\&/g')|g")
done
args+=(-e "s|@STATE@|$(printf '%s' "$LEAD_STATE" | sed 's/[&|\\]/\\&/g')|g")
out=$(sed "${args[@]}" "$tpl") || { echo "render-brief: sed failed (a value with a newline?): nothing printed" >&2; exit 1; }
[ -n "$out" ] || { echo "render-brief: the template rendered empty: nothing printed" >&2; exit 1; }
left=$(printf '%s\n' "$out" | grep -oE '@[A-Z][A-Z_]*@' | sort -u | tr '\n' ' ')
[ -z "$left" ] || { echo "render-brief: unfilled: $left" >&2; exit 1; }
printf '%s\n' "$out"
