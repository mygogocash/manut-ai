// A stand-in for gh in the tests of the lead's merge scripts (item-pr.test.mjs beside it, and
// .github/scripts/lead-merge.test.mjs and auto-merge.test.mjs). First on PATH, it answers from canned JSON in its own
// folder and records every call, so no test reaches GitHub. It knows only the calls these scripts make; any other exits
// 3 with "unexpected gh", which fails the test that made it.
//
//   api repos/<repo>/pulls?head=...            the n-th read answers open-<n>.json when there is one, else open.json
//   api repos/<repo>/pulls?base=<B>&...        the pull requests stacked on B (item 299f): answers based-<B>.json, with
//                                              each / in B as _, else none; fails when based.fail exists
//   api -X PATCH repos/<repo>/pulls/<N> ...    a change of N's base: fails when retarget-<N>.fail exists
//   api repos/<repo>/pulls/<N>                 the k-th read of N answers pr-<N>-<k>.json when there is one, else
//                                              pr-<N>.json; with a file named hint, it first writes gh 2.106's
//                                              "gh event listen" hint block to stderr, as the real gh does
//   api -X POST repos/<repo>/pulls ...         answers created.json, or fails as gh does for a 422 when create.fail
//                                              exists
//   api -X POST repos/<repo>/issues/<N>/comments ...   fails when comment.fail, and runs on-comment first exists
//   api repos/<repo>/actions/workflows/ci.yml/runs?...   answers ci-runs.json, or no run
//   api -X POST repos/<repo>/actions/workflows/ci.yml/dispatches ...   fails when dispatch.fail exists
//   api user                                   answers user.json (ME, the account the scripts act as), or fails when
//                                              user.fail exists
//   pr ready <N> --repo <repo>                 fails when ready.fail exists; given a lead worktree, it first writes that
//                                              worktree's HEAD to lead-at-ready, so a test sees it came before the merge,
//                                              and then runs on-ready when it exists: a test's own commands for what
//                                              happens while GitHub is asked, such as the lead's worktree changing branch
//   pr view <N> --json state ...              answers MERGED, CLOSED or OPEN from pr-<N>.json (as setPull writes it),
//                                              and its base as baseRefName, or fails when there is none (the merge
//                                              queue, 299e and 299f)
//   api graphql ... -F pr=<N> ...              cr-state.sh's read of CodeRabbit on N: answers cr-<N>.json (setReview),
//                                              else one review of the head and no thread (clean); fails when cr-<N>.fail
//                                              exists (the merge queue, 299e). It first runs on-cr-<N> once when that
//                                              exists: a test's own commands for what happens while CodeRabbit is read,
//                                              such as a push to the branch; after-cr-<N> runs once after the answer,
//                                              and a default answer names the head of pr-<N>.json
//   pr comment <N> --repo <repo> --body ...    cr-state.sh --ask's "@coderabbitai review"; fails when comment.fail
//                                              exists
//   auth token                                 fails, so the scripts keep the made-up GH_TOKEN the tests give
//   run list [--branch B] [--commit S] [--event E] ...   answers the runs in runs.json (each with databaseId, attempt,
//                                              event, status, conclusion, headBranch, headSha and optional jobs) that
//                                              match the filters given, newest first as listed (the merge queue, 299c)
//   run view <id> ...                          answers run-<id>.json, else that run from runs.json with its jobs
//                                              (none when it lists none); fails when neither has it
//   run cancel <id> ..., run rerun <id> ...    succeed; the calls record them
//   workflow run ci.yml ...                    fails when dispatch.fail exists
// --jq is applied with jq, as gh applies it.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const REPO = "mygogocash/manut-ai";
/** The account the scripts act as, made up: `gh api user` answers it, and opens every pull request pullState makes. */
export const ME = "lead-account";

