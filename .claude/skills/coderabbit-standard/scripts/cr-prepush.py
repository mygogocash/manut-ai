#!/usr/bin/env python3
"""The check a helper runs before pushing, so CodeRabbit's review finds less (the owner, 6 Dec 2026: use the standard
to the full when building, and save CodeRabbit's reviews). Each push is a review, and the pull requests here share about
ten an hour, so what this catches costs no round.

Usage, in the item's worktree: cr-prepush.py [--base origin/alpha]

For the files changed since the base (committed or not) it:
- names the rule files in .claude/rules/ whose `paths` match them, to go through before pushing;
- runs ShellCheck on changed shell scripts and actionlint on changed workflows, two of the tools CodeRabbit runs, when
  they are installed (`brew install shellcheck actionlint`);
- finds Markdown table rows whose cell count differs from their header's;
- runs the backlog check when docs/plan.md changed;
- warns when an English dictionary file changed and the same file in another locale did not.

It exits 1 when a check fails and 0 otherwise. A warning, or a tool that is not installed, does not fail it."""
import argparse
import fnmatch
import os
import re
import shutil
import subprocess
import sys

RULES = ".claude/rules"
LOCALES = ("en", "ja", "ko", "zh")


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout


def changed(base):
    """Files changed since the merge base with `base`, committed or not, that still exist. The listings are read with
    -z, so a name with a space or a character Git would quote stays whole."""
    def names(*args):
        return {n for n in git(*args, "-z").split("\0") if n}
    found = names("diff", "--name-only", f"{base}...HEAD") | names("diff", "--name-only", "HEAD")
    found |= names("ls-files", "--others", "--exclude-standard")
    return sorted(n for n in found if os.path.isfile(n))


def braces(pattern):
    """Expands one level of {a,b} as the rules' globs use it, since fnmatch has no braces."""
    m = re.search(r"\{([^{}]*)\}", pattern)
    if not m:
        return [pattern]
    return [x for part in m.group(1).split(",") for x in braces(pattern[: m.start()] + part + pattern[m.end():])]


def matches(path, glob):
    # fnmatch's * crosses folders, so "a/**/*.ts" matches "a/b.ts" only through the "**/" form; try both.
    return any(fnmatch.fnmatchcase(path, g) or fnmatch.fnmatchcase(path, g.replace("**/", "")) for g in braces(glob))


def rule_paths(text):
    """A rule file's `paths` globs from its front matter, or None for a file that applies everywhere."""
    m = re.match(r"---\n(.*?)\n---\n", text, re.S)
    if not m:
        return None
    return re.findall(r'^\s*-\s*"([^"]+)"', m.group(1), re.M) or None


def rules_for(files):
    out = []
    if not os.path.isdir(RULES):
        return out
    for name in sorted(os.listdir(RULES)):
        if not name.endswith(".md"):
            continue
        with open(os.path.join(RULES, name)) as f:
            globs = rule_paths(f.read())
        if globs is None or any(matches(p, g) for p in files for g in globs):
            out.append(os.path.join(RULES, name))
    return out


def cells(row):
    """The cells of a Markdown table row, as GitHub counts them: a pipe escaped with a backslash is text, even inside a
    code span, and an unescaped one always separates cells, even inside one. One leading and one trailing pipe are the
    row's edges, so `| left ||` has two cells, the second empty."""
    row = row.replace("\\|", "x").strip()
    if row.startswith("|"):
        row = row[1:]
    if row.endswith("|"):
        row = row[:-1]
    return len(row.split("|"))


def touched_lines(base, path):
    """The line numbers of `path`, as it is now, that differ from the merge base with `base`; None for a file Git does not
    know, all of whose lines are new. Only these lines are checked, so a row that was broken before is not the change's."""
    if not git("ls-files", "--", path).strip():
        return None
    since = git("merge-base", base, "HEAD").strip()
    lines = set()
    for m in re.finditer(r"^@@ -\S+ \+(\d+)(?:,(\d+))? @@", git("diff", "-U0", since, "--", path), re.M):
        start, count = int(m.group(1)), int(m.group(2) or 1)
        lines.update(range(start, start + count))
    return lines


DELIMITER = re.compile(r"^\s*:?-+:?\s*$")
THEMATIC_BREAK = re.compile(r"\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$")
LIST_ITEM = re.compile(r"\s*(?:[-*+]|\d{1,9}[.)])\s")


def is_delimiter_row(line):
    """A GFM delimiter row: every cell is dashes with optional colons. It needs a pipe, or `---` would be a heading."""
    return "|" in line and all(DELIMITER.match(c) for c in line.replace("\\|", "x").strip().strip("|").split("|"))


