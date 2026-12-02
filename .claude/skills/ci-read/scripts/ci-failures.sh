#!/bin/bash
# The newest CI run of the working branch: what it ran, what failed, and the failing tests' own lines.
# Usage: ci-failures.sh [<commit prefix>]      (no argument: the newest run on alpha that a push or a person started)
# alpha is the working branch since 2 Dec 2026 (the lead-merge skill's item-pr.sh names it); pilot/week-1 is frozen.
# It reads job logs through the API, which works while the run is still going; `gh run view --log` does not.
# A failing browser spec fails the run since item 126 (26 Nov 2026); an older green run can still hold failed specs,
# and they show here too.
set -u
repo=mygogocash/manut-ai
export GH_TOKEN="$(gh auth token --user KunanonJ)"
want=${1:-}
# The prefix goes into jq's program as it is, so only hex digits are taken.
case "$want" in *[!0-9a-f]*) echo "a commit prefix is hex digits, such as 7ef8505"; exit 2 ;; esac
# A run a push started, or a person (gh workflow run ci.yml --ref alpha, the way to check alpha while ci.yml runs nothing
# on its pushes), as ci-wait.sh counts; never a pull request's, which skips every job. The newest comes first.
id=$(gh run list --repo $repo --workflow CI --branch alpha --limit 15 --json databaseId,headSha,event \
  --jq "[.[] | select((.event == \"push\" or .event == \"workflow_dispatch\") and (.headSha | startswith(\"$want\")))][0].databaseId")
[ -n "$id" ] && [ "$id" != "null" ] || { echo "no CI run on alpha that a push or a person started found for '$want'"; exit 1; }
gh run view "$id" --repo $repo --json headSha,status,conclusion,jobs \
  --jq '"\(.headSha[0:7]): \(.status) \(.conclusion // "-")", (.jobs[] | select(.conclusion != "success") | "  \(.name): \(.status) \(.conclusion // "-")")'
for job in $(gh run view "$id" --repo $repo --json jobs --jq '.jobs[] | select(.conclusion == "failure") | .databaseId'); do
  name=$(gh run view "$id" --repo $repo --json jobs --jq ".jobs[] | select(.databaseId == $job) | .name")
  echo "--- $name"
  curl -sL --max-time 90 -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$repo/actions/jobs/$job/logs" | sed 's/\x1b\[[0-9;]*m//g' |
    grep -E " ✘ | × | FAIL |Error: |^.{28} +[0-9]+ (failed|flaky)|test result: FAILED|panicked at|error(\[|:)" | cut -c30-260 | sort -u | head -20
done