// Arguments are kept apart by \x1f and calls by \x1e, so a pull request's body with its new lines is recorded whole.
const GH = String.raw`#!/bin/bash
d=$(cd "$(dirname "$0")" && pwd)
printf '%s\037' "$@" >> "$d/calls"; printf '\036' >> "$d/calls"
q=""; prev=""
for a in "$@"; do [ "$prev" = "--jq" ] && q=$a; prev=$a; done
answer() { if [ -n "$q" ]; then jq -r "$q" < "$1"; else cat "$1"; fi; }
count_read() { local n; n=$(cat "$d/$1" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$d/$1"; echo "$n"; }
repo=mygogocash/manut-ai
# --paginate only asks for every page; the stand-in has one page, and the call is recorded above with the flag, so a test
# can require it.
if [ "$1" = api ] && [ "$2" = --paginate ]; then shift 2; set -- api "$@"; fi
case "$1 $2" in
  "auth token") exit 1 ;;
  "pr view")
    [ -f "$d/pr-$3.json" ] || exit 1
    jq '{state: (if .merged then "MERGED" elif .state == "open" then "OPEN" else "CLOSED" end), baseRefName: .base.ref}' "$d/pr-$3.json" > "$d/pr-viewed.json"
    answer "$d/pr-viewed.json" ;;
  "api graphql")
    num=$(printf '%s\n' "$@" | sed -n 's/^pr=//p')
    [ -f "$d/on-cr-$num" ] && { bash "$d/on-cr-$num"; rm -f "$d/on-cr-$num"; }
    [ -f "$d/cr-$num.fail" ] && { echo "gh: Something went wrong (HTTP 502)" >&2; exit 1; }
    f="$d/cr-$num.json"
    [ -f "$f" ] || { f="$d/cr-clean.json"; printf '%s' '{"data":{"repository":{"pullRequest":{"headRefOid":"h","reviews":{"nodes":[{"author":{"login":"coderabbitai"},"commit":{"oid":"h"},"body":"## Actionable comments"}]},"comments":{"nodes":[]},"first":{"nodes":[]},"reviewThreads":{"nodes":[]}}}}}' > "$f"; }
    # The default answer is about whatever head the test's pull request has now (pr-<N>.json), so a verdict bound to a head
    # with --head can be tested. The stand-in's own head "h" stands for it in a setReview file too; a file that names real commits is served as it is.
    sha=$(jq -r '.head.sha // empty' "$d/pr-$num.json" 2>/dev/null || true)
    if [ -n "$sha" ]; then
      jq --arg s "$sha" 'walk(if . == "h" then $s else . end)' "$f" > "$d/cr-served-$num.json"; f="$d/cr-served-$num.json"
    fi
    answer "$f"
    # after-cr-<N> runs once after the answer: what happens to the branch after CodeRabbit was read.
    [ -f "$d/after-cr-$num" ] && { bash "$d/after-cr-$num"; rm -f "$d/after-cr-$num"; }
    exit 0 ;;
  "api user")
    [ -f "$d/user.fail" ] && { echo "gh: Bad credentials (HTTP 401)" >&2; exit 1; }
    answer "$d/user.json" ;;
  "pr comment")
    [ -f "$d/on-comment" ] && bash "$d/on-comment"
    [ -f "$d/comment.fail" ] && { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
    exit 0 ;;
  "pr ready")
    [ -f "$d/lead" ] && git -C "$(cat "$d/lead")" rev-parse HEAD > "$d/lead-at-ready"
    [ -f "$d/on-ready" ] && bash "$d/on-ready"
    [ -f "$d/ready.fail" ] && exit 1
    exit 0 ;;
  "api -X")
    case "$4" in
      "repos/$repo/pulls")
        [ -f "$d/create.fail" ] && { echo "gh: Validation Failed (HTTP 422)" >&2; exit 1; }
        answer "$d/created.json" ;;
      "repos/$repo/issues/"*"/comments")
        [ -f "$d/comment.fail" ] && { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
        exit 0 ;;
      "repos/$repo/actions/workflows/ci.yml/dispatches")
        [ -f "$d/dispatch.fail" ] && { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
        exit 0 ;;
      "repos/$repo/pulls/"*)
        [ "$3" = PATCH ] || { echo "unexpected gh $*" >&2; exit 3; }
        [ -f "$d/retarget-$(basename "$4").fail" ] && { echo "gh: Validation Failed (HTTP 422)" >&2; exit 1; }
        exit 0 ;;
      *) echo "unexpected gh $*" >&2; exit 3 ;;
    esac ;;
  "api repos/$repo/pulls?base="*)
    [ -f "$d/based.fail" ] && { echo "gh: Something went wrong (HTTP 502)" >&2; exit 1; }
    b=$(printf '%s' "$2" | sed 's/.*base=//; s/&.*//' | tr / _); f="$d/based-$b.json"
    [ -f "$f" ] || f="$d/based-none.json"; [ -f "$f" ] || printf '[]' > "$f"; answer "$f" ;;
  "api repos/$repo/pulls?"*)
    n=$(count_read reads); f="$d/open-$n.json"; [ -f "$f" ] || f="$d/open.json"; answer "$f" ;;
  "api repos/$repo/actions/workflows/ci.yml/runs?"*)
    f="$d/ci-runs.json"; [ -f "$f" ] || printf '%s' '{"workflow_runs":[]}' > "$f"; answer "$f" ;;
  "api repos/$repo/pulls/"*)
    # gh 2.106's hint after a read of a pull request, on stderr, while the test's hint file exists.
    [ -f "$d/hint" ] && printf 'hint: if you need to wait for this pull request to be reviewed, merged, or closed before continuing, use this instead of polling:\n    gh event listen --resource https://github.com/%s/pull/N\n  - It prints the first event as a JSON line on stdout and exits.\n' "$repo" >&2
    num=$(basename "$2"); k=$(count_read "reads-$num"); f="$d/pr-$num-$k.json"; [ -f "$f" ] || f="$d/pr-$num.json"; answer "$f" ;;
  "run list")
    [ -f "$d/runs.json" ] || printf '[]' > "$d/runs.json"
    br=""; sha=""; ev=""; prev=""
    for a in "$@"; do case "$prev" in --branch) br=$a ;; --commit) sha=$a ;; --event) ev=$a ;; esac; prev=$a; done
    B="$br" S="$sha" E="$ev" jq '[.[] | select((env.B == "" or .headBranch == env.B) and (env.S == "" or .headSha == env.S)
      and (env.E == "" or .event == env.E))]' "$d/runs.json" > "$d/runs-listed.json"
    answer "$d/runs-listed.json" ;;
  "run view")
    f="$d/run-$3.json"
    if [ ! -f "$f" ]; then
      f="$d/run-viewed.json"
      jq --argjson id "$3" '[.[] | select(.databaseId == $id)][0] // empty | {status, conclusion, jobs: (.jobs // [])}' \
        "$d/runs.json" > "$f" 2>/dev/null
      [ -s "$f" ] || exit 1
    fi
    answer "$f" ;;
  "run cancel"|"run rerun") exit 0 ;;
  "workflow run") [ -f "$d/dispatch.fail" ] && exit 1; exit 0 ;;
  *) echo "unexpected gh $*" >&2; exit 3 ;;
esac
`;

