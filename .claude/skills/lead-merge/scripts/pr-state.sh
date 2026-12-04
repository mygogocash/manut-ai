#!/bin/bash
# A pull request's head, its checks, and every open review thread with its first comment's headline and its latest reply.
# Usage: pr-state.sh <pr>
n=${1:?pr}
printf '#%s ' "$n"
gh api graphql -f query='
query($n:Int!){ repository(owner:"mygogocash",name:"manut-ai"){ pullRequest(number:$n){
  headRefOid isDraft mergeable
  commits(last:1){ nodes{ commit{ statusCheckRollup{ state } } } }
  reviewThreads(first:100){ nodes{ id isResolved isOutdated path line
    first: comments(first:1){ totalCount nodes{ author{ login } body } } last: comments(last:1){ nodes{ author{ login } body } } } }
}}}' -F n="$n" --jq '.data.repository.pullRequest as $p |
  "head \($p.headRefOid[0:8]) checks \($p.commits.nodes[0].commit.statusCheckRollup.state // "none") mergeable \($p.mergeable) draft \($p.isDraft)",
  ($p.reviewThreads.nodes[] | select(.isResolved|not) |
    "--- \(.id) \(.path):\(.line // "-") outdated=\(.isOutdated) comments=\(.first.totalCount)\n  first: \(.first.nodes[0].body | gsub("<[^>]+>";"") | gsub("\\*\\*";"") | gsub("\n+";" ") | .[0:200])\n  last (\(.last.nodes[0].author.login)): \(.last.nodes[0].body | gsub("<[^>]+>";"") | gsub("\n+";" ") | .[0:400])")'
