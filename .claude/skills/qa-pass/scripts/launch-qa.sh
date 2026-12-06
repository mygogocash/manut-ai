#!/bin/bash
# Starts one QA helper over what alpha has: makes its worktree (start-item.sh, branch fix/qa-<area>), renders its brief
# (the area's part, then the common template with the pull requests open into alpha listed in it), and starts it detached
# on the given account. It reports to $LEAD_STATE/qa/<area>.md and fixes only clear bugs no open pull request owns.
# Usage: launch-qa.sh <ios|webshell|desktop> <claude config dir> [model, default sonnet]
# Overrides, for the tests: LEAD_START_ITEM, CLAUDE_RUN, LEAD_STATE, MANUT_REPO.
here=$(cd "$(dirname "$0")" && pwd)
LEAD_STATE=${LEAD_STATE:-/tmp/lead-cc}; REPO=${MANUT_REPO:-mygogocash/manut-ai}
lead_scripts=${LEAD_MERGE_SCRIPTS:-$here/../../lead-merge/scripts}
START_ITEM=${LEAD_START_ITEM:-$lead_scripts/start-item.sh}
CLAUDE_RUN=${CLAUDE_RUN:-$lead_scripts/claude-run.sh}
area=${1:-}; acct=${2:-}; model=${3:-sonnet}
case "$area" in ios|webshell|desktop) ;; *) echo "usage: launch-qa.sh <ios|webshell|desktop> <claude config dir> [model]" >&2; exit 2 ;; esac
[ -n "$acct" ] || { echo "launch-qa: which Claude config folder (account) runs it?" >&2; exit 2; }
part=$here/../templates/qa-$area.part.md; common=$here/../templates/qa-common.md
[ -r "$part" ] && [ -r "$common" ] || { echo "launch-qa: the templates for $area are missing: nothing started" >&2; exit 1; }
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
esc() { printf '%s' "$1" | sed 's/[&|\\]/\\&/g'; }
# A value as one single-quoted shell word, for a command the brief shows (a title with quotes stays one argument).
shq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
branch=fix/qa-$area; title="QA pass over alpha: $area fixes"
wt=$(bash "$START_ITEM" "qa$area" "qa-$area" "$branch") || { echo "qa-$area: no worktree"; exit 1; }
wt=$(printf '%s\n' "$wt" | tail -1)
safe_dirs "$LEAD_STATE" "$LEAD_STATE/briefs" "$LEAD_STATE/qa" "$LEAD_STATE/shots/$area"
# The open pull requests come through the REST API: every session shares the owner's hourly GraphQL limit.
prs=$LEAD_STATE/briefs/.prs-$area.$$
# A read that fails part way can leave the first pages written: a list missing a pull request would send the helper into
# work someone else owns, so any failure replaces the list with the warning, whatever was written.
if gh api "repos/$REPO/pulls?base=alpha&state=open&per_page=100" --paginate --jq '.[] | "- #\(.number) \(.title // "")"' > "$prs" 2>/dev/null; then
  [ -s "$prs" ] || echo "- (none are open)" > "$prs"
else
  echo "- (the list could not be read: check \`gh api repos/$REPO/pulls?base=alpha\` yourself before you start)" > "$prs"
fi
brief=$LEAD_STATE/briefs/qa-$area.md
{
  cat "$part"
  awk -v f="$prs" '$0 == "@OPEN_PRS@" { while ((getline l < f) > 0) print l; next } { print }' "$common" |
    sed -e "s|@WT@|$(esc "$wt")|g; s|@BRANCH@|$(esc "$branch")|g; s|@AREA@|$(esc "$area")|g" \
        -e "s|@TITLE@|$(esc "$(shq "$title")")|g; s|@STATE@|$(esc "$LEAD_STATE")|g"
} > "$brief" || { echo "launch-qa: could not write the brief $brief: nothing started" >&2; rm -f "$prs"; exit 1; }
rm -f "$prs"; chmod 600 "$brief" || exit 1
perl -MPOSIX=setsid -e 'fork and exit; setsid; open STDIN,"<","/dev/null"; open STDOUT,">>",shift; open STDERR,">>&STDOUT"; exec @ARGV' \
  "$LEAD_STATE/launch.log" bash "$CLAUDE_RUN" "$wt" "$brief" "qa-$area" "$acct" "$model"
echo "qa-$area: started in $wt on $(basename "$acct") ($model); report will be $LEAD_STATE/qa/$area.md"
