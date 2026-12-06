#!/usr/bin/env python3
"""Pulls CodeRabbit's findings from the repository's pull requests into one JSON-lines file, so cr-stats.py can count
what CodeRabbit flags here and the rules in .claude/rules/ can follow it (the owner, 6 Dec 2026: learn how CodeRabbit
reviews so the code is written to its standard).

Usage: cr-pull.py <out.jsonl> [--repo owner/name] [--base alpha] [--max 400]

Each line is one finding: {"kind": "thread", ...} for an inline thread whose first comment is CodeRabbit's (with the
replies that are not CodeRabbit's), or {"kind": "review", ...} for the body of one of CodeRabbit's reviews, which holds
its round's summary. Pull requests are read newest first, 25 to a page, through `gh api graphql`, so the gh login's
own access applies and no token is handled here. A pull request's threads, reviews and a thread's comments are each
paged to the end, so a long one is read whole. The file is written only when every read succeeded (cr_safe.py), so a
failed read leaves the previous one as it was and exits nonzero."""
import argparse
import json
import subprocess
import sys

from cr_safe import write_atomically

BOT = "coderabbitai"
PAGE = "pageInfo{hasNextPage endCursor}"
THREAD = "id isResolved isOutdated path line comments(first:50){" + PAGE + " nodes{author{login} body}}"
REVIEW = "author{login} body"
QUERY = """query($owner:String!,$name:String!,$base:String!,$cursor:String){repository(owner:$owner,name:$name){
 pullRequests(baseRefName:$base,first:25,after:$cursor,orderBy:{field:CREATED_AT,direction:DESC}){
 %s
 nodes{number title state
  reviewThreads(first:100){%s nodes{%s}}
  reviews(first:60){%s nodes{%s}}}}}}""" % (PAGE, PAGE, THREAD, PAGE, REVIEW)
# The rest of one pull request's threads or reviews, or of one thread's comments, after a cursor.
MORE_PR = """query($owner:String!,$name:String!,$pr:Int!,$after:String!){repository(owner:$owner,name:$name){pullRequest(number:$pr){
 %s(first:100,after:$after){%s nodes{%s}}}}}"""
MORE_THREAD = """query($id:ID!,$after:String!){node(id:$id){... on PullRequestReviewThread{
 comments(first:100,after:$after){%s nodes{author{login} body}}}}}""" % PAGE


def gql(query, **fields):
    args = ["gh", "api", "graphql", "-f", f"query={query}"]
    for k, v in fields.items():
        args += ["-F", f"{k}={v}"]
    return json.loads(subprocess.check_output(args))["data"]


def rest(conn, fetch):
    """Every node of a connection: the ones given, then each page after them that `fetch(cursor)` reads."""
    nodes = list(conn["nodes"])
    info = conn.get("pageInfo") or {}
    while info.get("hasNextPage"):
        page = fetch(info["endCursor"])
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
    a = ap.parse_args()
    owner, name = a.repo.split("/", 1)
    seen, cursor, lines = 0, None, []
    while seen < a.max:
        d = gql(QUERY, owner=owner, name=name, base=a.base, **({"cursor": cursor} if cursor else {}))["repository"]["pullRequests"]
        for pr in d["nodes"][: a.max - seen]:
            seen += 1
            lines += [json.dumps(row) + "\n" for row in rows(pr, owner, name)]
        if not d["pageInfo"]["hasNextPage"]:
            break
        cursor = d["pageInfo"]["endCursor"]
    write_atomically(a.out, lines)
    print(f"{seen} pull requests read into {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
