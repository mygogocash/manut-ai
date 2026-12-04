// Tests for where ci.yml's jobs run (item 299, the owner, 4 Dec 2026: Blacksmith for CI). Every Linux job reads its runner
// from the repository variable CI_LINUX_RUNNER and falls back to GitHub's `ubuntu-latest`, so the switch to Blacksmith (or
// back) is one variable and needs no commit. The macOS Rust legs stay on GitHub's own runners, which are free for a public
// repository, while Blacksmith's macOS minutes are not. Run by `node --test` from the root `pnpm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ci = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "workflows", "ci.yml"), "utf8");
const runsOn = [...ci.matchAll(/^ {4}runs-on: (.+)$/gm)].map((m) => m[1].trim());
const LINUX = "${{ vars.CI_LINUX_RUNNER || 'ubuntu-latest' }}";
const RUST = "${{ matrix.os == 'ubuntu-latest' && (vars.CI_LINUX_RUNNER || 'ubuntu-latest') || matrix.os }}";

describe("ci.yml's runners", () => {
  it("names no fixed Linux runner, so the variable moves every Linux job at once", () => {
    assert.ok(runsOn.length >= 10, `found only ${runsOn.length} jobs`);
    assert.deepEqual(runsOn.filter((r) => r !== LINUX && r !== RUST), []);
  });

  it("keeps the Rust matrix's macOS legs on the leg's own runner and sends only its Linux leg to the variable", () => {
    assert.equal(runsOn.filter((r) => r === RUST).length, 1);
    // The same expression as GitHub evaluates it, for each leg and with the variable set or not.
    const evaluate = (os, variable) => (os === "ubuntu-latest" ? (variable || "ubuntu-latest") : os);
    assert.equal(evaluate("macos-latest", "blacksmith-4vcpu-ubuntu-2404"), "macos-latest");
    assert.equal(evaluate("ubuntu-latest", "blacksmith-4vcpu-ubuntu-2404"), "blacksmith-4vcpu-ubuntu-2404");
    assert.equal(evaluate("ubuntu-latest", ""), "ubuntu-latest");
  });
});
