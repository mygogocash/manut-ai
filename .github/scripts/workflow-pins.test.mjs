// Repo-wide supply-chain check: every third-party `uses:` across all GitHub Actions workflows and composite actions
// must be pinned to a full 40-character lowercase hexadecimal commit SHA (never a mutable tag or branch). Run by
// `node --test` (the root `pnpm test` and CI's Desktop tests job).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const FULL_SHA = /@[0-9a-f]{40}$/;

/** Strips trailing YAML comments outside single- or double-quoted strings. */
function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") {
        if (line[i + 1] === "'") i += 1;
        else quote = null;
      }
    } else if (quote === '"') {
      if (ch === "\\") i += 1;
      else if (ch === '"') quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Extracts `uses:` scalar values from a single comment-stripped YAML line, covering block mappings, quoted keys
 *  (`"uses":`, `'uses':`), and single- or multi-entry flow mappings (`{ uses: ... }`, `{ name: x, "uses": ... }`). */
function extractUsesFromLine(line) {
  const refs = [];
  const pattern = /(?:^\s*(?:-\s+)*|[{[,]\s*)(?:"uses"|'uses'|uses)\s*:\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s,}\]]+))/g;
  for (const match of line.matchAll(pattern)) {
    const ref = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    refs.push(ref);
  }
  return refs;
}

/** Non-local `uses:` references in a workflow or composite action YAML, ignoring comments and non-`uses` block
 *  scalars (such as shell `run: |` scripts) while catching quoted keys, flow mappings, and `uses:` block scalars. */
