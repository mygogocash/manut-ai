#!/usr/bin/env python3
"""Keeps one GitHub issue per item left in docs/plan.md, labelled by what it waits on and by its area, and closes the issue
of an item the plan marks done. The plan stays the one place a row is written; an issue's body is this script's and is
written again on each run, so notes go in comments.

    python3 .claude/skills/lead-merge/scripts/github-backlog.py --dry-run        # print what it would do
    python3 .claude/skills/lead-merge/scripts/github-backlog.py                  # create, update and close issues
    python3 .claude/skills/lead-merge/scripts/github-backlog.py --project 20     # and set each one's Backlog column
                                                                                  # on the organization's project 20

An issue is found by the `[id]` that starts its title, so a run never makes a second one. It runs `gh` as the signed-in
account (KunanonJ for this repository) and changes only the labels it owns (`backlog: ...` and `area: ...`).
"""
import importlib.util
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import time

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("backlog", HERE / "backlog.py")
backlog = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(backlog)

REPO = "mygogocash/manut-ai"
ORG = "mygogocash"
BRIEFS = backlog.ROOT / "docs" / "briefs"
# Set from the command line by parse_args when the script runs, and left at these when the tests import it.
DRY = False
PROJECT = None
USAGE = "usage: github-backlog.py [--dry-run] [--project <number>]"


def parse_args(argv):
    """Reads the command line into (dry, project). Anything else stops the script before it reads GitHub: on 10 Dec 2026
    a run given --help, which it did not know, synced for real from a stale checkout and reopened two finished items'
    issues. --help and -h print the usage and stop."""
    dry, project, i = False, None, 0
    while i < len(argv):
        a = argv[i]
        if a in ("--help", "-h"):
            print(__doc__.strip())
            raise SystemExit(0)
        if a == "--dry-run":
            dry = True
        elif a == "--project" and i + 1 < len(argv) and argv[i + 1].isdigit():
            project = argv[i + 1]
            i += 1
        else:
            print(f"github-backlog.py: not an argument it knows: {a!r}\n{USAGE}", file=sys.stderr)
            raise SystemExit(2)
        i += 1
    return dry, project

# The group a row is in: its label, the label's colour, and the project's Backlog option for it.
GROUPS = {
    "started": ("backlog: in flight", "1d76db", "In flight"),
    "ready": ("backlog: ready", "0e8a16", "Ready"),
    "waiting": ("backlog: blocked", "fbca04", "Blocked"),
    "owner": ("backlog: needs owner", "d93f0b", "Needs owner"),
    "later": ("backlog: later", "c5def5", "Later"),
    "parked": ("backlog: parked", "bfdadc", "Parked"),
}
DONE_OPTION = "Done"
AREA_COLOUR = "5319e7"
CHECKS_TITLE = "[checks] Real-device checks left on merged items"
FOOT = ("<sub>Synced from `docs/plan.md` by `.claude/skills/lead-merge/scripts/github-backlog.py`. Change the plan's row and "
        "run the script; this body is written again on each run, so add notes as comments.</sub>")


def area(item: str) -> str:
    n = int(re.match(r"\d+", item).group())
    if n in (108, 110):
        return "area: machines"
    if n == 153:
        return "area: terminal daemon"
    if n == 163:
        return "area: second window"
    if n in (177, 178, 179, 180):
        return "area: quality"
    if n in (141, 181):
        return "area: release"
    if 182 <= n <= 187:
        return "area: owner's actions"
    if n == 188:
        return "area: LINE"
    if n == 189:
        return "area: payments"
    return "area: app"


def gh(*args, parse=False, input_text=None):
    out = subprocess.run(["gh", *args], capture_output=True, text=True, input=input_text)
    if out.returncode != 0:
        raise SystemExit(f"gh {' '.join(args[:3])} failed: {out.stderr.strip()[:300]}")
    return json.loads(out.stdout) if parse else out.stdout.strip()


def title(r) -> str:
    text, cut = r["text"], len(r["text"])
    for sep in (": ", "; ", " (", ". "):
        i = text.find(sep)
        if 15 <= i < cut:
            cut = i
    text = text[:cut].strip().rstrip(",")
    if len(text) > 100:
        text = text[:100].rsplit(" ", 1)[0] + " ..."
    return f"[{r['id']}] {text}"