/** Makes the stand-in in `dir`, with no open pull request and #41 as the one a POST opens; returns `dir`. */
export function standInGh(dir, { lead } = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "gh"), GH);
  chmodSync(join(dir, "gh"), 0o755);
  setOpen(dir, []);
  writeFileSync(join(dir, "created.json"), JSON.stringify({ number: 41, html_url: `https://github.com/${REPO}/pull/41` }));
  writeFileSync(join(dir, "user.json"), JSON.stringify({ login: ME }));
  if (lead) writeFileSync(join(dir, "lead"), lead);
  return dir;
}

/** An open pull request as GitHub's REST API lists it, with only the fields the scripts read. */
export const pullRequest = ({ number = 41, base = "alpha", branch = "feat/x", sha, draft = false, from = REPO } = {}) => ({
  number, draft, html_url: `https://github.com/${REPO}/pull/${number}`, base: { ref: base }, head: { ref: branch, sha, repo: { full_name: from } },
});

/** One pull request as GitHub's REST API reads it, with the fields delete-merged.sh reads: merged by default, and
 *  opened by ME unless `by` says who. */
export const pullState = ({ merged = true, open = false, base = "alpha", branch = "feat/x", sha, from = REPO, by = ME } = {}) => ({
  merged, state: open ? "open" : "closed", base: { ref: base }, head: { ref: branch, sha, repo: { full_name: from } }, user: { login: by },
});

