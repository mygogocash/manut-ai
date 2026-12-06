#!/usr/bin/env python3
"""Pulls CodeRabbit's findings from the repository's pull requests into one JSON-lines file, so cr-stats.py can count
what CodeRabbit flags here and the rules in .claude/rules/ can follow it (the owner, 6 Dec 2026: learn how CodeRabbit
reviews so the code is written to its standard).

Usage: cr-pull.py <out.jsonl> [--repo owner/name] [--base alpha] [--max 400]

Each line is one finding: {"kind": "thread", ...} for an inline thread whose first comment is CodeRabbit's (with the
replies that are not CodeRabbit's), or {"kind": "review", ...} for the body of one of CodeRabbit's reviews, which holds
its round's summary. Pull requests are read newest first, 25 to a page, through `gh api graphql`, so the gh login's
own access applies and no token is handled here."""
import argparse
import json
import subprocess
import sys

BOT = "coderabbitai"
QUERY = """query($owner:String!,$name:String!,$base:String!,$cursor:String){repository(owner:$owner,name:$name){
 pullRequests(baseRefName:$base,first:25,after:$cursor,orderBy:{field:CREATED_AT,direction:DESC}){
 pageInfo{hasNextPage endCursor}
 nodes{number title state
  reviewThreads(first:100){nodes{isResolved isOutdated path line comments(first:6){nodes{author{login} body}}}}
  reviews(first:60){nodes{author{login} body}}}}}}"""


def page(owner, name, base, cursor):
    args = ["gh", "api", "graphql", "-f", f"query={QUERY}", "-F", f"owner={owner}", "-F", f"name={name}", "-F", f"base={base}"]
    if cursor:
        args += ["-F", f"cursor={cursor}"]
    return json.loads(subprocess.check_output(args))["data"]["repository"]["pullRequests"]


def login(node):
    # A deleted account comes back as a null author; it is never CodeRabbit.
    return (node.get("author") or {}).get("login")


def rows(pr):
    """The findings of one pull request, as the lines this script writes."""
    for t in pr["reviewThreads"]["nodes"]:
        c = t["comments"]["nodes"]
        if not c or login(c[0]) != BOT:
            continue
        yield {"pr": pr["number"], "title": pr["title"], "kind": "thread", "path": t["path"], "resolved": t["isResolved"],
               "outdated": t["isOutdated"], "body": c[0]["body"],
               "replies": [x["body"][:600] for x in c[1:] if login(x) != BOT]}
    for r in pr["reviews"]["nodes"]:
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
    seen, cursor = 0, None
    with open(a.out, "w") as f:
        while seen < a.max:
            d = page(owner, name, a.base, cursor)
            for pr in d["nodes"][: a.max - seen]:
                seen += 1
                for row in rows(pr):
                    f.write(json.dumps(row) + "\n")
            if not d["pageInfo"]["hasNextPage"]:
                break
            cursor = d["pageInfo"]["endCursor"]
    print(f"{seen} pull requests read into {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