def brief_for(item: str):
    found = sorted(BRIEFS.glob(f"{item}-*.md")) if BRIEFS.exists() else []
    return found[0].name if found else None


# The design sections each item is built from: (document, heading as written there), or None for a short document whole.
# The text is copied into the issue, so whoever picks an item up reads its spec in one place.
DESIGN = {
    "64": [("docs/turning-on.md", "## Not built, and waiting on the owner")],
    "78e": [("docs/remote-access.md", "## What should not be built"), ("docs/remote-access.md", "## Phases")],
    "99": [("docs/t3code-parity.md", "## The basics")],
    "102l-4": [("docs/connected-chat.md", "## A. The owner's chat with Buddy"), ("docs/connected-chat.md", "## Open questions for the owner")],
    "108g": [("docs/multi-machine.md", "### 7. The browser and pictures from that machine")],
    "108j": [("docs/multi-machine.md", "### 3. Roads: relay, Tailscale, and the local network")],
    "108k": [("docs/multi-machine.md", "### 6. A terminal from that machine")],
    "109": [("docs/t3code-parity.md", "## Orchestration")],
    "110": [("docs/t3code-parity.md", "## Other machines")],
    "111e": [("docs/ios-design.md", "## The recommendation in short"), ("docs/ios-design.md", "## What the owner chooses (item 111e)")],
    "141b": [("docs/releasing.md", "## Signing apart from the build (item 141b, proposed)")],
    "153b": [("docs/terminal-daemon.md", "### Who may connect, and how that is checked"), ("docs/terminal-daemon.md", "### What it holds")],
    "153c": [("docs/terminal-daemon.md", "### Screens and modes: how a terminal is handed back")],
    "153d": [("docs/terminal-daemon.md", "### Name, start and stop"), ("docs/terminal-daemon.md", "### Where it lives"),
             ("docs/terminal-daemon.md", "### Who may connect, and how that is checked")],
    "153e": [("docs/terminal-daemon.md", "### What it holds")],
    "153f": [("docs/terminal-daemon.md", "## How the app changes")],
    "153g": [("docs/terminal-daemon.md", "### The hand-over")],
    "153h": [("docs/terminal-daemon.md", "### Lanes: how an agent is handed back")],
    "153i": [("docs/terminal-daemon.md", "## How it fits item 108a's hidden machine")],
    "153j": [("docs/terminal-daemon.md", "## Signing and updating"), ("docs/terminal-daemon.md", "## Threat model")],
    "153k": [("docs/terminal-daemon.md", "### Who may connect, and how that is checked"), ("docs/terminal-daemon.md", "## Threat model")],
    "163f": [("docs/second-window.md", "## Build the window with the same protections")],
    "163g": [("docs/second-window.md", "## What a person gets"), ("docs/second-window.md", "### An ask appears once and settles once")],
    "163h": [("docs/second-window.md", "## What a person gets")],
    "163i": [("docs/second-window.md", "### Terminal display transfer needs proof first"), ("docs/terminal-transfer.md", None)],
    "163j": [("docs/second-window.md", "### Terminal display transfer needs proof first")],
    "163k": [("docs/second-window.md", "### Terminal display transfer needs proof first")],
    "163l": [("docs/second-window.md", "## Focus, keys, menus and closing")],
    "163m": [("docs/second-window.md", "## Focus, keys, menus and closing")],
    "163n": [("docs/second-window.md", "## Threat model and evidence required"), ("docs/second-window.md", "## What remains to verify")],
    "177": [("docs/code-editor.md", "### What Kit may do")],
    "181": [("docs/releasing.md", "## The two environments and the nightly key (item 141)")],
    "187": [("docs/browser-control.md", "## Next slices")],
}
# The working branch, which the issues link the docs on and tell a builder to merge: alpha since the owner's word of
# 2 Dec 2026 (main is production; pilot/week-1 before it is frozen). The lead's shell scripts name it in item-pr.sh.
WORKING = "alpha"
BLOB = f"https://github.com/{REPO}/blob/{WORKING}"
MAX_BODY = 60000  # GitHub refuses an issue body over 65,536 characters
GROUP_WORDS = {"started": "In flight", "ready": "Ready to build", "waiting": "Blocked", "owner": "Needs the owner",
               "later": "Later", "parked": "Parked by the owner"}
_commits = {}


