#!/usr/bin/env python3
"""Pulls CodeRabbit's findings from the repository's pull requests into one JSON-lines file, so cr-stats.py can count
what CodeRabbit flags here and the rules in .claude/rules/ can follow it (the owner, 6 Dec 2026: learn how CodeRabbit
reviews so the code is written to its standard).

Usage: cr-pull.py <out.jsonl> [--repo owner/name] [--base alpha] [--max 400] [--merged] [--since TIME] [--before TIME]

--merged reads merged pull requests only, whose rounds are final, and --since stops at the first one created before a
UTC time (YYYY-MM-DDTHH:MM[:SS]Z) or the start of a day (YYYY-MM-DD): together they measure what was written after a
change to the rules (`--merged --since <the time it merged>`). A day alone would let in pull requests opened earlier
that day, before the change (CodeRabbit on #603). --before leaves out the pull requests created at or after a time, so a
baseline covers only the period before the rules (`--merged --before <the time they merged>`). It does not freeze the
baseline: a pull request created before that time is counted once it merges (CodeRabbit on #727).

Each line is one finding: {"kind": "thread", ...} for an inline thread whose first comment is CodeRabbit's (with the
replies that are not CodeRabbit's), or {"kind": "review", ...} for the body of one of CodeRabbit's reviews, which holds
its round's summary. Pull requests are read newest first, 25 to a page, through `gh api graphql`, so the gh login's
own access applies and no token is handled here. A pull request's threads, reviews and a thread's comments are each
paged to the end, so a long one is read whole. The file is written only when every read succeeded (cr_safe.py), so a
failed read leaves the previous one as it was and exits nonzero."""
import argparse
import json
import re
from datetime import datetime
import subprocess
import sys

from cr_safe import write_atomically

BOT = "coderabbitai"
PAGE = "pageInfo{hasNextPage endCursor}"
THREAD = "id isResolved isOutdated path line comments(first:50){" + PAGE + " nodes{author{login} body}}"
REVIEW = "author{login} body"
QUERY = """query($owner:String!,$name:String!,$base:String!,$cursor:String){repository(owner:$owner,name:$name){
 pullRequests(baseRefName:$base,first:25,after:$cursor,orderBy:{field:CREATED_AT,direction:DESC}@STATES@){
 %s
 nodes{number title state createdAt
  reviewThreads(first:100){%s nodes{%s}}
  reviews(first:60){%s nodes{%s}}}}}}""" % (PAGE, PAGE, THREAD, PAGE, REVIEW)
# The rest of one pull request's threads or reviews, or of one thread's comments, after a cursor.
MORE_PR = """query($owner:String!,$name:String!,$pr:Int!,$after:String!){repository(owner:$owner,name:$name){pullRequest(number:$pr){
 %s(first:100,after:$after){%s nodes{%s}}}}}"""
MORE_THREAD = """query($id:ID!,$after:String!){node(id:$id){... on PullRequestReviewThread{
 comments(first:100,after:$after){%s nodes{author{login} body}}}}}""" % PAGE


