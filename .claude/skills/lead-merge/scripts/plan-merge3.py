#!/usr/bin/env python3
"""Settles a conflicted docs/plan.md row by row, three ways, in a worktree in the middle of a merge of origin/alpha.

Each plan row is keyed by its id ("| status | 238j1. text"). Starting from alpha's file (the merge's "theirs"), each row
takes the branch's version when only the branch changed it since the merge base, keeps alpha's when only alpha did, and
when both changed it keeps the one whose status is done (else alpha's). A row only the branch added goes in after the row
it followed on the branch. Lines that are not rows come from alpha. The older plan-rows-merge.py took alpha's side of each
hunk, which undid a branch's own row (its item marked done) and so was not used for a plan conflict at all.

    python3 plan-merge3.py            # in the worktree, with docs/plan.md conflicted; writes docs/plan.md
    python3 plan-merge3.py --swap     # the same when alpha is the side checked out ("ours") and the branch is merged in,
                                      # as merge-train.sh does: alpha's rows are then stage 2 and the branch's stage 3
"""
import re
import subprocess
import sys

ROW = re.compile(r"^\| ([^|]*) \| ([0-9][0-9a-z-]*)\. ")


def stage(n):
    r = subprocess.run(["git", "show", f":{n}:docs/plan.md"], capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f"docs/plan.md has no stage {n}: is it conflicted?")
    return r.stdout.splitlines()


def rows(lines):
    out = {}
    for line in lines:
        m = ROW.match(line)
        if m:
            out[m.group(2)] = line
    return out


def done(line):
    return ROW.match(line).group(1).strip().startswith("done")


base, ours, theirs = stage(1), stage(2), stage(3)
if "--swap" in sys.argv[1:]:
    ours, theirs = theirs, ours
b, o, t = rows(base), rows(ours), rows(theirs)

result = []
for line in theirs:
    m = ROW.match(line)
    if not m:
        result.append(line)
        continue
    rid = m.group(2)
    bl, ol = b.get(rid), o.get(rid)
    if ol is None or ol == line:
        result.append(line)
    elif bl is None or line == bl:
        result.append(ol)              # only the branch changed it (or both added it): the branch's
    elif ol == bl:
        result.append(line)            # only alpha changed it
    else:
        result.append(ol if done(ol) and not done(line) else line)

# Rows only the branch added, each after the row it followed on the branch.
placed = set(rows(result))
prev = None
for line in ours:
    m = ROW.match(line)
    if not m:
        continue
    rid = m.group(2)
    if rid not in placed and rid not in b:
        at = len(result)
        if prev is not None:
            for i, r in enumerate(result):
                mm = ROW.match(r)
                if mm and mm.group(2) == prev:
                    at = i + 1
                    break
            # past rows only the other side added there, so both sides' new rows keep their order
            while at < len(result):
                mm = ROW.match(result[at])
                if not mm or mm.group(2) in o or mm.group(2) in b:
                    break
                at += 1
        result.insert(at, line)
        placed.add(rid)
    prev = rid

open("docs/plan.md", "w").write("\n".join(result) + "\n")
print(f"docs/plan.md: {len(placed)} rows, settled three ways")