def anchor(heading: str) -> str:
    """GitHub's id for a heading: lower case, letters, digits, spaces, hyphens and underscores kept, spaces to hyphens."""
    words = heading.lstrip("#").strip().lower()
    return re.sub(r"[^\w\- ]", "", words).replace(" ", "-")


def section(path: str, heading):
    """The text under `heading` in `path`, up to the next heading of the same level or higher; a short file whole."""
    f = backlog.ROOT / path
    if not f.exists():
        return None
    lines = f.read_text().split("\n")
    if heading is None:
        return "\n".join(lines).strip() if len(lines) <= 300 else None
    try:
        start = next(i for i, l in enumerate(lines) if l.strip() == heading)
    except StopIteration:
        return None
    level = len(heading) - len(heading.lstrip("#"))
    end = next((i for i in range(start + 1, len(lines))
                if lines[i].startswith("#") and len(lines[i]) - len(lines[i].lstrip("#")) <= level), len(lines))
    return "\n".join(lines[start + 1:end]).strip()


def notes_for(item: str):
    f = backlog.ROOT / "docs" / "backlog-notes.md"
    if not f.exists():
        return None
    text = f.read_text()
    m = re.search(rf"^## {re.escape(item)}\n(.*?)(?=^## |\Z)", text, re.S | re.M)
    return m.group(1).strip() if m else None


def commits_on(branch: str):
    """The branch's own commits, newest first, as they are on GitHub."""
    if branch not in _commits:
        subprocess.run(["git", "-C", str(backlog.ROOT), "fetch", "-q", "origin", branch], capture_output=True)
        out = subprocess.run(["git", "-C", str(backlog.ROOT), "log", "--format=%h %s", f"origin/{WORKING}..origin/{branch}"],
                             capture_output=True, text=True)
        _commits[branch] = out.stdout.strip().split("\n") if out.returncode == 0 and out.stdout.strip() else []
    return _commits[branch]


def open_pr(branch) -> str:
    """The step that opens the item's one pull request, which finish-item.sh requires before it merges (one per ticket,
    the owner, 2 Dec 2026). CodeRabbit reviews a pull request once, when asked, so a later push asks it again."""
    return (f"Open the item's pull request once, from its worktree: `.claude/skills/lead-merge/scripts/open-pr.sh {branch} "
            f"<this issue's number> \"<this issue's title>\" <body file>` (a draft into `{WORKING}`, and it asks CodeRabbit "
            "to review it). After each later push of fixes, ask CodeRabbit again with a comment on it, `@coderabbitai review`.")


def how_to(r, group, why_words) -> str:
    item, branch = r["id"], r.get("branch", "")
    steps = {
        "started": [
            f"Check out `{branch}` in a worktree of your own (`git fetch origin && git worktree add ../manut-ai-{item} {branch}`)"
            f" and merge `origin/{WORKING}` into it.",
            "Read `.claude/skills/helper/SKILL.md`, the notes and the lead's brief below, then finish what is left: the build, "
            "its tests and mutants, the words, the docs and decision rows.",
            "Run the tests and the type check, push, and let CI check the branch's head.",
            open_pr(branch),
        ],
        "ready": [
            f"From the newest `{WORKING}`: `.claude/skills/lead-merge/scripts/start-item.sh {item} <short-name> <branch>`.",
            "Whoever builds reads `.claude/skills/helper/SKILL.md` and `CLAUDE.md` first, then builds to the spec below; the "
            "lead writes a brief for any call the design leaves open.",
            f"Run the tests and the type check, merge `origin/{WORKING}`, push, and let CI check the branch's head.",
            open_pr("<branch>"),
        ],
        "waiting": [f"It starts once {why_words} merges; then it is built as any ready item."],
        "owner": ["The owner does or decides what the notes say, and says so here in a comment or to the lead.",
                  "The lead records the answer in `docs/decisions/` and moves the row on, which moves this issue."],
        "later": ["Not scheduled. When the owner says to start it, the lead moves its row to proposed."],
        "parked": ["Parked by the owner. When the owner unparks it, the lead moves its row to proposed."],
    }[group]
    if group in ("started", "ready", "waiting"):
        steps.append("The lead reviews the risky parts, merges with `.claude/skills/lead-merge/scripts/finish-item.sh --ci`, "
                     "marks the row done and runs `backlog.py` and `github-backlog.py`, which closes this issue.")
    return "\n".join(f"{n}. {s}" for n, s in enumerate(steps, 1))


