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

/** Non-local `uses:` references in a workflow or composite action YAML, with comment lines ignored. */
export function externalUses(text) {
  const code = text
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
  return [...code.matchAll(/^\s*(?:-\s+)?uses:\s*["']?([^"'\s#]+)["']?/gm)]
    .map((m) => m[1])
    .filter((ref) => !ref.startsWith("./"));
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
});