def cutoff(text):
    """--since in the form GitHub writes createdAt (YYYY-MM-DDTHH:MM:SSZ), so the two compare as strings: a day is its
    first second, and a time without seconds is its minute's first."""
    # strptime takes "2026-1-6" and "10:3Z", so the shape is checked in full first and strptime only checks the calendar
    # (CodeRabbit on #603).
    for shape, form in ((r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", "%Y-%m-%dT%H:%M:%SZ"),
                        (r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z", "%Y-%m-%dT%H:%MZ"), (r"\d{4}-\d{2}-\d{2}", "%Y-%m-%d")):
        if not re.fullmatch(shape, text):
            continue
        try:
            return datetime.strptime(text, form).strftime("%Y-%m-%dT%H:%M:%SZ")
        except ValueError:
            pass
    raise argparse.ArgumentTypeError(f"{text!r} is not YYYY-MM-DD or YYYY-MM-DDTHH:MM[:SS]Z (UTC)")


def gql(query, **fields):
    args = ["gh", "api", "graphql", "-f", f"query={query}"]
    for k, v in fields.items():
        # -F turns an integer-looking value into a JSON number, which a String! variable refuses (a base branch named
        # "2026"), so only the pull request's number, the one Int!, is sent typed (CodeRabbit on #603).
        args += ["-F" if k == "pr" else "-f", f"{k}={v}"]
    return json.loads(subprocess.check_output(args))["data"]


def next_cursor(info, seen):
    """The cursor of the next page, refusing one that is missing or was already read: a page that does not move on
    would be read for ever, and the file never written (CodeRabbit on #603)."""
    cur = info.get("endCursor")
    if not cur or cur in seen:
        print("a page said there was more but gave no new cursor: nothing written", file=sys.stderr)
        sys.exit(1)
    seen.add(cur)
    return cur


def rest(conn, fetch):
    """Every node of a connection: the ones given, then each page after them that `fetch(cursor)` reads."""
    nodes = list(conn["nodes"])
    info = conn.get("pageInfo") or {}
    seen = set()
    while info.get("hasNextPage"):
        page = fetch(next_cursor(info, seen))
        nodes += page["nodes"]
        info = page.get("pageInfo") or {}
    return nodes


def login(node):
    # A deleted account comes back as a null author; it is never CodeRabbit.
    return (node.get("author") or {}).get("login")


def rows(pr, owner, name):
    """The findings of one pull request, as the lines this script writes."""
    def more_pr(field, shape):
        return lambda after: gql(MORE_PR % (field, PAGE, shape), owner=owner, name=name, pr=pr["number"], after=after)["repository"]["pullRequest"][field]
    for t in rest(pr["reviewThreads"], more_pr("reviewThreads", THREAD)):
        c = rest(t["comments"], lambda after, i=t.get("id"): gql(MORE_THREAD, id=i, after=after)["node"]["comments"])
        if not c or login(c[0]) != BOT:
            continue
        yield {"pr": pr["number"], "title": pr["title"], "kind": "thread", "path": t["path"], "resolved": t["isResolved"],
               "outdated": t["isOutdated"], "body": c[0]["body"],
               "replies": [x["body"][:600] for x in c[1:] if login(x) != BOT]}
    for r in rest(pr["reviews"], more_pr("reviews", REVIEW)):
        if login(r) == BOT and r["body"]:
            yield {"pr": pr["number"], "title": pr["title"], "kind": "review", "body": r["body"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--repo", default="mygogocash/manut-ai")
    ap.add_argument("--base", default="alpha")
    ap.add_argument("--max", type=int, default=400)
    ap.add_argument("--merged", action="store_true")
    ap.add_argument("--since", type=cutoff, help="a UTC time or a day: stop at the first pull request created before it")
    ap.add_argument("--before", type=cutoff, help="a UTC time or a day: skip pull requests created at or after it")
    a = ap.parse_args()
    owner, name = a.repo.split("/", 1)
    query = QUERY.replace("@STATES@", ",states:[MERGED]" if a.merged else "")
    seen, cursor, lines, cursors, done = 0, None, [], set(), False
    while seen < a.max and not done:
        d = gql(query, owner=owner, name=name, base=a.base, **({"cursor": cursor} if cursor else {}))["repository"]["pullRequests"]
        # The whole page is read, because a newer pull request that --before skips can sit ahead of an eligible one;
        # the limit counts accepted pull requests only (CodeRabbit on #727).
        for pr in d["nodes"]:
            if seen >= a.max:
                break
            # Newest first, so the first one created before --since ends the read.
            if a.since and pr.get("createdAt", "") < a.since:
                done = True
                break
            if a.before and pr.get("createdAt", "") >= a.before:
                continue
            seen += 1
            lines += [json.dumps(row) + "\n" for row in rows(pr, owner, name)]
        if done or not d["pageInfo"]["hasNextPage"]:
            break
        cursor = next_cursor(d["pageInfo"], cursors)
    write_atomically(a.out, lines)
    print(f"{seen} pull requests read into {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