def body(r, group, issue_of, done, blocks=None) -> str:
    item = r["id"]
    deps = [d.strip() for d in r["deps"].split(",") if d.strip()]

    def dep(d):
        if d in done:
            return f"{d} (done)"
        if d in issue_of:
            return f"#{issue_of[d]} ({d})"
        return d

    why = [d for d in r.get("why", "").split(", ") if d]
    status = {
        "started": f"In flight on `{r.get('branch', '')}`, not merged; the lead reviews it before it merges",
        "ready": "Ready to build: everything it depends on is done, and nothing waits on the owner",
        "waiting": "Blocked until " + ", ".join(dep(d) for d in why) + " merges",
        "owner": "Waits on the owner" + (": " + ", ".join(dep(d) for d in why) if why else ""),
        "later": "Later: not scheduled",
        "parked": "Parked by the owner",
    }[group]
    head = [f"**{GROUP_WORDS[group]}**, {area(item)}" + (f", model class: {r['model']}" if r["model"] else ""),
            "", "## What", "", r["text"], "", "## Where it stands", "", "| | |", "| --- | --- |", f"| Status | {status} |"]
    if r.get("branch"):
        head.append(f"| Branch | [`{r['branch']}`](https://github.com/{REPO}/tree/{r['branch']}) |")
    if deps:
        head.append("| Depends on | " + ", ".join(dep(d) for d in deps) + " |")
    if blocks:
        head.append("| Blocks | " + ", ".join(dep(b) for b in sorted(blocks, key=backlog.key)) + " |")
    if r["model"]:
        head.append(f"| Model | {r['model']} (the lead-merge skill's table: Opus for design or safety, Sonnet for a clear plan) |")
    head.append(f"| In the plan | [`docs/plan.md`]({BLOB}/docs/plan.md), the row that starts `{item}.`; the grouped view is "
                f"[`docs/backlog.md`]({BLOB}/docs/backlog.md) |")
    parts = ["\n".join(head)]
    notes = notes_for(item)
    if notes:
        parts.append("## Notes from the lead\n\n" + notes)
    if group == "started":
        commits = commits_on(r["branch"])
        if commits:
            parts.append("## On the branch so far\n\n" + "\n".join(f"- `{c.split(' ', 1)[0]}` {c.split(' ', 1)[1]}" for c in commits if " " in c))
    parts.append("## How to pick it up\n\n" + how_to(r, group, ", ".join(dep(d) for d in why) or "what it depends on"))
    specs = []
    for path, heading in DESIGN.get(item, []):
        text = section(path, heading)
        if not text:
            continue
        name = heading.lstrip("#").strip() if heading else "the whole document"
        link = f"{BLOB}/{path}" + (f"#{anchor(heading)}" if heading else "")
        specs.append((f"[`{path}`, \"{name}\"]({link})", f"{path}: {name}", text))
    if specs:
        parts.append("## Spec\n\n" + "\n".join(f"- {s[0]}" for s in specs) + "\n\nThe text as it stands in the design, for reading here:")
        parts += [f"<details><summary>{s[1]}</summary>\n\n{s[2]}\n\n</details>" for s in specs]
    else:
        parts.append("## Spec\n\nIts row above, and the documents the row names.")
    brief = brief_for(item)
    if brief:
        text = (BRIEFS / brief).read_text().strip()
        parts.append(f"## The lead's brief\n\n[`docs/briefs/{brief}`]({BLOB}/docs/briefs/{brief}) (its worktree path is the old Mac's)."
                     f"\n\n<details><summary>docs/briefs/{brief}</summary>\n\n{text}\n\n</details>")
    out = "\n\n".join(parts) + "\n\n" + FOOT
    if len(out) > MAX_BODY:
        out = out[:MAX_BODY - 400].rsplit("\n", 1)[0] + "\n\n</details>\n\n(Cut to GitHub's length; the rest is in the linked documents.)\n\n" + FOOT
    return out


def checks_body(rows) -> str:
    lines = ["What merged items left unverified, usually a real device, account or signed build. Tick one when it is done, "
             "and say what was seen in a comment.", ""]
    lines += [f"- [ ] {r['id']}: {backlog.left_of(r['text'])}" for r in rows]
    return "\n".join(lines + ["", FOOT])


