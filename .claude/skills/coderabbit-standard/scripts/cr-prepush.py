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
    """Files changed since the merge base with `base`, committed or not, that still exist."""
    names = set(git("diff", "--name-only", f"{base}...HEAD").split())
    names |= set(git("diff", "--name-only", "HEAD").split())
    names |= set(git("ls-files", "--others", "--exclude-standard").split())
    return sorted(n for n in names if os.path.isfile(n))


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
    """The cells of a Markdown table row; a pipe escaped with a backslash or inside a code span is text."""
    row = re.sub(r"`[^`]*`", "x", row.replace("\\|", "x")).strip()
    return len(row.strip("|").split("|"))


def table_problems(path):
    problems, header = [], None
    with open(path, encoding="utf-8", errors="replace") as f:
        lines = f.read().split("\n")
    in_code = False
    for i, line in enumerate(lines, 1):
        if line.lstrip().startswith("```"):
            in_code = not in_code
            continue
        if in_code or not line.lstrip().startswith("|"):
            header = None
            continue
        if header is None:
            header = cells(line)
        elif cells(line) != header:
            problems.append(f"{path}:{i}: {cells(line)} cells, the header has {header}")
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
            failed += table_problems(p)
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
