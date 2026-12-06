#!/bin/bash
# CodeRabbit's word on one pull request, so the lead queues an item on its review instead of reviewing it by hand (the
# owner, 4 Dec 2026: "for code reviewer please use coderabbit to do it so we can focus on building").
# Usage: cr-state.sh <pr> [--ask]
# Prints one line:
#   none        CodeRabbit has not reviewed the head yet (with --ask, a draft is asked to with "@coderabbitai review",
#               since CodeRabbit skips drafts by itself; asked at most once a head)
#   pending     CodeRabbit says it is still reviewing
#   clean       reviewed, and no thread of CodeRabbit's is left open
#   open <n>    reviewed, and n of CodeRabbit's threads are open: hand them to a helper to fix or answer, then ask again
set -eu
pr=${1:?usage: cr-state.sh <pr> [--ask]}
repo=${REPO:-mygogocash/manut-ai}
owner=${repo%%/*}; name=${repo#*/}
data=$(gh api graphql -F owner="$owner" -F name="$name" -F pr="$pr" -f query='
query($owner:String!,$name:String!,$pr:Int!){repository(owner:$owner,name:$name){pullRequest(number:$pr){
  headRefOid
  reviews(last:50){nodes{author{login} commit{oid}}}
  comments(last:30){nodes{author{login} body}}
  first: comments(first:50){nodes{author{login} body}}
  reviewThreads(first:100){nodes{isResolved isOutdated comments(first:1){nodes{author{login}}}}}}}}')
head=$(jq -r '.data.repository.pullRequest.headRefOid' <<< "$data")
# CodeRabbit's account, by its exact login: an account whose name only contains "coderabbit" is not CodeRabbit, and its
# words never count as a review (CodeRabbit on #568).
bot=${CODERABBIT_LOGIN:-coderabbitai}
# A review of any earlier head counts once its threads are settled: CodeRabbit reviews only what is new, and a push of
# nothing but fixes may draw no new review at all.
# CodeRabbit sometimes answers with only a summary comment ("No actionable comments") and no review object, or says it
# "already reviewed the last commit"; either counts as a review, so such a pull request is not left waiting forever. Its
# summary is among the pull request's first comments, which are read as well as the last 30, so it stays counted however
# many comments come after it (CodeRabbit on #568). A comment in both lists is counted twice, which only matters as > 0.
reviewed=$(jq --arg bot "$bot" '([.data.repository.pullRequest.reviews.nodes[] | select(.author.login == $bot)] | length) +
  ([.data.repository.pullRequest.first.nodes[], .data.repository.pullRequest.comments.nodes[] | select(.author.login == $bot) |
    select(.body | test("No actionable comments|Already reviewed the last commit"; "i"))] | length)' <<< "$data")
processing=$(jq --arg bot "$bot" '[.data.repository.pullRequest.comments.nodes[] | select(.author.login == $bot) |
  select(.body | test("Currently processing new changes|review in progress"; "i"))] | length' <<< "$data")
open=$(jq --arg bot "$bot" '[.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not) | select(.isOutdated | not) |
  select(.comments.nodes[0].author.login == $bot)] | length' <<< "$data")
on_head=$(jq --arg h "$head" --arg bot "$bot" '[.data.repository.pullRequest.reviews.nodes[] | select(.author.login == $bot) |
  select(.commit.oid == $h)] | length' <<< "$data")
if [ "$on_head" -eq 0 ] && [ "$processing" -gt 0 ]; then echo pending
elif [ "$reviewed" -eq 0 ]; then
  if [ "${2:-}" = "--ask" ]; then
    mark="/tmp/lead-cc/cr-asked-$pr-$head"
    # CodeRabbit drops an ask past its hourly limit of chat messages ("Rate Limit Exceeded ... Send it again after <time>
    # UTC") and never comes back to it, so an ask it refused is sent again once that time has passed.
    again=$(jq -r --arg bot "$bot" '[.data.repository.pullRequest.comments.nodes[] | select(.author.login == $bot)] | last |
      .body // "" | select(test("Rate Limit Exceeded")) | capture("after \\*\\*(?<t>[0-9-]+ [0-9:]+) UTC") | .t' <<< "$data" 2>/dev/null)
    if [ -n "$again" ] && [ -e "$mark" ]; then
      [ "$(date -u '+%Y-%m-%d %H:%M:%S')" \> "$again" ] && rm -f "$mark"
    fi
    [ -e "$mark" ] || { gh pr comment "$pr" --repo "$repo" --body "@coderabbitai review" > /dev/null && touch "$mark"; }
  fi
  echo none
elif [ "$open" -gt 0 ]; then echo "open $open"
else echo clean
fi