def write_body(text: str) -> str:
    f = tempfile.NamedTemporaryFile("w", suffix=".md", delete=False)
    f.write(text)
    f.close()
    return f.name


def main():
    groups, all_rows, done = backlog.classify()
    wanted = {}  # item id -> (row, group)
    for g in GROUPS:
        for r in groups[g]:
            wanted[r["id"]] = (r, g)
    # What each item blocks: the items left that name it among what they depend on.
    blocks = {}
    for item, (r, g) in wanted.items():
        for d in (d.strip() for d in r["deps"].split(",")):
            if d:
                blocks.setdefault(d, set()).add(item)

    issues = gh("issue", "list", "--repo", REPO, "--state", "all", "--limit", "1000",
                "--json", "number,title,state,body,labels,url", parse=True)
    by_id = {}
    for i in issues:
        m = re.match(r"^\[([^\]]+)\] ", i["title"])
        if m:
            by_id.setdefault(m.group(1), i)

    labels = {l["name"] for l in gh("label", "list", "--repo", REPO, "--limit", "200", "--json", "name", parse=True)}
    needed = {name: colour for name, colour, _ in GROUPS.values()}
    needed.update({area(item): AREA_COLOUR for item in wanted})
    needed["area: checks"] = AREA_COLOUR
    for name, colour in sorted(needed.items()):
        if name not in labels:
            print(f"label: create {name}")
            if not DRY:
                gh("label", "create", name, "--repo", REPO, "--color", colour)

    issue_of = {i: by_id[i]["number"] for i in by_id}
    # First pass: an issue for every item that has none, so the second pass can link each dependency to its issue.
    for item, (r, g) in sorted(wanted.items(), key=lambda kv: backlog.key(kv[0])):
        if item in by_id:
            continue
        print(f"create {title(r)}")
        if DRY:
            continue
        first = body(r, g, issue_of, done, blocks.get(item))
        url = gh("issue", "create", "--repo", REPO, "--title", title(r), "--body-file", write_body(first),
                 "--label", GROUPS[g][0], "--label", area(item))
        number = int(url.rstrip("/").rsplit("/", 1)[1])
        issue_of[item] = number
        # The body as created: a dependency made later in this pass has no issue number in it yet, so the second pass
        # sees the difference and writes the link.
        by_id[item] = {"number": number, "title": title(r), "state": "OPEN", "body": first, "labels": [], "url": url}
        time.sleep(1)  # GitHub limits how fast content is created

    # Second pass: bring every issue's title, body, labels and state to what the plan says.
    for item, (r, g) in sorted(wanted.items(), key=lambda kv: backlog.key(kv[0])):
        i = by_id.get(item)
        if not i:
            continue
        want_body = body(r, g, issue_of, done, blocks.get(item))
        have = {l["name"] for l in i["labels"]} if i["labels"] else {GROUPS[g][0], area(item)}
        mine = {l for l in have if l.startswith(("backlog: ", "area: "))}
        want = {GROUPS[g][0], area(item)}
        args = []
        if i["title"] != title(r):
            args += ["--title", title(r)]
        if i["body"] is not None and i["body"].strip() != want_body.strip():
            args += ["--body-file", write_body(want_body)]
        for l in sorted(want - have):
            args += ["--add-label", l]
        for l in sorted(mine - want):
            args += ["--remove-label", l]
        if i["state"] != "OPEN":
            print(f"reopen #{i['number']} {item}")
            if not DRY:
                gh("issue", "reopen", str(i["number"]), "--repo", REPO)
        if args:
            print(f"update #{i['number']} {item}: {' '.join(a for a in args if a.startswith('--'))}")
            if not DRY:
                gh("issue", "edit", str(i["number"]), "--repo", REPO, *args)

    # An item the plan marks done closes its issue.
    for item in sorted(done, key=backlog.key):
        i = by_id.get(item)
        if i and i["state"] == "OPEN":
            print(f"close #{i['number']} {item} (done in the plan)")
            if not DRY:
                gh("issue", "close", str(i["number"]), "--repo", REPO, "--comment", "Done in `docs/plan.md`.")

    # One issue holds the checks merged items left, ticked off by hand.
    left = groups["left"]
    checks = next((i for i in issues if i["title"] == CHECKS_TITLE), None)
    if left and not checks:
        print(f"create {CHECKS_TITLE}")
        if not DRY:
            url = gh("issue", "create", "--repo", REPO, "--title", CHECKS_TITLE, "--body-file", write_body(checks_body(left)),
                     "--label", "backlog: needs owner", "--label", "area: checks")
            checks = {"number": int(url.rsplit("/", 1)[1]), "state": "OPEN", "url": url, "title": CHECKS_TITLE}

    if PROJECT and not DRY:
        project_sync(wanted, by_id, done, checks)