def table_problems(path, only=None):
    """Rows of `path` whose cell count differs from their table's header. A table is a header line followed by a
    delimiter row with the same number of cells (GFM), so two lines with pipes and no delimiter are text. Its body rows
    run to the first blank line and need no pipe at the start or the end. Fenced code and a standalone block indented
    four spaces are not tables (CodeRabbit on #603). With `only`, the rows on those lines, and every row of a table whose
    header or delimiter row is among them, since a changed header can break rows the change left alone."""
    with open(path, encoding="utf-8", errors="replace") as f:
        lines = f.read().split("\n")
    tables, table = [], None  # each table as its (line number, text) rows, the header and delimiter first
    fence = None  # the open code fence's character and length, while inside one
    fence_in = 0  # the content column of the list item the open fence is inside, 0 for one at the margin
    code = False  # inside an indented code block
    # The content columns of the open list items, outermost first. A line inside an item is measured from the deepest
    # column it reaches, not from the margin.
    lists = []
    for i, line in enumerate(lines, 1):
        ws = re.match(r"[ \t]*", line).group(0)
        indent = len(ws.replace("\t", "    "))
        # Inside a list item, a line indented to its content is measured from there, so a fence or a code block under an
        # item is recognised at its own depth (CodeRabbit on #727).
        # An unclosed fence ends where its container does (GFM): a line back at the margin of the list item the fence sits in
        # ends the item, and the fence with it (CodeRabbit on #727).
        if fence and fence_in and line.strip() and indent < fence_in:
            fence, fence_in = None, 0
        # A line less indented than a nested item's content ends that item, and the item it sits in takes over again, so a
        # fence under the parent after a child's ends is still seen as one (CodeRabbit on #922). A line back at the margin
        # ends them all. Inside an open fence the items stay as they are: its lines are code, not the list's.
        if line.strip() and not fence:
            while lists and indent < lists[-1]:
                lists.pop()
        base = lists[-1] if lists else 0
        m = re.match(r"[ \t]*(`{3,}|~{3,})", line)
        if m and indent - base <= 3:
            mark = m.group(1)
            if fence is None:
                fence = (mark[0], len(mark))
                fence_in = base
            elif mark[0] == fence[0] and len(mark) >= fence[1] and not line.strip().strip(mark[0]):
                fence, fence_in = None, 0
            table = None
            continue
        if fence:
            continue
        if not line.strip():
            table, code = None, False
            continue
        rel = indent - base
        indented = re.match(r" {4,}|\t", line) is not None
        li = LIST_ITEM.match(line)
        if rel < 4:
            code = False
            if li:
                # `li` already includes the item's own leading spaces, so adding `indent` again counted them twice (CodeRabbit on #727).
                lists.append(len(li.group(0).replace("\t", "    ")))
        elif code or (i == 1 or not lines[i - 2].strip()):
            # The start of the file counts as a blank line before it, so a file that opens with an indented block opens
            # with code (CodeRabbit on #727).
            code = True
            table = None
            continue
        if table is not None:
            # A heading, a quote, a thematic break or an unindented list item begins another block and ends the table
            # (GFM).
            if re.match(r"\s{0,3}(#{1,6}\s|>)", line) or THEMATIC_BREAK.match(line) or (not indented and li):
                table = None
            else:
                table.append((i, line))
                continue
        # A header starts a table only when the next line is a delimiter row of the same width.
        nxt = lines[i] if i < len(lines) else ""
        if "|" in line and is_delimiter_row(nxt) and cells(nxt) == cells(line):
            table = [(i, line)]
            tables.append(table)
    problems = []
    for rows in tables:
        header = cells(rows[0][1])
        whole = only is None or any(n in only for n, _ in rows[:2])
        for n, line in rows[2:]:
            if cells(line) != header and (whole or n in only):
                problems.append(f"{path}:{n}: {cells(line)} cells, the header has {header}")
    return problems


def locale_gaps(files):
    """English dictionary files that changed while the same file in another locale did not."""
    gaps = []
    for p in files:
        m = re.match(r"(.*/i18n/)en/(.+)$", p)
        if m:
            missing = [loc for loc in LOCALES[1:] if os.path.exists(f"{m.group(1)}{loc}/{m.group(2)}") and f"{m.group(1)}{loc}/{m.group(2)}" not in files]
            if missing:
                gaps.append(f"{p}: changed, but not its {', '.join(missing)} copies")
    return gaps


def tool(name, files):
    if not files:
        return []
    if not shutil.which(name):
        print(f"- {name} is not installed (brew install {name}): {len(files)} file(s) not checked")
        return []
    r = subprocess.run([name, *files], capture_output=True, text=True)
    return [] if r.returncode == 0 else [f"{name}:\n{(r.stdout + r.stderr).strip()}"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="origin/alpha")
    a = ap.parse_args()
    files = changed(a.base)
    if not files:
        print("nothing changed since " + a.base)
        return 0
    print(f"{len(files)} file(s) changed since {a.base}. Go through these rules for them before pushing, and fix every case:")
    for r in rules_for(files):
        print(f"- {r}")
    failed = []
    failed += tool("shellcheck", [p for p in files if p.endswith(".sh")])
    failed += tool("actionlint", [p for p in files if re.match(r"\.github/workflows/.+\.ya?ml$", p)])
    for p in files:
        if p.endswith(".md"):
            failed += table_problems(p, touched_lines(a.base, p))
    if "docs/plan.md" in files:
        r = subprocess.run([sys.executable, ".claude/skills/lead-merge/scripts/backlog.py", "--check"], capture_output=True, text=True)
        if r.returncode != 0:
            failed.append("docs/backlog.md is not what docs/plan.md writes: run python3 .claude/skills/lead-merge/scripts/backlog.py")
    for w in locale_gaps(files):
        print(f"- warning: {w} (every locale in the same commit)")
    for f in failed:
        print(f"- FAILED: {f}")
    print("cr-prepush: " + ("fix the above, then push once" if failed else "clean: push once, when the item is done"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
