#!/usr/bin/env python3
"""Writes docs/backlog.md: everything left in docs/plan.md, grouped by what it waits on.

The plan stays the one place a row is written and marked; this file is a view of it, so it never drifts. Run it after
marking the plan (lead-merge, section 3) and commit both:

    python3 .claude/skills/lead-merge/scripts/backlog.py            # from the repository's root
    python3 .claude/skills/lead-merge/scripts/backlog.py --check    # exits 1 when docs/backlog.md is out of date

A row is `| status | id. text | depends on | model |`. A row is ready when every item it depends on is done; a
dependency that is not an item (for example "a signed build") is the owner's to give.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[4]
PLAN = ROOT / "docs" / "plan.md"
OUT = ROOT / "docs" / "backlog.md"
ID = re.compile(r"^([0-9]+[a-z0-9-]*)[.:]\s*")


def key(item: str):
    """Natural order: 108e before 108k before 109, 153b before 153j, 102l-4 after 102l."""
    m = re.match(r"([0-9]+)(.*)", item)
    return (int(m.group(1)), m.group(2)) if m else (10**9, item)


def rows():
    for line in PLAN.read_text().split("\n"):
        if not line.startswith("| "):
            continue
        # Split on every pipe, so an empty cell (`| |`) stays a cell; the text is whatever lies between the status and
        # the last two cells, so a pipe inside it does not shift the columns.
        parts = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(parts) >= 4:
            status, text, deps, model = parts[0], "|".join(parts[1:-2]).strip(), parts[-2], parts[-1]
        elif len(parts) == 3:
            status, text, deps, model = parts[0], parts[1], parts[2], ""
        else:
            continue
        m = ID.match(text)
        if not m:
            continue
        yield {"status": status, "id": m.group(1), "text": text[m.end():], "deps": deps, "model": model}


def short(text: str, limit: int = 170) -> str:
    text = text.replace("|", "/")
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(",;:") + " ..."


def left_of(text: str) -> str:
    """What a merged row says is left, from its "Left:" sentence to the end of that sentence (not a heading such as
    "Left for later" that a row only cites)."""
    m = re.search(r"\bLeft:\s*(.*?)(?:\.\s|$)", text)
    return short(m.group(1), 200) if m else ""


def classify():
    """Every row of the plan, sorted into what it waits on. `github-backlog.py` reads the same groups, so the file and
    the GitHub issues never disagree. Returns (groups, every row, the ids that are done)."""
    all_rows = list(rows())
    status = {r["id"]: r["status"] for r in all_rows}
    done = {i for i, s in status.items() if s.startswith("done")}
    groups = {k: [] for k in ("started", "ready", "waiting", "owner", "later", "parked", "left")}
    for r in all_rows:
        s = r["status"]
        if s.startswith("done"):
            if "Left:" in r["text"] and left_of(r["text"]):
                groups["left"].append(r)
            continue
        if s.startswith("split"):
            continue  # a parent row: its own rows carry what is left
        if s.startswith("started"):
            m = re.search(r"`([^`]+)`", s)
            r["branch"] = m.group(1) if m else ""
            groups["started"].append(r)
        elif s.startswith("owner"):
            groups["owner"].append(r)
        elif s.startswith("later"):
            groups["later"].append(r)
        elif s.startswith("parked"):
            groups["parked"].append(r)
        else:
            deps = [d.strip() for d in r["deps"].split(",") if d.strip()]
            items = [d for d in deps if ID.match(d + ".") and d in status]
            others = [d for d in deps if d not in items]
            open_items = [d for d in items if d not in done]
            if others:
                r["why"] = ", ".join(others + open_items)
                groups["owner"].append(r)
            elif open_items:
                r["why"] = ", ".join(open_items)
                groups["waiting"].append(r)
            else:
                groups["ready"].append(r)
    for g in groups.values():
        g.sort(key=lambda r: key(r["id"]))
    return groups, all_rows, done


def build() -> str:
    groups, _, _ = classify()

    def table(head, lines):
        return "\n".join([head, "| " + " | ".join("---" for _ in head.strip("| ").split(" | ")) + " |", *lines]) + "\n"

    n = {k: len(v) for k, v in groups.items()}
    out = [
        "# Backlog",
        "",
        "Everything left in [`plan.md`](plan.md), grouped by what it waits on. This file is written by",
        "`.claude/skills/lead-merge/scripts/backlog.py`: edit and mark the plan, then run the script, never this file by hand.",
        "An item's row in the plan and the design document it names are its spec; `docs/briefs/` holds the lead's brief for",
        "an item in flight. Each item is also a GitHub issue titled `[id]`, labelled `backlog: ...` and `area: ...`, on the",
        "project [Manut AI backlog](https://github.com/orgs/mygogocash/projects/20), kept in step by `github-backlog.py`.",
        "",
        f"In flight {n['started']}, ready to build {n['ready']}, waiting on another item {n['waiting']}, waiting on the owner "
        f"{n['owner']}, later {n['later']}, parked {n['parked']}.",
        "",
        f"## In flight ({n['started']})",
        "",
        "Started on a branch and not merged; the lead reviews each before it merges.",
        "",
        table("| Item | Branch | What | Model |", [f"| {r['id']} | `{r['branch']}` | {short(r['text'])} | {r['model']} |" for r in groups["started"]]),
        f"## Ready to build ({n['ready']})",
        "",
        "Everything each depends on is done, and nothing waits on the owner.",
        "",
        table("| Item | What | Model |", [f"| {r['id']} | {short(r['text'])} | {r['model']} |" for r in groups["ready"]]),
        f"## Waiting on another item ({n['waiting']})",
        "",
        table("| Item | What | Waits for | Model |", [f"| {r['id']} | {short(r['text'])} | {r['why']} | {r['model']} |" for r in groups["waiting"]]),
        f"## Waiting on the owner ({n['owner']})",
        "",
        table("| Item | What | Waits for |", [f"| {r['id']} | {short(r['text'])} | {r.get('why') or 'the owner'} |" for r in groups["owner"]]),
        f"## Later ({n['later']})",
        "",
        table("| Item | What |", [f"| {r['id']} | {short(r['text'])} |" for r in groups["later"]]),
        f"## Parked by the owner ({n['parked']})",
        "",
        table("| Item | What |", [f"| {r['id']} | {short(r['text'])} |" for r in groups["parked"]]),
        f"## Checks left on merged items ({n['left']})",
        "",
        "What a merged row says was not verified or is left, usually a real device, account or signed build.",
        "",
        table("| Item | Left |", [f"| {r['id']} | {left_of(r['text'])} |" for r in groups["left"]]),
    ]
    return "\n".join(out)


if __name__ == "__main__":
    text = build()
    if "--check" in sys.argv:
        sys.exit(0 if OUT.exists() and OUT.read_text() == text else 1)
    OUT.write_text(text)
    print(f"wrote {OUT.relative_to(ROOT)}")
