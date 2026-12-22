#!/bin/bash
# CodeRabbit's word on one pull request, so the lead queues an item on its review instead of reviewing it by hand (the
# owner, 4 Dec 2026: "for code reviewer please use coderabbit to do it so we can focus on building").
# Usage: cr-state.sh <pr> [--ask] [--head <sha>]
# Prints one line:
#   none        CodeRabbit has not reviewed the newest commit that is not a merge, or a newer merge that settled a
#               conflict in code (with --ask, it is asked to with "@coderabbitai review", at most once a head)
#   pending     CodeRabbit says it is still reviewing
#   clean       reviewed, and no thread of CodeRabbit's is left open
#   open <n>    reviewed, and n of CodeRabbit's threads are open: hand them to a helper to fix or answer, then ask again
#   moved       with --head: the pull request's head is not that commit, so no verdict about it is given
set -eu
pr=${1:?usage: cr-state.sh <pr> [--ask] [--head <sha>]}
shift
ask=0; want_head=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ask) ask=1; shift ;;
    --head) want_head=${2:?--head needs a commit}; shift 2 ;;
    *) echo "cr-state.sh: unknown argument $1" >&2; exit 2 ;;
  esac
done
repo=${REPO:-mygogocash/manut-ai}
owner=${repo%%/*}; name=${repo#*/}
# The query's $names are GraphQL's variables, filled by gh from the -F fields, so the single quotes are meant.
# shellcheck disable=SC2016
data=$(gh api graphql -F owner="$owner" -F name="$name" -F pr="$pr" -f query='
query($owner:String!,$name:String!,$pr:Int!){repository(owner:$owner,name:$name){pullRequest(number:$pr){
  headRefOid
  commits(last:100){totalCount nodes{commit{oid committedDate parents{totalCount}}}}
  reviews(last:50){nodes{author{login} commit{oid} body}}
  comments(last:30){nodes{author{login} body createdAt updatedAt}}
  first: comments(first:50){nodes{author{login} body createdAt updatedAt}}
  reviewThreads(first:100){nodes{isResolved isOutdated comments(first:1){nodes{author{login}}}}}}}}')
head=$(jq -r '.data.repository.pullRequest.headRefOid' <<< "$data")
# A verdict is about the head this very read saw. A caller that picked a commit earlier asks for it with --head, so a
# branch that went to a reviewed B and came back to A cannot be passed on B's review (CodeRabbit on #605).
if [ -n "$want_head" ] && [ "$head" != "$want_head" ]; then echo moved; exit 0; fi
# CodeRabbit's account, by its exact login: an account whose name only contains "coderabbit" is not CodeRabbit, and its
# words never count as a review (CodeRabbit on #568).
bot=${CODERABBIT_LOGIN:-coderabbitai}
# Reviewed means CodeRabbit has reviewed the newest commit that is not a merge, or one after it. The merges the queue
# makes by taking alpha in bring only code reviewed in its own pull request, so a head that has gained only merges since
# the review still counts as reviewed. A real commit after the review does not, and is asked about. CodeRabbit reviews
# only when it opens a pull request and when asked, once `auto_incremental_review` is off, which saves its hourly review
# allowance for real changes. It also pauses by itself after five reviewed commits ("Latest commit, not reviewed" on
# #575, 6 Dec 2026), so a review of an earlier head no longer counts.
# Its replies in a thread, its "Rate Limit Exceeded" answers among them, are reviews with an empty body on whatever was
# the head then, so only a review with a body counts (#575 read clean on such a reply, 6 Dec 2026).
# What it reviewed comes from three places: its reviews' commits; its summary comment's "Last reviewed commit: <sha>"
# and "coveredCommitId"; and a "No actionable comments" or "already reviewed the last commit" comment written after that
# commit, for the times it answers with a comment and no review object (CodeRabbit on #568). Its summary is among the
# first comments, which are read as well as the last 30, so it is seen however many comments follow it. With no commit
# list to read, any review counts, as it did before.
# A merge that settled a conflict in code carries lines no pull request's review has seen (#572's merge of alpha rewrote
# companion.ts on 6 Dec 2026), so the newest such merge after the newest real commit counts as a real commit itself.
# Git's --remerge-diff shows only what a merge changed beyond its automatic result. Docs, the lockfile and the dictionary
# snapshots are left out, since cr-prepush and the backlog check cover them. A merge that cannot be read here counts as
# settled, so an unknown merge is reviewed rather than passed. A merge never changes, so each verdict is kept.
# The checkout comes from CR_GIT_DIR, else the one holding this script or the working folder, else the main clone, since
# the lead runs a copy from /tmp/lead-cc/bin, outside any checkout (pipeline-q.sh names the clone the same way).
git_dir=${CR_GIT_DIR:-$(cd "$(dirname "$0")" 2>/dev/null && git rev-parse --show-toplevel 2>/dev/null || git rev-parse --show-toplevel 2>/dev/null || true)}
[ -n "$git_dir" ] || { git_dir=${MERGE_MAIN_CLONE:-$HOME/Developer/manut-ai}; [ -d "$git_dir" ] || git_dir=""; }
# One folder holds the ask markers and the merge verdicts: CR_ASKED_DIR, else the queue's own, else /tmp/lead-cc, so a
# queue folder set alone is not left with markers written to a folder that may not exist (CodeRabbit on #605).
verdicts="${CR_ASKED_DIR:-${MERGE_QUEUE_DIR:-/tmp/lead-cc}}"
verdicts="${verdicts%/}"
[ -n "$verdicts" ] || verdicts="/"
ensure_verdicts_dir() {
  if [ -L "$verdicts" ]; then
    echo "cr-state.sh: refusing symlink marker folder $verdicts" >&2
    return 1
  fi
  if [ ! -d "$verdicts" ]; then
    mkdir -p -m 700 "$verdicts" || { echo "cr-state.sh: could not create marker folder $verdicts" >&2; return 1; }
  fi
  if [ -L "$verdicts" ] || [ ! -O "$verdicts" ]; then
    echo "cr-state.sh: marker folder $verdicts must be a directory owned by this user" >&2
    return 1
  fi
}
mark="$verdicts/cr-asked-$pr-$head"
settled=""
if [ "${CR_MERGE_CHECK:-1}" = 1 ]; then
  for oid in $(jq -r '[.data.repository.pullRequest.commits.nodes[]?.commit] as $cs
      | ([$cs | to_entries[] | select(.value.parents.totalCount < 2) | .key] | last // -1) as $real
      | [$cs | to_entries[] | select(.key > $real) | .value.oid] | reverse | .[]' <<< "$data"); do
    kept="$verdicts/cr-merge-$oid"
    # Only a whole verdict is used: the sweep and the queue share this file, and a value that is not exactly one of the
    # two (empty, half written) is a miss that is worked out again (CodeRabbit on #605).
    verdict=""
    if [ -f "$kept" ]; then verdict=$(cat "$kept" 2>/dev/null || true); fi
    case "$verdict" in clean|settled) ;; *) verdict="" ;; esac
    if [ -z "$verdict" ]; then
      verdict=settled
      if [ -n "$git_dir" ]; then
        git -C "$git_dir" cat-file -e "$oid^{commit}" 2>/dev/null || git -C "$git_dir" fetch -q origin "refs/pull/$pr/head" 2>/dev/null || true
        if git -C "$git_dir" cat-file -e "$oid^{commit}" 2>/dev/null &&
           out=$(git -C "$git_dir" show --remerge-diff --format= "$oid" -- . ':(exclude)*.md' ':(exclude)pnpm-lock.yaml' ':(exclude)*/i18n/snapshot/*' 2>/dev/null); then
          [ -n "$out" ] || verdict=clean
          # Written whole to a file of its own, then renamed into place, so no reader sees it half written.
          if ensure_verdicts_dir 2>/dev/null && tmp=$(mktemp "$verdicts/.cr-merge-XXXXXX" 2>/dev/null); then
            { echo "$verdict" > "$tmp" && mv -f "$tmp" "$kept"; } 2>/dev/null || rm -f "$tmp"
          fi
        fi
      fi
    fi
    if [ "$verdict" = settled ]; then settled=$oid; break; fi
  done
fi
# A "No actionable comments" or "already reviewed" comment names no commit, so its time alone proves nothing: a commit
# made at 08:00 and pushed at 08:10 is older than a reply of 08:05 to the commit before it. It counts only when written
# after this head was asked about (the marker's time), the one moment known to follow the push (CodeRabbit on #605).
asked_at=""
if [ -e "$mark" ]; then asked_at=$(date -u -r "$mark" '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || true); fi
reviewed=$(jq --arg bot "$bot" --arg settled "$settled" --arg asked "$asked_at" '
  .data.repository.pullRequest as $p
  | [($p.first.nodes // [])[], ($p.comments.nodes // [])[] | select(.author.login == $bot)] as $said
  | [($p.commits.nodes // [])[] | .commit] as $cs
  | ([$said[] | select(.body | test("No actionable comments|Already reviewed the last commit"; "i"))
       | select($asked != "" and (.createdAt // "") >= $asked)]) as $quiet
  | [$p.reviews.nodes[] | select(.author.login == $bot and ((.body // "") | length) > 0)] as $reviews
  | if ($cs | length) == 0 then ($reviews | length) + ($quiet | length)
    else
      ([$cs | to_entries[] | select(.value.parents.totalCount < 2 or .value.oid == $settled) | .key] | last) as $real
      | ([$cs | to_entries[] | select(.value.parents.totalCount < 2) | .key] | last) as $nonmerge
      | ([$reviews[] | .commit.oid // empty]
         + [$said[] | .body | scan("Last reviewed commit: `?([0-9a-f]{7,40})") | .[0]]
         + [$said[] | .body | scan("\"coveredCommitId\":\"([0-9a-f]{7,40})\"") | .[0]]) as $oids
      # A history of merges only counts as reviewed only once CodeRabbit has reviewed something, since a merge can carry
      # an edit of its own (CodeRabbit on #605). When the page holds merges only and older commits lie beyond it, the
      # newest real commit is not in view, so only a review of the head itself counts (CodeRabbit on #605).
      | ($p.commits.totalCount // ($cs | length)) as $total
      # The page-only-merges rule is tested on the newest real commit, not on a settled merge: a settled merge that is in
      # view says nothing about whether the newest real commit, beyond the page, was reviewed (CodeRabbit on #605).
      | if $nonmerge == null and $total > ($cs | length) then
          ($cs | last) as $h
          | (if any($oids[]; . as $r | $h.oid | startswith($r)) or ($quiet | length) > 0
             then 1 else 0 end)
        elif $real == null then (if ($oids | length) + ($quiet | length) > 0 then 1 else 0 end)
        else
          ([$cs | to_entries[] | .value.oid as $o | select(any($oids[]; . as $r | $o | startswith($r))) | .key] | max // -1) as $seen
          | if $seen >= $real then 1
            elif ($quiet | length) > 0 then 1
            else 0 end
        end
    end' <<< "$data")
# Still reviewing means a "Currently processing" or "review in progress" comment of CodeRabbit's that changed after the
# newest commit that is not a merge, and within the last CR_PENDING_MINUTES (30). Its summary comment is edited in place
# and can keep those words long after it stopped, which would hold a pull request at "pending" with nothing ever asked
# (CodeRabbit on #605). A "Review limit reached" / "rate limited by coderabbit.ai" notice means CodeRabbit refused to
# review this head rather than working on it, so it never counts as pending (item 376).
processing=$(jq --arg bot "$bot" --arg settled "$settled" --argjson mins "${CR_PENDING_MINUTES:-30}" '
  .data.repository.pullRequest as $p
  | ([($p.commits.nodes // [])[] | .commit | select(.parents.totalCount < 2 or .oid == $settled) | .committedDate] | last // "") as $since
  | [($p.first.nodes // [])[], ($p.comments.nodes // [])[] | select(.author.login == $bot)] as $said
  | ([$said[]
      | select((.body // "") | test("Review limit reached|rate limited by coderabbit\\.ai"; "i"))
      | (.updatedAt // .createdAt // "")
      | select(. != "" and . >= $since)] | max // "") as $limited_at
  | [$said[]
     | select(((.body // "") | test("Review limit reached|rate limited by coderabbit\\.ai"; "i")) | not)
     | select((.body // "") | test("Currently processing new changes|review in progress"; "i"))
     | (.updatedAt // .createdAt // "") as $at
     | select($at != "" and $at >= $since and ($limited_at == "" or $at > $limited_at) and (now - ($at | fromdateiso8601)) < $mins * 60)] | length' <<< "$data")
open=$(jq --arg bot "$bot" '[.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not) | select(.isOutdated | not) |
  select(.comments.nodes[0].author.login == $bot)] | length' <<< "$data")
on_head=$(jq --arg h "$head" --arg bot "$bot" '[.data.repository.pullRequest.reviews.nodes[] | select(.author.login == $bot) |
  select(((.body // "") | length) > 0) | select(.commit.oid == $h)] | length' <<< "$data")
if [ "$on_head" -eq 0 ] && [ "$processing" -gt 0 ]; then echo pending
elif [ "$reviewed" -eq 0 ]; then
  if [ "$ask" = 1 ]; then
    # Refuse symlinks/unowned folders before reading or writing any marker, and create a missing folder after a reboot (item 376).
    ensure_verdicts_dir || exit 1
    # CodeRabbit drops an ask past its hourly limit ("Rate Limit Exceeded ... Send it again after <time> UTC", or the
    # summary notice "Review limit reached ... Next included review available in <duration>") and never comes back to
    # it, so an ask it refused is sent again once that time has passed (item 376).
    again=$(jq -r --arg bot "$bot" '[.data.repository.pullRequest.comments.nodes[] | select(.author.login == $bot)] | last |
      .body // "" | select(test("Rate Limit Exceeded")) | capture("after \\*\\*(?<t>[0-9-]+ [0-9:]+) UTC") | .t' <<< "$data" 2>/dev/null)
    if [ -n "$again" ] && [ -e "$mark" ]; then
      [ "$(date -u '+%Y-%m-%d %H:%M:%S')" \> "$again" ] && rm -f "$mark"
    fi
    if [ -e "$mark" ] && [ -n "$asked_at" ]; then
      limit_ready=$(jq -r --arg bot "$bot" --arg asked "$asked_at" '
        .data.repository.pullRequest as $p
        | [($p.first.nodes // [])[], ($p.comments.nodes // [])[]
           | select(.author.login == $bot)
           | select((.body // "") | test("Review limit reached|rate limited by coderabbit\\.ai"; "i"))
           | (.updatedAt // .createdAt // "") as $at
           | select($at != "" and $at >= $asked)
           | {at: $at, body: (.body // "")}]
        | sort_by(.at) | last // empty
        | (([.body | capture("available in[^.\n]*?(?<h>[0-9]+)[ \t]+hours?"; "i").h] | first) // "0" | tonumber) as $h
        | (([.body | capture("available in[^.\n]*?(?<m>[0-9]+)[ \t]+minutes?"; "i").m] | first) // "0" | tonumber) as $m
        | (([.body | capture("available in[^.\n]*?(?<s>[0-9]+)[ \t]+seconds?"; "i").s] | first) // "0" | tonumber) as $s
        | (if ($h + $m + $s) > 0 then ($h * 3600 + $m * 60 + $s) else 3600 end) as $wait
        | if now >= ((.at | fromdateiso8601) + $wait) then "yes" else "no" end' <<< "$data" 2>/dev/null || true)
      [ "$limit_ready" = "yes" ] && rm -f "$mark"
    fi
    # The marker is made before the ask, so its time is earlier than any reply posted while the call runs; made after, it
    # would reject that reply as older than the ask and block the head. A failed ask removes it, so the next run asks
    # again (CodeRabbit on #727).
    if [ ! -e "$mark" ]; then
      touch "$mark"
      # An interrupt while gh waits would leave a marker for an ask that never went out and block this head, so a signal
      # removes it too (CodeRabbit on #727).
      trap 'rm -f "$mark"; exit 130' INT TERM HUP
      gh pr comment "$pr" --repo "$repo" --body "@coderabbitai review" > /dev/null || { rm -f "$mark"; echo "could not ask CodeRabbit to review #$pr" >&2; exit 1; }
      trap - INT TERM HUP
    fi
  fi
  echo none
elif [ "$open" -gt 0 ]; then echo "open $open"
else echo clean
fi