def project_sync(wanted, by_id, done, checks):
    fields = gh("project", "field-list", PROJECT, "--owner", ORG, "--format", "json", parse=True).get("fields", [])
    options = [o for _, _, o in GROUPS.values()] + [DONE_OPTION]
    if not any(f.get("name") == "Backlog" for f in fields):
        print("project: create the Backlog field")
        gh("project", "field-create", PROJECT, "--owner", ORG, "--name", "Backlog", "--data-type", "SINGLE_SELECT",
           "--single-select-options", ",".join(options))
        # Read the fields back so the newly created Backlog field and its option IDs are available for node-ID edits.
        fields = gh("project", "field-list", PROJECT, "--owner", ORG, "--format", "json", parse=True).get("fields", [])
    items = [(by_id[item]["url"], GROUPS[g][2]) for item, (_, g) in wanted.items() if item in by_id]
    items += [(by_id[item]["url"], DONE_OPTION) for item in done if item in by_id]
    if checks:
        items.append((checks["url"], GROUPS["owner"][2]))
    now, item_ids = board_state()
    calls = board_changes(now, items, STATUS)
    if not calls:
        print(f"project {PROJECT}: {len(items)} items, 0 changes")
        return
    # Resolving the project, item, field and option node IDs once avoids making gh re-query them on every edit, which
    # exhausted the owner's 5,000-point hourly GraphQL limit on large Project 20 syncs (23 Dec 2026).
    project_id = gh("project", "view", PROJECT, "--owner", ORG, "--format", "json", parse=True).get("id")
    fmap = field_ids_of(fields)
    for verb, url, field, value in calls:
        key = issue_key(url)
        if verb == "item-add":
            added = gh("project", "item-add", PROJECT, "--owner", ORG, "--url", url, "--format", "json", parse=True)
            if isinstance(added, dict) and added.get("id"):
                item_ids[key] = added["id"]
        else:
            iid = item_ids.get(key)
            entry = fmap.get(field)
            oid = entry[1].get(value) if entry else None
            if project_id and iid and entry and oid:
                gh("project", "item-edit", "--project-id", project_id, "--id", iid, "--field-id", entry[0],
                   "--single-select-option-id", oid)
            else:
                gh("project", "item-edit", PROJECT, "--owner", ORG, "--url", url, "--field", field, "--value", value)
        if EDIT_PAUSE > 0:
            time.sleep(EDIT_PAUSE)
    print(f"project {PROJECT}: {len(items)} items, {len(calls)} changes")


# The project's own Status too, so its default board reads right: in flight is In Progress, done is Done.
STATUS = {GROUPS["started"][2]: "In Progress", DONE_OPTION: "Done"}


BOARD_LIMIT = 5000
# Small pause between project mutations so a large backlog sync stays below GitHub's secondary GraphQL burst limit.
EDIT_PAUSE = 0.15


def field_ids_of(fields):
    """Maps each project single-select field name to (field_id, {option_name: option_id}) from `gh project field-list`."""
    out = {}
    for f in fields:
        name, fid = f.get("name"), f.get("id")
        if name and fid:
            opts = {o["name"]: o["id"] for o in f.get("options", []) if o.get("name") and o.get("id")}
            out[name] = (fid, opts)
    return out


