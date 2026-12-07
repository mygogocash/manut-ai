#!/usr/bin/env python3
"""Counts what CodeRabbit flags, from cr-pull.py's file: findings by severity, category and area, how they were
settled, the security kinds, and how many review rounds a pull request takes before it is clean. The rounds are the
number to bring down: each one costs a fixer, a CI run and a wait.

Usage: cr-stats.py <in.jsonl> [--tsv dataset.tsv]

--tsv also writes one line per finding (pull request, severity, category, area, title) for sorting the findings into
the patterns that .claude/rules/coderabbit-*.md answer."""
import argparse
import collections
import json
import re
import statistics

from cr_safe import write_atomically

# CodeRabbit heads each inline finding with "<icon> Severity** · **Category** · ... · **Effort**", then its title in
# bold on a line of its own. A security finding puts its kind (e.g. "Sensitive Data Exposure") first and the specific
# title after its Reachability, Exploitability and CWE lines.
SEVERITY = re.compile(r"(Critical|Major|Minor|Trivial|Info)\*\*\s*·")
CATEGORY = re.compile(r"·\s*\*\*([A-Z][^*]+?)\*\*")
BOLD_LINE = re.compile(r"^\s*\*\*([^*\n]{6,240})\*\*\s*$", re.M)
SETTLED_WITHOUT_CHANGE = re.compile(
    r"already handled|not changed|no change|left as|answered|not a bug|by design|intended|kept as|out of scope|own item",
    re.I)


def plain(body):
    return re.sub(r"<[^>]+>", "", re.sub(r"<details>.*?</details>", "", body, flags=re.S))


def finding(row):
    """Severity, category, area and title of one inline thread."""
    b = row["body"]
    sev = SEVERITY.search(b)
    cat = CATEGORY.search(b)
    titles = [t.strip() for t in BOLD_LINE.findall(plain(b)) if "·" not in t and not t.startswith(("Reachability", "Exploitability", "CWE"))]
    # A security finding's kind line comes with its Reachability line; a Security & Privacy finding without one is titled
    # like any other.
    security = bool(cat and cat.group(1).startswith("Security") and "Reachability" in b)
    title = " — ".join(titles[:2]) if security else (titles[0] if titles else "")
    area = "/".join(row["path"].split("/")[:2])
    return {"pr": row["pr"], "severity": sev.group(1) if sev else "?", "category": cat.group(1).strip() if cat else "?",
            "area": area, "title": title, "security_kind": titles[0] if security and titles else None}


def settled(row):
    # An unresolved thread is open whatever its replies say: a question back to CodeRabbit is not a fix.
    if not row.get("resolved"):
        return "open"
    if not row.get("replies"):
        return "no reply"
    return "answered without a change" if SETTLED_WITHOUT_CHANGE.search(" ".join(row["replies"])[:300]) else "fixed"


def rounds(rows):
    """Per pull request, how many of CodeRabbit's reviews posted findings."""
    n = collections.Counter()
    for r in rows:
        if r["kind"] == "review" and "## Actionable comments" in r["body"] and "No actionable comments" not in r["body"]:
            n[r["pr"]] += 1
    return n


def report(rows):
    threads = [r for r in rows if r["kind"] == "thread"]
    found = [finding(r) for r in threads]
    out = [f"{len(found)} findings on {len({f['pr'] for f in found})} pull requests"]
    for key in ("severity", "category", "area"):
        c = collections.Counter(f[key] for f in found)
        out.append(f"{key}: " + ", ".join(f"{k} {v}" for k, v in c.most_common(12)))
    out.append("settled: " + ", ".join(f"{k} {v}" for k, v in collections.Counter(settled(r) for r in threads).most_common()))
    sec = collections.Counter(f["security_kind"] for f in found if f["security_kind"])
    if sec:
        out.append("security: " + ", ".join(f"{k} {v}" for k, v in sec.most_common(8)))
    # Every pull request CodeRabbit wrote on counts, a clean one as no round, since a clean first review is what the
    # rules are for (CodeRabbit on #603).
    per = rounds(rows)
    reviewed = sorted({r["pr"] for r in rows})
    if reviewed:
        r = [per[p] for p in reviewed]
        out.append(f"rounds with findings per pull request: median {statistics.median(r)}, mean {statistics.mean(r):.1f}, "
                   f"max {max(r)}, four or more {sum(x >= 4 for x in r)}, none {sum(x == 0 for x in r)}, of {len(r)}")
    return "\n".join(out), found


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("jsonl")
    ap.add_argument("--tsv")
    a = ap.parse_args()
    with open(a.jsonl) as f:
        rows = [json.loads(line) for line in f if line.strip()]
    text, found = report(rows)
    print(text)
    if a.tsv:
        # A tab or a line break inside a field would add a column or a line, so each becomes a space.
        field = lambda v: re.sub(r"[\t\r\n]+", " ", str(v))
        write_atomically(a.tsv, ("\t".join(field(x[k]) for k in ("pr", "severity", "category", "area", "title")) + "\n" for x in found))


if __name__ == "__main__":
    main()
