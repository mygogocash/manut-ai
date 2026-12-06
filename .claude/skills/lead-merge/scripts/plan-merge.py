#!/usr/bin/env python3
"""Settles the conflicts a merge of alpha left in docs/plan.md by rows (item 299e).

Usage: plan-merge.py <item> [<plan file>]   (the file is docs/plan.md in the current directory by default)

Run in an item's worktree while a merge of alpha into its branch is stopped on the plan, with the plain conflict style
(<<<<<<< ours, =======, >>>>>>> theirs: the branch's side first, then alpha's). Each conflicted hunk becomes alpha's side,
because alpha is where every other item's status is marked, with two changes: the row whose id is <item> takes the
branch's version, since the helper marks its own row on its branch; and each of the branch's rows whose id alpha's side
lacks (a row the item added) goes back in after the row it followed on the branch, or before the one it preceded.

The lead had settled these conflicts by hand with that rule every time the queue held an entry for them; the queue now
runs this instead. It writes nothing, and exits 1 saying why, when a hunk holds a line that is not a plan row (prose, a
blank line, a base section of another conflict style), when a conflict marker would remain, or when the result would
hold one row id twice: those need a person, and the queue holds the entry as before.
"""
import re
import sys

# A row of the plan's tables: "| <status> | <id>. <work> | <waits on> | <model> |", whose id is 299d, 102j-2 or 78f-2a.
ROW = re.compile(r'^\| [^|]* \| ([0-9A-Za-z][0-9A-Za-z-]*)\. .*\|$')


def rid(line):
    m = ROW.match(line)
    return m.group(1) if m else None


def settle(text, item):
    """The plan with each conflict settled, or raises ValueError saying why it cannot be."""
    lines = text.split('\n')
    out = []
    i = 0
    while i < len(lines):
        if not lines[i].startswith('<<<<<<< '):
            out.append(lines[i])
            i += 1
            continue
        try:
            j = lines.index('=======', i)
            k = next(n for n in range(j, len(lines)) if lines[n].startswith('>>>>>>> '))
        except (ValueError, StopIteration):
            raise ValueError(f'an unfinished conflict at line {i + 1}')
        branch, alpha = lines[i + 1:j], lines[j + 1:k]
        for line in branch + alpha:
            if rid(line) is None:
                raise ValueError(f'a line in the conflict at line {i + 1} is not a plan row: {line[:80]!r}')
        mine = {rid(line): line for line in branch}
        # Alpha's side, with the item's own row as the branch wrote it.
        block = [mine[rid(line)] if rid(line) == item and item in mine else line for line in alpha]
        have = {rid(line) for line in alpha}
        for n, line in enumerate(branch):
            if rid(line) in have:
                continue
            ids = [rid(b) for b in block]
            before = next((rid(h) for h in reversed(branch[:n]) if rid(h) in ids), None)
            after = next((rid(h) for h in branch[n + 1:] if rid(h) in ids), None)
            if before is not None:
                at = ids.index(before) + 1
            elif after is not None:
                at = ids.index(after)
            else:
                at = len(block)
            block.insert(at, line)
            ids.insert(at, rid(line))
            print('kept the branch row', rid(line))
        out += block
        i = k + 1
    result = '\n'.join(out)
    for marker in ('<<<<<<< ', '=======', '>>>>>>> ', '||||||| '):
        if any(line.startswith(marker) for line in out):
            raise ValueError(f'a conflict marker ({marker.strip()}) would remain')
    seen = set()
    for line in out:
        r = rid(line)
        if r is not None:
            if r in seen:
                raise ValueError(f'row {r} would appear twice')
            seen.add(r)
    return result


def main(argv):
    if len(argv) not in (2, 3) or not argv[1]:
        print('usage: plan-merge.py <item> [<plan file>]', file=sys.stderr)
        return 2
    item = argv[1]
    path = argv[2] if len(argv) == 3 else 'docs/plan.md'
    with open(path, encoding='utf-8') as f:
        text = f.read()
    if '<<<<<<< ' not in text:
        print(f'{path} has no conflict to settle', file=sys.stderr)
        return 1
    try:
        result = settle(text, item)
    except ValueError as e:
        print(f'{path} not settled: {e}', file=sys.stderr)
        return 1
    with open(path, 'w', encoding='utf-8') as f:
        f.write(result)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
