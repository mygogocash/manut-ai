#!/bin/bash
# Resolves the named review threads (after the lead checked each answer). Usage: resolve.sh <thread id>...
for t in "$@"; do
  gh api graphql -f query='mutation($t:ID!){resolveReviewThread(input:{threadId:$t}){thread{isResolved}}}' -f t="$t" --jq '"\(.data.resolveReviewThread.thread.isResolved) '"$t"'"'
done