def board_state():
    """The board as it stands, from one listing: (values_by_key, item_id_by_key). Each issue's URL maps to its
    (Backlog, Status) values and its GraphQL project item ID. gh names a field's key after the field, so the keys are
    matched without case; a draft has no URL and is left out. A listing cut short would make every item past the cut
    look missing, so it stops the sync instead: short of `totalCount` when gh gives one, and at the limit when it does
    not (gh pages until the limit or the end, so a shorter listing is whole)."""
    listing = gh("project", "item-list", PROJECT, "--owner", ORG, "--format", "json", "--limit", str(BOARD_LIMIT),
                 parse=True)
    found = listing.get("items", [])
    total = listing.get("totalCount")
    if (total > len(found)) if total is not None else (len(found) >= BOARD_LIMIT):
        raise SystemExit(f"project {PROJECT}: the listing stopped at {len(found)} items of "
                         f"{total if total is not None else 'an unknown number'}")
    now = {}
    item_ids = {}
    for it in found:
        url = (it.get("content") or {}).get("url")
        if url:
            key = issue_key(url)
            keys = {k.lower(): v for k, v in it.items()}
            now[key] = (keys.get("backlog"), keys.get("status"))
            if it.get("id"):
                item_ids[key] = it["id"]
    return now, item_ids


def board_now():
    """The board's (Backlog, Status) values keyed by issue_key(url)."""
    return board_state()[0]


def issue_key(url):
    """One key for an issue or pull request however its URL is written (the web's or the API's, a trailing slash, any
    case), `owner/repo#N`: the board's listing and the issue listing give URLs from different places, and keys that
    differed only in form would make every item look missing and bring back the cost board_changes exists to save. A URL
    of no known form keys as itself."""
    m = re.search(r"github\.com/(?:repos/)?([^/]+/[^/]+)/(?:issues|pulls?)/(\d+)/?(?:[?#].*)?$", url or "", re.I)
    return f"{m.group(1).lower()}#{m.group(2)}" if m else url


def board_changes(now, items, status):
    """The calls that bring the board in step with the plan, and none for an item already right. Re-adding and re-setting
    every item on every run cost three calls an item, each resolving the project, the item and the field by name in
    GraphQL requests of its own, so on 2 Dec 2026 a sync ran out the hourly GraphQL limit that every session and script
    signed in to GitHub as the owner shares. Items on the board that the plan does not name are left alone, as before."""
    calls = []
    for url, option in items:
        want = (option, status.get(option, "Todo"))
        have = now.get(issue_key(url))
        if have is None:
            calls.append(("item-add", url, None, None))
        if have is None or have[0] != want[0]:
            calls.append(("item-edit", url, "Backlog", want[0]))
        if have is None or have[1] != want[1]:
            calls.append(("item-edit", url, "Status", want[1]))
    return calls


def checkout_problem():
    """Says why this checkout's plan is not alpha's newest, or None when it is. The issues follow the plan this script
    reads, so a run from an older checkout (the lead's main checkout sits on main, behind alpha) reopens issues alpha has
    closed. It fetches first, and a fetch that fails is a problem too, since the newest is then unknown."""
    root = str(backlog.ROOT)

    def git(*args):
        return subprocess.run(["git", "-C", root, *args], capture_output=True, text=True)

    # Into the tracking ref by name: with a refspec that names only main, a bare `fetch origin alpha` moves FETCH_HEAD
    # and leaves an old origin/alpha, which a stale checkout would then match (CodeRabbit on #1039).
    fetched = git("fetch", "-q", "origin", f"+refs/heads/{WORKING}:refs/remotes/origin/{WORKING}")
    if fetched.returncode != 0:
        return f"could not fetch origin/{WORKING}: {fetched.stderr.strip()}"
    head, newest = git("rev-parse", "HEAD"), git("rev-parse", f"origin/{WORKING}")
    if head.returncode != 0 or newest.returncode != 0:
        return f"could not read this checkout's commit or origin/{WORKING}'s"
    if head.stdout.strip() != newest.stdout.strip():
        return f"this checkout is at {head.stdout.strip()[:9]} and origin/{WORKING} at {newest.stdout.strip()[:9]}"
    changed = git("status", "--porcelain", "--", "docs/plan.md")
    if changed.returncode != 0 or changed.stdout.strip():
        return f"docs/plan.md here differs from origin/{WORKING}"
    return None


if __name__ == "__main__":
    DRY, PROJECT = parse_args(sys.argv[1:])
    problem = checkout_problem()
    if problem and not DRY:
        print(f"github-backlog.py: {problem}. Run it from a checkout of origin/{WORKING}, for instance\n"
              f"  git worktree add --detach /tmp/lead-cc/alpha-sync origin/{WORKING}", file=sys.stderr)
        raise SystemExit(1)
    if problem:
        print(f"github-backlog.py: {problem}, so this dry run shows what that plan would do", file=sys.stderr)
    main()