/** What the read of a branch's open pull requests answers (only its `read`-th time, when given). */
export const setOpen = (dir, list, read) => writeFileSync(join(dir, read ? `open-${read}.json` : "open.json"), JSON.stringify(list));

/** The open pull requests stacked on `branch` (item 299f), as GitHub's REST API lists them: numbers, each based on it. */
export const setBased = (dir, branch, numbers) =>
  writeFileSync(join(dir, `based-${branch.replaceAll("/", "_")}.json`), JSON.stringify(numbers.map((number) => ({ number, base: { ref: branch } }))));

/** What the read of one pull request answers (only its `read`-th time, when given). */
export const setPull = (dir, number, pr, read) =>
  writeFileSync(join(dir, read ? `pr-${number}-${read}.json` : `pr-${number}.json`), JSON.stringify(pr));

/** What cr-state.sh reads of CodeRabbit on pull request `number`: reviewed with `open` threads of its still open, or,
 *  with `pending`, still reviewing a head it has not reviewed. `commits` (oldest first, each { oid, merge, at }), `reviews`
 *  (each { oid, body }, a thread reply having an empty body) and `comments` (each { body, at }) describe the head's history
 *  for the rule that a review must cover the newest commit that is not a merge; without them the head "h" is reviewed.
 *  `total` is how many commits the pull request has, when more than the page of `commits` shows. */
export const setReview = (dir, number, { open = 0, pending = false, commits, reviews, comments, first, total } = {}) => {
  const bot = { login: "coderabbitai" };
  const mapComment = (c) => ({ author: bot, body: c.body, createdAt: c.at ?? "2026-12-06T00:00:00Z", updatedAt: c.updatedAt ?? c.at ?? "2026-12-06T00:00:00Z" });
  const said = (comments ?? []).map(mapComment);
  const firstSaid = (first ?? []).map(mapComment);
  // A "still reviewing" comment counts only while it is recent, so the stand-in's is written now, to the second.
  const justNow = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const pr = {
    headRefOid: commits ? commits[commits.length - 1].oid : "h",
    commits: { totalCount: total ?? (commits ?? []).length, nodes: (commits ?? []).map((c) => ({ commit: { oid: c.oid, committedDate: c.at ?? "2026-12-06T00:00:00Z", parents: { totalCount: c.merge ? 2 : 1 } } })) },
    reviews: { nodes: reviews ? reviews.map((r) => ({ author: bot, commit: { oid: r.oid }, body: r.body ?? "" }))
      : pending ? [] : [{ author: bot, commit: { oid: "h" }, body: "## Actionable comments" }] },
    comments: { nodes: [...said, ...(pending ? [{ author: bot, body: "Currently processing new changes in this PR.", createdAt: justNow, updatedAt: justNow }] : [])] },
    first: { nodes: firstSaid },
    reviewThreads: { nodes: Array.from({ length: open }, () => ({ isResolved: false, isOutdated: false, comments: { nodes: [{ author: bot }] } })) },
  };
  writeFileSync(join(dir, `cr-${number}.json`), JSON.stringify({ data: { repository: { pullRequest: pr } } }));
};

/** Every call so far, each as its list of arguments; a stand-in ci-wait.sh may add its own as ["ci-wait", ...]. */
export const ghCalls = (dir) =>
  existsSync(join(dir, "calls"))
    ? readFileSync(join(dir, "calls"), "utf8").split("\x1e").filter((c) => c !== "").map((c) => c.split("\x1f").slice(0, -1))
    : [];
