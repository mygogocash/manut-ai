#!/usr/bin/env python3
"""Counts, for docs/ux/m0/1109/README.md, which kit controls product code imports and where look-alike controls are drawn by hand.

Run from the repository root with: python3 -I docs/ux/m0/1109/tools/census.py

It reads only the files git tracks, so the numbers belong to the checked-out revision, which it prints first. It counts
FILES, not uses, and it matches text, not syntax: a role written inside a comment or a string is counted, and a control
built without the attribute is not. So each number is an automated count that suits a comparison, not a precise tally.

It sets no size cap, because every file it reads is a tracked source file of this checkout. A file it cannot read as UTF-8
stops the run with a message and a non-zero status, so a count is never quietly partial.
"""
import re
import subprocess
import sys
from collections import Counter

# The two sections of the report each name the files they cover; anything else is the kit's own code or a test.
PRODUCT = re.compile(r"^(apps|packages)/([^/]+)/src/.+\.(ts|tsx)$")
NOT_PRODUCT = re.compile(r"(\.test\.|\.spec\.|__fixtures__/|/testkit/|^packages/ui-kit/)")
KIT_NAMES = [
    "Button", "IconButton", "Field", "Switch", "Checkbox", "Chip", "Segmented", "Modes", "Tag", "Menu", "Popover", "ToastShelf",
    "useToasts", "Banner", "EmptyState", "Skeleton", "Spinner", "Tabs", "TabPanel", "TextLink", "Pulse", "Loading", "Notice",
]
# The desktop passes these through its own `src/ui` files, so an import census undercounts them; their tags are counted instead.
REEXPORTED = ["IconButton", "Popover", "Spinner", "Modes"]
ATTRIBUTES = [
    ('role="switch"', r'role=["\']switch["\']'), ('role="menu"', r'role=["\']menu["\']'), ('role="menuitem"', r'role=["\']menuitem["\']'),
    ('role="tablist"', r'role=["\']tablist["\']'), ('role="progressbar"', r'role=["\']progressbar["\']'),
    ('role="dialog" or "alertdialog"', r'role=["\'](?:alert)?dialog["\']'), ('aria-modal', r"aria-modal"),
    ('role="listbox"', r'role=["\']listbox["\']'), ('role="combobox"', r'role=["\']combobox["\']'), ('role="tooltip"', r'role=["\']tooltip["\']'),
    ("<dialog element", r"<dialog[\s>]"), ('role="table" or <table', r'(?:role=["\']table["\']|<table[\s>])'), ('role="tree"', r'role=["\']tree["\']'),
    ('<input type="search">', r'type=["\']search["\']'), ('key === "Tab" (own focus handling)', r'key\s*===\s*["\']Tab["\']'),
]
IMPORT_FROM_KIT = re.compile(r'import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"@manut/ui-kit"', re.S)


def read(path):
    try:
        with open(path, encoding="utf-8") as handle:
            return handle.read()
    except (OSError, UnicodeDecodeError) as error:
        sys.exit(f"cannot read {path}: {error}")


def names_imported(text):
    found = set()
    for block in IMPORT_FROM_KIT.findall(text):
        for part in block.split(","):
            name = part.strip().removeprefix("type ").split(" as ")[0].strip()
            if name:
                found.add(name)
    return found


def main():
    head = subprocess.run(["git", "rev-parse", "HEAD"], check=True, capture_output=True, text=True).stdout.strip()
    listed = subprocess.run(["git", "ls-files", "-z"], check=True, capture_output=True).stdout.decode("utf-8")
    tracked = [path for path in listed.split("\0") if path]
    product = [path for path in tracked if PRODUCT.match(path) and not NOT_PRODUCT.search(path)]
    texts = {path: read(path) for path in product}
    print(f"revision {head}; {len(product)} product source files (apps and packages, src folders, no tests, no kit)")

    print("\n== product files importing each kit name from @manut/ui-kit (by workspace)")
    imported = {name: Counter() for name in KIT_NAMES}
    for path, text in texts.items():
        workspace = "/".join(PRODUCT.match(path).group(1, 2))
        for name in names_imported(text) & set(KIT_NAMES):
            imported[name][workspace] += 1
    for name in KIT_NAMES:
        total = sum(imported[name].values())
        detail = ", ".join(f"{workspace} {count}" for workspace, count in sorted(imported[name].items()))
        print(f"{name}: {total}" + (f" ({detail})" if detail else ""))

    print("\n== JSX tags of names the desktop passes through its own ui files (desktop product files containing the tag)")
    for name in REEXPORTED:
        tag = re.compile(rf"<{name}[\s>/]")
        files = [path for path in product if path.startswith("apps/desktop/src/") and tag.search(texts[path])]
        print(f"<{name}: {len(files)} files")

    print("\n== kit names with few or no product importers, and whether the kit gallery names them")
    gallery = read("apps/desktop/e2e/kit-gallery.tsx")
    for name in ["Menu", "Tabs", "TabPanel", "TextLink", "Checkbox"]:
        in_product = sum(imported[name].values())
        drawn = re.search(r"\b" + name + r"\b", gallery) is not None
        print(f"{name}: product importers {in_product}; named in apps/desktop/e2e/kit-gallery.tsx: {drawn}")

    print("\n== product files that declare the same kind of control by hand (files containing the attribute, by workspace)")
    for label, pattern in ATTRIBUTES:
        compiled = re.compile(pattern)
        by_workspace = Counter()
        for path, text in texts.items():
            if compiled.search(text):
                by_workspace["/".join(PRODUCT.match(path).group(1, 2))] += 1
        total = sum(by_workspace.values())
        detail = ", ".join(f"{workspace} {count}" for workspace, count in sorted(by_workspace.items()))
        print(f"{label}: {total}" + (f" ({detail})" if detail else ""))


if __name__ == "__main__":
    main()
