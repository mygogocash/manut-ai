#!/bin/bash
# Waits (REST only, so GitHub's GraphQL budget is untouched) for the first of these events and prints it:
#   head:<pr>:<sha8>   the pull request's head moved off <sha8> (a CodeRabbit "fix comments" commit, or a push)
#   review:<pr>        CodeRabbit has submitted at least one review of the pull request
#   since:<pr>:<time>  CodeRabbit reviewed (a review, or its summary comment) after <time>, ISO like 2026-12-03T23:10:00Z
# Usage: cr-events.sh <event>...
end=$(( $(date -u +%s) + 6600 ))
echo "watching from $(date -u +%H:%M:%S)Z: $*"
while [ "$(date -u +%s)" -lt "$end" ]; do
  for e in "$@"; do
    IFS=: read -r kind pr sha <<<"$e"
    case "$kind" in
      head) now=$(gh api "repos/mygogocash/manut-ai/pulls/$pr" --jq '.head.sha[0:8]' 2>/dev/null)
            [ -n "$now" ] && [ "$now" != "$sha" ] && { echo "#$pr has a new head $now (was $sha)"; exit 0; } ;;
      since) r=$(gh api "repos/mygogocash/manut-ai/pulls/$pr/reviews" --jq "[.[] | select(.user.login|test(\"coderabbit\")) | select(.submitted_at > \"$sha\")] | length" 2>/dev/null)
            c=$(gh api "repos/mygogocash/manut-ai/issues/$pr/comments" --jq "[.[] | select(.user.login|test(\"coderabbit\")) | select(.created_at > \"$sha\") | select(.body|test(\"No actionable comments were generated|Actionable comments posted\"))] | length" 2>/dev/null)
            [ "${r:-0}" -gt 0 ] || [ "${c:-0}" -gt 0 ] && { echo "#$pr: CodeRabbit reviewed after $sha"; exit 0; } ;;
      review) r=$(gh api "repos/mygogocash/manut-ai/pulls/$pr/reviews" --jq '[.[] | select(.user.login|test("coderabbit"))] | length' 2>/dev/null)
            [ "${r:-0}" -gt 0 ] && { echo "#$pr: CodeRabbit reviewed"; exit 0; }
            # with nothing to say, CodeRabbit posts a plain comment ("No actionable comments were generated"), not a review
            c=$(gh api "repos/mygogocash/manut-ai/issues/$pr/comments" --jq '[.[] | select(.user.login|test("coderabbit")) | select(.body|test("No actionable comments were generated|Actionable comments posted"))] | length' 2>/dev/null)
            [ "${c:-0}" -gt 0 ] && { echo "#$pr: CodeRabbit reviewed (no actionable comments)"; exit 0; } ;;
    esac
  done
  sleep 120
done
echo "nothing changed"
