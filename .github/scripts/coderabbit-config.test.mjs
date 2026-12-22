// Tests for .coderabbit.yaml, the file CodeRabbit reads for every pull request. The two settings here are what keep its
// hourly review allowance for real changes (item 299g, 7 Dec 2026): no review on each push of a pull request's branch,
// and no review of docs/backlog.md, which is written by a script and changes on almost every merge. The repository has no
// YAML parser, so the file is read by a small reader for the shape it uses: nested keys by indentation, "- " list items of
// plain values, and whole-line comments. Run by `node --test` (the root `pnpm test` does).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

// Reads the subset of YAML that .coderabbit.yaml uses into plain objects and arrays. A line that is not in that subset
// throws, so a config this reader cannot read fails the test rather than being read wrongly.
export function readConfig(text) {
  const top = {};
  // Each stack entry is one open mapping: its indent, the object it fills, and where that object sits, so an empty key
  // that turns out to hold a list can be replaced by the list.
  const stack = [{ indent: -1, value: top }];
  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    while (stack.length > 1 && stack.at(-1).indent >= indent) stack.pop();
    const parent = stack.at(-1);
    if (trimmed.startsWith("- ")) {
      if (parent.empty) {
        // A key with nothing under it that now has list items: the key holds a list, not a mapping.
        parent.holder[parent.key] = [];
        parent.value = parent.holder[parent.key];
        parent.empty = false;
      }
      if (!Array.isArray(parent.value)) throw new Error(`list item under a mapping: ${trimmed}`);
      parent.value.push(scalar(trimmed.slice(2).trim()));
      continue;
    }
    const match = /^([A-Za-z_][A-Za-z0-9_]*):(?:\s+(.*))?$/.exec(trimmed);
    if (!match) throw new Error(`line this reader does not read: ${trimmed}`);
    if (Array.isArray(parent.value)) throw new Error(`mapping key under a list: ${trimmed}`);
    parent.empty = false;
    const [, key, rest] = match;
    if (rest === undefined) {
      const child = {};
      parent.value[key] = child;
      stack.push({ indent, value: child, holder: parent.value, key, empty: true });
    } else {
      parent.value[key] = scalar(rest);
    }
  }
  return top;
}

function scalar(text) {
  if (text === "true") return true;
  if (text === "false") return false;
  if (/^".*"$/.test(text) || /^'.*'$/.test(text)) return text.slice(1, -1);
  return text;
}

const config = readConfig(readFileSync(join(root, ".coderabbit.yaml"), "utf8"));

describe("the reader for .coderabbit.yaml", () => {
  it("reads a nested key, a boolean, a list and a quoted item", () => {
    const parsed = readConfig(
      [
        "# a comment",
        "reviews:",
        "  auto_review:",
        "    enabled: true",
        "    drafts: false",
        "    base_branches:",
        "      - alpha",
        '      - "feat/.*"',
        "  path_filters:",
        "      - \"!docs/backlog.md\"",
        "",
      ].join("\n"),
    );
    assert.deepEqual(parsed, {
      reviews: {
        auto_review: { enabled: true, drafts: false, base_branches: ["alpha", "feat/.*"] },
        path_filters: ["!docs/backlog.md"],
      },
    });
  });

  it("refuses a line it does not read rather than reading it wrongly", () => {
    assert.throws(() => readConfig("reviews:\n  key with spaces: 1\n"), /does not read/);
  });
});

describe(".coderabbit.yaml", () => {
  it("pauses automatic reviews while turbo waves run", () => {
    // Automatic reviews stay paused during turbo waves so pull requests land on green CI without hitting CodeRabbit's
    // hourly ceiling, and can be re-enabled on owner request (docs/decisions/2026-12-22-turbo-pipeline.md).
    assert.equal(config.reviews.auto_review.enabled, false);
  });

  it("turns off the incremental review on each push", () => {
    // CodeRabbit reviews again on every push when this is on (its default), which spends the hourly allowance on each
    // push of a helper's branch. Off, a review happens when a pull request opens or when someone asks for one.
    assert.equal(config.reviews.auto_review.auto_incremental_review, false);
  });

  it("skips docs/backlog.md in the path filters", () => {
    // The backlog is written by backlog.py from the plan, so a change to it carries no review value of its own.
    assert.ok(
      Array.isArray(config.reviews.path_filters) && config.reviews.path_filters.includes("!docs/backlog.md"),
      `path_filters is ${JSON.stringify(config.reviews.path_filters)}`,
    );
  });

  it("keeps the base branches the pull requests stacked on items rely on", () => {
    // Stacked pull requests carry their parent's branch as their base, so the branch patterns must stay in the list.
    assert.deepEqual(config.reviews.auto_review.base_branches, [
      "alpha",
      "feat/.*",
      "fix/.*",
      "chore/.*",
      "docs/.*",
      "refactor/.*",
      "test/.*",
      "ci/.*",
    ]);
  });
});