export function externalUses(text) {
  const refs = [];
  let blockScalarIndent = null;
  let blockScalarIsUses = false;
  let blockScalarLines = [];
  let pendingUsesIndent = null;

  const flushBlockScalar = () => {
    if (blockScalarIsUses) {
      const value = blockScalarLines.filter(Boolean).join(" ").trim();
      if (value) refs.push(value);
    }
    blockScalarIndent = null;
    blockScalarIsUses = false;
    blockScalarLines = [];
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const indent = /^ */.exec(rawLine)[0].length;
    if (blockScalarIndent !== null) {
      if (rawLine.trim() === "") {
        if (blockScalarIsUses) blockScalarLines.push("");
        continue;
      }
      if (indent > blockScalarIndent) {
        if (blockScalarIsUses) blockScalarLines.push(rawLine.trim());
        continue;
      }
      flushBlockScalar();
    }

    const clean = stripYamlComment(rawLine);
    if (clean.trim() === "") continue;

    if (pendingUsesIndent !== null) {
      if (indent > pendingUsesIndent) {
        const val = clean.trim().replace(/^["']|["']$/g, "");
        refs.push(val);
        pendingUsesIndent = null;
        continue;
      }
      pendingUsesIndent = null;
    }

    const blockStart = /^(\s*(?:-\s+)*)(?:"([^"]+)"|'([^']+)'|([^:\s{}[\],]+))\s*:\s*[|>](?:[+-]?\d*|\d*[+-]?)\s*$/.exec(clean);
    if (blockStart) {
      const key = blockStart[2] ?? blockStart[3] ?? blockStart[4];
      // Use the key's column (after any `- ` sequence prefix) so a sibling `uses:` key on the same mapping item can
      // never be swallowed as part of a preceding `run: |` block scalar.
      blockScalarIndent = blockStart[1].length;
      blockScalarIsUses = key === "uses";
      blockScalarLines = [];
      continue;
    }

    const pendingUses = /^(\s*(?:-\s+)*)(?:"uses"|'uses'|uses)\s*:\s*$/.exec(clean);
    if (pendingUses) {
      pendingUsesIndent = pendingUses[1].length;
      continue;
    }

    refs.push(...extractUsesFromLine(clean));
  }

  if (blockScalarIndent !== null) flushBlockScalar();
  return refs.filter((ref) => !ref.startsWith("./"));
}

/** Every external `uses:` reference in `text` that is not pinned to a full 40-char lowercase commit SHA. */
export function unpinnedUses(text) {
  return externalUses(text).filter((ref) => !FULL_SHA.test(ref));
}

function listWorkflowAndActionFiles() {
  const files = [];
  const workflowsDir = join(root, ".github", "workflows");
  for (const name of readdirSync(workflowsDir).sort()) {
    if (name.endsWith(".yml") || name.endsWith(".yaml")) {
      files.push(posix.join(".github", "workflows", name));
    }
  }
  const actionsDir = join(root, ".github", "actions");
  if (existsSync(actionsDir)) {
    for (const name of readdirSync(actionsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!name.isDirectory()) continue;
      for (const actionFile of ["action.yml", "action.yaml"]) {
        const rel = posix.join(".github", "actions", name.name, actionFile);
        if (existsSync(join(root, rel))) files.push(rel);
      }
    }
  }
  return files;
}

describe("GitHub Actions SHA pinning across all workflows and composite actions", () => {
  it("pins every external `uses:` in every workflow and composite action to a 40-char commit SHA", () => {
    const files = listWorkflowAndActionFiles();
    assert.ok(files.some((f) => f === ".github/workflows/ci.yml"), "found ci.yml");
    assert.ok(files.some((f) => f === ".github/workflows/warm-macos-cache.yml"), "found warm-macos-cache.yml");
    assert.ok(files.some((f) => f === ".github/workflows/win-secrets.yml"), "found win-secrets.yml");
    assert.ok(files.some((f) => f === ".github/actions/setup-workspace/action.yml"), "found setup-workspace action");
    let totalExternal = 0;
    const violations = [];
    for (const rel of files) {
      const text = readFileSync(join(root, rel), "utf8");
      const refs = externalUses(text);
      totalExternal += refs.length;
      for (const ref of refs) {
        if (!FULL_SHA.test(ref)) violations.push(`${rel}: ${ref}`);
      }
    }
    assert.ok(totalExternal > 0, "found external action references to check");
    assert.deepEqual(violations, [], "all external actions must be pinned to a full 40-char commit SHA");
  });

  it("rejects mutable tags, branches, short SHAs and uppercase SHAs while ignoring comments and local actions", () => {
    const sample = [
      "# uses: foo/bar@v1",
      "steps:",
      "  - uses: ./.github/actions/setup-workspace",
      "  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
      "  - uses: actions/checkout@v4",
      "  - uses: taiki-e/install-action@main",
      "  - uses: owner/repo@1234567",
      `  - uses: owner/repo@${"A".repeat(40)}`,
    ].join("\n");
    assert.deepEqual(unpinnedUses(sample), [
      "actions/checkout@v4",
      "taiki-e/install-action@main",
      "owner/repo@1234567",
      `owner/repo@${"A".repeat(40)}`,
    ]);
  });

  it("catches quoted `uses` keys, flow mappings, and `uses` block scalars while ignoring non-`uses` run scripts", () => {
    const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
    const sample = [
      "steps:",
      '  - "uses": actions/checkout@v4',
      "  - 'uses': 'owner/quoted-single@v2'",
      '  - "uses" : "owner/spaced-colon@main" # inline comment',
      `  - "uses": actions/checkout@${sha}`,
      "  - { uses: actions/setup-node@v4 }",
      "  - { name: Checkout, uses: owner/flow-second@v3, with: { persist-credentials: false } }",
      '  - { name: QuotedFlow, "uses": "owner/flow-quoted@v1" }',
      `  - { uses: actions/checkout@${sha} }`,
      "  - { uses: ./.github/actions/setup-workspace }",
      "  - {",
      "      name: MultiLineFlow,",
      "      uses: owner/multiline-flow@v5,",
      "    }",
      "  - uses: |-",
      "      owner/block-scalar@v6",
      "  - uses:",
      "      owner/next-line@v7",
      "  - name: Run shell script mentioning uses",
      "    run: |",
      "      echo 'uses: fake/ignored-inside-run@v1'",
      "      # uses: fake/comment-inside-run@v1",
      "  - run: |",
      "      echo ok",
      "    uses: owner/sibling-after-run@v8",
      "  - name: Inline comment with uses # uses: fake/inline-comment@v1",
      "    run: echo ok",
    ].join("\n");
    assert.deepEqual(unpinnedUses(sample), [
      "actions/checkout@v4",
      "owner/quoted-single@v2",
      "owner/spaced-colon@main",
      "actions/setup-node@v4",
      "owner/flow-second@v3",
      "owner/flow-quoted@v1",
      "owner/multiline-flow@v5",
      "owner/block-scalar@v6",
      "owner/next-line@v7",
      "owner/sibling-after-run@v8",
    ]);
  });
});
